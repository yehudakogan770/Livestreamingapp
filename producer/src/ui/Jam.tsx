// The Jam: a button on Play live that records playing along with the style
// (sections, chords, the hands) into a song, and the window that keeps it
// once the Jam ends (play/jam.ts, app/jam.ts).

import './clips.css';
import { useEffect, useState } from 'react';
import { jam, type JamState } from '../play/jam';
import { applyJam, jamStartBar, type JamPlace } from '../app/jam';
import { change, getState, setUi, toast, useApp } from '../store/state';
import { Dialog } from './Dialog';
import { usePosition } from './TopBar';
import { setSongMode } from './songMode';
import { sectionName } from './sectionNames';
import { transport } from '../play/transport';

/** Follow the Jam recorder (its state and finished Jam). */
export function useJam() {
  const [, force] = useState(0);
  useEffect(() => jam.subscribe(() => force((n) => n + 1)), []);
  return jam;
}

const LABEL: Record<JamState, string> = {
  off: 'Jam',
  armed: 'Jam: waiting for Start',
  waiting: 'Jam: starts with the next section',
  on: 'End Jam',
};

/**
 * The Jam button: press it, play along, press it again (or stop the style)
 * and what was played becomes a song. `short`: the small form for a phone.
 */
export function JamButton({ short = false }: { short?: boolean }) {
  const j = useJam();
  const pos = usePosition();
  const on = j.state === 'on';
  const bars = on && pos.state !== 'stopped' && j.startedAt ? jamBars(j.startedAt) : null;
  return (
    <button
      className={`btn btn--rec jam__btn${short ? ' jam__btn--short' : ''}`}
      aria-pressed={j.state !== 'off'}
      data-state={j.state}
      title={
        j.state === 'off'
          ? 'Record playing along with the style (sections, fills, chords and the notes you play) into a song you can fix in Clips'
          : j.state === 'on'
            ? 'End the Jam here and keep it'
            : 'Stop waiting'
      }
      onClick={() => j.toggle()}
    >
      <span className="jam__dot" aria-hidden="true" />
      {short ? (on ? 'End' : 'Jam') : LABEL[j.state]}
      {bars !== null && !short && <span className="jam__bars">Bar {bars}</span>}
    </button>
  );
}

/** The bar of the Jam being played (1 for its first), as the transport hears it. */
function jamBars(startedAt: number): number {
  const s = getState().style;
  if (!s) return 0;
  const now = transport.ctx?.currentTime ?? startedAt;
  const barSec = (60 / s.tempo) * s.beatsPerBar * (4 / s.beatUnit);
  return Math.max(0, Math.floor((now - startedAt) / barSec)) + 1;
}

/** The window shown when a Jam ends: keep it as the song, after the song, or let it go. */
export function JamDone() {
  const j = useJam();
  const { style } = useApp();
  const r = j.result;
  if (!r || !style) return null;
  const has = !!style.song?.length;
  const keep = (place: JamPlace) => {
    const at = jamStartBar(style, place);
    change((s) => applyJam(s, r, place));
    j.discard();
    setSongMode('clips');
    setUi({ view: 'song' });
    toast(place === 'replace' ? 'The Jam is the song now. Undo brings back the song before.' : `The Jam was added after the song, from bar ${at + 1}.`);
  };
  const sections = [...new Set(r.parts.map((p) => sectionName(p.section)))];
  return (
    <Dialog label="Keep the Jam" onClose={() => j.discard()} className="dialog jam__done">
      <h2>Keep the Jam?</h2>
      <p>
        {r.bars} {r.bars === 1 ? 'bar' : 'bars'} in {r.parts.length} {r.parts.length === 1 ? 'part' : 'parts'} ({sections.slice(0, 6).join(', ')}
        {sections.length > 6 ? '…' : ''}), {r.chords} {r.chords === 1 ? 'chord' : 'chords'}
        {r.notes ? `, ${r.notes} ${r.notes === 1 ? 'note' : 'notes'} played on ${r.tracks.map((t) => t.name).join(' and ')}` : ''}. It opens in Clips, where every
        part, chord and note can be fixed.
      </p>
      <div className="dialog__foot">
        <button className="btn" onClick={() => j.discard()}>
          Discard
        </button>
        {has && (
          <button className="btn" onClick={() => keep('append')}>
            Add after the song
          </button>
        )}
        <button className="btn btn--primary" data-autofocus onClick={() => keep('replace')}>
          {has ? 'Use as the song' : 'Make it the song'}
        </button>
      </div>
    </Dialog>
  );
}
