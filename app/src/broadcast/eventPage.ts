// An event's own web page (lumoraproduction.com/<link name>): a countdown,
// then the live video, then a thank-you. Made here, kept in the Lumora
// database (supabase/update-11-event-pages.sql), shown by docs/404.html.

import { supabase } from '../auth/auth';

export const SITE = 'https://lumoraproduction.com';

export interface EventPage {
  slug: string;
  title: string;
  subtitle: string;
  /** ISO time it starts (null: no countdown). */
  starts_at: string | null;
  /** The YouTube video id of the live stream ('' : none yet). */
  video: string;
  /** Under the countdown before it starts (after it: “Thanks for watching.”). */
  message: string;
  look: { accent?: string; background?: string; logo?: string };
  /** The crew says it is live now (the video shows whatever the time). */
  live: boolean;
}

/** Names the website uses itself (the database refuses them too). */
const RESERVED = new Set(
  (
    'planner titler photo studio img fonts media models index privacy terms cname docs download downloads api admin login ' +
    'signin sign-in account help support lumora www app apps site event events about contact blog news manual'
  ).split(' '),
);

/** What's wrong with a link name, in plain words; null when it's fine. */
export function slugProblem(slug: string): string | null {
  if (!/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug) || slug.includes('--')) return 'Use 3 to 40 lowercase letters, numbers or dashes.';
  if (RESERVED.has(slug)) return 'That link name is taken. Try another.';
  return null;
}

/** A link name made from the event's name ("Spring Gala 2030" → "spring-gala-2030"). */
export function slugFrom(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s.length >= 3 ? s : '';
}

/** The video id in a YouTube link (watch, live, youtu.be, embed, shorts) or a bare id; null if none. */
export function youtubeId(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:live|embed|shorts)\/([^/?#]+)/)?.[1] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export const pageUrl = (slug: string) => `${SITE}/${slug}`;

/** For the event's own website: the page without Lumora's header or footer. */
export const embedCode = (slug: string) =>
  `<iframe src="${pageUrl(slug)}?embed" style="width:100%;aspect-ratio:16/9;border:0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen title="Live event"></iframe>`;

/** An ISO time as the value of a date-and-time box (this computer's time). */
export function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A date-and-time box's value as an ISO time; null when empty. */
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function blankPage(name: string): EventPage {
  return { slug: slugFrom(name), title: name, subtitle: '', starts_at: null, video: '', message: '', look: {}, live: false };
}

function plain(e: unknown): Error {
  const m = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  if (/fetch|network/i.test(m)) return new Error('Lumora can’t reach the internet right now. Try again when it’s connected.');
  return new Error(m);
}

/** The signed-in person's pages, newest first. */
export async function loadMyPages(): Promise<EventPage[]> {
  const { data, error } = await supabase().rpc('my_event_pages');
  if (error) throw plain(error);
  return (Array.isArray(data) ? data : []) as EventPage[];
}

/** Publish (or change) a page. Resolves its link name. */
export async function savePage(p: EventPage): Promise<string> {
  const { data, error } = await supabase().rpc('save_event_page', { p });
  if (error) throw plain(error);
  return String(data);
}

export async function deletePage(slug: string): Promise<void> {
  const { error } = await supabase().rpc('delete_event_page', { p_slug: slug });
  if (error) throw plain(error);
}
