// "Make parts for me": fills the chosen parts of a section from a kind of
// beat (they replace what those parts had; Undo brings it back).

import { useState } from 'react';
import type { SectionId, Style } from '../model';
import { change, useApp } from '../store/state';
import { GENRES, makeParts, type Genre, type MakeChoice } from '../app/starter';
import { Dialog } from './Dialog';
import { sectionName } from './sectionNames';

/**
 * The beat that suits `style` best: the kind of music it was started from
 * (a style started from "Pop" is called Pop), else the one in its time
 * signature nearest its tempo, else the one nearest its tempo.
 */
export function defaultBeat(style: Pick<Style, 'name' | 'tempo' | 'beatsPerBar' | 'beatUnit'> | null, genres: Genre[] = GENRES): string {
  if (!genres.length) return 'house';
  if (!style) return genres[0]!.id;
  const name = style.name.trim().toLowerCase();
  const sig = `${style.beatsPerBar}/${style.beatUnit}`;
  const named = genres.find((g) => g.name.toLowerCase() === name) ?? genres.find((g) => name.startsWith(g.name.toLowerCase()) && g.beat === sig);
  if (named && named.beat === sig) return named.id;
  const same = genres.filter((g) => g.beat === sig);
  const pool = same.length ? same : genres;
  return pool.reduce((best, g) => (Math.abs(g.tempo - style.tempo) < Math.abs(best.tempo - style.tempo) ? g : best)).id;
}

export function Generate({ section, onClose }: { section: SectionId; onClose: () => void }) {
  const { style } = useApp();
  const slow = (style?.tempo ?? 120) < 90;
  const [c, setC] = useState<MakeChoice>(() => ({
    beat: defaultBeat(style),
    drums: true,
    bass: true,
    chords: true,
    pad: slow,
    phrase: false,
    buildUp: section.startsWith('fill') || section === 'break',
  }));
  const box = (key: keyof Omit<MakeChoice, 'beat'>, label: string) => (
    <label className="bar__group">
      <input type="checkbox" checked={c[key]} onChange={(e) => setC({ ...c, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <Dialog label="Make parts for me" onClose={onClose}>
      <h2>Make parts for {sectionName(section)}</h2>
      <p>The parts you choose are made to fit the beat and replace what they have now. Undo brings them back.</p>
      <label className="field">
        <span>Beat</span>
        <select className="input" value={c.beat} onChange={(e) => setC({ ...c, beat: e.target.value })}>
          {GENRES.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} ({g.beat})
            </option>
          ))}
        </select>
      </label>
      {box('drums', 'Drums (Rhythm 1)')}
      {box('buildUp', 'End with a snare build-up')}
      {box('bass', 'Bass following the kick drum')}
      {box('chords', 'Chords (Chord 1)')}
      {box('pad', slow ? 'Soft pad (added for slow music)' : 'Soft pad')}
      {box('phrase', 'A riff (Phrase 1)')}
      <div className="dialog__foot">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn btn--primary"
          onClick={() => {
            change((s) => makeParts(s, section, c));
            onClose();
          }}
        >
          Make them
        </button>
      </div>
    </Dialog>
  );
}
