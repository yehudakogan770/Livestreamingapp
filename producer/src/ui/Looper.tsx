// Play live's Chord Looper and Section Reset (play/chordLooper.ts): the
// looper's one button and Section Reset in the Play tab, and the bars it
// records (or until pressed again) and Clear in the Setup tab.

import { useSyncExternalStore } from 'react';
import { LOOPER_BARS } from '../play/chordLooper';
import { chordLooper, sectionReset } from '../play/looper';
import { toast } from '../store/state';
import './looper.css';

let version = 0;
const sub = (l: () => void) =>
  chordLooper.subscribe(() => {
    version++;
    l();
  });

export function useLooper() {
  useSyncExternalStore(sub, () => version);
  return chordLooper;
}

/** What pressing the looper's button does now, for its title and the command search. */
export function looperAction(): string {
  switch (chordLooper.state) {
    case 'off':
      return 'Chord Looper: record the chords you play from the next bar line';
    case 'armed':
      return 'Chord Looper: cancel (it is waiting to record)';
    case 'recording':
      return 'Chord Looper: end the recording at the next bar line and loop it';
    case 'looping':
      return 'Chord Looper: stop looping (the loop is kept)';
    case 'ready':
      return 'Chord Looper: loop the chords again from the next bar line';
  }
}

/** Press the looper's button (from the panel or a shortcut), saying what happened. */
export function pressLooper() {
  const before = chordLooper.state;
  chordLooper.press();
  const s = chordLooper.state;
  if (before === 'recording' && s === 'looping')
    toast(`Chord Looper: ${chordLooper.loopBars()} ${chordLooper.loopBars() === 1 ? 'bar' : 'bars'} looping. Your left hand is free.`);
  else if (s === 'armed') toast('Chord Looper: recording starts when the style plays.');
}

/** The looper's button and Section Reset, in the Play tab's grid of buttons. */
export function LooperButtons({ playing }: { playing: boolean }) {
  const l = useLooper();
  const bars = l.loopBars();
  const text =
    l.state === 'recording'
      ? `Rec ${Math.max(1, bars)}${l.bars ? `/${l.bars}` : ''}`
      : l.state === 'looping'
        ? `Loop ${bars} ${bars === 1 ? 'bar' : 'bars'}`
        : l.state === 'armed'
          ? 'Waiting…'
          : l.state === 'ready'
            ? 'Loop ready'
            : 'Chord Looper';
  return (
    <>
      <button
        className="btn lc__btn lc__w3 lc__late looper__btn"
        data-state={l.state}
        aria-pressed={l.state !== 'off'}
        title={looperAction()}
        onClick={pressLooper}
      >
        {text}
      </button>
      <button
        className="btn lc__btn lc__w3 lc__late"
        disabled={!playing}
        title="Section Reset: start the section again from its first bar"
        onClick={() => sectionReset()}
      >
        Section Reset
      </button>
    </>
  );
}

/** The Setup tab's Chord Looper row: how many bars it records, and Clear. */
export function LooperSetup() {
  const l = useLooper();
  return (
    <div className="lc__row looper" role="group" aria-label="Chord Looper">
      <label className="field lc__field">
        <span>Chord Looper records</span>
        <select
          className="input"
          aria-label="Bars the Chord Looper records"
          title="Auto: until you press the button again"
          value={l.bars}
          onChange={(e) => l.setBars(Number(e.target.value))}
        >
          {LOOPER_BARS.map((b) => (
            <option key={b} value={b}>
              {b === 0 ? 'Until pressed again' : `${b} ${b === 1 ? 'bar' : 'bars'}`}
            </option>
          ))}
        </select>
      </label>
      <button className="btn lc__btn" disabled={l.state === 'off'} title="Forget the chord loop" onClick={() => l.clear()}>
        Clear loop
      </button>
    </div>
  );
}
