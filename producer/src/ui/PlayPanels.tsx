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
import { NOTE_NAMES, useCanvasSize } from './canvas';
import { useChordName } from './TopBar';
import { useCompact, usePhone, usePhoneSideways, usePhoneUpright, useTouch } from './layout';
import { KeyBed, KeySizeChoice, OctaveShift, TurnSideways, keysFrom, useKeyWidth, whitesThatFit, type KeySize } from './Keyboard';
import { DrumKit } from './DrumKit';
import { KeySoundPicker, keySoundLabel } from './KeySoundPicker';
import { soundName } from './SoundPicker';
import { ArpSwitch, ScaleKeyBed, setScaleLock, setTrackArp } from './Helpers';
import { arpOf } from '../theory/arp';
import { scaleNotes, scaleTitle } from '../theory/scales';
import { onRepeatChange, padRepeat, repeatSettings, repeating, setRepeat } from '../play/noteRepeat';
import { ROLL_RATES, ROLL_RATE_NAMES, type RollRate } from '../theory/roll';
import { layersOf } from '../app/layers';

/** Note repeat for the pads and drum keys: on or off, and its rate. */
export function RepeatControl() {
  const r = useSyncExternalStore(onRepeatChange, repeatSettings);
  return (
    <span className="pads__repeat">
      <button
        className="btn btn--small"
        aria-pressed={r.on}
        title="Note repeat: a held pad or drum key strikes again and again, on the beat"
        onClick={() => setRepeat({ on: !r.on })}
      >
        Repeat
      </button>
      <select className="input input--small" aria-label="Note repeat rate" value={r.rate} onChange={(e) => setRepeat({ rate: e.target.value as RollRate })}>
        {ROLL_RATES.map((id) => (
          <option key={id} value={id}>
            {ROLL_RATE_NAMES[id]}
          </option>
        ))}
      </select>
    </span>
  );
}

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

/** Key width (CSS pixels, at least) for each key size: Medium and Large are thumb-sized. */
const KEY_WIDTH: Record<KeySize, number> = { small: 34, medium: 44, large: 60 };

const sciName = (p: number) => `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 1}`;

/** `live`: on Play live, where the left hand always makes the chords (no switch for it). */
export function KeysPanel({ track, live = false }: { track: Track; live?: boolean }) {
  // A phone held upright: no keys too small to play, a hint to turn it.
  if (usePhoneUpright()) return <TurnSideways />;
  return <KeysPanelKeys track={track} live={live} />;
}

function KeysPanelKeys({ track, live }: { track: Track; live: boolean }) {
  const { ui, style } = useApp();
  // Scale lock's fold: only the scale's notes, as many keys as white keys would fit.
  const lock = style?.scale ?? null;
  const fold = !!lock?.fold;
  const held = useKeysDown();
  const phone = usePhone();
  const sideways = usePhoneSideways();
  const compact = useCompact();
  const keyWidth = useKeyWidth(KEY_WIDTH);
  const [low, setLow] = useState(48);
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  // As many keys as fit at the key size (up to three octaves): about an
  // octave and a half on a phone held sideways.
  const whites = whitesThatFit(w, keyWidth, 5, 22);
  const keys = keysFrom(low, whites);
  const folded = fold && lock ? scaleNotes(lock.root, lock.scale, low, 127).slice(0, whites) : null;
  const top = (folded ?? keys)[(folded ?? keys).length - 1] ?? low;
  const leftHand = ui.arranger && ui.rec === 'off';
  return (
    <>
      <div className="tabs keys__bar" style={{ position: 'absolute', top: 0, left: 0, right: 0, borderBottom: 'none' }}>
        <OctaveShift
          range={`${sciName(low)}–${sciName(top)}`}
          onLower={() => setLow((l) => Math.max(12, l - 12))}
          onHigher={() => setLow((l) => Math.min(96, l + 12))}
          canLower={low > 12}
          canHigher={low < 96}
        />
        {!live && (
          <label className="bar__group" title="Keys left of the split make the chord the style follows">
            <input type="checkbox" checked={ui.arranger} onChange={(e) => setUi({ arranger: e.target.checked })} />
            <span className="bar__label">{phone || sideways ? 'Chords' : compact ? 'Left hand chords' : 'Left hand plays chords'}</span>
          </label>
        )}
        {!compact && (
          <span className="hint keys__hint">
            Right hand: {track.name}. Computer keys A–K play notes (Z / X: octave {computerOctave()}).
          </span>
        )}
        <span className="bar__grow" />
        {!live && !track.part.startsWith('rhythm') && <ArpSwitch arp={arpOf(track)} onChange={(p) => setTrackArp(track, p)} />}
        {lock && (
          <button
            className="btn btn--small"
            aria-pressed={fold}
            title={`Show only the notes of ${scaleTitle(lock.root, lock.scale)}`}
            onClick={() => setScaleLock({ ...lock, fold: !fold })}
          >
            {phone ? 'Scale' : `${scaleTitle(lock.root, lock.scale)} keys`}
          </button>
        )}
        <KeySizeChoice compact={phone} />
        {!phone && !sideways && <MidiButton />}
      </div>
      {folded && lock ? (
        <ScaleKeyBed boxRef={box} notes={folded} root={lock.root} name={sciName} isDown={(p) => held.has(p)} onDown={noteDown} onUp={noteUp} />
      ) : (
        <KeyBed
          boxRef={box}
          className="keys"
          keys={keys}
          name={sciName}
          isDown={(p) => held.has(p)}
          isLeft={(p) => leftHand && p < ui.split}
          onDown={noteDown}
          onUp={noteUp}
        />
      )}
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
  // Fingers (a phone, a tablet): one group of pads at a time, so each is big enough to hit.
  const grouped = useTouch() || phone;
  const [group, setGroup] = useState<'kit' | 'perc' | 'fx'>('kit');
  const [view, setView] = useState<'kit' | 'pads'>('kit');
  const [hit, setHit] = useState<number | null>(null);
  // Choosing sounds: a tap on a pad opens its sound instead of playing it.
  const [choosing, setChoosing] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const hold = useRef<{ timer: ReturnType<typeof setTimeout>; pointer: number } | null>(null);
  const drums = track.part.startsWith('rhythm');
  const endHold = () => {
    if (hold.current) clearTimeout(hold.current.timer);
    hold.current = null;
  };
  useEffect(() => endHold, []);
  // Pads held with note repeat on, by pointer: let go, they stop.
  const repeats = useRef(new Map<number, number>());
  useEffect(() => () => repeats.current.forEach((p) => padRepeat.up(p)), []);
  const strike = (e: React.PointerEvent, p: number) => {
    e.preventDefault();
    if (choosing) {
      setPicking(p);
      return;
    }
    if (repeating(track)) {
      setHit(p);
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const dx = Math.abs(e.clientX - (r.left + r.width / 2)) / (r.width / 2);
      const dy = Math.abs(e.clientY - (r.top + r.height / 2)) / (r.height / 2);
      repeats.current.set(e.pointerId, p);
      padRepeat.down(track, p, Math.round(127 - Math.min(1, Math.hypot(dx, dy)) * 50));
      return;
    }
    setHit(p);
    setTimeout(() => setHit((h) => (h === p ? null : h)), 120);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // Harder toward the middle of the pad.
    const dx = Math.abs(e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = Math.abs(e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const vel = Math.round(127 - Math.min(1, Math.hypot(dx, dy)) * 50);
    void transport.hit(track, p, vel);
    // Held down: choose the pad's sound.
    endHold();
    hold.current = { pointer: e.pointerId, timer: setTimeout(() => (endHold(), setPicking(p)), 600) };
  };
  const letGo = (e: React.PointerEvent) => {
    if (hold.current?.pointer === e.pointerId) endHold();
    const p = repeats.current.get(e.pointerId);
    if (p !== undefined) {
      repeats.current.delete(e.pointerId);
      padRepeat.up(p);
      setHit((h) => (h === p ? null : h));
    }
  };
  if (!drums) {
    return (
      <p className="hint" style={{ padding: 12 }}>
        Drum pads play a drum part. Choose Rhythm 1 or Rhythm 2 above.
      </p>
    );
  }
  // A phone shows one group of pads at a time, four across (a tablet, eight across).
  const keys = grouped ? DRUM_KEYS.filter((k) => k.group === group) : DRUM_KEYS;
  const choose = (
    <div className="tabs pads__groups" role="tablist" aria-label="Pads">
      <button className="tab" role="tab" aria-selected={view === 'kit'} onClick={() => (setView('kit'), setChoosing(false))}>
        Drum kit
      </button>
      {(grouped ? PAD_GROUPS : ([['all', 'Pads']] as const)).map(([id, label]) => (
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
      <span className="bar__grow" />
      {!choosing && <RepeatControl />}
      {choosing && !phone && <span className="hint">Tap a pad to choose its sound.</span>}
      <button
        className="btn btn--small pads__choose"
        aria-pressed={choosing}
        title="Choose the sound of each pad: any drum of any kit"
        onClick={() => {
          setChoosing((c) => !c);
          setView('pads');
        }}
      >
        {choosing ? 'Done' : phone ? 'Sounds' : 'Choose sounds'}
      </button>
    </div>
  );
  const picker = picking !== null && <KeySoundPicker track={track} pitch={picking} onClose={() => setPicking(null)} />;
  if (view === 'kit')
    return (
      <>
        {choose}
        <DrumKit track={track} />
        {picker}
      </>
    );
  return (
    <>
      {choose}
      <div className={phone ? 'pads pads--phone' : 'pads pads--below'} data-choosing={choosing} onContextMenu={(e) => e.preventDefault()}>
        {keys.map((k) => {
          const own = track.keySounds?.[k.pitch];
          const layers = layersOf(track, k.pitch).length;
          return (
            <button
              key={k.pitch}
              className="pad"
              data-group={k.group}
              data-down={hit === k.pitch}
              data-own={!!own || layers > 0}
              aria-label={own ? `${k.name}: ${keySoundLabel(own)}` : k.name}
              onPointerDown={(e) => strike(e, k.pitch)}
              onPointerUp={letGo}
              onPointerCancel={letGo}
              onPointerLeave={letGo}
            >
              <span className="pad__name">{k.name}</span>
              {(own || layers > 0) && (
                <span className="pad__sound">
                  {own ? (own.pitch === k.pitch ? soundName(own.voice) : keySoundLabel(own)) : ''}
                  {layers > 0 && `${own ? ' ' : ''}+${layers} layer${layers === 1 ? '' : 's'}`}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {picker}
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
