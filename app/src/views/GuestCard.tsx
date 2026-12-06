import { UserRound, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EngineClient, RemoteStatus } from '../engine/client';
import type { Source } from '../engine/types/Source';
import { inviteUrl } from '../engine/guest';
import { backstageUrl, chatOf, guestLines, internetBase, markSeen } from '../engine/backstage';
import { SourceView } from '../components/SourceView';
import type { Act } from './act';
import './StingerDialog.css';
import './GuestCard.css';

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A guest's link to send, their picture, and the backstage chat with them. */
export function GuestCard({ source, act, client, onClose }: { source: Source; act: Act; client: EngineClient; onClose: () => void }) {
  const g = source.kind.type === 'guest' ? source.kind : null;
  const [copied, setCopied] = useState(false);
  const [remote, setRemote] = useState<RemoteStatus | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [turningOn, setTurningOn] = useState(false);
  const linesRef = useRef<HTMLDivElement>(null);
  useEffect(() => client.watchRemote(setRemote), [client]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const room = g?.room ?? '';
  const lines = chatOf(remote, room);
  // While this is open, the guest's lines count as seen.
  useEffect(() => {
    if (room) markSeen(room, guestLines(lines));
  }, [room, lines]);
  useLayoutEffect(() => {
    const box = linesRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lines.length]);
  if (!g) return null;
  const base = internetBase(remote);
  const link = base ? backstageUrl(base, g, source.name) : inviteUrl(g, source.name);
  // The browser demo has no remote: the plain link only.
  const canChat = remote !== null && remote.backstage !== undefined;
  const connecting = remote?.internet.on && remote.internet.phase !== 'on';
  const copy = () =>
    void navigator.clipboard
      ?.writeText(link)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => {});
  const send = () => {
    const text = draft.trim();
    if (!text) return;
    setError(null);
    client
      .backstageSend(room, text)
      .then((s) => {
        setRemote(s);
        setDraft('');
      })
      .catch((e: unknown) => setError(String((e as { message?: string })?.message ?? e)));
  };
  const turnOn = () => {
    setTurningOn(true);
    client
      .setAudienceInternet(true)
      .then(setRemote)
      .catch(() => setError('The internet link could not start. Check the internet connection and try again.'))
      .finally(() => setTurningOn(false));
  };
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Guest" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal__box stg${canChat ? ' guest--chat' : ''}`}>
        <header className="modal__head">
          <h2>
            <UserRound className="modal__icon" aria-hidden="true" />
            Guest · {source.name}
          </h2>
          <button type="button" className="icon" aria-label="Close" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="guest__body">
          <div className="stg__body guest__main">
            <div className="stg__stage" style={{ background: '#000' }}>
              <SourceView source={source} client={client} report={false} />
            </div>
            <label className="field">
              <span className="field__label">Send this link to the guest (WhatsApp, email…)</span>
              <div className="stg__row">
                <input
                  className="text"
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                  aria-label="Guest link"
                  style={{ flex: '1 1 auto', minWidth: 0 }}
                />
                <button type="button" className="btn btn--primary" onClick={copy}>
                  {copied ? 'Copied ✓' : 'Copy'}
                </button>
              </div>
            </label>
            <p className="field__note">
              The guest opens it, allows the camera and microphone, and presses Start. Their picture shows here within a few seconds, and their voice comes into
              the mixer. They should use headphones so they don't hear themselves back. Anyone with the link can join as this guest — send it only to them.
              {base && ' Their page also has a chat with you and shows when they are next and live.'}
            </p>
          </div>
          {canChat && (
            <section className="guest__chat" aria-label="Backstage chat">
              <h3 className="guest__title">Backstage chat</h3>
              {base || lines.length ? (
                <>
                  <div className="guest__lines" ref={linesRef} aria-live="polite">
                    {lines.length === 0 && <p className="guest__empty">Nothing yet. What you write shows on the guest's page.</p>}
                    {lines.map((l, i) => (
                      <p key={i} className={`guest__line${l.crew ? ' guest__line--crew' : ''}`}>
                        <small>
                          {l.crew ? 'You' : source.name} · {time(l.at)}
                        </small>
                        {l.text}
                      </p>
                    ))}
                  </div>
                  <form
                    className="guest__send"
                    onSubmit={(e) => {
                      e.preventDefault();
                      send();
                    }}
                  >
                    <input
                      className="text"
                      value={draft}
                      maxLength={500}
                      placeholder={`Write to ${source.name}`}
                      aria-label={`Message to ${source.name}`}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => e.stopPropagation()}
                    />
                    <button type="submit" className="btn" disabled={!draft.trim()}>
                      Send
                    </button>
                  </form>
                </>
              ) : (
                <div className="guest__off">
                  <p>
                    A backstage page lets the guest chat with you and see when they are next and live. It uses the audience page's internet link, so it works
                    from anywhere.
                  </p>
                  <button type="button" className="btn" onClick={turnOn} disabled={turningOn || !!connecting}>
                    {turningOn || connecting ? 'Connecting…' : 'Turn on the backstage page'}
                  </button>
                  <p className="guest__hint">Then copy the link again: it changes to the backstage page.</p>
                </div>
              )}
              {error && (
                <p className="guest__error" role="alert">
                  {error}
                </p>
              )}
            </section>
          )}
        </div>
        <footer className="modal__foot">
          <button type="button" className="btn" onClick={() => act({ type: 'reloadGuest', id: source.id })} title="If the picture froze or the guest rejoined">
            ↻ Reconnect
          </button>
          <span className="remote__spacer" />
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
