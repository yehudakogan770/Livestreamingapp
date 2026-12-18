import { describe, expect, it } from 'vitest';
import { defaultDoc } from '../../formats/sounds/samplerDoc';
import { clipFrames, makeClip } from './clip';
import { barsSeconds, fitToBars, fittedDoc, nearestBars } from './fit';

const RATE = 44100;

describe('fitting a sample to bars', () => {
  it('knows how long bars are and which bar count a sample is nearest', () => {
    expect(barsSeconds(1, 120)).toBe(2);
    expect(barsSeconds(2, 90, 3)).toBe(4);
    expect(nearestBars(3.8, 128)).toBe(2);
    expect(nearestBars(0.5, 128)).toBe(0.25);
  });

  it('stretches the kept part to exactly N bars at the tempo, its markers moved with it', async () => {
    // 1.9 s of a tone with a click at 0.95 s; 0.1 s at each end left out.
    const n = Math.round(2.1 * RATE);
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.2 * Math.sin((2 * Math.PI * 330 * i) / RATE);
    const click = Math.round(1.05 * RATE);
    for (let i = 0; i < 200; i++) x[click + i]! += (1 - i / 200) * (i % 2 ? -0.8 : 0.8);
    const src = makeClip([x], RATE);
    const doc = defaultDoc(n, RATE);
    doc.edit = { ...doc.edit, start: Math.round(0.1 * RATE), end: Math.round(2.0 * RATE), fadeIn: 100, fadeOut: 200 };
    doc.markers = [click];
    const out = await fitToBars(src, doc, 1, 120, 'complex');
    // One bar at 120: exactly 2 s.
    expect(clipFrames(out.src)).toBe(2 * RATE);
    expect(out.doc.edit.start).toBe(0);
    expect(out.doc.edit.end).toBe(2 * RATE);
    // The click at 0.95 s of the kept part lands at 0.95 × 2 / 1.9 = 1 s.
    expect(out.doc.markers[0]! / RATE).toBeCloseTo(1, 2);
    let pk = 0;
    let at = 0;
    const y = out.src.channels[0]!;
    for (let i = 0; i < y.length; i++) if (Math.abs(y[i]!) > pk) [pk, at] = [Math.abs(y[i]!), i];
    expect(Math.abs(at / RATE - 1)).toBeLessThan(0.003);
  });

  it('scales the fades and the loop with the audio', () => {
    const doc = defaultDoc(1000, RATE);
    doc.edit = { ...doc.edit, start: 100, end: 900, fadeIn: 40, fadeOut: 80 };
    doc.loopStart = 300;
    doc.loopEnd = 700;
    const d = fittedDoc(doc, 1600, 2);
    expect(d.edit).toMatchObject({ start: 0, end: 1600, fadeIn: 80, fadeOut: 160 });
    expect([d.loopStart, d.loopEnd]).toEqual([400, 1200]);
  });
});
