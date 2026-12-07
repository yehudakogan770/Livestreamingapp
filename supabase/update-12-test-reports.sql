-- Lumora update 12: test event reports for the Lumora team.
--
-- WHAT IT DOES
--   When someone on the Lumora team (the owner's account) runs Lumora's test
--   event, its report is also kept here, so the people building Lumora can
--   read it straight away: the report itself (what passed, what didn't, the
--   numbers), the app's own log while it ran, and the "cut short" report when
--   a test stopped partway. Nobody else's tests are ever sent: the app only
--   sends from a Lumora team account, and this table refuses anyone else.
--   Never a recording, a picture or the show itself.
--
-- HOW TO RUN IT
--   Supabase → SQL Editor → New query → paste all of this → Run.
--   It is safe to run again. It needs setup.sql to have been run first.
--
-- WHAT IT ADDS
--   Table:     test_reports
--   Function:  test_report_limit (fills in who sent it; at most 40 a day)
--
-- WHO MAY DO WHAT (row level security)
--   - Only the Lumora team (profiles.is_admin) may add, read or delete them.
--   - Nobody can change a report. People not signed in can do nothing.

create table if not exists public.test_reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users on delete set null,
  -- The report's name, e.g. "Lumora test report 2026-12-07 00.08 (cut short)".
  name text not null check (length(name) between 1 and 200),
  version text not null default '' check (length(version) <= 40),
  -- finished: the test ran to its end (or was stopped); cut_short: Lumora stopped partway.
  kind text not null check (kind in ('finished', 'cut_short')),
  markdown text not null default '' check (length(markdown) <= 600000),
  json text not null default '' check (length(json) <= 4000000),
  log text not null default '' check (length(log) <= 300000)
);

create index if not exists test_reports_created on public.test_reports (created_at desc);

alter table public.test_reports enable row level security;

drop policy if exists "team sends test reports" on public.test_reports;
create policy "team sends test reports" on public.test_reports
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_admin());

drop policy if exists "team reads test reports" on public.test_reports;
create policy "team reads test reports" on public.test_reports
  for select to authenticated
  using (public.is_admin());

drop policy if exists "team deletes test reports" on public.test_reports;
create policy "team deletes test reports" on public.test_reports
  for delete to authenticated
  using (public.is_admin());

revoke all on public.test_reports from anon, authenticated;
grant insert (name, version, kind, markdown, json, log) on public.test_reports to authenticated;
grant select, delete on public.test_reports to authenticated;

-- Who sent it is always the account sending; at most 40 a day (a test takes
-- minutes to hours, so far fewer are ever sent).
create or replace function public.test_report_limit() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  new.user_id := auth.uid();
  if (select count(*) from public.test_reports
      where user_id = auth.uid() and created_at > now() - interval '1 day') >= 40 then
    raise exception 'Too many test reports from this account today.';
  end if;
  return new;
end
$$;

drop trigger if exists test_report_limit on public.test_reports;
create trigger test_report_limit before insert on public.test_reports
  for each row execute function public.test_report_limit();
