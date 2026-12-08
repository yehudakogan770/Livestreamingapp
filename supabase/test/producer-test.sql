-- Checks who may sync Lumora Producer beats (update-13-producer.sql; for
-- testing only, never in the real project). On a plain PostgreSQL 15+ database:
--   psql -d test -f supabase/test/mock-auth.sql -f supabase/setup.sql \
--        -f supabase/update-13-producer.sql -f supabase/test/producer-test.sql
-- Every check prints "ok: ..."; the first that fails stops with "FAILED: ...".
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if not ok then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create or replace function pg_temp.id(who text) returns uuid language sql as $$
  select ('00000000-0000-0000-0000-00000000000' || who)::uuid
$$;
create or replace function pg_temp.as_user(who text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(who), 'aal', 'aal1',
    'email', (select email from auth.users where id = pg_temp.id(who)))::text, false)
$$;
create or replace function pg_temp.sign_up(who text, email text) returns void language sql as $$
  insert into auth.users values (pg_temp.id(who), email, now(), '{}')
$$;
create or replace function pg_temp.fails(q text, msg text default '%') returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  if sqlerrm not like msg then raise notice 'unexpected error: %', sqlerrm; return false; end if;
  return true;
end $$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- A: the Lumora team (first account); B: a new account, not approved
-- (no approval is needed to sync beats); C: another account; D: blocked.
select pg_temp.sign_up('a', 'a@x.org');
select pg_temp.sign_up('b', 'b@x.org');
select pg_temp.sign_up('c', 'c@x.org');
select pg_temp.sign_up('d', 'd@x.org');
update public.profiles set blocked = true where email = 'd@x.org';

select pg_temp.as_user('b');
set role authenticated;
insert into producer_styles (id, name, data, updated) values ('s1', 'Club night', '{"id": "s1", "tempo": 128}', 1000);
select pg_temp.check((select count(*) from producer_styles) = 1, 'an account that is not approved syncs its own beat and reads it');
select pg_temp.check((select user_id from producer_styles) = pg_temp.id('b'), 'whose it is is filled in');
update producer_styles set name = 'Club night 2', data = '{"id": "s1", "tempo": 130}', updated = 2000 where id = 's1';
select pg_temp.check((select updated from producer_styles where id = 's1') = 2000, 'it changes its own beat');
select pg_temp.check(pg_temp.fails($q$update producer_styles set user_id = '00000000-0000-0000-0000-00000000000c'$q$, '%permission denied%'),
  'nobody changes whose a beat is');
select pg_temp.check(pg_temp.fails($q$delete from producer_styles$q$, '%permission denied%'), 'rows are not removed (a delete is deleted = true)');
update producer_styles set deleted = true where id = 's1';
select pg_temp.check((select data from producer_styles where id = 's1') = '{}'::jsonb, 'a deleted beat keeps no contents');
update producer_styles set deleted = false, data = '{"id": "s1"}', updated = 3000 where id = 's1';
select pg_temp.check(not (select deleted from producer_styles where id = 's1'), 'a deleted beat can come back (changed on another device)');
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, name, data, updated) values ('s1', 'again', '{}', 1)$q$, '%duplicate key%'),
  'one row a beat');
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, name) values ('', 'x')$q$, '%check%'), 'an id is needed');
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, name) values ('s9', repeat('n', 201))$q$, '%check%'), 'names are at most 200 characters');
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, data) values ('s9', jsonb_build_object('x', repeat('n', 8000001)))$q$, '%check%'),
  'a beat is at most 8 MB');
reset role;

-- The same id in another account is another beat.
select pg_temp.as_user('c');
set role authenticated;
select pg_temp.check((select count(*) from producer_styles) = 0, 'another account reads none of them');
insert into producer_styles (id, name, data, updated) values ('s1', 'Mine', '{}', 5);
update producer_styles set name = 'taken' where user_id = pg_temp.id('b');
select pg_temp.check((select count(*) from producer_styles) = 1, 'the same id in another account is its own beat');
reset role;
select pg_temp.check((select name from producer_styles where user_id = pg_temp.id('b')) = 'Club night 2', 'nobody changes another account''s beat');

-- The Lumora team reads everyone's (the admin library), but changes none.
select pg_temp.as_user('a');
set role authenticated;
select pg_temp.check((select count(*) from producer_styles) = 2, 'the Lumora team reads everyone''s beats');
update producer_styles set name = 'team' where user_id <> pg_temp.id('a');
reset role;
select pg_temp.check(not exists (select 1 from producer_styles where name = 'team'), 'the Lumora team changes nobody else''s beats');

-- Blocked accounts and people not signed in: nothing.
select pg_temp.as_user('d');
set role authenticated;
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, name) values ('d1', 'x')$q$, '%row-level security%'), 'a blocked account cannot sync');
select pg_temp.check((select count(*) from producer_styles) = 0, 'a blocked account reads nothing');
reset role;

set role anon;
select pg_temp.check(pg_temp.fails('select * from producer_styles', '%permission denied%'), 'signed out: nothing');
reset role;

-- With two-step sign-in on, only with the code.
insert into auth.mfa_factors (user_id, status) values (pg_temp.id('c'), 'verified');
select pg_temp.as_user('c');
set role authenticated;
select pg_temp.check((select count(*) from producer_styles) = 0, 'two-step on: nothing without the code');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('c'), 'aal', 'aal2')::text, false);
set role authenticated;
select pg_temp.check((select count(*) from producer_styles) = 1, 'two-step on: with the code, its own beats');
reset role;

-- At most 2000 beats a person (deleted ones not counted).
select pg_temp.as_user('b');
set role authenticated;
insert into producer_styles (id, name) select 'n' || g, 'n' from generate_series(1, 1999) g;
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, name) values ('one more', 'x')$q$, '%2000 beats%'), 'at most 2000 beats');
update producer_styles set deleted = true where id = 'n1';
insert into producer_styles (id, name) values ('one more', 'x');
select pg_temp.check(pg_temp.fails($q$update producer_styles set deleted = false where id = 'n1'$q$, '%2000 beats%'), 'bringing one back counts too');
reset role;

-- At most 100 MB a person (a fresh account; big beats that do not compress).
select pg_temp.as_user('c');
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('c'), 'aal', 'aal2')::text, false);
set role authenticated;
create temp table big as select (select string_agg(md5(random()::text || g || h), '') from generate_series(1, 200000) h) as s from generate_series(1, 1) g;
reset role;
grant select on big to authenticated;
set role authenticated;
insert into producer_styles (id, data) select 'big' || g, jsonb_build_object('x', (select s from big)) from generate_series(1, 15) g;
select pg_temp.check(pg_temp.fails($q$insert into producer_styles (id, data) select 'big16', jsonb_build_object('x', (select s from big))$q$, '%100 MB%'),
  'at most 100 MB a person');
reset role;

-- Safe to run again.
\i supabase/update-13-producer.sql
select pg_temp.check((select count(*) from producer_styles where user_id = pg_temp.id('b')) = 2001, 'running the update again keeps every beat');
