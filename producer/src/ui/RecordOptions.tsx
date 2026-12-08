// How recording works: tidy timing onto a grid, keep what is there, count in.

import { setUi, useApp } from '../store/state';

export function RecordOptions() {
  const { ui } = useApp();
  return (
    <>
      <label className="bar__group" title="Recorded notes are moved onto this grid">
        <input type="checkbox" checked={ui.tidy} onChange={(e) => setUi({ tidy: e.target.checked })} />
        <span className="bar__label">Tidy timing to</span>
      </label>
      <select className="input" aria-label="Grid" value={ui.grid} onChange={(e) => setUi({ grid: Number(e.target.value) })}>
        <option value={480}>1/4</option>
        <option value={240}>1/8</option>
        <option value={160}>1/8 triplet</option>
        <option value={120}>1/16</option>
        <option value={80}>1/16 triplet</option>
        <option value={60}>1/32</option>
      </select>
      <label className="bar__group" title="New recordings add to what is there">
        <input type="checkbox" checked={ui.overdub} onChange={(e) => setUi({ overdub: e.target.checked })} />
        <span className="bar__label">Keep what is there</span>
      </label>
      <label className="bar__group">
        <input type="checkbox" checked={ui.countIn} onChange={(e) => setUi({ countIn: e.target.checked })} />
        <span className="bar__label">Count in</span>
      </label>
    </>
  );
}
