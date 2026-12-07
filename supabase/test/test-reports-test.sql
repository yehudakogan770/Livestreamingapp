-- Checks who may send and read test event reports (update-12-test-reports.sql;
-- for testing only, never in the real project). On a plain PostgreSQL 15+ database:
--   psql -d test -f supabase/test/mock-auth.sql -f supabase/setup.sql \
--        -f supabase/update-12-test-reports.sql -f supabase/test/test-reports-test.sql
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

-- A: the Lumora team (first account); B: approved for Lumora.
select pg_temp.sign_up('a', 'a@x.org');
select pg_temp.sign_up('b', 'b@x.org');
update public.profiles set approved = true where email = 'b@x.org';

select pg_temp.as_user('a');
set role authenticated;
insert into test_reports (name, version, kind, markdown, log) values ('Test 1 (cut short)', '0.1.367', 'cut_short', '# report', 'lumora: started');
select pg_temp.check((select count(*) from test_reports) = 1, 'the Lumora team sends a test report and reads it');
select pg_temp.check((select user_id from test_reports) = pg_temp.id('a'), 'who sent it is filled in');
select pg_temp.check(pg_temp.fails($q$update test_reports set markdown = 'x'$q$, '%permission denied%'), 'nobody changes a report');
select pg_temp.check(pg_temp.fails($q$insert into test_reports (name, kind) values ('x', 'other')$q$, '%check%'), 'only the known kinds');
reset role;

select pg_temp.as_user('b');
set role authenticated;
select pg_temp.check(pg_temp.fails($q$insert into test_reports (name, kind) values ('mine', 'finished')$q$, '%row-level security%'), 'anyone else cannot send one');
select pg_temp.check((select count(*) from test_reports) = 0, 'anyone else reads none');
reset role;

set role anon;
select pg_temp.check(pg_temp.fails('select * from test_reports', '%permission denied%'), 'signed out: nothing');
reset role;

-- At most 40 a day.
select pg_temp.as_user('a');
set role authenticated;
insert into test_reports (name, kind) select 'n' || g, 'finished' from generate_series(1, 39) g;
select pg_temp.check(pg_temp.fails($q$insert into test_reports (name, kind) values ('one more', 'finished')$q$, 'Too many test reports%'), 'at most 40 a day');
delete from test_reports;
select pg_temp.check((select count(*) from test_reports) = 0, 'the team deletes them');
reset role;
