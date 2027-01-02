// Automation of the part's effects (fxAutomation.ts): the lanes' ranges, the
// effects gliding to a lane's value with no click, the same events live and
// in a file drawn in pieces, and projects made before it opening unchanged.

import { describe, expect, it } from 'vitest';
import type { Style, Track } from '../model';
import { PPQ } from '../model';
import { AUTO_DEFS, eventValueAt, eventsFrom, laneEvents, type AutoEvent } from './automation';
import { AUTO_OFF, FX_AUTO_DEFS, autoOn, fxKnobValue, workletParamName, type FxAutoParam } from './fxAutomation';
import { shaperDsp } from './shaper/dsp';
import { DEFAULT_SHAPER, shaperDspSettings } from './shaper/settings';
import { vocoderDsp } from './vocoder/dsp';
import { DEFAULT_VOCODER } from './vocoder/settings';
import { dynamicsDsp } from './dynamics/dsp';
import { DEFAULT_MULTIBAND } from './dynamics/settings';
import { SHAPER_WORKLET } from './shaper/worklet';
import { FakeContext, asContext, type FakeParam } from './fakeAudio';
import { grainPreset } from './synth/grainPresets';
import { setDraft } from './synth/userPatches';
import { grainParam } from './synth/play';
import { automationTimeline, neutralOf, scheduleAutomation, sectionSpans, setLane, trackParams } from '../app/automation';
import { blankStyle } from '../app/files';
import { readProject, writeProject } from '../formats/project';
import { createEngine } from './engine';

const SR = 48000;
const BAR = PPQ * 4;

/** A steady 220 Hz sine (the worst case for a click: a jump stands out on a smooth wave). */
function sine(n: number, amp = 0.5): Float32Array {
  return Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / SR));
}

/** The biggest step between two samples in a row. */
function maxStep(x: Float32Array): number {
  let m = 0;
  for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i]! - x[i - 1]!));
  return m;
}

/** The biggest step of the plain sine: anything well above it is a click. */
const SINE_STEP = 0.5 * 2 * Math.sin((Math.PI * 220) / SR);

const k1 = (v: number) => new Float32Array([v]);

/** The Shaper, blocks of 128, with knob `key` moved by a lane to `value` from block `at` on. */
function shaperWithLane(key: string, value: number, at: number, fx = {}) {
  const p = shaperDsp().makeShaper(SR, shaperDspSettings({ ...DEFAULT_SHAPER, on: true, ...fx }, 4));
  const n = 128 * 200;
  const L = sine(n);
  const R = sine(n);
  for (let b = 0; b * 128 < n; b++) {
    p.auto(key, b >= at ? value : AUTO_OFF);
    p.process(L.subarray(b * 128, b * 128 + 128), R.subarray(b * 128, b * 128 + 128), 128, b * 128, k1(0), k1(0), k1(0), k1(120), k1(0));
  }
  return { L, R };
}

describe('effect lanes', () => {
  it('cover each knob’s own range, the knob’s place leaving the sound as it is', () => {
    for (const [p, d] of Object.entries(FX_AUTO_DEFS)) {
      expect(AUTO_DEFS[p as FxAutoParam]).toBe(d);
      for (const v of [0, 0.3, 1]) expect(d.fromUnits(d.toUnits(v))).toBeCloseTo(v, 6);
      expect(d.show(0.5)).toMatch(/\d/);
      // Grain lanes are offsets added to each note: never an exponential ramp (it can't cross zero).
      if (d.group === 'grain') expect(d.ramp).not.toBe('exp');
    }
    expect(FX_AUTO_DEFS.shaperCutoff.toUnits(0)).toBeCloseTo(40);
    expect(FX_AUTO_DEFS.shaperCutoff.toUnits(1)).toBeCloseTo(5000);
    expect(FX_AUTO_DEFS.vocoderFormant.show(0.75)).toBe('+6 st');
    expect(FX_AUTO_DEFS.transientAttack.show(0)).toBe('-100%');
    expect(workletParamName('vocoderMix')).toBe('aMix');
    expect(autoOn(AUTO_OFF)).toBe(false);
    expect(autoOn(0)).toBe(true);
    expect(autoOn(-24)).toBe(true);
  });

  it('are offered for the effects a part has on, grouped under the effect, and a granular sound’s engine', () => {
    const t: Pick<Track, 'part' | 'voice' | 'fx'> = {
      part: 'chord1',
      voice: 'y-none',
      fx: { shaper: { ...DEFAULT_SHAPER, on: true }, vocoder: { ...DEFAULT_VOCODER, on: false, source: '', heard: true } },
    };
    const ps = trackParams(t);
    expect(ps.filter((p) => p.group === 'Shaper').map((p) => p.label)).toEqual([
      'Shaper depth',
      'Shaper smooth',
      'Shaper filter',
      'Shaper cutoff',
      'Shaper pan',
      'Shaper split',
    ]);
    // The vocoder is off: no lanes for it.
    expect(ps.some((p) => p.group === 'Vocoder')).toBe(false);
    // Where the knob is now.
    expect(neutralOf(t, 'shaperDepth')).toBeCloseTo(DEFAULT_SHAPER.depth);
    expect(neutralOf(t, 'shaperCutoff')).toBeCloseTo(FX_AUTO_DEFS.shaperCutoff.fromUnits(DEFAULT_SHAPER.cutoff));
    expect(fxKnobValue(undefined, 'shaperDepth')).toBe(0);
    // A granular sound.
    const g = grainPreset('g-glass-cloud')!;
    setDraft({ id: 'u-grain-test', name: 'Grains', group: g.group, patch: g.patch, created: 0, updated: 0 }, 'u-grain-test');
    const gp = trackParams({ part: 'pad', voice: 'u-grain-test' });
    expect(gp.filter((p) => p.group === 'Granular').map((p) => p.param)).toEqual([
      'grainPosition',
      'grainSpray',
      'grainSize',
      'grainDensity',
      'grainPitchSpray',
      'grainSpread',
      'grainReverse',
    ]);
    expect(FX_AUTO_DEFS.grainSize.toUnits(neutralOf({ voice: 'u-grain-test' }, 'grainSize'))).toBeCloseTo(g.patch.grain!.size, 3);
    setDraft(null, 'u-grain-test');
  });
});

describe('effects moved by a lane', () => {
  it('Shaper: depth, filter and pan jump with no click, and depth 0 leaves the sound as it is', () => {
    const dry = sine(128 * 200);
    for (const [key, value] of [
      ['depth', 0],
      ['depth', 1],
      ['filter', 1],
      ['pan', 1],
      ['cutoff', 40],
      ['split', 400],
      ['smooth', 10],
    ] as const) {
      const { L, R } = shaperWithLane(key, value, 60, key === 'split' ? { band: 'low' } : {});
      expect(maxStep(L), `${key} → ${value}`).toBeLessThan(SINE_STEP * 1.6);
      expect(maxStep(R), `${key} → ${value}`).toBeLessThan(SINE_STEP * 1.6);
    }
    // Depth moved to 0 (filter and pan off): once it has glided there, the part plays as it is.
    const { L } = shaperWithLane('depth', 0, 10);
    for (let i = 128 * 100; i < 128 * 200; i += 17) expect(L[i]).toBeCloseTo(dry[i]!, 4);
  });

  it('Vocoder: dry/wet and output jump with no click; formant and band width glide', () => {
    const v = vocoderDsp();
    const n = 128 * 200;
    const carrier = sine(n);
    const mod = Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 330 * i) / SR));
    for (const [key, value] of [
      ['mix', 0],
      ['out', -24],
      ['formant', 12],
      ['width', 2],
      ['attack', 100],
      ['release', 5],
    ] as const) {
      const p = v.makeVocoder(SR, { ...DEFAULT_VOCODER, mix: 0.5 });
      const L = new Float32Array(n);
      const R = new Float32Array(n);
      for (let b = 0; b * 128 < n; b++) {
        p.auto(key, b >= 100 ? value : AUTO_OFF);
        const o = b * 128;
        p.process(
          carrier.subarray(o, o + 128),
          carrier.subarray(o, o + 128),
          mod.subarray(o, o + 128),
          [],
          L.subarray(o, o + 128),
          R.subarray(o, o + 128),
          128,
        );
      }
      // Across the change: no step bigger than the sound already makes just before it.
      const before = maxStep(L.subarray(128 * 80, 128 * 100));
      const across = maxStep(L.subarray(128 * 99, 128 * 103));
      // (A jump with no glide would step by a quarter of the wave: 20 times this.)
      expect(across, `${key} → ${value}`).toBeLessThan(before * 2.5 + 1e-4);
    }
  });

  it('Multiband depth and the transient shaper’s attack and sustain jump with no click', () => {
    const D = dynamicsDsp();
    const n = 128 * 200;
    const cases = [
      { make: () => D.makeMultiband(SR, DEFAULT_MULTIBAND), key: 'depth', value: 0 },
      { make: () => D.makeTransient(SR, { attack: 0, sustain: 0, out: 0 }), key: 'attack', value: 1 },
      { make: () => D.makeTransient(SR, { attack: 0, sustain: 0, out: 0 }), key: 'sustain', value: -1 },
    ];
    for (const c of cases) {
      const p = c.make();
      // Hits: a sine that swells and fades every 2400 frames, so the shapers have something to work on.
      const L = Float32Array.from({ length: n }, (_, i) => 0.6 * Math.sin((2 * Math.PI * 220 * i) / SR) * Math.exp(-(i % 2400) / 600));
      const R = Float32Array.from(L);
      for (let b = 0; b * 128 < n; b++) {
        p.auto(c.key, b >= 100 ? c.value : AUTO_OFF);
        p.process(L.subarray(b * 128, b * 128 + 128), R.subarray(b * 128, b * 128 + 128), 128);
      }
      // Each hit starts at 0 with a smooth wave, so a step near a whole sine's worth would be a click.
      const across = maxStep(L.subarray(128 * 99, 128 * 104));
      expect(across, `${c.key} → ${c.value}`).toBeLessThan(0.6 * 2 * Math.sin((Math.PI * 220) / SR) * 4);
    }
  });

  it('plays the same on the audio thread (the worklet) as the plain code, lanes included', () => {
    type Proc = { process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean; port: { onmessage: (e: unknown) => void } };
    const made: Record<string, (new (o: unknown) => Proc) & { parameterDescriptors: { name: string; defaultValue: number }[] }> = {};
    class AudioWorkletProcessor {
      port = { onmessage: (_e: unknown) => {}, postMessage: () => {} };
    }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', SHAPER_WORKLET)(
      AudioWorkletProcessor,
      (name: string, c: never) => (made[name] = c),
      SR,
    );
    const P = made['lumora-shaper']!;
    const desc = P.parameterDescriptors.filter((d) => d.name.startsWith('a'));
    expect(desc.map((d) => d.name)).toEqual(['aDepth', 'aSmooth', 'aFilter', 'aCutoff', 'aPan', 'aSplit']);
    expect(desc.every((d) => d.defaultValue === AUTO_OFF)).toBe(true);
    const settings = shaperDspSettings({ ...DEFAULT_SHAPER, on: true }, 4);
    const node = new P({ processorOptions: { settings } });
    const plain = shaperDsp().makeShaper(SR, settings);
    const src = sine(128 * 40);
    for (let b = 0; b < 40; b++) {
      const depth = b < 20 ? AUTO_OFF : 0.2;
      const c = src.subarray(b * 128, b * 128 + 128);
      const o = [new Float32Array(128), new Float32Array(128)];
      node.process([[c, c]], [o], {
        seq: k1(0),
        mark: k1(0),
        off: k1(0),
        tempo: k1(120),
        trig: k1(0),
        aDepth: k1(depth),
        aSmooth: k1(AUTO_OFF),
        aFilter: k1(AUTO_OFF),
        aCutoff: k1(AUTO_OFF),
        aPan: k1(AUTO_OFF),
        aSplit: k1(AUTO_OFF),
      });
      const L = Float32Array.from(c);
      const R = Float32Array.from(c);
      plain.auto('depth', depth);
      plain.process(L, R, 128, b * 128, k1(0), k1(0), k1(0), k1(120), k1(0));
      for (let i = 0; i < 128; i += 9) expect(o[0]![i]).toBeCloseTo(L[i]!, 6);
    }
  });
});

/** The sound engine on a fake context, recording what the effect lanes are given (its chain has no worklets here). */
function recordingEngine() {
  const ctx = new FakeContext();
  const fx = new Map<string, readonly AutoEvent[] | null>();
  const engine = createEngine(asContext(ctx));
  const own = engine.automation!.bind(engine);
  engine.automation = (track: string, create?: boolean) => {
    const n = own(track, create);
    if (n) n.fx = (p, e) => fx.set(p, e);
    return n;
  };
  return { engine, fx, ctx };
}

function shaperStyle(): Style {
  const s = blankStyle('FX');
  s.sections = { mainA: { bars: 2, notes: {} }, mainB: { bars: 1, notes: {} } };
  const t = s.tracks[3]!;
  t.fx = { shaper: { ...DEFAULT_SHAPER, on: true, depth: 0.4 } };
  return setLane(s, 'mainA', t.id, 'shaperDepth', [
    { tick: 0, value: 0 },
    { tick: 2 * BAR, value: 1 },
  ]);
}

describe('effect lanes on the clock', () => {
  it('schedules the same events live and in a file drawn in pieces, in the knob’s units', () => {
    const s = shaperStyle();
    const id = s.tracks[3]!.id;
    const tl = automationTimeline(s, sectionSpans(s, ['mainA', 'mainB']));
    const sec = 60 / s.tempo / PPQ;
    const live = recordingEngine();
    scheduleAutomation(live.engine, s, tl, (t) => 3.2 + t * sec, 3.2);
    const piece = recordingEngine();
    scheduleAutomation(piece.engine, s, tl, (t) => 0.05 - 1.3 + t * sec, 0);
    const le = live.fx.get('shaperDepth')!;
    const pe = piece.fx.get('shaperDepth')!;
    expect(le).toBeTruthy();
    for (const x of [1.3, 1.9, 2.6, 3.9, 4.4, 5.2]) expect(eventValueAt(pe, x - 1.3)).toBeCloseTo(eventValueAt(le, 3.2 + x - 0.05), 6);
    // Up from 0 to 1 over the two bars, then the knob's 0.4 in the section without a lane.
    const at = (tick: number) => eventValueAt(le, 3.2 + tick * sec);
    expect(at(0)).toBeCloseTo(0, 6);
    expect(at(BAR)).toBeCloseTo(0.5, 6);
    expect(at(2 * BAR + PPQ)).toBeCloseTo(0.4, 6);
    // Effects with no lane follow their knobs (null: AUTO_OFF on the node).
    expect(live.fx.get('vocoderMix')).toBeNull();
    // Stopped: every lane goes back to its knob.
    scheduleAutomation(live.engine, s, new Map(), () => 10, 10);
    expect(live.fx.get('shaperDepth')).toBeNull();
  });

  it('moves a granular sound by the difference from its knob, for every note', () => {
    const g = grainPreset('g-glass-cloud')!;
    setDraft({ id: 'u-grain-clock', name: 'Grains', group: g.group, patch: g.patch, created: 0, updated: 0 }, 'u-grain-clock');
    let s = blankStyle('Grains');
    s.sections = { mainA: { bars: 1, notes: {} } };
    s.tracks[3]!.voice = 'u-grain-clock';
    s = setLane(s, 'mainA', s.tracks[3]!.id, 'grainPosition', [
      { tick: 0, value: 0 },
      { tick: BAR, value: 1 },
    ]);
    const { engine, ctx } = recordingEngine();
    scheduleAutomation(engine, s, automationTimeline(s, sectionSpans(s, ['mainA'])), (t) => 1 + (t * 60) / s.tempo / PPQ, 1);
    const p = grainParam(asContext(ctx), 'u-grain-clock', 'position', false) as unknown as FakeParam;
    const ev: AutoEvent[] = p.events.map((e) => ({ kind: e.type === 'linear' ? 'lin' : 'set', time: e.time, value: e.value }));
    // Position 0.35 on the knob: the lane's 0 is −0.35 from it, its 1 is +0.65.
    expect(eventValueAt(ev, 1)).toBeCloseTo(-g.patch.grain!.position, 6);
    expect(eventValueAt(ev, 1 + (60 * 4) / s.tempo)).toBeCloseTo(1 - g.patch.grain!.position, 6);
    setDraft(null, 'u-grain-clock');
  });

  it('starts a piece of a file mid-lane at the value the whole lane has there', () => {
    const d = FX_AUTO_DEFS.vocoderFormant;
    const ev = laneEvents(
      [
        { tick: 0, value: 0.5 },
        { tick: 960, value: 1, curve: 0.5 },
      ],
      d,
      (t) => t / 960,
    );
    const part = eventsFrom(ev, 0.4);
    for (const t of [0.4, 0.55, 0.8, 1.2]) expect(eventValueAt(part, t)).toBeCloseTo(eventValueAt(ev, t), 6);
  });
});

describe('projects', () => {
  it('keeps effect lanes, and opens a project made before them unchanged', () => {
    const s = shaperStyle();
    const back = readProject(writeProject(s))!;
    expect(back.sections.mainA!.automation).toEqual(s.sections.mainA!.automation);
    expect(back.tracks[3]!.fx?.shaper?.depth).toBe(0.4);
    // A project without effect lanes (the lanes it had before stay as they were).
    let old = blankStyle('Old');
    old.sections = { mainA: { bars: 1, notes: {} } };
    old = setLane(old, 'mainA', old.tracks[1]!.id, 'lowpass', [
      { tick: 0, value: 1 },
      { tick: BAR, value: 0.2 },
    ]);
    const json = JSON.parse(new TextDecoder().decode(writeProject(old)));
    const again = readProject(JSON.stringify(json))!;
    expect(again.sections.mainA!.automation).toEqual(old.sections.mainA!.automation);
    expect(Object.keys(again.sections.mainA!.automation![old.tracks[1]!.id]!)).toEqual(['lowpass']);
  });
});
