// "Make a beat from a song": open or drop an audio file, see what Lumora heard
// (tempo, key, chords, the drum groove, the energy and the song's parts) and
// make a whole style like it, or take just its chords or groove into the open
// style. The song is read on this device and never leaves it.

import { useEffect, useRef, useState } from 'react';
import type { SectionId, SongPart, Style } from '../model';
import { SECTIONS, barTicks, newId } from '../model';
import { change, getState, openStyle, setNotes, toast } from '../store/state';
import { saveStyle } from '../store/library';
import { readSong, SongCancelled } from '../brain/sounds/readSong';
import { SONG_ACCEPT, SongDecodeError } from '../brain/sounds/decode';
import { ROLES, type DrumRole, type SongAnalysis, type SongSection } from '../brain/sounds/songAnalysis';
import { grooveNotes, mainFor, matchGenre, songChords, styleFromSong, type SongMatch } from '../brain/fromSong';
import { BRAIN_GENRES, GENRE_INFO, type BrainGenre } from '../brain/genres';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';
import './matchSong.css';

const ROLE_NAMES: Record<DrumRole, string> = { kick: 'Kick', snare: 'Snare', clap: 'Clap', hat: 'Hi-hat', openHat: 'Open hat', perc: 'Perc' };
const KIND_NAMES: Record<SongSection['kind'], string> = {
  intro: 'Intro',
  verse: 'Verse',
  build: 'Build',
  drop: 'Drop',
  breakdown: 'Breakdown',
  outro: 'Outro',
};

type Reading =
  | { state: 'idle' }
  | { state: 'busy'; name: string; progress: number; step: string }
  | { state: 'done'; name: string; a: SongAnalysis }
  | { state: 'error'; message: string };

const baseName = (file: string) =>
  file
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.round(s % 60)).padStart(2, '0')}`;
}

/** The song's chords with repeats folded: "Am F C G" for a four-bar loop. */
function chordLoop(names: string[]): string[] {
  const clean = names.filter(Boolean);
  for (const n of [1, 2, 4, 8]) {
    if (clean.length < n * 2) break;
    const loop = clean.slice(0, n);
    const fits = clean.filter((c, i) => c === loop[i % n]).length / clean.length;
    if (fits >= 0.75) return loop;
  }
  return clean.slice(0, 8);
}

export function MatchSong({ onClose }: { onClose: () => void }) {
  const [reading, setReading] = useState<Reading>({ state: 'idle' });
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const run = useRef(0);
  const stopper = useRef<AbortController | null>(null);
  // Closing the dialog stops a reading that is still going.
  useEffect(
    () => () => {
      run.current += 1;
      stopper.current?.abort();
    },
    [],
  );

  const read = async (file: File) => {
    stopper.current?.abort();
    const me = ++run.current;
    const stop = new AbortController();
    stopper.current = stop;
    const name = baseName(file.name) || 'Song';
    setReading({ state: 'busy', name, progress: 0, step: 'Opening the file' });
    try {
      const a = await readSong(
        file,
        (progress, step) => {
          if (run.current === me) setReading({ state: 'busy', name, progress, step });
        },
        stop.signal,
      );
      if (run.current === me) setReading({ state: 'done', name, a });
    } catch (err) {
      if (run.current !== me || err instanceof SongCancelled) return;
      setReading({ state: 'error', message: err instanceof SongDecodeError ? err.message : 'This song could not be read. Try another file (WAV or MP3).' });
    }
  };

  const cancel = () => {
    run.current += 1;
    stopper.current?.abort();
    stopper.current = null;
    setReading({ state: 'idle' });
  };

  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('audio/') || /\.(wav|mp3|ogg|oga|opus|flac|m4a|aac|mp4|webm|aif|aiff)$/i.test(x.name));
    if (f) void read(f);
    else if (e.dataTransfer.files.length) setReading({ state: 'error', message: 'Drop an audio file (WAV, MP3, OGG, FLAC or M4A).' });
  };

  return (
    <Dialog label="Make a beat from a song" onClose={onClose} className="dialog msong">
      <div className="msong__head">
        <h2>Make a beat from a song</h2>
        {reading.state === 'done' && <span className="msong__name">{reading.name}</span>}
        <button className="btn btn--small btn--ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <input
        ref={picker}
        type="file"
        hidden
        accept={SONG_ACCEPT}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void read(f);
        }}
      />
      {reading.state !== 'done' && (
        <div
          className="msong__drop"
          data-over={over}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          {reading.state === 'busy' ? (
            <div className="msong__busy" role="status">
              <strong>{reading.name}</strong>
              <progress max={1} value={reading.progress} aria-label="Reading the song" />
              <span className="hint">{reading.step}…</span>
              <button className="btn btn--small" onClick={cancel}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              <p>Drop a song or loop here, and Lumora makes a beat with its tempo, key, chords and groove.</p>
              <button className="btn btn--primary" onClick={() => picker.current?.click()}>
                Open a song…
              </button>
              <span className="hint">WAV, MP3, OGG, FLAC or M4A. The song is read on this device and never uploaded.</span>
              {reading.state === 'error' && (
                <p className="msong__error" role="alert">
                  {reading.message}
                </p>
              )}
            </>
          )}
        </div>
      )}
      {reading.state === 'done' && <Result name={reading.name} a={reading.a} onAnother={() => picker.current?.click()} onClose={onClose} />}
    </Dialog>
  );
}

function Result({ name, a, onAnother, onClose }: { name: string; a: SongAnalysis; onAnother: () => void; onClose: () => void }) {
  const [bpm, setBpm] = useState(a.bpm);
  const auto = matchGenre(a);
  const [genre, setGenre] = useState<BrainGenre>(auto.genre);
  const [busy, setBusy] = useState(false);
  const open = getState().style;
  const song: SongAnalysis = bpm === a.bpm ? a : { ...a, bpm };
  const match: SongMatch = genre === auto.genre ? auto : { genre, reasons: [] };
  const loop = chordLoop(songChords(a));

  const make = async () => {
    setBusy(true);
    try {
      const style = styleFromSong(song, name, match);
      await saveStyle(style);
      openStyle(style);
      toast(`${style.name}: a ${GENRE_INFO[genre].name} style at ${style.tempo} BPM, every section made.`);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="msong__result">
      <div className="msong__facts">
        <Fact label="Tempo">
          <span className="msong__value">{Math.round(bpm * 10) / 10} BPM</span>
          <span className="msong__alts">
            {a.tempoCandidates
              .filter((c) => Math.abs(c.bpm - a.bpm) > 1)
              .map((c) => (
                <button
                  key={c.bpm}
                  className="btn btn--small btn--ghost"
                  title={`Read it at ${c.bpm} BPM`}
                  onClick={() => setBpm(bpm === c.bpm ? a.bpm : c.bpm)}
                  aria-pressed={bpm === c.bpm}
                >
                  {c.bpm > a.bpm ? 'Double' : 'Half'}
                </button>
              ))}
          </span>
        </Fact>
        <Fact label="Key">
          <span className="msong__value">{a.key.name}</span>
        </Fact>
        <Fact label="Sounds like">
          <select className="input" value={genre} onChange={(e) => setGenre(e.target.value as BrainGenre)} aria-label="Kind of music">
            {BRAIN_GENRES.map((g) => (
              <option key={g} value={g}>
                {GENRE_INFO[g].name}
              </option>
            ))}
          </select>
        </Fact>
        <Fact label="Length">
          <span className="msong__value">
            {fmtTime(a.duration)} · {a.chords.length} bars
          </span>
        </Fact>
      </div>
      {auto.reasons.length > 0 && genre === auto.genre && <p className="hint">Heard: {auto.reasons.join(', ')}.</p>}

      <section className="msong__block" aria-label="Chords">
        <h3>Chords</h3>
        {loop.length ? (
          <div className="msong__chords">
            {loop.map((c, i) => (
              <span key={i} className="msong__chord" title={c.includes(' ') ? 'One bar that changes chord inside it' : undefined}>
                {c.split(' ').map((x, j) => (x === '.' ? <i key={j}>·</i> : <b key={j}>{x}</b>))}
              </span>
            ))}
            {loop.length < songChords(a).filter(Boolean).length && <span className="hint">repeating</span>}
          </div>
        ) : (
          <p className="hint">No clear chords (drums or a single note).</p>
        )}
      </section>

      <section className="msong__block" aria-label="Drum groove">
        <h3>
          Drum groove <span className="hint">(the loudest part{a.drums.swing > 0.5 ? `, swing ${Math.round((a.drums.swing - 0.5) * 200)}%` : ''})</span>
        </h3>
        <DrumGrid a={a} />
      </section>

      <section className="msong__block" aria-label="Energy">
        <h3>Energy and parts</h3>
        <EnergyGraph a={a} />
      </section>

      <div className="msong__foot">
        <button className="btn btn--ghost" onClick={onAnother}>
          Another song…
        </button>
        <span className="bar__grow" />
        {open && <UseInOpen a={song} style={open} />}
        <button className="btn btn--primary" disabled={busy} onClick={() => void make()}>
          Make a beat like this
        </button>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="msong__fact">
      <span className="msong__label">{label}</span>
      {children}
    </div>
  );
}

function DrumGrid({ a }: { a: SongAnalysis }) {
  const rows = ROLES.filter((r) => a.drums.steps[r].some((v) => v > 0));
  if (!rows.length) return <p className="hint">No drums heard.</p>;
  return (
    <div className="msong__grid" role="table" aria-label="Drum steps">
      {rows.map((r) => (
        <div key={r} className="msong__row" role="row">
          <span className="msong__rowname" role="rowheader">
            {ROLE_NAMES[r]}
          </span>
          {a.drums.steps[r].map((v, i) => (
            <span
              key={i}
              role="cell"
              className="msong__step"
              data-beat={i % 4 === 0}
              data-on={v > 0}
              style={v > 0 ? { opacity: 0.45 + (0.55 * v) / 127 } : undefined}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function EnergyGraph({ a }: { a: SongAnalysis }) {
  const n = a.energyCurve.length;
  const W = 600;
  const H = 56;
  const total = Math.max(1, a.chords.length);
  const path = a.energyCurve.map((e, i) => `${i ? 'L' : 'M'}${((i / Math.max(1, n - 1)) * W).toFixed(1)},${(H - 2 - e * (H - 6)).toFixed(1)}`).join(' ');
  return (
    <div className="msong__energy">
      <div className="msong__secs">
        {a.sections.map((s, i) => (
          <span
            key={i}
            className={`msong__sec msong__sec--${s.kind}`}
            style={{ width: `${(s.bars / total) * 100}%` }}
            title={`${KIND_NAMES[s.kind]}: ${s.bars} bars`}
          >
            {/* The name only where it fits whole (about 7 px a letter in a 680 px wide graph). */}
            {(s.bars / total) * 680 >= KIND_NAMES[s.kind].length * 7 + 8 ? KIND_NAMES[s.kind] : ''}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="The song's energy">
        <path d={`${path} L${W},${H} L0,${H} Z`} className="msong__area" />
        <path d={path} className="msong__line" />
      </svg>
    </div>
  );
}

/** Taking just the chords, the groove or the tempo into the style that is open. */
function UseInOpen({ a, style }: { a: SongAnalysis; style: Style }) {
  const useChords = () => {
    change((s) => ({ ...s, song: chordsSong(a, s) }));
    toast("The song's chords are in the Song, part by part. Undo takes them back.");
  };
  const useGroove = () => {
    const { ui } = getState();
    const sec = style.sections[ui.section];
    const track = style.tracks.find((t) => t.part === 'rhythm1');
    if (!sec || !track) {
      toast('Choose a section with a Rhythm 1 part first.');
      return;
    }
    setNotes(ui.section, track.id, () => grooveNotes(a.drums, sec.bars, barTicks(style)));
    toast(`The groove is in ${sectionName(ui.section)}, Rhythm 1. Undo takes it back.`);
  };
  return (
    <>
      <button className="btn" onClick={useChords} disabled={!a.chords.some((c) => c.name)}>
        Use these chords
      </button>
      <button className="btn" onClick={useGroove}>
        Use this drum groove
      </button>
    </>
  );
}

/** A Song for `style` that plays the song's chords bar by bar, on the Mains it has (quiet parts on the first). */
export function chordsSong(a: SongAnalysis, style: Pick<Style, 'sections'>): SongPart[] {
  const has = SECTIONS.filter((s) => style.sections[s]);
  const mains = has.filter((s) => s.startsWith('main'));
  const pool = mains.length ? mains : has;
  if (!pool.length) return [];
  const chords = songChords(a);
  const pick = (s: SongSection, loudest: boolean): SectionId => {
    const want = mainFor(s.kind, s.energy, loudest);
    if (pool.includes(want)) return want;
    const order: SectionId[] = ['mainA', 'mainB', 'mainC', 'mainD'];
    const at = order.indexOf(want);
    return pool.reduce((best, x) => (Math.abs(order.indexOf(x) - at) < Math.abs(order.indexOf(best) - at) ? x : best), pool[0]!);
  };
  const top = Math.max(...a.sections.map((s) => s.energy));
  const sections = a.sections.length ? a.sections : [{ kind: 'verse' as const, start: 0, bars: chords.length, energy: 1, drums: true }];
  return sections.map((s) => {
    const cs = chords.slice(s.start, s.start + s.bars);
    if (!cs[0])
      cs[0] =
        chords
          .slice(0, s.start + 1)
          .reverse()
          .find(Boolean) ?? '';
    return { id: newId('p'), section: pick(s, s.energy >= top), bars: Math.max(1, s.bars), chords: cs };
  });
}
