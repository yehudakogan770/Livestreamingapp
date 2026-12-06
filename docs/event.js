// An event's own page: lumoraproduction.com/<link name>. GitHub Pages shows
// 404.html for any address it doesn't have, and this reads the link name from
// the address, asks the Lumora database for that event (with the publishable
// key, which is meant to be public), and shows a countdown, then the live
// video (the event's YouTube live stream, so any number of people can watch),
// then a message once it is over. Unknown names show "Page not found".

const DB = 'https://vtlrrhctnwktnaxtdopz.supabase.co';
const KEY = 'sb_publishable_SW15wnTjCrTapvBZxXA5qg_E94To1FF';
/** How often a viewer checks for changes (many viewers, a free database). */
const POLL_MS = 30_000;
/** The video stays up this long after the start time unless the crew ends it. */
const SHOW_HOURS = 6;

/** The link name in an address, or null when it can't be one. */
export function slugFrom(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 1) return null;
  const s = decodeURIComponent(parts[0]).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(s) && !s.includes('--') ? s : null;
}

/**
 * Where the event is: 'soon' (counting down), 'live' (the video), or 'over'.
 * Live when the crew says so, or from the start time for a few hours.
 */
export function phase(page, now) {
  const start = page.starts_at ? Date.parse(page.starts_at) : NaN;
  if (page.live) return 'live';
  if (Number.isNaN(start)) return page.video ? 'live' : 'soon';
  if (now < start) return 'soon';
  // Ended early: the crew turned "live" off after it started.
  if (page.ended) return 'over';
  return now < start + SHOW_HOURS * 3600_000 ? 'live' : 'over';
}

/** "Starts in 20 min", seconds in the last minutes; null with no start time. */
export function countdownText(startsAt, now) {
  const start = startsAt ? Date.parse(startsAt) : NaN;
  if (Number.isNaN(start)) return null;
  const left = Math.max(0, Math.ceil((start - now) / 1000));
  if (left === 0) return 'Starting now';
  if (left < 180) {
    const m = Math.floor(left / 60);
    const s = String(left % 60).padStart(2, '0');
    return `Starts in ${m}:${s}`;
  }
  const mins = Math.ceil(left / 60);
  if (mins < 60) return `Starts in ${mins} min`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return `Starts in ${hours} hr${rest ? ` ${rest} min` : ''}`;
  const days = Math.round(hours / 24);
  return `Starts in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The event's own colors, or the site's when none (or a broken one) is set. */
export function colors(look) {
  const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  return { accent: hex(look?.accent, '#4fb3bf'), background: hex(look?.background, '#0b0c0f') };
}

async function load(slug) {
  const r = await fetch(`${DB}/rest/v1/rpc/event_page`, {
    method: 'POST',
    headers: { apikey: KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_slug: slug }),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Change a text with a fade off and on (never a jump). */
function fadeText(el, text) {
  if (el.textContent === text && !el.hidden) return;
  if (!text) {
    el.classList.remove('is-on');
    setTimeout(() => {
      if (!el.classList.contains('is-on')) el.hidden = true;
    }, 400);
    return;
  }
  if (el.hidden || !el.textContent) {
    el.textContent = text;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('is-on'));
    return;
  }
  // Only the numbers ticking down change in place; anything else fades.
  if (/^Starts in/.test(el.textContent) && /^Starts in/.test(text)) {
    el.textContent = text;
    return;
  }
  el.classList.remove('is-on');
  setTimeout(() => {
    el.textContent = text;
    el.classList.add('is-on');
  }, 400);
}

function start() {
  const $ = (id) => document.getElementById(id);
  const embed = new URLSearchParams(location.search).has('embed');
  document.body.classList.toggle('is-embed', embed);
  const slug = slugFrom(location.pathname);
  let page = null;
  let shownVideo = '';

  const notFound = () => {
    document.title = 'Page not found · Lumora';
    $('event').hidden = true;
    $('missing').hidden = false;
    document.body.classList.add('is-ready');
  };
  if (!slug) return notFound();

  const draw = () => {
    if (!page) return;
    const now = Date.now();
    const p = phase(page, now);
    const c = colors(page.look);
    document.documentElement.style.setProperty('--event-accent', c.accent);
    document.documentElement.style.setProperty('--event-bg', c.background);
    document.title = page.title ? `${page.title} · Live` : 'Live event';
    fadeText($('title'), page.title || '');
    fadeText($('subtitle'), page.subtitle || '');
    const logo = $('logo');
    const src = page.look && typeof page.look.logo === 'string' ? page.look.logo : '';
    if (logo.getAttribute('src') !== src) {
      if (src) logo.src = src;
      else logo.removeAttribute('src');
    }
    logo.hidden = !src;
    const when = page.starts_at
      ? new Date(page.starts_at).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      : '';
    fadeText($('when'), p === 'soon' ? when : '');
    fadeText($('count'), p === 'soon' ? (countdownText(page.starts_at, now) ?? 'Starting soon') : '');
    fadeText($('message'), p === 'over' ? 'Thanks for watching.' : p === 'soon' ? page.message || '' : '');
    const box = $('video');
    const want = p === 'live' && page.video ? page.video : '';
    if (want !== shownVideo) {
      shownVideo = want;
      box.replaceChildren();
      if (want) {
        const f = document.createElement('iframe');
        f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(want)}?autoplay=1&playsinline=1&rel=0`;
        f.title = page.title || 'Live video';
        f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        f.allowFullscreen = true;
        f.referrerPolicy = 'strict-origin-when-cross-origin';
        box.append(f);
      }
    }
    box.classList.toggle('is-on', !!want);
    document.body.classList.toggle('is-live', !!want);
    box.hidden = !want;
    // Live and no video yet: say so instead of an empty box.
    fadeText($('wait'), p === 'live' && !page.video ? 'The live video starts in a moment.' : '');
    document.body.classList.add('is-ready');
  };

  const refresh = async () => {
    try {
      const next = await load(slug);
      if (!next) {
        if (!page) notFound();
        return;
      }
      const ended = page?.ended || (page?.live && !next.live && Date.parse(next.starts_at ?? '') < Date.now());
      page = { ...next, ended };
      $('event').hidden = false;
      $('missing').hidden = true;
      draw();
    } catch {
      // Offline for a moment: keep what is showing and try again later.
      if (!page) fadeText($('count'), 'Connecting…');
      document.body.classList.add('is-ready');
    }
  };

  void refresh();
  setInterval(() => void refresh(), POLL_MS);
  setInterval(draw, 1000);
}

if (typeof document !== 'undefined' && document.getElementById('event')) start();
