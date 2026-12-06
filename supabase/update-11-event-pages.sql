-- Lumora update 11: event web pages (lumoraproduction.com/your-event).
--
-- HOW TO RUN IT
--   Run once: Supabase → SQL Editor → New query → paste all of this → Run.
--   It is safe to run again (it only adds what is not there yet, and replaces
--   its own functions and rules with the same ones).
--   It needs setup.sql and update 5 to have been run first (if one is missing
--   it stops at the first check and says so; nothing is changed).
--   (Already included at the end of setup.sql for new projects.)
--
-- WHAT IT DOES
--   Each event can have its own page on the Lumora website, at
--   lumoraproduction.com/<link name>: the event's name, logo and colors, a
--   countdown until it starts, then the live video (the event's YouTube live
--   stream, so any number of viewers can watch), and a message once it is
--   over. "Powered by Lumora" at the bottom. The page can also be put on the
--   event's own website.
--   Pages are made and changed in Lumora (Event → Event web page…).
--
-- WHAT IT ADDS
--   Table:     event_pages
--   Functions: event_page (anyone: one page's public details), save_event_page,
--              delete_event_page, my_event_pages
--
-- WHO MAY DO WHAT (row level security)
--   Anyone, signed in or not, sees a page's public details through
--   event_page() (never who made it). Only approved Lumora accounts make
--   pages (up to 20 each), and only the person who made a page changes or
--   deletes it. Link names are first come, first served.

do $$
begin
  if to_regprocedure('public.can_use_lumora()') is null then
    raise exception 'Run update-5-planner.sql first (it adds Lumora access checks), then run this again.';
  end if;
end
$$;

create table if not exists public.event_pages (
  slug text primary key,
  owner uuid not null references auth.users on delete cascade default auth.uid(),
  title text not null default '',
  subtitle text not null default '',
  starts_at timestamptz,
  video text not null default '',
  message text not null default '',
  look jsonb not null default '{}',
  live boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint event_pages_slug check (slug ~ '^[a-z0-9]([a-z0-9-]{1,38})[a-z0-9]$' and slug !~ '--'),
  constraint event_pages_video check (video = '' or video ~ '^[A-Za-z0-9_-]{11}$'),
  constraint event_pages_sizes check (length(title) <= 120 and length(subtitle) <= 200 and length(message) <= 600),
  constraint event_pages_look check (jsonb_typeof(look) = 'object' and length(look::text) <= 1000)
);
create index if not exists event_pages_owner on public.event_pages (owner);

alter table public.event_pages enable row level security;
-- Everything goes through the functions below; people read only their own rows.
revoke all on public.event_pages from anon, authenticated;
grant select on public.event_pages to authenticated;
drop policy if exists "own pages" on public.event_pages;
create policy "own pages" on public.event_pages for select using (owner = auth.uid());

-- Names the website already uses (and a few that would confuse people).
create or replace function public.event_slug_reserved(p_slug text) returns boolean
  language sql immutable set search_path = public
as $$
  select p_slug in ('planner', 'titler', 'photo', 'studio', 'img', 'fonts', 'media', 'models', 'index', 'privacy',
    'terms', 'cname', 'docs', 'download', 'downloads', 'api', 'admin', 'login', 'signin', 'sign-in', 'account', 'help',
    'support', 'lumora', 'www', 'app', 'apps', 'site', 'event', 'events', 'about', 'contact', 'blog', 'news', 'manual')
$$;

-- One page's public details (for the website, signed in or not); null if none.
create or replace function public.event_page(p_slug text) returns jsonb
  language sql security definer stable set search_path = public
as $$
  select jsonb_build_object('slug', slug, 'title', title, 'subtitle', subtitle, 'starts_at', starts_at,
    'video', video, 'message', message, 'look', look, 'live', live, 'updated_at', updated_at)
  from public.event_pages where slug = lower(p_slug)
$$;
revoke execute on function public.event_page(text) from public;
grant execute on function public.event_page(text) to anon, authenticated;

-- Make or change a page. p: {slug, title, subtitle, starts_at, video, message,
-- look: {accent, background, logo}, live}. Returns the slug.
create or replace function public.save_event_page(p jsonb) returns text
  language plpgsql security definer set search_path = public
as $$
declare
  s text := lower(trim(coalesce(p ->> 'slug', '')));
  holder uuid;
  l jsonb := coalesce(p -> 'look', '{}');
  clean jsonb := '{}';
begin
  if not public.can_use_lumora() then
    raise exception 'Your account isn''t set up for Lumora. Contact the Lumora team for help.';
  end if;
  if s !~ '^[a-z0-9]([a-z0-9-]{1,38})[a-z0-9]$' or s ~ '--' then
    raise exception 'The link name needs 3 to 40 letters, numbers or dashes.';
  end if;
  if public.event_slug_reserved(s) then
    raise exception 'That link name is taken. Try another.';
  end if;
  select owner into holder from public.event_pages where slug = s;
  if holder is not null and holder <> auth.uid() then
    raise exception 'That link name is taken. Try another.';
  end if;
  if holder is null and (select count(*) from public.event_pages where owner = auth.uid()) >= 20 then
    raise exception 'You have 20 event pages already. Delete one you no longer need first.';
  end if;
  if coalesce(p ->> 'video', '') !~ '^([A-Za-z0-9_-]{11})?$' then
    raise exception 'The YouTube video isn''t valid.';
  end if;
  -- Only the known look settings, each checked.
  if coalesce(l ->> 'accent', '') ~ '^#[0-9a-fA-F]{6}$' then clean := clean || jsonb_build_object('accent', l ->> 'accent'); end if;
  if coalesce(l ->> 'background', '') ~ '^#[0-9a-fA-F]{6}$' then clean := clean || jsonb_build_object('background', l ->> 'background'); end if;
  if coalesce(l ->> 'logo', '') ~ '^https://[^\s"''<>]{4,}$' and length(l ->> 'logo') <= 400 then clean := clean || jsonb_build_object('logo', l ->> 'logo'); end if;
  insert into public.event_pages as e (slug, owner, title, subtitle, starts_at, video, message, look, live, updated_at)
  values (s, auth.uid(), left(coalesce(p ->> 'title', ''), 120), left(coalesce(p ->> 'subtitle', ''), 200),
    nullif(p ->> 'starts_at', '')::timestamptz, coalesce(p ->> 'video', ''), left(coalesce(p ->> 'message', ''), 600),
    clean, coalesce((p ->> 'live')::boolean, false), now())
  on conflict (slug) do update set title = excluded.title, subtitle = excluded.subtitle, starts_at = excluded.starts_at,
    video = excluded.video, message = excluded.message, look = excluded.look, live = excluded.live, updated_at = now()
  where e.owner = auth.uid();
  return s;
end
$$;
revoke execute on function public.save_event_page(jsonb) from public, anon;
grant execute on function public.save_event_page(jsonb) to authenticated;

create or replace function public.delete_event_page(p_slug text) returns void
  language sql security definer set search_path = public
as $$
  delete from public.event_pages where slug = lower(p_slug) and owner = auth.uid()
$$;
revoke execute on function public.delete_event_page(text) from public, anon;
grant execute on function public.delete_event_page(text) to authenticated;

-- Your pages, newest first.
create or replace function public.my_event_pages() returns setof jsonb
  language sql security definer stable set search_path = public
as $$
  select public.event_page(slug) from public.event_pages where owner = auth.uid() order by updated_at desc
$$;
revoke execute on function public.my_event_pages() from public, anon;
grant execute on function public.my_event_pages() to authenticated;
