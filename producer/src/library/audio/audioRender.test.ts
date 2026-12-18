import { describe, expect, it } from 'vitest';
import { measure } from '../../audio/mastering/mastering';
import { allAudioItems, audioItem } from './audioCatalog';
import { finishShot, itemOfAudioId, libraryAudioId, loopMastering, recipeStyle, renderFxItem, secondPass } from './audioRender';

const peakDb = (chs: Float32Array[]) => {
  let p = 0;
  for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]!));
  return 20 * Math.log10(p);
};

describe('rendering the audio library', () => {
  it('keeps each item under an audio id made from it, which leads back to it', () => {
    for (const x of allAudioItems()) {
      const id = libraryAudioId(x);
      expect(id).toMatch(/^[\w-]{1,100}$/);
      expect(itemOfAudioId(id)).toBe(x);
    }
    expect(itemOfAudioId('au-lib-aud-house-drums-1-v0')).toBeUndefined();
    expect(itemOfAudioId('au-1234')).toBeUndefined();
  });

  it('draws a note recipe with one track a layer, its ghost kick muted, at the item’s tempo', () => {
    const x = audioItem('aud-house-bass-1')!;
    const s = recipeStyle(x);
    expect(s.tempo).toBe(x.bpm);
    expect(x.recipe.kind).toBe('notes');
    if (x.recipe.kind !== 'notes') return;
    expect(s.tracks).toHaveLength(x.recipe.layers.length);
    expect(s.tracks.map((t) => t.mute)).toEqual(x.recipe.layers.map((l) => !!l.ghost));
    expect(s.tracks[0]!.fx?.duck?.on).toBe(true);
    expect(s.tracks[0]!.voice).toBe(x.recipe.layers[0]!.sound);
    expect(s.mixer?.delay).toBeTruthy();
    expect(loopMastering(x).target).toBe(x.loudness);
    expect(loopMastering(x).ceiling).toBe(-1);
  });

  it('keeps a loop’s second pass, with the first pass’s ring at its start (no seam where it goes round)', () => {
    const lead = 50;
    const pass = 400;
    // A hit at the start of each pass that rings for 300 frames past the pass's end.
    const ch = new Float32Array(lead + pass * 2 + 300);
    for (const at of [lead, lead + pass]) for (let i = 0; i < pass + 300; i++) ch[at + i]! += Math.exp(-i / 200) * 0.5;
    const [out] = secondPass([ch], lead, pass);
    expect(out!.length).toBe(pass);
    // Its start has the hit and the last pass's ring; its end runs on into its start as it would playing on.
    expect(out![0]).toBeCloseTo(0.5 + 0.5 * Math.exp(-pass / 200), 6);
    expect(Math.abs(out![pass - 1]! - ch[lead + pass * 2]!)).toBeLessThan(0.01);
    expect(Math.abs(out![pass - 1]! - (out![0]! - 0.5))).toBeLessThan(0.01);
  });

  it('trims a one-shot where it has died away, fades its end and sets its peak to −1 dBFS', () => {
    const rate = 48000;
    const n = rate;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    // 50 ms of lead, then a 0.2 s hit at 0.3, then silence.
    for (let i = 0; i < Math.round(0.2 * rate); i++) l[2400 + i] = r[2400 + i] = 0.3 * Math.sin(i / 10) * (1 - i / (0.2 * rate));
    const out = finishShot([l, r], rate, 2400);
    expect(out[0]!.length).toBeGreaterThan(0.18 * rate);
    expect(out[0]!.length).toBeLessThan(0.22 * rate);
    expect(peakDb(out)).toBeCloseTo(-1, 2);
    expect(out[0]![out[0]!.length - 1]).toBeCloseTo(0, 6);
    expect(out[0]![0]).toBeCloseTo(0, 6);
  });

  it('renders a riser at its tempo, its bars long (with its ring), mastered to its loudness under −1 dBTP', () => {
    const x = audioItem('aud-riser-6')!; // FM Scream Riser, 2 bars
    expect(x.recipe.kind).toBe('fx');
    const { channels, rate } = renderFxItem(x);
    const bars = (x.bars * 4 * 60) / x.bpm;
    expect(channels[0]!.length / rate).toBeGreaterThanOrEqual(bars - 0.01);
    expect(channels[0]!.length / rate).toBeLessThan(bars + 3);
    const m = measure(channels, rate);
    expect(Math.abs(m.integrated - x.loudness)).toBeLessThan(1);
    expect(m.truePeak).toBeLessThanOrEqual(-0.9);
  });

  it('renders an impact as a one-shot at −1 dBFS', () => {
    const x = audioItem('aud-impact-3')!; // Short Punch Impact
    const { channels, rate } = renderFxItem(x);
    expect(rate).toBe(44100);
    expect(peakDb(channels)).toBeCloseTo(-1, 2);
    expect(channels[0]!.length / rate).toBeLessThan(3);
  });
});
