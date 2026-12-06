import { Radio, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CaptureSettings, CaptureStatus, Destination, EncoderChoice, EngineClient, Quality } from '../engine/client';
import { useBroadcast } from './BroadcastContext';
import { AccountDestination, useAccountsInfo } from './AccountDestination';
import { accountDestination, useAccountSessions, type Provider } from './accounts';
import { QUALITIES, recordingType } from './recorder';
import './broadcast.css';

/** Streaming services with their server address filled in. */
export const SERVICES: { name: string; url: string; keyHelp: string; vertical?: boolean }[] = [
  {
    name: 'YouTube',
    url: 'rtmp://a.rtmp.youtube.com/live2',
    keyHelp: 'YouTube Studio → Go live → Stream → Stream key',
  },
  {
    name: 'Facebook',
    url: 'rtmps://live-api-s.facebook.com:443/rtmp',
    keyHelp: 'Facebook → Live video → Streaming software → Stream key',
  },
  {
    name: 'Twitch',
    url: 'rtmp://live.twitch.tv/app',
    keyHelp: 'Twitch → Creator Dashboard → Settings → Stream → Primary Stream key',
  },
  {
    name: 'Kick',
    url: '',
    keyHelp: 'Kick → Creator Dashboard → Settings → Stream URL & Key (copy both)',
  },
  {
    name: 'LinkedIn',
    url: '',
    keyHelp: 'LinkedIn → Go live → Streaming software (RTMP) → Stream URL and Stream key',
  },
  {
    name: 'X',
    url: '',
    keyHelp: 'X Media Studio → Producer → Sources → RTMP URL and Stream key',
  },
  {
    name: 'Vimeo',
    url: 'rtmps://rtmp-global.cloud.vimeo.com:443/live',
    keyHelp: 'Vimeo → Live event → Connect with RTMP → Stream key',
  },
  {
    name: 'YouTube Shorts',
    url: 'rtmp://a.rtmp.youtube.com/live2',
    keyHelp: 'YouTube Studio → Go live → Stream → Stream key (a second stream, for the vertical version)',
    vertical: true,
  },
  {
    name: 'TikTok',
    url: '',
    keyHelp: 'TikTok LIVE Studio or TikTok Live → Streaming software → Server URL and Stream key',
    vertical: true,
  },
  {
    name: 'Instagram',
    url: '',
    keyHelp: 'Instagram → Live → Streaming software → Stream URL and Stream key',
    vertical: true,
  },
  {
    name: 'SRT',
    url: '',
    keyHelp: 'The stream ID, if the receiver asks for one (or put streamid= in the address)',
  },
  {
    name: 'Other (RTMP or RTMPS)',
    url: '',
    keyHelp: 'The server address and stream key from your streaming service',
  },
];

/** Where each service's backup server is, when it has one. */
export const BACKUP_SERVERS: Record<string, string> = {
  YouTube: 'rtmp://b.rtmp.youtube.com/live2?backup=1',
  'YouTube Shorts': 'rtmp://b.rtmp.youtube.com/live2?backup=1',
};

/** What is wrong with a stream address, or null when it looks usable. */
export function addressProblem(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(u)?.[1]?.toLowerCase();
  if (!scheme) return 'Start the address with rtmp://, rtmps:// or srt://';
  if (!['rtmp', 'rtmps', 'srt'].includes(scheme)) return `Lumora streams over RTMP, RTMPS and SRT, not ${scheme}://`;
  if (scheme === 'srt' && !/:\d+/.test(u.slice(6))) return 'An SRT address needs a port, like srt://192.168.1.50:9000';
  return null;
}

/** The pictures one destination can have of its own: never bigger or smoother than the picture, never vertical, not the stream's own (mirrors cleaned() in src-tauri/src/capture.rs). */
export function destinationQualities(s: Pick<CaptureSettings, 'quality' | 'streamQuality'>): Quality[] {
  const picture = QUALITIES[s.quality];
  const stream = s.streamQuality ?? s.quality;
  if (s.quality === 'vertical') return [];
  return (Object.keys(QUALITIES) as Quality[]).filter(
    (q) => q !== 'vertical' && q !== stream && QUALITIES[q].height <= picture.height && QUALITIES[q].fps <= picture.fps,
  );
}

const BITRATES = [
  { kbps: 3000, name: '3 Mbps — slow internet' },
  { kbps: 4500, name: '4.5 Mbps' },
  { kbps: 6000, name: '6 Mbps — recommended for 1080p' },
  { kbps: 9000, name: '9 Mbps — 1080p60' },
  { kbps: 12000, name: '12 Mbps — 1440p' },
  { kbps: 18000, name: '18 Mbps — 1440p60' },
  { kbps: 25000, name: '25 Mbps — 4K' },
  { kbps: 40000, name: '40 Mbps — 4K, best (recording or very fast internet)' },
];

/** The encoders the operator can choose, and the FFmpeg names that mean each one works here. */
export const ENCODERS: { id: EncoderChoice; name: string; needs: string | null }[] = [
  { id: 'auto', name: 'Automatic — the graphics card if it can, else the processor', needs: null },
  { id: 'nvidia', name: 'NVIDIA (NVENC)', needs: 'h264_nvenc' },
  { id: 'intel', name: 'Intel (Quick Sync)', needs: 'h264_qsv' },
  { id: 'amd', name: 'AMD (AMF)', needs: 'h264_amf' },
  { id: 'software', name: 'Software (the processor, x264)', needs: null },
];

/** What the start-up check found, in words. */
export function encodersFound(status: Pick<CaptureStatus, 'hwEncoders' | 'hwChecked' | 'hwFailed'>): string {
  if (!status.hwChecked) return 'Checking this computer’s graphics card…';
  const found = ENCODERS.filter((e) => e.needs && status.hwEncoders?.includes(e.needs)).map((e) => e.name);
  const failed = (status.hwFailed ?? []).map((f) => ({ nvenc: 'NVIDIA', qsv: 'Intel', amf: 'AMD', software: 'Software' })[f]);
  const text = found.length ? `Found here: ${found.join(', ')}.` : 'No graphics-card encoder works here, so the processor does the encoding.';
  return failed.length ? `${text} Stopped working this time (not used until Lumora restarts): ${failed.join(', ')}.` : text;
}

const AUDIO = [
  { kbps: 128, name: '128 kbps' },
  { kbps: 160, name: '160 kbps — recommended' },
  { kbps: 192, name: '192 kbps' },
  { kbps: 256, name: '256 kbps — music' },
  { kbps: 320, name: '320 kbps — best' },
];

/** Recording folder and quality, and where the stream goes. Changes apply on Done. */
export function BroadcastDialog({ client, onClose }: { client: EngineClient; onClose: () => void }) {
  const b = useBroadcast();
  const [draft, setDraft] = useState<CaptureSettings | null>(b ? structuredClone(b.settings) : null);
  const [folder, setFolder] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The cameras and microphones that can be recorded on their own.
  const [inputs, setInputs] = useState<{ id: string; name: string; kind: 'camera' | 'microphone' }[]>([]);
  // Connected YouTube and Facebook accounts, and how their broadcasts are doing.
  const [accountsInfo, setAccountsInfo] = useAccountsInfo();
  const sessions = useAccountSessions(!!b?.status.streaming);
  useEffect(() => {
    void client.captureFolder().then(setFolder, () => {});
    void client.getShow().then(
      ({ show }) =>
        setInputs(
          show.sources.flatMap((x) => (x.kind.type === 'camera' || x.kind.type === 'microphone' ? [{ id: x.id, name: x.name, kind: x.kind.type }] : [])),
        ),
      () => {},
    );
  }, [client]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  if (!b || !draft) return null;

  const set = (patch: Partial<CaptureSettings>) => setDraft({ ...draft, ...patch });
  const setDest = (id: string, patch: Partial<Destination>) =>
    set({
      destinations: draft.destinations.map((d) => (d.id === id ? { ...d, ...patch } : d)),
    });
  const add = () => {
    const id = `dest-${Date.now().toString(36)}`;
    const used = new Set(draft.destinations.map((d) => d.name));
    const service = SERVICES.find((s) => !used.has(s.name)) ?? SERVICES[SERVICES.length - 1]!;
    set({
      destinations: [...draft.destinations, { id, name: service.name, url: service.url, key: '', enabled: true, vertical: !!service.vertical }],
    });
  };
  const addAccount = (provider: Provider) => set({ destinations: [...draft.destinations, accountDestination(provider, '')] });
  const choose = () =>
    void client.pickFolder().then(
      (f) => {
        if (!f) return;
        set({ folder: f });
        setFolder(f);
      },
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  const chooseCopy = () =>
    void client.pickFolder().then(
      (f) => f && set({ copyFolder: f }),
      (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  // A connected destination's address and key are Lumora's (filled in at GO LIVE): the latest are kept.
  const latest = (d: Destination): Destination => {
    const now = d.account ? b.settings.destinations.find((x) => x.id === d.id) : undefined;
    return now ? { ...d, url: now.url, key: now.key, backupUrl: now.backupUrl } : d;
  };
  const done = () => void b.saveSettings({ ...draft, destinations: draft.destinations.map(latest) }).then(onClose, (e: unknown) => setProblem(String(e)));
  const canRecord = recordingType() !== null;
  const running = !!(b.status.recording || b.status.streaming);

  return (
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-label="Recording and streaming"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal__box bcd">
        <header className="modal__head">
          <h2>
            <Radio className="modal__icon" aria-hidden="true" />
            Recording and streaming
          </h2>
          <button type="button" className="icon" aria-label="Close without saving" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div className="bcd__body">
          <p className="bcd__intro">
            REC and GO LIVE (on the bottom bar) record and stream the <strong>Live Screen</strong> with the <strong>Stream</strong> sound mix — exactly what the
            audience sees, even if the Live Screen isn’t shown on any display.
          </p>
          {!canRecord && <p className="field__note field__note--warn">This web view can’t record video. Recording and streaming work in the Windows app.</p>}

          <section className="bcd__section">
            <h3>Recording</h3>
            <label className="field">
              <span className="field__label">Save recordings in</span>
              <span className="bcd__row">
                <input className="text bcd__grow" value={draft.folder ?? folder} readOnly aria-label="Recordings folder" />
                <button type="button" className="btn" onClick={choose}>
                  Choose…
                </button>
              </span>
              <span className="field__note">
                Recordings are saved as they go, so nothing is lost if the computer stops.
                {b.status.ffmpeg
                  ? ' They become .mp4 files when the recording stops.'
                  : ' (Install FFmpeg to get .mp4 files; without it they are .mkv/.webm, which play in VLC and upload to YouTube.)'}
              </span>
            </label>
            <label className="field">
              <span className="field__label">Sound in recordings</span>
              <select
                value={draft.recordMix}
                onChange={(e) =>
                  set({
                    recordMix: e.target.value as CaptureSettings['recordMix'],
                  })
                }
              >
                <option value="stream">The Stream mix (same as the stream)</option>
                <option value="recording">The Recording mix (mix B in the mixer)</option>
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={draft.iso ?? true} onChange={(e) => set({ iso: e.target.checked })} /> Also record each camera and microphone to
              its own file (to edit the whole event afterwards in Lumora Studio)
            </label>
            {(draft.iso ?? true) && inputs.length > 0 && (
              <div className="bcd__isos">
                {inputs.map((x) => {
                  const skip = draft.isoSkip ?? [];
                  return (
                    <label key={x.id} className="check">
                      <input
                        type="checkbox"
                        checked={!skip.includes(x.id)}
                        onChange={(e) => set({ isoSkip: e.target.checked ? skip.filter((id) => id !== x.id) : [...skip, x.id] })}
                      />{' '}
                      {x.name} {x.kind === 'microphone' ? '(sound)' : ''}
                    </label>
                  );
                })}
                <label className="field">
                  <span className="field__label">Bitrate of each camera’s own file</span>
                  <select value={draft.isoKbps ?? 8000} onChange={(e) => set({ isoKbps: Number(e.target.value) })}>
                    {[4000, 8000, 12000, 20000].map((k) => (
                      <option key={k} value={k}>
                        {k / 1000} Mbps{k === 8000 ? ' — recommended for 1080p cameras' : k === 20000 ? ' — 4K cameras' : ''}
                      </option>
                    ))}
                  </select>
                  <span className="field__note">
                    Each file starts on the same clock as the main recording, so Lumora Studio lines them up by itself. The cameras are encoded by the app’s own
                    encoder (the graphics card where it can).
                  </span>
                </label>
              </div>
            )}
            <label className="check">
              <input type="checkbox" checked={draft.chapters ?? true} onChange={(e) => set({ chapters: e.target.checked })} /> Save a chapter list with each
              recording (what was on air when — paste it into the YouTube description)
            </label>
            <label className="field">
              <span className="field__label">Also keep a copy in</span>
              <span className="bcd__row">
                <input className="text bcd__grow" value={draft.copyFolder ?? ''} placeholder="No copy" readOnly aria-label="Copy folder" />
                <button type="button" className="btn" onClick={chooseCopy}>
                  Choose…
                </button>
                {draft.copyFolder && (
                  <button type="button" className="btn" onClick={() => set({ copyFolder: null })}>
                    No copy
                  </button>
                )}
              </span>
              <span className="field__note">
                Each recording is copied there when it ends (the recording itself stays where it is). Choose a OneDrive, Dropbox or Google Drive folder and the
                copy goes to the cloud by itself; a USB drive works too.
              </span>
            </label>
            {b.status.lastRecording && !b.status.lastRecording.startsWith('blob:') && (
              <p className="field__note">
                Last recording: <span className="bcd__path">{b.status.lastRecording}</span>
                {b.status.copy?.from === b.status.lastRecording && (
                  <>
                    <br />
                    {b.status.copy.state === 'copying' ? (
                      'Copying…'
                    ) : b.status.copy.state === 'done' ? (
                      <>
                        Copied to <span className="bcd__path">{b.status.copy.detail}</span>
                      </>
                    ) : (
                      <span className="field__note--warn">Not copied: {b.status.copy.detail}</span>
                    )}
                  </>
                )}
              </p>
            )}
          </section>

          <section className="bcd__section">
            <h3>Quality</h3>
            <div className="bcd__row">
              <label className="field bcd__grow">
                <span className="field__label">Picture</span>
                <select
                  value={draft.quality}
                  onChange={(e) => {
                    // Each size comes with the bitrate that suits it (change it after if needed).
                    const quality = e.target.value as Quality;
                    set({ quality, videoKbps: QUALITIES[quality].kbps });
                  }}
                >
                  {(Object.keys(QUALITIES) as Quality[]).map((q) => (
                    <option key={q} value={q}>
                      {QUALITIES[q].name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field bcd__grow">
                <span className="field__label">Video bitrate</span>
                <select value={draft.videoKbps} onChange={(e) => set({ videoKbps: Number(e.target.value) })}>
                  {BITRATES.map((r) => (
                    <option key={r.kbps} value={r.kbps}>
                      {r.name}
                    </option>
                  ))}
                  {!BITRATES.some((r) => r.kbps === draft.videoKbps) && <option value={draft.videoKbps}>{draft.videoKbps / 1000} Mbps</option>}
                </select>
              </label>
              <label className="field bcd__grow">
                <span className="field__label">Sound bitrate</span>
                <select value={draft.audioKbps ?? 160} onChange={(e) => set({ audioKbps: Number(e.target.value) })}>
                  {AUDIO.map((r) => (
                    <option key={r.kbps} value={r.kbps}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="bcd__row">
              <label className="field bcd__grow">
                <span className="field__label">Stream picture</span>
                <select
                  value={draft.streamQuality ?? ''}
                  onChange={(e) => set({ streamQuality: (e.target.value || null) as Quality | null })}
                  disabled={draft.quality === 'vertical'}
                >
                  <option value="">Same as the recording</option>
                  {(Object.keys(QUALITIES) as Quality[])
                    .filter((q) => q !== 'vertical' && q !== draft.quality && QUALITIES[q].height <= QUALITIES[draft.quality].height)
                    .map((q) => (
                      <option key={q} value={q}>
                        {QUALITIES[q].name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field bcd__grow">
                <span className="field__label">Stream bitrate</span>
                <select value={draft.streamKbps ?? ''} onChange={(e) => set({ streamKbps: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">Same as the recording</option>
                  {BITRATES.map((r) => (
                    <option key={r.kbps} value={r.kbps}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <span className="field__note">
              For example, record in 4K and stream at 1080p: the picture is drawn once and FFmpeg makes the smaller stream from it.
            </span>
            {running && <p className="field__note">Quality changes apply the next time recording or streaming starts.</p>}
          </section>

          <section className="bcd__section">
            <h3>Encoder</h3>
            <div className="bcd__row">
              <label className="field bcd__grow">
                <span className="field__label">Encoder</span>
                <select value={draft.encoder ?? 'auto'} onChange={(e) => set({ encoder: e.target.value as EncoderChoice })}>
                  {ENCODERS.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field bcd__grow">
                <span className="field__label">Speed or quality</span>
                <select value={draft.preset ?? 'balanced'} onChange={(e) => set({ preset: e.target.value as CaptureSettings['preset'] })}>
                  <option value="speed">Speed (lightest on the computer)</option>
                  <option value="balanced">Balanced — recommended</option>
                  <option value="quality">Quality (heavier)</option>
                </select>
              </label>
            </div>
            <span className="field__note">{encodersFound(b.status)}</span>
            <label className="check">
              <input type="checkbox" checked={draft.recordEncode ?? false} onChange={(e) => set({ recordEncode: e.target.checked })} /> Encode recordings with
              this encoder at constant quality (off: the app’s own encode is saved as it is — the safest choice)
            </label>
            {draft.recordEncode && (
              <label className="field">
                <span className="field__label">Recording format</span>
                <select value={draft.recordCodec ?? 'h264'} onChange={(e) => set({ recordCodec: e.target.value as 'h264' | 'hevc' })}>
                  <option value="h264">H.264 — plays everywhere</option>
                  <option value="hevc">HEVC (H.265) — smaller files, needs a graphics card that can make it</option>
                </select>
              </label>
            )}
            <span className="field__note">
              Streams always use a constant bitrate with a keyframe every 2 seconds. If the graphics card’s encoder stops during the event, Lumora switches to
              the processor by itself and carries on (a recording goes on in a new file). See Help → Encoders and quality.
            </span>
          </section>

          <section className="bcd__section">
            <h3>Stream to</h3>
            {!b.status.ffmpeg && (
              <p className="field__note field__note--warn">
                Streaming needs FFmpeg, which wasn’t found. The Windows app comes with it; for now, install FFmpeg and start Lumora again.
              </p>
            )}
            {draft.destinations.length === 0 && (
              <p className="field__note">Nowhere yet. Add YouTube, Facebook or another service; you can stream to several at once.</p>
            )}
            {draft.destinations.map((d) => {
              if (d.account)
                return (
                  <div key={d.id} className={`bcd__dest${d.enabled ? '' : ' is-off'}`}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={d.enabled}
                        onChange={(e) => setDest(d.id, { enabled: e.target.checked })}
                        aria-label={`Stream to ${d.name}`}
                      />
                    </label>
                    {accountsInfo ? (
                      <AccountDestination
                        dest={d}
                        info={accountsInfo}
                        setInfo={setAccountsInfo}
                        session={sessions.find((x) => x.destId === d.id)}
                        client={client}
                        onChange={(patch) => setDest(d.id, patch)}
                        onRemove={() => set({ destinations: draft.destinations.filter((x) => x.id !== d.id) })}
                      />
                    ) : (
                      <p className="field__note">Checking the connected accounts…</p>
                    )}
                  </div>
                );
              const service =
                SERVICES.find((s) => s.name === d.name) ??
                SERVICES.find((s) => s.url && s.url === d.url) ??
                SERVICES.find((s) => s.name === (/^srt:/i.test(d.url.trim()) ? 'SRT' : '')) ??
                SERVICES[SERVICES.length - 1]!;
              return (
                <div key={d.id} className={`bcd__dest${d.enabled ? '' : ' is-off'}`}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      onChange={(e) => setDest(d.id, { enabled: e.target.checked })}
                      aria-label={`Stream to ${d.name}`}
                    />
                  </label>
                  <div className="bcd__destbody">
                    <div className="bcd__row">
                      <input className="text" value={d.name} maxLength={40} onChange={(e) => setDest(d.id, { name: e.target.value })} aria-label="Name" />
                      <select
                        aria-label="Service"
                        value={service.name}
                        onChange={(e) => {
                          const s = SERVICES.find((x) => x.name === e.target.value)!;
                          setDest(d.id, {
                            url: s.url,
                            name: SERVICES.some((x) => x.name === d.name) ? s.name : d.name,
                            vertical: !!s.vertical,
                          });
                        }}
                      >
                        {SERVICES.map((s) => (
                          <option key={s.name}>{s.name}</option>
                        ))}
                      </select>
                      <span className="bcd__grow" />
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          set({
                            destinations: draft.destinations.filter((x) => x.id !== d.id),
                          })
                        }
                        aria-label={`Remove ${d.name}`}
                      >
                        Remove
                      </button>
                    </div>
                    <input
                      className="text"
                      value={d.url}
                      placeholder={service.name === 'SRT' ? 'srt://192.168.1.50:9000' : 'rtmp://server/app'}
                      onChange={(e) => setDest(d.id, { url: e.target.value })}
                      aria-label="Server address"
                      aria-invalid={!!addressProblem(d.url)}
                    />
                    {addressProblem(d.url) && <span className="field__note field__note--warn">{addressProblem(d.url)}</span>}
                    <span className="bcd__row">
                      <input
                        className="text bcd__grow"
                        type={shown === d.id ? 'text' : 'password'}
                        value={d.key}
                        placeholder="Stream key"
                        autoComplete="off"
                        onChange={(e) => setDest(d.id, { key: e.target.value })}
                        aria-label="Stream key"
                      />
                      <button type="button" className="btn" onClick={() => setShown(shown === d.id ? null : d.id)}>
                        {shown === d.id ? 'Hide' : 'Show'}
                      </button>
                    </span>
                    <span className="field__note">Stream key: {service.keyHelp}. It stays on this computer.</span>
                    <div className="bcd__row">
                      <label className="field bcd__grow">
                        <span className="field__label">Bitrate for {d.name || 'this destination'}</span>
                        <select
                          value={d.videoKbps ?? ''}
                          onChange={(e) => setDest(d.id, { videoKbps: e.target.value ? Number(e.target.value) : null })}
                          aria-label={`Bitrate for ${d.name}`}
                        >
                          <option value="">Same as the stream</option>
                          {BITRATES.map((r) => (
                            <option key={r.kbps} value={r.kbps}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!d.vertical && draft.quality !== 'vertical' && (
                        <label className="field bcd__grow">
                          <span className="field__label">Picture for {d.name || 'this destination'}</span>
                          <select
                            value={d.quality && destinationQualities(draft).includes(d.quality) ? d.quality : ''}
                            onChange={(e) => setDest(d.id, { quality: (e.target.value || null) as Quality | null })}
                            aria-label={`Picture for ${d.name}`}
                          >
                            <option value="">Same as the stream</option>
                            {destinationQualities(draft).map((q) => (
                              <option key={q} value={q}>
                                {QUALITIES[q].name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                    <label className="field">
                      <span className="field__label">Backup server (optional)</span>
                      <span className="bcd__row">
                        <input
                          className="text bcd__grow"
                          value={d.backupUrl ?? ''}
                          placeholder={BACKUP_SERVERS[service.name] ?? 'rtmp://backup-server/app'}
                          autoComplete="off"
                          onChange={(e) => setDest(d.id, { backupUrl: e.target.value })}
                          aria-label={`Backup server for ${d.name}`}
                          aria-invalid={!!addressProblem(d.backupUrl ?? '')}
                        />
                        {BACKUP_SERVERS[service.name] && !d.backupUrl && (
                          <button type="button" className="btn" onClick={() => setDest(d.id, { backupUrl: BACKUP_SERVERS[service.name] })}>
                            Use {service.name}’s
                          </button>
                        )}
                      </span>
                      {addressProblem(d.backupUrl ?? '') && <span className="field__note field__note--warn">{addressProblem(d.backupUrl ?? '')}</span>}
                      <span className="field__note">
                        If the stream to one server fails, Lumora reconnects to the other with the same key. The recording never stops.
                      </span>
                    </label>
                    {(service.name.startsWith('YouTube') || d.captionsUrl) && (
                      <label className="field">
                        <span className="field__label">Captions address (optional)</span>
                        <input
                          className="text"
                          value={d.captionsUrl ?? ''}
                          placeholder="https://upload.youtube.com/closedcaption?…"
                          autoComplete="off"
                          onChange={(e) => setDest(d.id, { captionsUrl: e.target.value })}
                          aria-label="Captions address"
                        />
                        <span className="field__note">
                          For live captions viewers can turn on and off (CC): YouTube Studio → your stream → Settings → Closed captions → “Post captions to
                          URL”, then copy the address here.
                        </span>
                      </label>
                    )}
                    {draft.quality !== 'vertical' && (
                      <label className="check">
                        <input type="checkbox" checked={!!d.vertical} onChange={(e) => setDest(d.id, { vertical: e.target.checked })} /> Send the vertical
                        version (9:16, for TikTok, Reels and Shorts): the whole picture, nothing cut off, at the same time as the wide stream
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
            <span className="bcd__row">
              <button type="button" className="btn" onClick={add}>
                + Add a destination
              </button>
              <button type="button" className="btn" onClick={() => addAccount('youtube')}>
                + YouTube with your account
              </button>
              <button type="button" className="btn" onClick={() => addAccount('facebook')}>
                + Facebook with your account
              </button>
            </span>
            <span className="field__note">
              With your account, Lumora makes the broadcast, fills in the server and key, takes it live and ends it — no stream key to copy. A destination with
              a stream key works exactly as before.
            </span>
          </section>
          <section className="bcd__section">
            <h3>NDI (video over the network)</h3>
            <label className="check">
              <input type="checkbox" checked={draft.ndi ?? false} onChange={(e) => set({ ndi: e.target.checked })} /> Offer the Live Screen on the network as an
              NDI source (for other computers, video mixers and OBS or vMix)
            </label>
            {draft.ndi && (
              <label className="field">
                <span className="field__label">NDI name</span>
                <input className="text" value={draft.ndiName ?? 'Lumora'} maxLength={60} onChange={(e) => set({ ndiName: e.target.value })} />
              </label>
            )}
            <p className="field__note">
              {b.status.ndi
                ? `Sending now as “${draft.ndiName ?? 'Lumora'}”.`
                : 'NDI needs the free NDI Tools on this computer (ndi.video/tools). To take NDI cameras in, use Add input → NDI source.'}
            </p>
          </section>
          {problem && (
            <p className="field__note field__note--warn" role="alert">
              {problem}
            </p>
          )}
        </div>
        <footer className="modal__foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={done}>
            Done
          </button>
        </footer>
      </div>
    </div>
  );
}
