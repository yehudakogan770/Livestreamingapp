import { Globe, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { EngineClient } from '../engine/client';
import type { Show } from '../engine/types/Show';
import {
  blankPage,
  deletePage,
  embedCode,
  type EventPage,
  fromLocalInput,
  loadMyPages,
  pageUrl,
  savePage,
  slugProblem,
  toLocalInput,
  youtubeId,
} from '../broadcast/eventPage';
import './EventPageDialog.css';

type Load = { s: 'loading' } | { s: 'ready'; pages: EventPage[] } | { s: 'failed'; message: string };

/**
 * The event's own web page on lumoraproduction.com: a countdown, then the
 * live video (from YouTube, so any number of people can watch), then a
 * thank-you, with the event's name, logo and color.
 */
export function EventPageDialog({
  show,
  client,
  signedIn,
  onClose,
}: {
  show: Show;
  client: EngineClient;
  /** Signed in with a Lumora account (pages are kept with the account). */
  signedIn: boolean;
  onClose: () => void;
}) {
  const [load, setLoad] = useState<Load>({ s: 'loading' });
  const [page, setPage] = useState<EventPage>(() => ({ ...blankPage(show.event.name), look: { accent: show.event.brand.accent } }));
  // The page as last saved (null: not published yet).
  const [saved, setSaved] = useState<string | null>(null);
  const [videoText, setVideoText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'link' | 'embed' | null>(null);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    loadMyPages().then(
      (pages) => {
        if (!alive) return;
        setLoad({ s: 'ready', pages });
        // Pick up this event's page if there is one (same name), else start a new one.
        const mine = pages.find((p) => p.title === show.event.name) ?? null;
        if (mine) {
          setPage(mine);
          setSaved(mine.slug);
          setVideoText(mine.video);
        }
      },
      (e: unknown) => alive && setLoad({ s: 'failed', message: e instanceof Error ? e.message : String(e) }),
    );
    return () => {
      alive = false;
    };
  }, [signedIn, show.event.name]);

  // No video chosen yet: the YouTube broadcast set up in Recording and streaming.
  useEffect(() => {
    let alive = true;
    client.captureSettings().then(
      (c) => {
        const yt = c.destinations.map((d) => d.account).find((a) => a?.provider === 'youtube' && a.broadcastId);
        if (alive && yt && yt.provider === 'youtube') setVideoText((v) => v || yt.broadcastId);
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [client]);

  const set = (p: Partial<EventPage>) => setPage((x) => ({ ...x, ...p }));
  const slugIssue = page.slug ? slugProblem(page.slug) : 'Choose a link name.';
  const video = youtubeId(videoText);
  const videoIssue = videoText.trim() && !video ? 'Paste a YouTube link or video id.' : null;

  const publish = (patch: Partial<EventPage> = {}) => {
    const next = { ...page, ...patch, video: video ?? '' };
    setBusy(true);
    setError(null);
    savePage(next).then(
      (slug) => {
        setPage({ ...next, slug });
        setSaved(slug);
        setBusy(false);
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const remove = () => {
    if (!saved) return;
    setBusy(true);
    setError(null);
    deletePage(saved).then(
      () => {
        setSaved(null);
        setBusy(false);
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
      },
    );
  };
  const copy = (what: 'link' | 'embed') => {
    if (!saved) return;
    void navigator.clipboard?.writeText(what === 'link' ? pageUrl(saved) : embedCode(saved)).then(
      () => setCopied(what),
      () => {},
    );
  };

  let body;
  if (!signedIn) {
    body = <p className="field__note">Sign in to Lumora to make an event page. Pages are kept with your account.</p>;
  } else if (load.s === 'loading') {
    body = <p className="field__note">Loading your event pages…</p>;
  } else if (load.s === 'failed') {
    body = <p className="field__note field__note--warn">{load.message}</p>;
  } else {
    body = (
      <div className="evp__grid">
        <label className="field evp__wide">
          <span className="field__label">Link</span>
          <span className="evp__link">
            <span className="evp__site">lumoraproduction.com/</span>
            <input
              value={page.slug}
              onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/\s+/g, '-') })}
              aria-label="Link name"
              maxLength={40}
              disabled={!!saved}
              spellCheck={false}
            />
          </span>
          {saved ? (
            <span className="field__note">The link stays the same. Delete the page to choose another.</span>
          ) : (
            slugIssue && <span className="field__note">{slugIssue}</span>
          )}
        </label>
        <label className="field">
          <span className="field__label">Title</span>
          <input value={page.title} onChange={(e) => set({ title: e.target.value })} maxLength={120} />
        </label>
        <label className="field">
          <span className="field__label">Second line</span>
          <input value={page.subtitle} onChange={(e) => set({ subtitle: e.target.value })} maxLength={200} placeholder="Where, or who" />
        </label>
        <label className="field">
          <span className="field__label">Starts</span>
          <input type="datetime-local" value={toLocalInput(page.starts_at)} onChange={(e) => set({ starts_at: fromLocalInput(e.target.value) })} />
          <span className="field__note">Before then the page counts down.</span>
        </label>
        <label className="field">
          <span className="field__label">YouTube live video</span>
          <input value={videoText} onChange={(e) => setVideoText(e.target.value)} placeholder="Link or video id" spellCheck={false} />
          <span className={`field__note${videoIssue ? ' field__note--warn' : ''}`}>
            {videoIssue ?? 'Viewers watch it on the page. YouTube carries any number of them.'}
          </span>
        </label>
        <label className="field evp__wide">
          <span className="field__label">Message before it starts</span>
          <textarea
            value={page.message}
            onChange={(e) => set({ message: e.target.value })}
            maxLength={600}
            rows={2}
            placeholder="Under the countdown, e.g. when doors open"
          />
        </label>
        <div className="evp__row evp__wide">
          <label className="evp__color">
            <input
              type="color"
              value={page.look.accent ?? '#4fb3bf'}
              onChange={(e) => set({ look: { ...page.look, accent: e.target.value } })}
              aria-label="Countdown color"
            />
            Countdown color
          </label>
          <label className="evp__color">
            <input
              type="color"
              value={page.look.background ?? '#0b0c0f'}
              onChange={(e) => set({ look: { ...page.look, background: e.target.value } })}
              aria-label="Background"
            />
            Background
          </label>
          <label className="field evp__logo">
            <span className="field__label">Logo (web address, optional)</span>
            <input
              value={page.look.logo ?? ''}
              onChange={(e) => set({ look: { ...page.look, logo: e.target.value.trim() || undefined } })}
              placeholder="https://…"
              spellCheck={false}
            />
          </label>
        </div>
        {saved && (
          <div className="evp__share evp__wide">
            <span className="field__label">Share</span>
            <span className="evp__shareRow">
              <a href={pageUrl(saved)} target="_blank" rel="noreferrer">
                {pageUrl(saved)}
              </a>
              <button type="button" className="btn" onClick={() => copy('link')}>
                {copied === 'link' ? 'Copied' : 'Copy link'}
              </button>
              <button type="button" className="btn" onClick={() => copy('embed')}>
                {copied === 'embed' ? 'Copied' : 'Copy code for your website'}
              </button>
            </span>
            <label className="check">
              <input type="checkbox" checked={page.live} onChange={(e) => publish({ live: e.target.checked })} disabled={busy} /> Live now (shows the video
              whatever the time; off ends it)
            </label>
          </div>
        )}
        {error && <p className="field__note field__note--warn evp__wide">{error}</p>}
      </div>
    );
  }

  const ready = signedIn && load.s === 'ready';
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Event web page" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal__box evp">
        <header className="modal__head">
          <h2>
            <Globe className="modal__icon" aria-hidden="true" />
            Event web page
          </h2>
          <button type="button" className="icon" aria-label="Close" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <p className="outputs__intro">A page for your viewers with a countdown, then the live video, then a thank-you. Powered by Lumora.</p>
        <div className="evp__body">{body}</div>
        <footer className="modal__foot">
          {ready && saved && (
            <button type="button" className="linkbtn" onClick={remove} disabled={busy}>
              Delete page
            </button>
          )}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          {ready && (
            <button type="button" className="btn btn--primary" onClick={() => publish()} disabled={busy || !!slugIssue || !!videoIssue}>
              {busy ? 'Saving…' : saved ? 'Save changes' : 'Publish'}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
