-- Checks who may do what with event web pages (update-11-event-pages.sql;
-- for testing only, never in the real project). On a plain PostgreSQL 15+ database:
--   psql -d test -f supabase/test/mock-auth.sql -f supabase/setup.sql \
--        -f supabase/update-11-event-pages.sql -f supabase/test/event-pages-test.sql
-- (update-11 is already in setup.sql; running it again checks that it is safe to re-run.)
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
create or replace function pg_temp.as_user(who text, aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(who), 'aal', aal,
    'email', (select email from auth.users where id = pg_temp.id(who)))::text, false)
$$;
-- Make an account (confirmed or not), as Supabase does.
create or replace function pg_temp.sign_up(who text, email text, confirmed boolean default true, meta jsonb default '{}') returns void language sql as $$
  insert into auth.users values (pg_temp.id(who), email, case when confirmed then now() end, meta)
$$;
-- Did this fail (with a message like this)?
create or replace function pg_temp.fails(q text, msg text default '%') returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  if sqlerrm not like msg then raise notice 'unexpected error: %', sqlerrm; return false; end if;
  return true;
end $$;
create or replace function pg_temp.approved(who text) returns boolean language sql as $$
  select approved from public.profiles where id = pg_temp.id(who)
$$;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- A: the Lumora team (first account); B: approved for Lumora; C: Studio only;
-- D: waiting for approval.
select pg_temp.sign_up('a', 'a@x.org');
select pg_temp.sign_up('b', 'b@x.org');
select pg_temp.sign_up('c', 's@x.org');
select pg_temp.sign_up('d', 'w@x.org');
update public.profiles set approved = true, lumora = true, studio = false where email = 'b@x.org';
update public.profiles set approved = true, lumora = false, studio = true where email = 's@x.org';

select pg_temp.as_user('b');
set role authenticated;
select pg_temp.check(save_event_page('{"slug":"Spring-Gala","title":"Spring Gala","starts_at":"2030-05-01T19:00:00Z",
  "video":"dQw4w9WgXcQ","look":{"accent":"#2f80ed","background":"#101114","logo":"https://x.org/logo.png","extra":"no"}}') = 'spring-gala',
  'an approved Lumora account makes a page (link name in lower case)');
select pg_temp.check((select look from event_pages where slug = 'spring-gala') = '{"accent":"#2f80ed","background":"#101114","logo":"https://x.org/logo.png"}',
  'only the known look settings are kept');
select pg_temp.check(save_event_page('{"slug":"spring-gala","title":"Spring Gala 2030","live":true}') = 'spring-gala', 'the owner changes it');
select pg_temp.check((select title from event_pages where slug = 'spring-gala') = 'Spring Gala 2030', 'the change is saved');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"ab"}')$q$, 'The link name needs%'), 'too short a link name is refused');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"a b c"}')$q$, 'The link name needs%'), 'spaces are refused');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"-gala"}')$q$, 'The link name needs%'), 'a leading dash is refused');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"planner"}')$q$, 'That link name is taken%'), 'the website''s own names are reserved');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"gala-two","video":"<script>"}')$q$, 'The YouTube video%'), 'a bad video is refused');
select save_event_page('{"slug":"gala-two","title":"x","look":{"logo":"javascript:alert(1)"}}');
select pg_temp.check((select look from event_pages where slug = 'gala-two') = '{}', 'a logo that is not https is dropped');
select delete_event_page('gala-two');
select pg_temp.check(not exists (select 1 from event_pages where slug = 'gala-two'), 'the owner deletes a page');
select pg_temp.check((select count(*) from my_event_pages()) = 1, 'my pages lists mine');

-- Up to 20 pages each.
select count(save_event_page(jsonb_build_object('slug', 'page-' || n))) from generate_series(1, 19) n;
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"one-more"}')$q$, 'You have 20 event pages%'), 'at most 20 pages each');
select pg_temp.check(save_event_page('{"slug":"page-3","title":"still fine"}') = 'page-3', 'changing one at the limit still works');

-- Someone else can't take, change or delete it.
reset role;
select pg_temp.as_user('a');
set role authenticated;
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"spring-gala","title":"Mine now"}')$q$, 'That link name is taken%'), 'another account cannot take a link name');
select delete_event_page('spring-gala');
select pg_temp.check((select count(*) from event_pages) = 0, 'others see none of B''s rows');
select pg_temp.check(pg_temp.fails('update event_pages set title = $$x$$', '%permission denied%'), 'nobody writes the table directly');
reset role;
select pg_temp.check(exists (select 1 from event_pages where slug = 'spring-gala'), 'another account cannot delete it');

-- Only approved Lumora accounts make pages.
select pg_temp.as_user('c');
set role authenticated;
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"studio-page"}')$q$, 'Your account isn''t set up for Lumora%'), 'a Studio-only account cannot');
reset role;
select pg_temp.as_user('d');
set role authenticated;
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"waiting-page"}')$q$, 'Your account isn''t set up for Lumora%'), 'an account waiting for approval cannot');

-- Anyone sees the public details, never who made it.
reset role;
select set_config('request.jwt.claims', '', false);
set role anon;
select pg_temp.check(event_page('SPRING-GALA') ->> 'title' = 'Spring Gala 2030' and (event_page('spring-gala') ->> 'live')::boolean,
  'anyone reads a page');
select pg_temp.check(not (event_page('spring-gala') ? 'owner'), 'the page never says who made it');
select pg_temp.check(event_page('nothing-here') is null, 'an unknown page is null');
select pg_temp.check(pg_temp.fails('select * from event_pages', '%permission denied%'), 'visitors cannot read the table');
select pg_temp.check(pg_temp.fails($q$select save_event_page('{"slug":"anon-page"}')$q$, '%permission denied%'), 'visitors cannot make pages');
reset role;
