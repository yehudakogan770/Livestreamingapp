-- Lumora update 13: Lumora Producer's beats, synced through the account.
--
-- WHAT IT DOES
--   Beats (styles) made in Lumora Producer are kept on the account as well as
--   on the device, so a beat made on a phone shows up on the computer and the
--   other way round. Signing in is optional in Producer: without it, beats
--   stay on the device only, as before. Any account that is not blocked may
--   sync its own beats (no approval needed, like Planner teammates; with the
--   code, if the account uses two-step sign-in).
--   The Lumora team can also read everyone's beats (the owner asked that what
--   people make reaches the Lumora team's library). Producer says so where
--   people sign in, and the Privacy Policy must say so too.
--   A deleted beat is kept as a marker without its contents (deleted = true),
--   so the delete reaches the person's other devices.
--
-- HOW TO RUN IT
--   Supabase → SQL Editor → New query → paste all of this → Run.
--   It is safe to run again. It needs setup.sql and updates 1–12 to have been
--   run first (if update 6 is missing it stops at the first check and says
--   so; nothing is changed). (Already included at the end of setup.sql for
--   new projects.)
--
-- WHAT IT ADDS
--   Table:     producer_styles
--   Function:  producer_style_limit (fills in whose it is; at most 2000 beats
--              and 100 MB a person, 8 MB a beat)
--
-- WHO MAY DO WHAT (row level security)
--   - A signed-in account that is not blocked reads, adds and changes only its
--     own beats.
--   - The Lumora team (profiles.is_admin) may also read everyone's.
--   - Nobody removes rows (a delete is a change to deleted = true); nobody
--     changes whose a beat is. People not signed in can do nothing.

do $$
begin
  if to_regprocedure('public.account_ok()') is null then
    raise exception 'Run update-6-security.sql first (it adds account_ok), then run this again.';
  end if;
end
$$;

create table if not exists public.producer_styles (
  -- The style's own id (made by Producer).
  id text not null check (char_length(id) between 1 and 100),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null default '' check (char_length(name) <= 200),
  -- The whole style, as Producer keeps it ('{}' once deleted).
  data jsonb not null default '{}'::jsonb check (octet_length(data::text) <= 8000000),
  -- The style's own "updated" time (ms since 1970), set by the device that changed it.
  updated bigint not null default 0 check (updated >= 0),
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists producer_styles_recent on public.producer_styles (updated_at desc);

alter table public.producer_styles enable row level security;

drop policy if exists "people read their beats" on public.producer_styles;
create policy "people read their beats" on public.producer_styles
  for select to authenticated
  using ((user_id = auth.uid() and public.account_ok()) or public.is_admin());

drop policy if exists "people add their beats" on public.producer_styles;
create policy "people add their beats" on public.producer_styles
  for insert to authenticated
  with check (user_id = auth.uid() and public.account_ok());

drop policy if exists "people change their beats" on public.producer_styles;
create policy "people change their beats" on public.producer_styles
  for update to authenticated
  using (user_id = auth.uid() and public.account_ok())
  with check (user_id = auth.uid() and public.account_ok());

revoke all on public.producer_styles from anon, authenticated;
grant select on public.producer_styles to authenticated;
grant insert (id, name, data, updated, deleted) on public.producer_styles to authenticated;
grant update (name, data, updated, deleted) on public.producer_styles to authenticated;

-- Whose it is: always the account saving it. At most 2000 beats (not counting
-- deleted ones) and 100 MB a person.
create or replace function public.producer_style_limit() returns trigger
  language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.created_at := now();
  else
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  if new.deleted then
    new.data := '{}'::jsonb;
  end if;
  if not new.deleted and (tg_op = 'INSERT' or old.deleted)
     and (select count(*) from public.producer_styles
          where user_id = new.user_id and not deleted and id <> new.id) >= 2000 then
    raise exception 'This account already keeps 2000 beats. Delete some to sync more.';
  end if;
  if octet_length(new.data::text) > 1000
     and (select coalesce(sum(pg_column_size(data)), 0) from public.producer_styles
          where user_id = new.user_id and id <> new.id) + pg_column_size(new.data) > 100000000 then
    raise exception 'This account''s beats take more than 100 MB. Delete some to sync more.';
  end if;
  return new;
end
$$;

drop trigger if exists producer_style_limit on public.producer_styles;
create trigger producer_style_limit before insert or update on public.producer_styles
  for each row execute function public.producer_style_limit();
