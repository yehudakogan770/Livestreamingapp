// The instruments on the screen, for a tablet, a mouse or fingers: a piano
// (its left side makes the chords when the arranger is on), drum pads, guitar
// strings to strum and chord buttons. Everything played goes where a keyboard
// plugged in would: into the chosen part, recorded while recording.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Chord, ChordType, Track } from '../model';
import { setUi, useApp } from '../store/state';
import { transport } from '../play/transport';
import { down, noteDown, noteUp, onKeys, playChord, connectMidi, midi, computerOctave } from '../play/input';
import { chordName } from '../theory/chords';
import { guitarVoicing, GUITAR_TUNING } from '../theory/patterns';
import { DRUM_KEYS } from './drums';
import { isBlack, NOTE_NAMES, useCanvasSize } from './canvas';
import { useChordName } from './TopBar';
import { usePhone } from './layout';
import { DrumKit } from './DrumKit';

let keysVersion = 0;
const keysSub = (l: () => void) =>
  onKeys(() => {
    keysVersion++;
    l();
  });
function useKeysDown() {
  useSyncExternalStore(keysSub, () => keysVersion);
  return down;
}

/** Pointer velocity from where on a key it was pressed (lower is louder, as on a real key). */
function velocityAt(e: React.PointerEvent, el: HTMLElement) {
  const r = el.getBoundingClientRect();
  const f = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
  return Math.round(60 + f * 60);
}

function MidiButton() {
  const [, force] = useState(0);
  useEffect(() => onKeys(() => force((n) => n + 1)), []);
  const m = midi();
  if (m.status === 'unsupported') return <span className="hint">To play a keyboard plugged in by USB, use Chrome or Edge.</span>;
  if (m.status === 'on')
    return <span className="hint">{m.names.length ? `Keyboard: ${m.names.join(', ')}` : 'Plug in a keyboard by USB: it is found by itself.'}</span>;
  return (
    <button className="btn btn--small" onClick={() => void connectMidi()}>
      {m.status === 'denied' ? 'Allow the keyboard again' : 'Use my keyboard (USB)'}
    </button>
  );
}

export function KeysPanel({ track }: { track: Track }) {
  const { ui } = useApp();
  const held = useKeysDown();
  const phone = usePhone();
  const [low, setLow] = useState(48);
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  // As many keys as fit at a finger's width: three octaves on a computer or
  // tablet, one or two on a phone.
  const octaves = w === 0 ? 3 : Math.max(1, Math.min(3, Math.floor(w / (7 * 34))));
  const span = octaves * 12 + (octaves < 3 ? 1 : 0);
  const whites: number[] = [];
  for (let p = low; p < low + span; p++) if (!isBlack(p)) whites.push(p);
  const pressed = useRef(new Map<number, number>());
  const press = (e: React.PointerEvent, p: number) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    pressed.current.set(e.pointerId, p);
    noteDown(p, velocityAt(e, e.currentTarget as HTMLElement));
  };
  const release = (e: React.PointerEvent) => {
    const p = pressed.current.get(e.pointerId);
    if (p === undefined) return;
    pressed.current.delete(e.pointerId);
    noteUp(p);
  };
  const enter = (e: React.PointerEvent, p: number) => {
    // Sliding across the keys plays each one (a glissando).
    if (!pressed.current.has(e.pointerId) || e.buttons === 0) return;
    release(e);
    press(e, p);
  };
  const leftHand = ui.arranger && ui.rec === 'off';
  return (
    <>
      <div className="tabs" style={{ position: 'absolute', top: 0, left: 0, right: 0, borderBottom: 'none' }}>
        <button className="btn btn--small" onClick={() => setLow((l) => Math.max(12, l - 12))} aria-label="Lower octave">
          −
        </button>
        <button className="btn btn--small" onClick={() => setLow((l) => Math.min(84, l + 12))} aria-label="Higher octave">
          +
        </button>
        <span className="hint">{`C${low / 12 - 1}`}</span>
        <label className="bar__group" title="Keys left of the split make the chord the style follows">
          <input type="checkbox" checked={ui.arranger} onChange={(e) => setUi({ arranger: e.target.checked })} />
          <span className="bar__label">Left hand plays chords</span>
        </label>
        {!phone && (
          <span className="hint">
            Playing: {track.name}. Computer keys A–K play notes (Z / X: octave {computerOctave()}).
          </span>
        )}
        <span className="bar__grow" />
        <MidiButton />
      </div>
      <div ref={box} className="keys" style={{ top: 40 }} onPointerUp={release} onPointerCancel={release} onPointerLeave={release}>
        {whites.map((p) => {
          const black = p + 1;
          const hasBlack = isBlack(black) && black < low + span;
          return (
            <div
              key={p}
              className="key"
              data-down={held.has(p)}
              data-left={leftHand && p < ui.split}
              onPointerDown={(e) => press(e, p)}
              onPointerEnter={(e) => enter(e, p)}
            >
              {p % 12 === 0 && <span className="key__label">{`C${p / 12 - 1}`}</span>}
              {hasBlack && (
                <div
                  className="key key--black"
                  style={{ left: '62%', width: '76%' }}
                  data-down={held.has(black)}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    press(e, black);
                  }}
                  onPointerEnter={(e) => {
                    e.stopPropagation();
                    enter(e, black);
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

const PAD_GROUPS = [
  ['kit', 'Kit pads'],
  ['perc', 'Percussion'],
  ['fx', 'Effects'],
] as const;

export function PadsPanel({ track }: { track: Track }) {
  const phone = usePhone();
  const [group, setGroup] = useState<'kit' | 'perc' | 'fx'>('kit');
  const [view, setView] = useState<'kit' | 'pads'>('kit');
  const [hit, setHit] = useState<number | null>(null);
  const drums = track.part.startsWith('rhythm');
  const strike = (e: React.PointerEvent, p: number) => {
    e.preventDefault();
    setHit(p);
    setTimeout(() => setHit((h) => (h === p ? null : h)), 120);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // Harder toward the middle of the pad.
    const dx = Math.abs(e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = Math.abs(e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const vel = Math.round(127 - Math.min(1, Math.hypot(dx, dy)) * 50);
    void transport.hit(track, p, vel);
  };
  if (!drums) {
    return (
      <p className="hint" style={{ padding: 12 }}>
        Drum pads play a drum part. Choose Rhythm 1 or Rhythm 2 above.
      </p>
    );
  }
  // A phone shows one group of pads at a time, four across.
  const keys = phone ? DRUM_KEYS.filter((k) => k.group === group) : DRUM_KEYS;
  const choose = (
    <div className="tabs pads__groups" role="tablist" aria-label="Pads">
      <button className="tab" role="tab" aria-selected={view === 'kit'} onClick={() => setView('kit')}>
        Drum kit
      </button>
      {(phone ? PAD_GROUPS : ([['all', 'Pads']] as const)).map(([id, label]) => (
        <button
          key={id}
          className="tab"
          role="tab"
          aria-selected={view === 'pads' && (id === 'all' || group === id)}
          onClick={() => {
            setView('pads');
            if (id !== 'all') setGroup(id);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
  if (view === 'kit')
    return (
      <>
        {choose}
        <DrumKit track={track} />
      </>
    );
  return (
    <>
      {choose}
      <div className={phone ? 'pads pads--phone' : 'pads pads--below'}>
        {keys.map((k) => (
          <button key={k.pitch} className="pad" data-group={k.group} data-down={hit === k.pitch} onPointerDown={(e) => strike(e, k.pitch)}>
            {k.name}
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * Guitar: swipe across the strings to strum the chord (each string sounds as
 * the finger crosses it). The chord follows the left hand or the chord
 * buttons; while recording a part it is the chord the style is written over.
 * Notes ring until the next strum or Mute, so they are recorded as regular
 * notes with their real length, and play right on a keyboard.
 */
export function GuitarPanel({ track }: { track: Track }) {
  const { style, ui } = useApp();
  const chordLabel = useChordName();
  const box = useRef<HTMLDivElement>(null);
  const ringing = useRef(new Set<number>());
  const lastY = useRef<number | null>(null);
  const [lit, setLit] = useState<Set<number>>(new Set());
  const recording = ui.rec !== 'off';
  const chord: Chord = recording && style ? style.source : transport.chord;
  const voicing = guitarVoicing(chord);
  // Each string's pitch, low E first (null: not played in this chord).
  const strings = voicing.frets.map((f, i) => (f === null ? null : GUITAR_TUNING[i]! + f));
  const yOf = (i: number, h: number) => ((strings.length - i - 0.5) / strings.length) * h;

  const mute = () => {
    for (const p of ringing.current) noteUp(p);
    ringing.current.clear();
    setLit(new Set());
  };
  const sound = (i: number, vel: number) => {
    const p = strings[i];
    if (p === null || p === undefined) return;
    if (ringing.current.has(p)) noteUp(p);
    noteDown(p, vel);
    ringing.current.add(p);
    setLit((s) => new Set(s).add(i));
    setTimeout(
      () =>
        setLit((s) => {
          const n = new Set(s);
          n.delete(i);
          return n;
        }),
      140,
    );
  };
  const crossing = (y0: number, y1: number, vel: number) => {
    const h = box.current!.getBoundingClientRect().height;
    const lo = Math.min(y0, y1);
    const hi = Math.max(y0, y1);
    const order = strings.map((_, i) => i).filter((i) => yOf(i, h) > lo && yOf(i, h) <= hi);
    if (y1 < y0) order.reverse();
    for (const i of order) sound(i, vel);
  };
  const strumAll = (dir: 'down' | 'up') => {
    mute();
    const idx = strings.map((_, i) => i);
    if (dir === 'up') idx.reverse();
    idx.forEach((i, k) => setTimeout(() => sound(i, dir === 'down' ? 104 : 88), k * 12));
  };
  useEffect(() => () => mute(), []);

  return (
    <div className="guitar">
      <div
        ref={box}
        className="strings"
        aria-label={`Guitar strings: ${chordLabel}`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          // A new strum stops the strings still ringing (as a real hand does).
          mute();
          lastY.current = e.clientY - r.top;
        }}
        onPointerMove={(e) => {
          if (lastY.current === null) return;
          const r = e.currentTarget.getBoundingClientRect();
          const yy = e.clientY - r.top;
          const speed = Math.abs(yy - lastY.current);
          crossing(lastY.current, yy, Math.round(Math.min(127, 70 + speed * 2)));
          lastY.current = yy;
        }}
        onPointerUp={() => (lastY.current = null)}
        onPointerCancel={() => (lastY.current = null)}
      >
        {strings.map((p, i) => (
          <div
            key={i}
            className="string"
            data-down={lit.has(i)}
            style={{ top: `calc(${((strings.length - i - 0.5) / strings.length) * 100}% - 1px)`, opacity: p === null ? 0.25 : 1, height: 1 + (6 - i) * 0.4 }}
          />
        ))}
      </div>
      <div className="guitar__side">
        <div className="chord-now" style={{ fontSize: 22 }}>
          {chordName(chord)}
        </div>
        <span className="hint">
          {recording
            ? `Recording over ${chordName(chord)}: the style moves it to every chord.`
            : 'Swipe down or up across the strings. The chord follows your left hand or the chord buttons.'}
        </span>
        <button className="btn" onClick={() => strumAll('down')}>
          Strum down
        </button>
        <button className="btn" onClick={() => strumAll('up')}>
          Strum up
        </button>
        <button className="btn" onClick={mute}>
          Mute strings
        </button>
        <span className="hint">Frets: {voicing.frets.map((f) => (f === null ? 'x' : f)).join(' ')}</span>
        <span className="hint">Playing: {track.name}</span>
      </div>
    </div>
  );
}

const KEY_CHORDS: { label: string; degree: number; type: ChordType }[] = [
  { label: 'I', degree: 0, type: 'maj' },
  { label: 'ii', degree: 2, type: 'min' },
  { label: 'iii', degree: 4, type: 'min' },
  { label: 'IV', degree: 5, type: 'maj' },
  { label: 'V', degree: 7, type: 'maj' },
  { label: 'vi', degree: 9, type: 'min' },
  { label: 'vii°', degree: 11, type: 'dim' },
];
const MORE: { degree: number; type: ChordType }[] = [
  { degree: 0, type: 'maj7' },
  { degree: 2, type: 'min7' },
  { degree: 4, type: 'min7' },
  { degree: 5, type: 'maj7' },
  { degree: 7, type: '7' },
  { degree: 9, type: 'min7' },
  { degree: 11, type: 'min7b5' },
  { degree: 0, type: 'sus4' },
  { degree: 2, type: '7' },
  { degree: 4, type: '7' },
  { degree: 5, type: 'min' },
  { degree: 7, type: 'sus4' },
  { degree: 10, type: 'maj' },
  { degree: 8, type: 'maj' },
];

/** Chord buttons in a key (for a tablet, or with no keyboard): the style follows them. */
export function ChordsPanel() {
  const [key, setKey] = useState(0);
  const now = useChordName();
  const all = [...KEY_CHORDS.map((c) => ({ degree: c.degree, type: c.type })), ...MORE];
  return (
    <>
      <div className="tabs" style={{ position: 'absolute', top: 0, left: 0, right: 0, borderBottom: 'none' }}>
        <label className="bar__group">
          <span className="bar__label">Key</span>
          <select className="input" value={key} onChange={(e) => setKey(Number(e.target.value))}>
            {NOTE_NAMES.map((n, i) => (
              <option key={n} value={i}>
                {chordName({ root: i, type: 'maj' })}
              </option>
            ))}
          </select>
        </label>
        <span className="hint">Tap a chord: the style plays in it until the next one.</span>
      </div>
      <div className="chordpads" style={{ top: 44 }}>
        {all.map((c, i) => {
          const chord: Chord = { root: (key + c.degree) % 12, type: c.type };
          const name = chordName(chord);
          return (
            <button key={i} className="chordpad" aria-pressed={name === now} onPointerDown={() => playChord(chord)}>
              {name}
            </button>
          );
        })}
      </div>
    </>
  );
}
