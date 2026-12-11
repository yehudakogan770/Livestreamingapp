import { describe, expect, it } from 'vitest';
import {
  bakeCrossfade,
  clipFrames,
  clipToPcm,
  editGain,
  findLoop,
  makeClip,
  NORMAL_PEAK,
  outline,
  pcmToClip,
  peakOf,
  renderEdit,
  reverseClip,
  soundBounds,
  zeroCrossing,
  type Clip,
} from './clip';
import { detectPitch } from './pitch';
import { addMarker, detectTransients, equalMarkers, gridMarkers, MAX_SLICES, moveMarker, removeMarker, sliceAt, slicesOf, tidyMarkers } from './slice';
import { buildSound, layoutKeys, renderInstrument, sliceKeys } from './build';
import { defaultDoc, repairDoc } from '../../formats/sounds/samplerDoc';

const RATE = 44100;

/** Seeded noise. */
function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 31 - 1;
  };
}

/** Drum-like hits (a noise burst with a body, dying away in 80 ms) at `at` seconds, `seconds` long. */
function hits(at: number[], seconds: number, levels: number[] = []): Clip {
  const x = new Float32Array(Math.round(seconds * RATE));
  const r = noise(7);
  at.forEach((t, k) => {
    const a = Math.round(t * RATE);
    const lvl = levels[k] ?? 0.8;
    for (let i = 0; i < RATE * 0.25 && a + i < x.length; i++) {
      const env = Math.exp(-i / (RATE * 0.03));
      x[a + i]! += lvl * env * (0.6 * r() + 0.4 * Math.sin((2 * Math.PI * 180 * i) / RATE));
    }
  });
  return makeClip([x], RATE);
}

function sine(hz: number, seconds: number, amp = 0.5, rate = RATE): Clip {
  const x = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate);
  return makeClip([x], rate);
}

describe('transient detection', () => {
  it('finds each hit of a beat within a few milliseconds', () => {
    const times = [0.25, 0.75, 1.0, 1.5, 1.625, 2.25];
    const c = hits(times, 3);
    const found = detectTransients(c, 0, clipFrames(c), 0.5);
    expect(found).toHaveLength(times.length);
    found.forEach((f, i) => expect(Math.abs(f / RATE - times[i]!)).toBeLessThan(0.004));
  });

  it('treats a hit at the very start as the first slice, not a marker', () => {
    const c = hits([0, 0.5, 1], 1.5);
    const found = detectTransients(c, 0, clipFrames(c), 0.5);
    expect(found).toHaveLength(2);
  });

  it('finds quiet hits only when more sensitive', () => {
    const c = hits([0.2, 0.6, 1.0, 1.4], 2, [0.9, 0.05, 0.9, 0.05]);
    const low = detectTransients(c, 0, clipFrames(c), 0.1);
    const high = detectTransients(c, 0, clipFrames(c), 0.95);
    expect(low.length).toBe(2);
    expect(high.length).toBe(4);
  });

  it('finds nothing in silence or in a steady tone', () => {
    const silent = makeClip([new Float32Array(RATE)], RATE);
    expect(detectTransients(silent, 0, RATE, 1)).toEqual([]);
    const tone = sine(220, 2);
    // The tone's own start is the start of the first slice.
    expect(detectTransients(tone, 0, clipFrames(tone), 0.5)).toEqual([]);
  });

  it('looks only inside the given part', () => {
    const c = hits([0.25, 0.75, 1.25, 1.75], 2);
    const found = detectTransients(c, Math.round(0.5 * RATE), Math.round(1.5 * RATE), 0.5);
    expect(found).toHaveLength(2);
    expect(Math.abs(found[0]! / RATE - 0.75)).toBeLessThan(0.004);
  });

  it('places markers on rising zero crossings', () => {
    const c = sine(100, 1);
    const z = zeroCrossing(c, 1000);
    const x = c.channels[0]!;
    expect(x[z - 1]!).toBeLessThanOrEqual(0);
    expect(x[z]!).toBeGreaterThan(0);
    expect(Math.abs(z - 1000)).toBeLessThan(RATE / 100);
  });
});

describe('slicing math', () => {
  it('cuts equal parts', () => {
    expect(equalMarkers(0, 800, 4)).toEqual([200, 400, 600]);
    expect(slicesOf(equalMarkers(100, 900, 2), 100, 900)).toEqual([
      { start: 100, end: 500 },
      { start: 500, end: 900 },
    ]);
    expect(equalMarkers(0, 3200, 99)).toHaveLength(31);
  });

  it('cuts on a beat grid', () => {
    // 120 BPM: a beat is half a second; eighth notes every quarter second.
    const m = gridMarkers(0, 2 * RATE, RATE, 120, 0.5);
    expect(m).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75].map((s) => s * RATE));
    expect(gridMarkers(1000, 1000 + RATE, RATE, 60, 1)).toEqual([]);
    expect(gridMarkers(0, 600 * RATE, RATE, 300, 1 / 16).length).toBe(MAX_SLICES - 1);
  });

  it('adds, moves and removes markers by hand, keeping slices from getting too short', () => {
    const start = 0;
    const end = RATE;
    let m = addMarker([], RATE * 0.5, start, end, RATE);
    m = addMarker(m, RATE * 0.25, start, end, RATE);
    expect(m).toEqual([RATE * 0.25, RATE * 0.5]);
    // Too close to another marker, or to the ends: refused.
    expect(addMarker(m, RATE * 0.51, start, end, RATE)).toEqual(m);
    expect(addMarker(m, 10, start, end, RATE)).toEqual(m);
    // Moving stops short of the neighbors.
    const moved = moveMarker(m, 1, RATE * 0.1, start, end, RATE);
    expect(moved[1]).toBe(RATE * 0.25 + Math.round(0.02 * RATE));
    expect(removeMarker(m, 0)).toEqual([RATE * 0.5]);
    expect(sliceAt(m, start, end, RATE * 0.3)).toBe(1);
    expect(sliceAt(m, start, end, RATE * 0.9)).toBe(2);
    expect(sliceAt(m, start, end, -1)).toBe(-1);
  });

  it('tidies markers: sorted, inside, apart, limited', () => {
    expect(tidyMarkers([500, 100, 100, 5000, 990], 0, 1000, 50)).toEqual([100, 500]);
    expect(
      tidyMarkers(
        Array.from({ length: 200 }, (_, i) => (i + 1) * 100),
        0,
        100000,
        10,
      ),
    ).toHaveLength(MAX_SLICES - 1);
  });
});

describe('editing a recording', () => {
  it('trims, applies gain and fades, and normalizes the kept part', () => {
    const c = sine(441, 1, 0.25);
    const doc = defaultDoc(clipFrames(c), RATE);
    doc.edit = { start: 4410, end: 44100 - 4410, fadeIn: 441, fadeOut: 441, fadeShape: 'linear', gainDb: 0, normalize: true };
    const out = renderEdit(c, doc.edit);
    expect(clipFrames(out)).toBe(44100 - 8820);
    expect(peakOf(out)).toBeCloseTo(NORMAL_PEAK, 2);
    expect(Math.abs(out.channels[0]![0]!)).toBeLessThan(1e-6);
    expect(Math.abs(out.channels[0]![clipFrames(out) - 1]!)).toBeLessThan(0.01);
    doc.edit.normalize = false;
    doc.edit.gainDb = -6;
    expect(editGain(c, doc.edit)).toBeCloseTo(0.501, 2);
  });

  it('reverses', () => {
    const c = makeClip([new Float32Array([1, 2, 3])], RATE);
    expect([...reverseClip(c).channels[0]!]).toEqual([3, 2, 1]);
    expect([...c.channels[0]!]).toEqual([1, 2, 3]);
  });

  it('finds where the sound starts and ends', () => {
    const x = new Float32Array(RATE);
    for (let i = 10000; i < 30000; i++) x[i] = 0.5 * Math.sin(i / 10);
    const [a, b] = soundBounds(makeClip([x], RATE));
    expect(Math.abs(a - 10000)).toBeLessThan(200);
    expect(Math.abs(b - 30000)).toBeLessThan(600);
  });

  it('draws an outline', () => {
    const c = sine(1, 1, 0.5);
    const o = outline(c, 0, RATE, 4);
    expect(o.max[0]!).toBeGreaterThan(0.45);
    expect(o.min[0]!).toBeGreaterThan(-0.01);
    expect(o.min[2]!).toBeLessThan(-0.45);
  });

  it('keeps 16-bit samples and reads them back', () => {
    const c = makeClip([new Float32Array([0, 0.5, -0.5, 1, -1]), new Float32Array([0.25, 0, 0, 0, 0])], RATE);
    const p = clipToPcm(c);
    expect(p.channels).toBe(2);
    expect(p.frames).toBe(5);
    const back = pcmToClip(p);
    back.channels.forEach((ch, k) => ch.forEach((v, i) => expect(v).toBeCloseTo(c.channels[k]![i]!, 3)));
  });
});

describe('root key and loop', () => {
  it('detects the pitch of a tone', () => {
    expect(detectPitch(sine(440, 0.5))?.key).toBe(69);
    expect(detectPitch(sine(261.63, 0.5))?.key).toBe(60);
    const flat = detectPitch(sine(440 * Math.pow(2, -0.3 / 12), 0.5))!;
    expect(flat.key).toBe(69);
    expect(flat.cents).toBeGreaterThanOrEqual(-32);
    expect(flat.cents).toBeLessThanOrEqual(-28);
    expect(detectPitch(sine(55, 1))?.key).toBe(33);
  });

  it('finds no pitch in noise or silence', () => {
    const x = new Float32Array(RATE / 2);
    const r = noise(3);
    for (let i = 0; i < x.length; i++) x[i] = r() * 0.5;
    expect(detectPitch(makeClip([x], RATE))).toBeUndefined();
    expect(detectPitch(makeClip([new Float32Array(RATE)], RATE))).toBeUndefined();
  });

  it('finds loop points a whole number of periods apart', () => {
    const c = sine(100, 2);
    const [a, b] = findLoop(c, 20000, 60000);
    const periods = (b - a) / (RATE / 100);
    expect(Math.abs(periods - Math.round(periods))).toBeLessThan(0.02);
  });

  it('bakes a crossfade into the loop end', () => {
    const x = new Float32Array(1000).fill(1);
    for (let i = 0; i < 400; i++) x[i] = 0;
    // The loop is [500, 900); the 100 frames before 900 blend into the (silent) 100 before 500.
    for (let i = 400; i < 500; i++) x[i] = 0;
    bakeCrossfade(x, 500, 900, 100);
    expect(x[800]!).toBeCloseTo(1, 1);
    expect(Math.abs(x[899]!)).toBeLessThan(0.05);
  });
});

describe('making a sound', () => {
  it('makes a looped instrument from the edit, with its envelope and the original kept', () => {
    const c = sine(440, 1);
    const doc = defaultDoc(clipFrames(c), RATE, 'Test pad');
    doc.edit.start = 4410;
    doc.root = 69;
    doc.fine = -10;
    doc.loop = true;
    doc.loopStart = 22050;
    doc.loopEnd = 39690;
    doc.play = { ...doc.play, a: 0.5, s: 0.8, filter: 'lowpass', cutoff: 2000 };
    const { loop, clip } = renderInstrument(c, doc);
    expect(loop).toEqual([22050 - 4410, 39690 - 4410]);
    expect(clipFrames(clip)).toBe(39690 - 4410);
    const inst = buildSound(c, doc);
    expect(inst.drums).toBe(false);
    expect(inst.samples).toHaveLength(2);
    expect(inst.regions).toHaveLength(1);
    expect(inst.regions[0]!.root).toBeCloseTo(68.9, 5);
    expect(inst.regions[0]!.loop).toEqual(loop);
    expect(inst.play?.cutoff).toBe(2000);
    expect(inst.sampler?.name).toBe('Test pad');
    expect(inst.samples[1]!.kind === 'pcm' && inst.samples[1]!.frames).toBe(clipFrames(c));
  });

  it('makes a kit: a slice a key, named', () => {
    const c = hits([0, 0.5, 1, 1.5], 2);
    const doc = defaultDoc(clipFrames(c), RATE, 'Chops');
    doc.mode = 'kit';
    doc.markers = equalMarkers(0, clipFrames(c), 4);
    doc.keys = layoutKeys(4, 'drums');
    doc.names = ['Kick', 'Snare', '', 'Open'];
    const inst = buildSound(c, doc);
    expect(inst.drums).toBe(true);
    expect(inst.regions.map((r) => [r.lo, r.hi, r.root])).toEqual([
      [36, 36, 36],
      [38, 38, 38],
      [42, 42, 42],
      [46, 46, 46],
    ]);
    expect(inst.keyNames).toEqual({ 36: 'Kick', 38: 'Snare', 42: 'Slice 3', 46: 'Open' });
    expect(inst.samples).toHaveLength(5);
    // Each slice starts and ends quietly (no clicks).
    const s = inst.samples[1]!;
    if (s.kind !== 'pcm') throw new Error('pcm');
    expect(Math.abs(s.data[s.frames - 1]!)).toBeLessThan(50);
  });

  it('gives every slice its own key', () => {
    expect(sliceKeys({ keys: [40, 40] }, 3)).toEqual([40, 37, 38]);
    expect(layoutKeys(3, 'pads')).toEqual([36, 37, 38]);
  });

  it('repairs a damaged doc', () => {
    const d = repairDoc(
      { mode: 'kit', edit: { start: -5, end: 1e9, gainDb: 'loud' }, markers: [5, 'x', 5, 2e9, 3], play: { a: -1, filter: 'weird' }, keys: [999] },
      1000,
      RATE,
    );
    expect(d.mode).toBe('kit');
    expect(d.edit.start).toBe(0);
    expect(d.edit.end).toBe(1000);
    expect(d.edit.gainDb).toBe(0);
    expect(d.markers).toEqual([3, 5]);
    expect(d.play.a).toBe(0.001);
    expect(d.play.filter).toBe('off');
    expect(d.keys).toEqual([127]);
    expect(repairDoc(null, 10, RATE).edit.end).toBe(10);
  });
});
