import { describe, expect, it } from 'vitest';
import { HighlightPicker, type Moment, type Sample } from './autoHighlights';

/** Feeds a sample every 500 ms; returns the moments found. */
function run(p: HighlightPicker, from: number, to: number, at: (t: number) => Partial<Sample>): Moment[] {
  const out: Moment[] = [];
  for (let t = from; t < to; t += 500) {
    const m = p.push({ at: t, momentary: -24, chat: 0, ...at(t) });
    if (m) out.push(m);
  }
  return out;
}

describe('automatic highlights', () => {
  it('keeps a cheer: the room much louder than usual for a moment', () => {
    const p = new HighlightPicker();
    expect(run(p, 0, 60_000, () => ({}))).toEqual([]);
    const cheer = run(p, 60_000, 66_000, (t) => ({ momentary: t < 64_000 ? -12 : -24 }));
    expect(cheer).toEqual([{ at: 60_000, kind: 'loud', label: 'Crowd' }]);
  });

  it('ignores a short bang, a show that is loud all the time, and the first seconds', () => {
    const p = new HighlightPicker();
    // At the start there is no usual level yet.
    expect(run(p, 0, 5000, () => ({ momentary: -10 }))).toEqual([]);
    run(p, 5000, 60_000, () => ({}));
    // A door slam: half a second.
    expect(run(p, 60_000, 62_000, (t) => ({ momentary: t === 60_000 ? -8 : -24 }))).toEqual([]);
    // Loud music all along is the usual level, not a moment.
    const music = new HighlightPicker();
    expect(run(music, 0, 120_000, () => ({ momentary: -10 }))).toEqual([]);
  });

  it('a silent room getting a little noise is not a moment', () => {
    const p = new HighlightPicker();
    run(p, 0, 60_000, () => ({ momentary: -Infinity }));
    expect(run(p, 60_000, 65_000, () => ({ momentary: -40 }))).toEqual([]);
    expect(run(p, 65_000, 70_000, () => ({ momentary: -20 }))[0]?.kind).toBe('loud');
  });

  it('keeps the moment the chat suddenly gets busy', () => {
    const p = new HighlightPicker();
    // A message every 5 seconds is the usual pace.
    run(p, 0, 90_000, (t) => ({ chat: t % 5000 === 0 ? 1 : 0 }));
    const burst = run(p, 90_000, 96_000, () => ({ chat: 2 }));
    expect(burst).toHaveLength(1);
    expect(burst[0]!.kind).toBe('chat');
  });

  it('a chat that is always busy is not a moment', () => {
    const p = new HighlightPicker();
    expect(run(p, 30_000, 150_000, () => ({ chat: 2 })).slice(1)).toEqual([]);
  });

  it('keeps a Super Chat or raid at once', () => {
    const p = new HighlightPicker();
    expect(p.push({ at: 1000, momentary: -24, chat: 1, support: 'Super Chat' })).toEqual({ at: 1000, kind: 'support', label: 'Super Chat' });
  });

  it('one cheer is one highlight: nothing more for 45 seconds', () => {
    const p = new HighlightPicker();
    run(p, 0, 60_000, () => ({}));
    const found = run(p, 60_000, 100_000, (t) => ({ momentary: -12, support: t === 70_000 ? 'Raid' : undefined }));
    expect(found).toHaveLength(1);
    expect(p.push({ at: 107_000, momentary: -24, chat: 0, support: 'Raid' })?.kind).toBe('support');
  });
});
