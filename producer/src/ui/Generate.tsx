// "Make parts for me": fills the chosen parts of a section from a kind of
// beat (they replace what those parts had; Undo brings it back).

import { useState } from 'react';
import type { SectionId } from '../model';
import { SECTION_LABELS } from '../model';
import { change, useApp } from '../store/state';
import { GENRES, makeParts, type MakeChoice } from '../app/starter';

export function Generate({ section, onClose }: { section: SectionId; onClose: () => void }) {
  const { style } = useApp();
  const slow = (style?.tempo ?? 120) < 90;
  const [c, setC] = useState<MakeChoice>({
    beat: GENRES[0]?.id ?? 'house',
    drums: true,
    bass: true,
    chords: true,
    pad: slow,
    phrase: false,
    buildUp: section.startsWith('fill') || section === 'break',
  });
  const box = (key: keyof Omit<MakeChoice, 'beat'>, label: string) => (
    <label className="bar__group">
      <input type="checkbox" checked={c[key]} onChange={(e) => setC({ ...c, [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Make parts for me">
        <h2>Make parts for {SECTION_LABELS[section]}</h2>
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
      </div>
    </div>
  );
}
