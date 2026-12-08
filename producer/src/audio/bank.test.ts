import { describe, expect, it } from 'vitest';
import { DRUM_NOTE_NAMES, SOUNDS, soundDef } from './bank';
import { KITS, drumSamples } from './drums';
import { FakeContext, asContext } from './fakeAudio';
import type { SoundCategory } from './types';
import { impulseBuffer, pluckBuffer } from './voice';

const CATEGORIES: SoundCategory[] = [
  'Drum kits',
  'Bass',
  'Synth lead',
  'Synth pluck',
  'Synth brass',
  'Pad',
  'Keys',
  'Piano',
  'Organ',
  'Guitar',
  'Strings',
  'Brass',
  'Vocal',
  'Bells',
  'FX',
];

describe('sound bank', () => {
  it('has many sounds with unique ids and a definition for each', () => {
    expect(SOUNDS.length).toBeGreaterThanOrEqual(60);
    expect(new Set(SOUNDS.map((s) => s.id)).size).toBe(SOUNDS.length);
    expect(new Set(SOUNDS.map((s) => s.name)).size).toBe(SOUNDS.length);
    for (const s of SOUNDS) expect(soundDef(s.id)).toBeDefined();
  });

  it('covers every category', () => {
    for (const c of CATEGORIES) expect(SOUNDS.some((s) => s.category === c)).toBe(true);
  });

  it('has the sounds the owner asked for', () => {
    const names = [
      'EDM Kit',
      'Trap Kit',
      'House Kit',
      'Acoustic Kit',
      '808 Kit',
      'Big Room Kit',
      'Saw Brass',
      'Nah Voice',
      'String Pluck',
      'Dark Bass',
      'Bend Bass',
      'Synth Piano',
      'House Piano',
      'Soft Pad',
      'Supersaw Lead',
      'Sub Bass',
      'Reese Bass',
      'Electric Piano',
      'Grand Piano',
      'Drawbar Organ',
      'Strings Ensemble',
      'Brass Section',
      'Nylon Guitar',
      'Steel Guitar',
      'Muted Guitar',
      'Tubular Bells',
      'Choir Aah',
    ];
    for (const n of names)
      expect(
        SOUNDS.find((s) => s.name === n),
        n,
      ).toBeDefined();
  });

  it('has the ids the app starts new styles with', () => {
    for (const id of ['kit-edm', 'bass-dark', 'keys-piano-synth', 'pluck-string', 'pad-soft', 'brass-saw', 'lead-supersaw'])
      expect(soundDef(id), id).toBeDefined();
  });

  it('matches each sound to a keyboard voice', () => {
    for (const s of SOUNDS) {
      expect(s.match.program).toBeGreaterThanOrEqual(0);
      expect(s.match.program).toBeLessThanOrEqual(127);
      expect(s.match.msb).toBe(s.drums ? 127 : 0);
      expect(s.match.lsb).toBe(0);
      expect(s.drums).toBe(s.category === 'Drum kits');
      expect(s.tags.length).toBeGreaterThan(0);
    }
    const kits = SOUNDS.filter((s) => s.drums).map((s) => s.match.program);
    for (const p of kits) expect([0, 8, 16, 24, 25]).toContain(p);
  });

  it('names the General MIDI drum keys and the extras', () => {
    for (let k = 35; k <= 81; k++) expect(DRUM_NOTE_NAMES[k], `key ${k}`).toBeDefined();
    for (let k = 84; k <= 100; k++) expect(DRUM_NOTE_NAMES[k], `key ${k}`).toBeDefined();
  });
});

describe('drum kits', () => {
  it('makes clean samples for every key of every kit', () => {
    const sr = 22050;
    for (const [id, kit] of Object.entries(KITS)) {
      for (const key of Object.keys(DRUM_NOTE_NAMES).map(Number)) {
        const d = drumSamples(sr, kit, key);
        expect(d, `${id} ${key}`).not.toBeNull();
        if (!d) continue;
        let peak = 0;
        for (const x of d) {
          if (!Number.isFinite(x)) throw new Error(`${id} key ${key}: not finite`);
          peak = Math.max(peak, Math.abs(x));
        }
        expect(peak, `${id} ${key}`).toBeGreaterThan(0.5);
        expect(peak, `${id} ${key}`).toBeLessThanOrEqual(1.0001);
        // Ends silent (no click when the buffer stops).
        expect(Math.abs(d[d.length - 1] ?? 1), `${id} ${key}`).toBeLessThan(0.01);
      }
    }
  });

  it('stretches the riser to the note', () => {
    const kit = KITS.edm!;
    expect(drumSamples(8000, kit, 84, 8)!.length).toBe(8000 * 8);
    expect(drumSamples(8000, kit, 84)!.length).toBe(8000 * 4);
  });

  it('leaves unused keys silent', () => {
    expect(drumSamples(8000, KITS.edm!, 10)).toBeNull();
    expect(drumSamples(8000, KITS.edm!, 120)).toBeNull();
  });
});

describe('made-once buffers', () => {
  it('plucks a string in tune and decaying', () => {
    const ctx = asContext(new FakeContext(48000));
    const spec = { kind: 'test', decay: 2, damp: 0.4, bright: 0.8, pick: 0.15 };
    const b = pluckBuffer(ctx, spec, 57);
    expect(pluckBuffer(ctx, spec, 57)).toBe(b);
    const d = b.getChannelData(0);
    for (const x of d) expect(Number.isFinite(x)).toBe(true);
    // The period: count rising zero crossings of the start against the expected 220 Hz.
    const rms = (from: number, to: number) => {
      let s = 0;
      for (let i = from; i < to; i++) s += (d[i] ?? 0) ** 2;
      return Math.sqrt(s / (to - from));
    };
    expect(rms(0, 4800)).toBeGreaterThan(rms(d.length - 9600, d.length - 4800) * 3);
    // Autocorrelation peaks at one period of A3 (220 Hz).
    const corr = (lag: number) => {
      let s = 0;
      for (let i = 2000; i < 6000; i++) s += (d[i] ?? 0) * (d[i + lag] ?? 0);
      return s;
    };
    let best = 0;
    let bestLag = 0;
    for (let lag = 150; lag < 300; lag++) {
      const c = corr(lag);
      if (c > best) {
        best = c;
        bestLag = lag;
      }
    }
    expect(Math.abs(48000 / bestLag - 220)).toBeLessThan(2);
  });

  it('makes a stereo reverb impulse that dies away', () => {
    const ctx = asContext(new FakeContext(48000));
    const b = impulseBuffer(ctx);
    expect(b.numberOfChannels).toBe(2);
    expect(b.duration).toBeGreaterThan(2.2);
    const d = b.getChannelData(0);
    const start = Math.max(...Array.from(d.subarray(1000, 3000), Math.abs));
    const end = Math.max(...Array.from(d.subarray(d.length - 2000), Math.abs));
    expect(end).toBeLessThan(start * 0.01);
  });
});
