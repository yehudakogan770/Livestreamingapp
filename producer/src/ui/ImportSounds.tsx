// "Import purchased sounds and styles": sound packs and styles bought from
// Yamaha content stores (WAV/AIFF/FLAC/MP3 sets, SoundFonts, SFZ
// instruments, zips, .sty and the other style files) brought into Lumora
// Producer. Sounds stay on this device; styles go into the library.
//
// Two pages, in the keyboard's display style (black panel, grey rows, green
// values): Import (choose files, a folder, or drop them; see what was found,
// name it, file it, try it on the keys, import) and My sounds (rename,
// re-file, set the keyboard voice it is saved as, delete).

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { drumKeyName } from '../audio/drums';
import {
  addUserSoundsShared,
  deleteUserSound,
  isMissingUserSound,
  loadUserSound,
  loadUserSounds,
  MISSING_NOTE,
  onUserSoundsChange,
  playLoadedNote,
  previewInstrument,
  updateUserSound,
  userSoundMetas,
  userSoundSpace,
  type UserLoaded,
} from '../audio/userBank';
import { categoryFromName, DEFAULT_PROGRAM } from '../formats/sounds/categories';
import { hearInstrument, loadSounds } from '../brain/sounds/hearInstrument';
import { CLASS_CATEGORY, isDrumClass, SOUND_CLASS_NAMES } from '../brain/sounds/soundModel';
import { analyzeFiles, message, type Analysis, type FoundStyle } from '../formats/sounds/importer';
import { noteName, type Naming } from '../formats/sounds/noteNames';
import { ENCODED_EXTENSIONS, STYLE_EXTENSIONS } from '../formats/sounds/route';
import {
  instrumentBytes,
  keyRange,
  layerCount,
  PSR_CATEGORIES,
  SoundFileError,
  type InputFile,
  type Instrument,
  type PsrCategory,
  type Skipped,
} from '../formats/sounds/types';
import { formatBytes, StorageFullError, type SpaceInfo, type UserSoundMeta } from '../store/userSounds';
import { useDialog } from './Dialog';
import { OpenSampler } from './SamplerLazy';
import { Close, Play, Star, Trash } from './icons';
import './importSounds.css';

// ---- Trying sounds out ------------------------------------------------------------

let audio: { ctx: AudioContext; out: GainNode } | null = null;

function audioOut(): { ctx: AudioContext; out: GainNode } | null {
  if (!audio) {
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const out = ctx.createGain();
    out.gain.value = 0.7;
    out.connect(ctx.destination);
    audio = { ctx, out };
  }
  if (audio.ctx.state === 'suspended') void audio.ctx.resume();
  return audio;
}

const previews = new Map<string, Promise<UserLoaded>>();

function previewOf(key: string, make: (ctx: BaseAudioContext) => Promise<UserLoaded>): Promise<UserLoaded> | null {
  const a = audioOut();
  if (!a) return null;
  let p = previews.get(key);
  if (!p) {
    p = make(a.ctx);
    previews.set(key, p);
    p.catch(() => previews.delete(key));
  }
  return p;
}

async function playKeys(loaded: Promise<UserLoaded> | null, notes: [number, number, number][], release: number) {
  const a = audioOut();
  if (!a || !loaded) return;
  const s = await loaded;
  const t = a.ctx.currentTime + 0.02;
  for (const [pitch, at, len] of notes) playLoadedNote(a.ctx, a.out, s, pitch, 100, t + at, len, release);
}

/** A short phrase in the sound's range: a broken chord and the chord (drums: a beat on its own keys). */
function phrase(drums: boolean, keys: number[], lo: number, hi: number): [number, number, number][] {
  if (drums) {
    const has = (k: number) => keys.includes(k);
    const kick = has(36) ? 36 : keys[0]!;
    const snare = has(38) ? 38 : (keys[1] ?? kick);
    const hat = has(42) ? 42 : (keys[2] ?? snare);
    return [kick, hat, snare, hat, kick, kick, snare, hat].map((k, i) => [k, i * 0.18, 0.15]);
  }
  const c = Math.max(lo, Math.min(hi - 12, 60));
  const root = c - (((c % 12) + 12) % 12);
  return [
    [root, 0, 0.3],
    [root + 4, 0.22, 0.3],
    [root + 7, 0.44, 0.3],
    [root + 12, 0.66, 0.3],
    [root, 0.95, 1],
    [root + 4, 0.95, 1],
    [root + 7, 0.95, 1],
  ];
}

// ---- Choosing files --------------------------------------------------------------

function fromFile(f: File, path?: string): InputFile {
  return { path: path ?? (f.webkitRelativePath || f.name), size: f.size, bytes: async () => new Uint8Array(await f.arrayBuffer()) };
}

/** Everything dropped: files and whole folders (read through their entries). */
async function droppedFiles(dt: DataTransfer): Promise<InputFile[]> {
  const out: InputFile[] = [];
  const entries = [...dt.items].map((i) => (i.kind === 'file' ? i.webkitGetAsEntry?.() : null)).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return [...dt.files].map((f) => fromFile(f));
  const walk = async (e: FileSystemEntry, prefix: string): Promise<void> => {
    if (e.isFile) {
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      out.push(fromFile(f, prefix + f.name));
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const x of batch) await walk(x, `${prefix}${e.name}/`);
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

/** Folders can't be chosen on iPhone and iPad (Safari has no folder picker there). */
const canPickFolder =
  typeof navigator !== 'undefined' && !/iPhone|iPad|iPod/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

const ACCEPT = [
  '.wav',
  '.wave',
  '.aif',
  '.aiff',
  '.aifc',
  '.sf2',
  '.sfz',
  '.zip',
  ...ENCODED_EXTENSIONS.map((e) => `.${e}`),
  ...STYLE_EXTENSIONS.map((e) => `.${e}`),
  '.pad',
  '.ppf',
  '.cpf',
  '.ppi',
  '.cpi',
  '.uvn',
  '.rgt',
].join(',');

// ---- What was found ----------------------------------------------------------------

interface Row {
  key: string;
  inst: Instrument;
  name: string;
  category: PsrCategory;
  drums: boolean;
  on: boolean;
  /** The category it was read as (its program is kept while it stays there). */
  readAs: PsrCategory;
  /** What it sounded like, where its name didn't say ("Strings"). */
  heard?: string;
}

interface StyleRow {
  style: FoundStyle;
  on: boolean;
}

let rowSeq = 0;

function rowsOf(a: Analysis): Row[] {
  return a.instruments.map((inst) => ({
    key: `r${++rowSeq}`,
    inst,
    name: inst.name,
    category: inst.category,
    drums: inst.drums,
    on: true,
    readAs: inst.category,
  }));
}

/**
 * Rows whose names don't say what they are, listened to (brain/sounds): the
 * category it sounds like, and a lone hit that sounds like a drum read as one.
 * Only a sure answer changes anything; it can be changed by hand as before.
 */
async function tagByEar(rows: Row[], update: (key: string, p: Partial<Row>) => void): Promise<void> {
  const unnamed = rows.filter((r) => !r.drums && !categoryFromName(r.inst.name) && !categoryFromName(r.inst.source.replace(/\.[a-z0-9]+$/i, '')));
  if (!unnamed.length) return;
  const m = await loadSounds();
  if (!m) return;
  for (const r of unnamed) {
    const h = await hearInstrument(m, r.inst).catch(() => null);
    if (!h || h.sure < 0.6) continue;
    const name = SOUND_CLASS_NAMES[h.kind];
    if (isDrumClass(h.kind)) {
      // "Percussion" also covers pitched hits (a triangle, a whistle): only a clear drum turns a sound into a kit.
      if (h.kind !== 'perc' && r.inst.samples.length === 1 && h.sure >= 0.8) update(r.key, { drums: true, category: 'Perc & Drum', heard: name });
    } else update(r.key, { category: CLASS_CATEGORY[h.kind], heard: name });
  }
}

/** The instrument as the person set it up. */
function finalInstrument(r: Row): Instrument {
  const program = r.category === r.readAs && r.drums === r.inst.drums ? r.inst.program : r.drums ? 0 : DEFAULT_PROGRAM[r.category];
  return { ...r.inst, name: r.name.trim() || r.inst.name, category: r.category, drums: r.drums, program };
}

function rangeText(lo: number, hi: number, drums: boolean, naming: Naming): string {
  if (drums) return lo === hi ? drumKeyName(lo) : `${hi - lo + 1 > 1 ? 'Keys' : 'Key'} ${noteName(lo, naming)}–${noteName(hi, naming)}`;
  return lo === 0 && hi === 127 ? 'All keys' : `${noteName(lo, naming)}–${noteName(hi, naming)}`;
}

function kitKeysOf(inst: Pick<Instrument, 'regions'>): number[] {
  const s = new Set<number>();
  for (const r of inst.regions) if (r.hi - r.lo < 12) for (let k = r.lo; k <= r.hi; k++) s.add(k);
  return [...s].sort((a, b) => a - b);
}

// ---- The keys to try a sound on -----------------------------------------------------

const BLACK = [1, 3, 6, 8, 10];

function KeyStrip({
  lo,
  hi,
  drums,
  kitKeys,
  naming,
  onKey,
}: {
  lo: number;
  hi: number;
  drums: boolean;
  kitKeys: number[];
  naming: Naming;
  onKey: (pitch: number) => void;
}) {
  if (drums) {
    return (
      <div className="isd__pads" role="group" aria-label="Try the drums">
        {kitKeys.slice(0, 32).map((k) => (
          <button
            key={k}
            className="isd__pad"
            onPointerDown={(e) => (e.preventDefault(), onKey(k))}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onKey(k)}
          >
            <span>{drumKeyName(k)}</span>
            <small>{noteName(k, naming)}</small>
          </button>
        ))}
      </div>
    );
  }
  // Two octaves around the middle of its range.
  const mid = Math.max(36, Math.min(84, Math.round((lo + hi) / 2)));
  const start = Math.max(0, Math.min(103, mid - 12 - ((((mid - 12) % 12) + 12) % 12)));
  const keys = Array.from({ length: 25 }, (_, i) => start + i);
  const whites = keys.filter((k) => !BLACK.includes(k % 12));
  const w = 100 / whites.length;
  return (
    <>
      <p className="isd__turn">Turn your phone sideways to play the keys.</p>
      <div className="isd__keys" role="group" aria-label="Try the sound">
        {whites.map((k, i) => (
          <button
            key={k}
            className="isd__white"
            style={{ left: `${i * w}%`, width: `${w}%` }}
            aria-label={noteName(k, naming)}
            onPointerDown={(e) => (e.preventDefault(), onKey(k))}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onKey(k)}
          >
            {k % 12 === 0 ? <span>{noteName(k, naming)}</span> : null}
          </button>
        ))}
        {keys
          .filter((k) => BLACK.includes(k % 12))
          .map((k) => {
            const left = whites.filter((x) => x < k).length * w - w * 0.3;
            return (
              <button
                key={k}
                className="isd__black"
                style={{ left: `${left}%`, width: `${w * 0.6}%` }}
                aria-label={noteName(k, naming)}
                onPointerDown={(e) => (e.preventDefault(), onKey(k))}
              />
            );
          })}
      </div>
    </>
  );
}

function CategorySelect({ value, onChange, label }: { value: PsrCategory; onChange: (c: PsrCategory) => void; label: string }) {
  return (
    <select className="isd__select" value={value} aria-label={label} onChange={(e) => onChange(e.target.value as PsrCategory)}>
      {PSR_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );
}

function KindToggle({ drums, onChange }: { drums: boolean; onChange: (d: boolean) => void }) {
  return (
    <div className="isd__seg" role="group" aria-label="Kind of sound">
      <button aria-pressed={!drums} onClick={() => onChange(false)}>
        Melodic
      </button>
      <button aria-pressed={drums} onClick={() => onChange(true)}>
        Drums
      </button>
    </div>
  );
}

// ---- The sheet ---------------------------------------------------------------------

type Phase = 'choose' | 'reading' | 'review' | 'saving' | 'done';

export function ImportSounds({ onClose, startTab = 'import' }: { onClose: () => void; startTab?: 'import' | 'mine' }) {
  const box = useRef<HTMLDivElement>(null);
  useDialog(box, onClose);
  const [tab, setTab] = useState<'import' | 'mine'>(startTab);
  const mine = useSyncExternalStore(subscribeMine, userSoundMetas);
  useEffect(() => void loadUserSounds(), []);
  return (
    <div className="isd-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} className="isd" role="dialog" aria-modal="true" aria-label="Import purchased sounds and styles" tabIndex={-1}>
        <div className="isd__head">
          <span className="isd__title">Import purchased sounds and styles</span>
          <button className="isd__close" aria-label="Close" onClick={onClose}>
            <Close />
          </button>
        </div>
        <div className="isd__tabs" role="tablist">
          <button role="tab" className="isd__tab" aria-selected={tab === 'import'} onClick={() => setTab('import')}>
            Import
          </button>
          <button role="tab" className="isd__tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}>
            My sounds{mine.length ? ` (${mine.length})` : ''}
          </button>
        </div>
        <div className="isd__page" role="tabpanel">
          {tab === 'import' ? <ImportPage onShowMine={() => setTab('mine')} /> : <MinePage list={mine} />}
        </div>
      </div>
    </div>
  );
}

function subscribeMine(fn: () => void) {
  return onUserSoundsChange(fn);
}

function ImportPage({ onShowMine }: { onShowMine: () => void }) {
  const [phase, setPhase] = useState<Phase>('choose');
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [rows, setRows] = useState<Row[]>([]);
  const [styles, setStyles] = useState<StyleRow[]>([]);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [result, setResult] = useState<string>('');
  const [space, setSpace] = useState<SpaceInfo | null>(null);
  const [dragging, setDragging] = useState(false);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void userSoundSpace().then(setSpace, () => undefined);
  }, []);

  async function read(files: InputFile[]) {
    if (!files.length) return;
    setError(null);
    setPhase('reading');
    setProgress({ done: 0, total: files.length });
    try {
      const a = await analyzeFiles(files, { progress: (done, total) => setProgress({ done, total }) });
      const found = rowsOf(a);
      setRows(found);
      void tagByEar(found, (key, patch) =>
        setRows((rs) => rs.map((r) => (r.key === key && r.category === r.readAs && r.drums === r.inst.drums ? { ...r, ...patch } : r))),
      );
      setStyles(a.styles.map((style) => ({ style, on: true })));
      setSkipped(a.skipped);
      setNotes(a.notes);
      setOpen(a.instruments.length === 1 ? 'r' + rowSeq : null);
      setPhase('review');
    } catch (err) {
      setError(err instanceof SoundFileError ? err.message : message(err));
      setPhase('choose');
    }
  }

  const chosen = rows.filter((r) => r.on);
  const chosenStyles = styles.filter((s) => s.on);
  const bytes = chosen.reduce((n, r) => n + instrumentBytes(r.inst), 0);
  const tooBig = space?.free !== undefined && bytes > space.free;

  async function save() {
    setPhase('saving');
    setError(null);
    const total = chosen.length + chosenStyles.length;
    let done = 0;
    let sounds = 0;
    let added = 0;
    const failed: Skipped[] = [];
    setProgress({ done, total });
    try {
      // A SoundFont's presets go in together, so the samples they share are kept once.
      const groups = new Map<string, Instrument[]>();
      for (const r of chosen) {
        const k = /\.sf2$/i.test(r.inst.source) ? r.inst.source : r.key;
        groups.set(k, [...(groups.get(k) ?? []), finalInstrument(r)]);
      }
      for (const g of groups.values()) {
        await addUserSoundsShared(g);
        sounds += g.length;
        done += g.length;
        setProgress({ done, total });
      }
    } catch (err) {
      setError(err instanceof StorageFullError ? err.message : `Your sounds could not be saved: ${err instanceof Error ? err.message : String(err)}`);
      setPhase('review');
      return;
    }
    if (chosenStyles.length) {
      // The app's own style reader (the same as opening a .sty file).
      const reader = await Promise.all([import('../app/files'), import('../store/library')]).catch(() => null);
      for (const { style } of chosenStyles) {
        try {
          if (!reader) throw new Error('The style reader could not be loaded. Reload the page and try again.');
          const [{ openFile }, { saveStyle }] = reader;
          // .pst/.pcs are the same layout as .sty; a Multi Pad bank opens as a MIDI file (its phrases in Main A).
          const name = style.kind === 'pad' ? `${style.name}.mid` : `${style.name}.sty`;
          const res = await openFile(new File([style.bytes as BlobPart], name));
          // A style with no name of its own takes its file's name.
          if (!res.style.name || res.style.name === 'Imported style') res.style.name = style.name;
          await saveStyle(res.style);
          added++;
        } catch (err) {
          failed.push({ path: style.path, reason: err instanceof Error ? err.message : 'This style could not be read.' });
        }
        setProgress({ done: ++done, total });
      }
    }
    const parts: string[] = [];
    if (sounds) parts.push(`${sounds} sound${sounds === 1 ? '' : 's'} added to My sounds and every sound list`);
    if (added) parts.push(`${added} style${added === 1 ? '' : 's'} added to your library`);
    setResult(parts.length ? `${parts.join('; ')}.` : 'Nothing was imported.');
    setSkipped((s) => [...s, ...failed]);
    setRows([]);
    setStyles([]);
    setPhase('done');
    void userSoundSpace().then(setSpace, () => undefined);
  }

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const picker = (
    <div
      className="isd__drop"
      data-dragging={dragging || undefined}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void droppedFiles(e.dataTransfer).then(read, (err: unknown) => setError(message(err)));
      }}
    >
      <p className="isd__lead">Bring in the sounds and styles you bought for your keyboard.</p>
      <div className="isd__actions">
        <button className="isd__btn isd__btn--go" onClick={() => filesInput.current?.click()}>
          Choose files
        </button>
        {canPickFolder && (
          <button className="isd__btn isd__btn--go" onClick={() => folderInput.current?.click()}>
            Choose a folder
          </button>
        )}
      </div>
      <p className="isd__hint">
        Or drop files, folders or zips here. Sound packs: WAV, AIFF, FLAC, MP3, SoundFont (.sf2), SFZ. Styles: .sty, .prs, .sst, .fps, .bcs, .pst, .pcs.
      </p>
      <p className="isd__hint">For example, the zip you downloaded from PSM or another Yamaha content store.</p>
      <p className="isd__hint isd__hint--quiet">Imported sounds stay on this device. They are never uploaded or synced.</p>
      <input
        ref={filesInput}
        type="file"
        multiple
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const list = [...(e.target.files ?? [])].map((f) => fromFile(f));
          e.target.value = '';
          void read(list);
        }}
      />
      <input
        ref={(el) => {
          folderInput.current = el;
          // The folder picker (not in React's attribute list).
          el?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const list = [...(e.target.files ?? [])].map((f) => fromFile(f));
          e.target.value = '';
          void read(list);
        }}
      />
    </div>
  );

  return (
    <div className="isd__import">
      {error && (
        <p className="isd__error" role="alert">
          {error}
        </p>
      )}
      {(phase === 'choose' || phase === 'done') && (
        <>
          {phase === 'done' && (
            <div className="isd__done" role="status">
              <span>{result}</span>
              <button className="isd__btn" onClick={onShowMine}>
                Show My sounds
              </button>
            </div>
          )}
          {picker}
        </>
      )}
      {(phase === 'reading' || phase === 'saving') && (
        <div className="isd__busy" role="status" aria-live="polite">
          <span>{phase === 'reading' ? 'Reading' : 'Importing'}</span>
          <div className="isd__bar">
            <div style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }} />
          </div>
          <span className="isd__value">
            {progress.done} of {progress.total}
          </span>
        </div>
      )}
      {phase === 'review' && (
        <>
          {rows.length > 0 && <div className="isd__section">Sounds found ({rows.length})</div>}
          <div className="isd__list">
            {rows.map((r) => (
              <FoundRow key={r.key} row={r} open={open === r.key} onOpen={() => setOpen(open === r.key ? null : r.key)} onChange={(p) => update(r.key, p)} />
            ))}
          </div>
          {styles.length > 0 && (
            <>
              <div className="isd__section">Styles found ({styles.length})</div>
              <div className="isd__list">
                {styles.map((s, i) => (
                  <label key={s.style.path} className="isd__row isd__row--style">
                    <input
                      type="checkbox"
                      className="isd__check"
                      checked={s.on}
                      onChange={(e) => setStyles((ss) => ss.map((x, k) => (k === i ? { ...x, on: e.target.checked } : x)))}
                    />
                    <span className="isd__name">{s.style.name}</span>
                    <span className="isd__value">{s.style.kind === 'pad' ? 'Multi Pad (as a style)' : 'Style'}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          {!rows.length && !styles.length && <p className="isd__hint">Nothing in these files can be imported.</p>}
          <Skips skipped={skipped} notes={notes} />
          <div className="isd__foot">
            <span className="isd__size">
              {chosen.length > 0 && <>{formatBytes(bytes)}</>}
              {space?.free !== undefined && <> · {formatBytes(space.free)} free</>}
              {tooBig && <span className="isd__warn"> Not enough space on this device.</span>}
            </span>
            <button className="isd__btn" onClick={() => setPhase('choose')}>
              Back
            </button>
            <button
              className="isd__btn isd__btn--go isd__btn--primary"
              disabled={(!chosen.length && !chosenStyles.length) || tooBig}
              onClick={() => void save()}
            >
              Import{chosen.length + chosenStyles.length ? ` ${chosen.length + chosenStyles.length}` : ''}
            </button>
          </div>
        </>
      )}
      {phase !== 'review' && skipped.length > 0 && <Skips skipped={skipped} notes={phase === 'done' ? [] : notes} />}
    </div>
  );
}

function Skips({ skipped, notes }: { skipped: Skipped[]; notes: string[] }) {
  if (!skipped.length && !notes.length) return null;
  // The same reason once, with the files it applies to counted.
  const byReason = new Map<string, string[]>();
  for (const s of skipped) byReason.set(s.reason, [...(byReason.get(s.reason) ?? []), s.path]);
  return (
    <details className="isd__skips" open={skipped.length > 0 && skipped.length <= 3}>
      <summary>
        {skipped.length ? `${skipped.length} file${skipped.length === 1 ? '' : 's'} not imported` : 'Notes'}
        {skipped.length && notes.length ? ' · notes' : ''}
      </summary>
      {[...byReason].map(([reason, paths]) => (
        <div key={reason} className="isd__skip">
          <p>{reason}</p>
          <small>{paths.length > 3 ? `${paths.slice(0, 3).join(', ')} and ${paths.length - 3} more` : paths.join(', ')}</small>
        </div>
      ))}
      {notes.map((n) => (
        <p key={n} className="isd__note">
          {n}
        </p>
      ))}
    </details>
  );
}

function FoundRow({ row, open, onOpen, onChange }: { row: Row; open: boolean; onOpen: () => void; onChange: (p: Partial<Row>) => void }) {
  const naming: Naming = row.inst.naming ?? 'yamaha';
  const [lo, hi] = keyRange(row.inst);
  const kit = useMemo(() => kitKeysOf(row.inst), [row.inst]);
  const layers = layerCount(row.inst);
  const previewKey = `${row.key}:${naming}:${row.drums}`;
  const loaded = () => previewOf(previewKey, (ctx) => previewInstrument({ ...row.inst, drums: row.drums }, ctx));
  const release = row.drums ? 0.2 : 0.35;
  const flip = () => {
    if (!row.inst.flipped) return;
    onChange({ inst: row.inst.flipped() });
  };
  return (
    <div className="isd__item" data-open={open || undefined}>
      <div className="isd__row">
        <input type="checkbox" className="isd__check" checked={row.on} aria-label={`Import ${row.name}`} onChange={(e) => onChange({ on: e.target.checked })} />
        <input className="isd__input" value={row.name} maxLength={60} aria-label="Name" onChange={(e) => onChange({ name: e.target.value })} />
        <span className="isd__value isd__info">
          {row.drums ? `${kit.length} keys` : rangeText(lo, hi, false, naming)}
          {layers > 1 ? ` · ${layers} layers` : ''} · {formatBytes(instrumentBytes(row.inst))}
          {row.heard ? ` · Sounds like ${row.heard.toLowerCase()}` : ''}
        </span>
        <button className="isd__icon" aria-label={`Play ${row.name}`} onClick={() => void playKeys(loaded(), phrase(row.drums, kit, lo, hi), release)}>
          <Play />
        </button>
        <button className="isd__more" aria-expanded={open} onClick={onOpen}>
          {open ? 'Less' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="isd__detail">
          <div className="isd__fields">
            <label className="isd__field">
              <span>Category</span>
              <CategorySelect value={row.category} label="Category" onChange={(category) => onChange({ category })} />
            </label>
            <div className="isd__field">
              <span>Kind</span>
              <KindToggle drums={row.drums} onChange={(drums) => onChange({ drums, ...(drums ? { category: 'Perc & Drum' as const } : {}) })} />
            </div>
            {row.inst.naming && (
              <div className="isd__field">
                <span>Middle C in the file names</span>
                <div className="isd__seg" role="group" aria-label="Middle C in the file names">
                  <button aria-pressed={naming === 'yamaha'} disabled={!row.inst.flipped && naming !== 'yamaha'} onClick={() => naming !== 'yamaha' && flip()}>
                    C3 (Yamaha)
                  </button>
                  <button
                    aria-pressed={naming === 'scientific'}
                    disabled={!row.inst.flipped && naming !== 'scientific'}
                    onClick={() => naming !== 'scientific' && flip()}
                  >
                    C4
                  </button>
                </div>
              </div>
            )}
          </div>
          <div className="isd__src">From {row.inst.source}</div>
          <KeyStrip lo={lo} hi={hi} drums={row.drums} kitKeys={kit} naming={naming} onKey={(k) => void playKeys(loaded(), [[k, 0, 0.9]], release)} />
        </div>
      )}
    </div>
  );
}

// ---- My sounds -------------------------------------------------------------------

function MinePage({ list }: { list: readonly UserSoundMeta[] }) {
  const [space, setSpace] = useState<SpaceInfo | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void userSoundSpace().then(setSpace, () => undefined);
  }, [list]);
  if (!list.length)
    return <p className="isd__hint isd__empty">No imported sounds yet. Sounds you import show here and in every sound list, under their category.</p>;
  const total = list.reduce((n, m) => n + m.bytes, 0);
  return (
    <div className="isd__mine">
      <div className="isd__summary">
        <span>
          {list.length} sound{list.length === 1 ? '' : 's'}
        </span>
        <span className="isd__value">
          {formatBytes(space?.used ?? total)} on this device{space?.free !== undefined ? ` · ${formatBytes(space.free)} free` : ''}
        </span>
      </div>
      {error && (
        <p className="isd__error" role="alert">
          {error}
        </p>
      )}
      <div className="isd__list">
        {list.map((m) => (
          <MineRow key={m.id} m={m} open={open === m.id} onOpen={() => setOpen(open === m.id ? null : m.id)} onError={setError} />
        ))}
      </div>
    </div>
  );
}

function MineRow({ m, open, onOpen, onError }: { m: UserSoundMeta; open: boolean; onOpen: () => void; onError: (e: string | null) => void }) {
  const [name, setName] = useState(m.name);
  const [confirm, setConfirm] = useState(false);
  const [sampling, setSampling] = useState(false);
  useEffect(() => setName(m.name), [m.name]);
  const kit = useMemo(() => kitKeysOf(m), [m]);
  const change = (patch: Parameters<typeof updateUserSound>[1]) =>
    updateUserSound(m.id, patch).then(
      () => onError(null),
      (e: unknown) => onError(e instanceof Error ? e.message : String(e)),
    );
  const loaded = () => previewOf(`mine:${m.id}:${m.drums}`, (ctx) => loadUserSound(m.id, ctx));
  const release = m.drums ? 0.2 : m.release;
  useEffect(() => () => void previews.delete(`mine:${m.id}:${m.drums}`), [m.id, m.drums]);
  return (
    <div className="isd__item" data-open={open || undefined}>
      <div className="isd__row">
        <button
          className="isd__icon isd__star"
          aria-pressed={m.favorite}
          aria-label={m.favorite ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => void change({ favorite: !m.favorite })}
        >
          <Star />
        </button>
        <input
          className="isd__input"
          value={name}
          maxLength={60}
          aria-label="Name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name.trim() && name.trim() !== m.name && void change({ name })}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <span className="isd__value isd__info">
          {m.drums ? 'Drum kit' : m.category} · {formatBytes(m.bytes)}
        </span>
        <button className="isd__icon" aria-label={`Play ${m.name}`} onClick={() => void playKeys(loaded(), phrase(m.drums, kit, m.keyLo, m.keyHi), release)}>
          <Play />
        </button>
        <button className="isd__more" aria-expanded={open} onClick={onOpen}>
          {open ? 'Less' : 'Edit'}
        </button>
      </div>
      {open && (
        <div className="isd__detail">
          <div className="isd__fields">
            <label className="isd__field">
              <span>Category</span>
              <CategorySelect value={m.category} label="Category" onChange={(category) => void change({ category })} />
            </label>
            <div className="isd__field">
              <span>Kind</span>
              <KindToggle drums={m.drums} onChange={(drums) => void change({ drums })} />
            </div>
            <VoiceFields m={m} onChange={(p) => void change(p)} />
          </div>
          <div className="isd__src">
            From {m.source} · {rangeText(m.keyLo, m.keyHi, m.drums, 'yamaha')}
            {m.layers > 1 ? ` · ${m.layers} layers` : ''}
          </div>
          <KeyStrip lo={m.keyLo} hi={m.keyHi} drums={m.drums} kitKeys={kit} naming="yamaha" onKey={(k) => void playKeys(loaded(), [[k, 0, 0.9]], release)} />
          {sampling && <OpenSampler start={m.id} kit={m.drums} onClose={() => setSampling(false)} />}
          <div className="isd__danger">
            {m.regions.some((r) => r.sample >= 0) && (
              <button
                className="isd__btn"
                title={m.sampler ? 'Change this sound in the Sampler' : 'Make a new sound from this one in the Sampler'}
                onClick={() => setSampling(true)}
              >
                {m.sampler ? 'Edit in Sampler' : 'Open in Sampler'}
              </button>
            )}
            {confirm ? (
              <>
                <span>Delete {m.name} from this device?</span>
                <button className="isd__btn" onClick={() => setConfirm(false)}>
                  Keep
                </button>
                <button
                  className="isd__btn isd__btn--delete"
                  onClick={() => void deleteUserSound(m.id).catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)))}
                >
                  Delete
                </button>
              </>
            ) : (
              <button className="isd__btn" onClick={() => setConfirm(true)}>
                <Trash /> Delete
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The keyboard voice the sound is saved as in styles and MIDI files (program shown 1–128, as keyboards do). */
function VoiceFields({ m, onChange }: { m: UserSoundMeta; onChange: (p: { program?: number; msb?: number; lsb?: number }) => void }) {
  const num = (label: string, value: number, min: number, max: number, set: (n: number) => void): ReactNode => (
    <label className="isd__num">
      <span>{label}</span>
      <input
        className="isd__input isd__input--num"
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        defaultValue={value}
        key={`${label}${value}`}
        onBlur={(e) => {
          const n = Math.round(Number(e.target.value));
          if (Number.isFinite(n) && n >= min && n <= max && n !== value) set(n);
          else e.target.value = String(value);
        }}
      />
    </label>
  );
  return (
    <div className="isd__field">
      <span>Keyboard voice when saved as a style</span>
      <div className="isd__nums">
        {num('Program', m.program + 1, 1, 128, (n) => onChange({ program: n - 1 }))}
        {num('Bank MSB', m.msb, 0, 127, (n) => onChange({ msb: n }))}
        {num('LSB', m.lsb, 0, 127, (n) => onChange({ lsb: n }))}
      </div>
    </div>
  );
}

/** For sound lists: the small note shown for a style's imported sound that isn't on this device. */
export function MissingSoundNote({ voice }: { voice: string }) {
  if (!isMissingUserSound(voice)) return null;
  return <span className="isd-missing">{MISSING_NOTE}</span>;
}
