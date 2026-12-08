// Play live's keys on the screen: the left hand (up to the split point) shaded
// with a line at the split, key names as the keyboard's own screen writes them
// (middle C is C3), and what each hand plays along the top. A phone plays
// them held sideways (the tabs move into the keys' bar so the keys get the
// height); held upright it shows "Turn your phone sideways" instead.

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { LIVE_PART_NAMES, type LivePanel } from '../model';
import { down, noteDown, noteUp, onKeys, connectMidi, midi } from '../play/input';
import { handOf, yamahaName } from '../play/live';
import { isBlack, useCanvasSize } from './canvas';
import { usePhone, usePhoneSideways, usePhoneUpright } from './layout';
import { KeyBed, KeySizeChoice, OctaveShift, TurnSideways, keysFrom, useKeyWidth, whitesThatFit, type KeySize } from './Keyboard';
import { soundName } from './SoundPicker';

let version = 0;
const sub = (l: () => void) =>
  onKeys(() => {
    version++;
    l();
  });
function useKeysDown() {
  useSyncExternalStore(sub, () => version);
  return down;
}

const KEY_WIDTH: Record<KeySize, number> = { small: 34, medium: 44, large: 60 };

function LiveMidi() {
  const [, force] = useState(0);
  useEffect(() => onKeys(() => force((n) => n + 1)), []);
  const m = midi();
  if (m.status === 'unsupported') return null;
  if (m.status === 'on') return <span className="hint lkeys__midi">{m.names.length ? m.names.join(', ') : 'Plug in a keyboard by USB'}</span>;
  return (
    <button className="btn btn--small" onClick={() => void connectMidi()}>
      {m.status === 'denied' ? 'Allow the keyboard again' : 'Use my keyboard (USB)'}
    </button>
  );
}

/** Where the split line goes: the left edge of the first white key above the split, as a share of the keys' width. */
export function splitLineAt(keys: readonly number[], split: number): number | null {
  const whites = keys.filter((p) => !isBlack(p));
  const i = whites.findIndex((p) => p > split);
  if (i <= 0) return null;
  return i / whites.length;
}

/** `lead`: shown first in the keys' bar (the Keyboard / Chord buttons tabs, on a phone held sideways). */
export function LiveKeys({ panel, lead }: { panel: LivePanel; lead?: ReactNode }) {
  if (usePhoneUpright()) return <TurnSideways />;
  return <LiveKeyBed panel={panel} lead={lead} />;
}

function LiveKeyBed({ panel, lead }: { panel: LivePanel; lead?: ReactNode }) {
  const held = useKeysDown();
  const phone = usePhone();
  const sideways = usePhoneSideways();
  const keyWidth = useKeyWidth(KEY_WIDTH);
  const box = useRef<HTMLDivElement>(null);
  const { w } = useCanvasSize(box);
  const whites = whitesThatFit(w, keyWidth, 5, 22);
  // Start where the split shows: from C1 when three octaves fit, else from C2 (Yamaha's names).
  const [low, setLow] = useState<number | null>(null);
  const from = low ?? (whites >= 21 ? 36 : 48);
  const keys = keysFrom(from, whites);
  const top = keys[keys.length - 1] ?? from;
  const line = panel.fullKeyboard ? null : splitLineAt(keys, panel.split);
  const right = [panel.right1, panel.right2].filter((v) => v.on).map((v) => soundName(v.voice));
  const voices = panel.fullKeyboard
    ? `${right.join(' + ') || 'No voice'} on every key`
    : `${panel.left.on ? `${LIVE_PART_NAMES.left}: ${soundName(panel.left.voice)}` : 'Left: chords'} · Split ${yamahaName(panel.split)} · ${right.join(' + ') || 'No right voice'}`;
  return (
    <>
      <div className="tabs keys__bar lkeys__bar">
        {lead}
        <OctaveShift
          range={`${yamahaName(from)}–${yamahaName(top)}`}
          onLower={() => setLow(Math.max(12, from - 12))}
          onHigher={() => setLow(Math.min(96, from + 12))}
          canLower={from > 12}
          canHigher={from < 96}
        />
        {!phone && !sideways && <span className="hint lkeys__voices">{voices}</span>}
        <span className="bar__grow" />
        <KeySizeChoice compact={phone} />
        {!phone && !sideways && <LiveMidi />}
      </div>
      <KeyBed
        boxRef={box}
        className="keys"
        keys={keys}
        name={yamahaName}
        isDown={(p) => held.has(p)}
        isLeft={(p) => handOf(p, panel) === 'left'}
        onDown={noteDown}
        onUp={noteUp}
      >
        {line !== null && <span className="lkeys__split" style={{ left: `${line * 100}%` }} title={`Split point: ${yamahaName(panel.split)}`} />}
      </KeyBed>
    </>
  );
}
