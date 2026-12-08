// The Sound Designer's engine: the modulation matrix's math and routing, the
// effects chain (order, bypass, mix), the wavetables, preset files from before
// version 2, kept sounds (save, load, ids) and the sample pack's WAV files.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeBiquad, FakeCompressor, FakeConstantSource, FakeContext, FakeGain, FakeNode, FakeOscillator, FakeParam, FakeShaper, asContext } from '../fakeAudio';
import { Voice } from '../voice';
import { docFrom, formatValue, fromKnob, newDoc, parseValue, randomize, record, emptyHistory, undoStep, redoStep, toKnob, toUserPatch } from '../../app/soundDesigner';
import { packZones, samplerWav } from '../../app/samplePack';
import { patchesUsedBy, withPatches, adoptStylePatches } from '../../store/stylePatches';
import { buildChain, chainFromFx, chainKey, fxUnit, fxValue, FX_PARAMS } from './fxchain';
import { fixedDelta, lfoCycle, lfoShape, modTargets, ringAmount, routeDelta, targetInfo, SOURCE_INFO } from './mod';
import { FX_KINDS, MOD_SOURCES, type Patch } from './patch';
import { PATCH_VERSION, parsePatch, serializePatch } from './params';
import { playSynth } from './play';
import { renderNote } from './render';
import { SYNTH_PRESETS } from './presets';
import { adoptUserPatches, deleteUserPatch, isUserPatchId, loadUserPatches, memoryPatchStore, newPatchId, repairUserPatch, saveUserPatch, setPatchStore, userPatch, userPatches, type PatchStore } from './userPatches';
import { cycleOf, tableCycle, tableSeries, wavetables, WAVETABLE_IDS, WARPS, WT_HARMONICS } from './wavetables';
import type { Style } from '../../model';

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const preset = (id: string) => SYNTH_PRESETS.find((p) => p.id === id) ?? SYNTH_PRESETS[0]!;

/** Every node reachable from `from` (through nodes and into the params' owners). */
function reach(ctx: FakeContext, from: FakeNode): Set<FakeNode> {
  const seen = new Set<FakeNode>();
  const stack: FakeNode[] = [from];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const o of n.outputs) {
      if (o instanceof FakeParam) {
        const owner = ctx.created.find((x) => Object.values(x).includes(o));
        if (owner) stack.push(owner);
      } else stack.push(o);
    }
  }
  return seen;
}

/** The node that owns param `p`, and the param's name. */
function ownerOf(ctx: FakeContext, p: FakeParam): [FakeNode, string] | undefined {
  for (const n of ctx.created) for (const [k, v] of Object.entries(n)) if (v === p) return [n, k];
  return undefined;
}

describe('modulation matrix', () => {
  it('has a target for every knob it lists, with a sensible range', () => {
    const p = preset('y-neon-supersaw').patch;
    const list = modTargets({ ...p, osc: p.osc.map((o) => ({ ...o, table: 'basic', warp: 'fm' as const })) });
    expect(list.length).toBeGreaterThan(10);
    for (const t of list) {
      expect(targetInfo(t.key)).toEqual(t);
      expect(t.range).toBeGreaterThan(0);
    }
    expect(targetInfo('osc.9.level')).toBeUndefined();
    expect(targetInfo('nope')).toBeUndefined();
  });

  it('moves a target by amount x range x source, both ways (bipolar amounts)', () => {
    const cut = targetInfo('filter.cutoff')!;
    expect(cut.kind).toBe('cents');
    expect(cut.range).toBeCloseTo(1200 * Math.log2(1000), 6);
    expect(routeDelta({ source: 'lfo1', target: 'filter.cutoff', amount: 0.5 }, 1)).toBeCloseTo(cut.range / 2);
    expect(routeDelta({ source: 'lfo1', target: 'filter.cutoff', amount: -0.5 }, 1)).toBeCloseTo(-cut.range / 2);
    expect(routeDelta({ source: 'velocity', target: 'volume', amount: 0.25 }, 0.8)).toBeCloseTo(0.2);
    expect(routeDelta({ source: 'velocity', target: 'nope', amount: 1 }, 1)).toBe(0);
  });

  it('folds the per-note sources (velocity, key, random) into the start value, skipping routes switched off', () => {
    const p: Patch = {
      ...clone(preset('y-neon-supersaw').patch),
      mod: [
        { source: 'velocity', target: 'osc.0.level', amount: 0.5 },
        { source: 'key', target: 'osc.0.level', amount: 0.25 },
        { source: 'random', target: 'osc.0.level', amount: 0.1, off: true },
        { source: 'lfo1', target: 'osc.0.level', amount: 1 },
      ],
    };
    // Velocity 1, an octave over middle C (key 12/60), random ignored (off), LFO not fixed.
    expect(fixedDelta(p, 'osc.0.level', { velocity: 1, pitch: 72, random: 1 })).toBeCloseTo(0.5 + 0.25 * (12 / 60));
    expect(fixedDelta(p, 'osc.1.level', { velocity: 1, pitch: 72, random: 1 })).toBe(0);
  });

  it('shows each knob how far it moves: unipolar sources one way, bipolar both', () => {
    const p: Patch = { ...clone(preset('y-neon-supersaw').patch), mod: [{ source: 'env3', target: 'filter.cutoff', amount: 0.4 }] };
    expect(ringAmount(p, 'filter.cutoff')).toEqual({ up: 0.4, down: 0 });
    p.mod = [{ source: 'lfo2', target: 'filter.cutoff', amount: -0.3 }];
    const r = ringAmount(p, 'filter.cutoff');
    expect(r.up).toBeCloseTo(0.3);
    expect(r.down).toBeCloseTo(0.3);
  });

  it('knows every source', () => {
    for (const s of MOD_SOURCES) expect(SOURCE_INFO[s].label.length).toBeGreaterThan(0);
  });

  it('draws LFO shapes in -1..1, with drawn and stepped shapes', () => {
    for (const shape of ['sine', 'triangle', 'square', 'saw', 'ramp', 'random', 'custom'] as const) {
      const c = lfoCycle({ shape, points: [-1, 1, 0, 0.5] }, 256);
      for (const v of c) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(1);
      }
    }
    expect(lfoShape({ shape: 'custom', points: [-1, 1], steps: true }, 0.25)).toBe(-1);
    expect(lfoShape({ shape: 'custom', points: [-1, 1] }, 0.25)).toBeCloseTo(0);
    expect(lfoShape({ shape: 'random' }, 0.1, 3)).toBe(lfoShape({ shape: 'random' }, 0.1, 3));
  });

  it('routes an LFO to the cutoff on the voice: an oscillator through a gain into the filters', () => {
    const p: Patch = clone(preset('y-neon-supersaw').patch);
    p.lfo = [{ target: 'filter', shape: 'sine', rate: 3, depth: 0, delay: 0, route: 'none' }];
    p.mod = [{ source: 'lfo1', target: 'filter.cutoff', amount: 0.25 }];
    const ctx = new FakeContext();
    const v = new Voice(asContext(ctx), asContext(ctx).destination, 0);
    expect(playSynth(v, 'y-test', p, 60, 0.8)).toBe(true);
    const filters = ctx.created.filter((n): n is FakeBiquad => n instanceof FakeBiquad && n.type === 'lowpass');
    expect(filters.length).toBeGreaterThan(0);
    const lfo = ctx.created.find((n): n is FakeOscillator => n instanceof FakeOscillator && n.frequency.value === 3);
    expect(lfo).toBeDefined();
    // LFO -> a gain set to the route's depth in cents -> each filter's detune.
    const amt = ctx.created.find((o): o is FakeGain => o instanceof FakeGain && Math.abs(o.gain.value - 0.25 * targetInfo('filter.cutoff')!.range) < 1e-6);
    expect(amt).toBeDefined();
    expect(reach(ctx, lfo!).has(amt!)).toBe(true);
    const into = amt!.outputs.filter((o): o is FakeParam => o instanceof FakeParam).map((o) => ownerOf(ctx, o));
    for (const f of filters) expect(into.some((x) => x?.[0] === f && x[1] === 'detune')).toBe(true);
  });

  it('builds nothing new for a preset that uses none of it (same graph as before)', () => {
    const p = preset('y-neon-supersaw').patch;
    const a = new FakeContext();
    playSynth(new Voice(asContext(a), asContext(a).destination, 0), 'y-neon-supersaw', p, 60, 0.8);
    const b = new FakeContext();
    playSynth(new Voice(asContext(b), asContext(b).destination, 0), 'y-neon-supersaw', forEditingLike(p), 60, 0.8);
    expect(b.created.length).toBe(a.created.length);
    expect(b.created.filter((n) => n instanceof FakeConstantSource).length).toBe(a.created.filter((n) => n instanceof FakeConstantSource).length);
  });
});

/** What the designer adds when it opens a preset: spare LFOs, envelope 3 and macros, all unused. */
function forEditingLike(p: Patch): Patch {
  return { ...clone(p), lfo: [...clone(p.lfo), { target: 'filter', shape: 'sine', rate: 2, depth: 0, delay: 0, route: 'none' }], mod: [], macros: [{ name: 'Macro 1', value: 0 }] };
}

describe('effects chain', () => {
  const lfo = (ctx: FakeContext) => () => asContext(ctx).createOscillator();

  it('has a default inside its range for every setting of every kind', () => {
    for (const k of FX_KINDS) {
      const u = fxUnit(k);
      expect(u.on).toBe(true);
      for (const s of FX_PARAMS[k]) {
        expect(s.default).toBeGreaterThanOrEqual(s.min);
        expect(s.default).toBeLessThanOrEqual(s.max);
        expect(fxValue(u, s.key)).toBe(s.default);
      }
      // Every kind builds on a context without errors.
      const ctx = new FakeContext();
      const out = new FakeNode(ctx);
      buildChain(asContext(ctx), [u], out as unknown as AudioNode, lfo(ctx) as never);
    }
    expect(fxValue(fxUnit('delay', { feedback: 9 }), 'feedback')).toBeLessThanOrEqual(1);
  });

  it('plays the units in the rack order', () => {
    const order = (units: ReturnType<typeof fxUnit>[]) => {
      const ctx = new FakeContext();
      const out = new FakeNode(ctx);
      const c = buildChain(asContext(ctx), units, out as unknown as AudioNode, lfo(ctx) as never);
      const shaper = ctx.created.find((n) => n instanceof FakeShaper)!;
      const comp = ctx.created.find((n) => n instanceof FakeCompressor)!;
      expect(reach(ctx, c.input as unknown as FakeNode).has(out)).toBe(true);
      return { shaperFirst: reach(ctx, shaper).has(comp), compFirst: reach(ctx, comp).has(shaper) };
    };
    expect(order([fxUnit('distortion'), fxUnit('compressor')])).toEqual({ shaperFirst: true, compFirst: false });
    expect(order([fxUnit('compressor'), fxUnit('distortion')])).toEqual({ shaperFirst: false, compFirst: true });
  });

  it('leaves out a unit switched off, and mixes each unit dry/wet', () => {
    const ctx = new FakeContext();
    const out = new FakeNode(ctx);
    const units = [{ ...fxUnit('distortion'), on: false }, { ...fxUnit('compressor'), mix: 0.25 }];
    buildChain(asContext(ctx), units, out as unknown as AudioNode, lfo(ctx) as never);
    expect(ctx.created.some((n) => n instanceof FakeShaper)).toBe(false);
    const comp = ctx.created.find((n) => n instanceof FakeCompressor)!;
    const wet = ctx.created.find((n): n is FakeGain => n instanceof FakeGain && reach(ctx, comp).has(n) && n.gain.value === 0.25);
    expect(wet).toBeDefined();
    expect(ctx.created.some((n) => n instanceof FakeGain && n.gain.value === 0.75)).toBe(true);
  });

  it('changes settings in place, and needs a new chain only for order, on/off or a rebuild setting', () => {
    const units = [fxUnit('distortion'), fxUnit('delay')];
    const ctx = new FakeContext();
    const c = buildChain(asContext(ctx), units, new FakeNode(ctx) as unknown as AudioNode, lfo(ctx) as never);
    expect(c.update([{ ...units[0]!, params: { ...units[0]!.params, drive: 0.9 } }, units[1]!])).toBe(true);
    expect(c.update([units[1]!, units[0]!])).toBe(false);
    expect(c.update([{ ...units[0]!, on: false }, units[1]!])).toBe(false);
    expect(chainKey([units[0]!, { ...units[1]!, params: { ...units[1]!.params, pingpong: 0 } }])).not.toBe(chainKey(units));
  });

  it('turns the presets one-word effects into rack units', () => {
    expect(chainFromFx(undefined)).toEqual([]);
    for (const fx of ['chorus', 'room', 'delay', 'hall', 'wide', 'space']) expect(chainFromFx(fx).length).toBeGreaterThan(0);
  });
});

describe('wavetables', () => {
  it('lists more than 20 tables, the same ids as WAVETABLE_IDS', () => {
    const all = wavetables();
    expect(all.length).toBeGreaterThanOrEqual(20);
    expect(all.map((t) => t.id)).toEqual([...WAVETABLE_IDS]);
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length);
  });

  it('is band-limited, finite and at full level in every frame and warp', () => {
    for (const t of wavetables()) {
      expect(t.frames.length).toBeGreaterThan(1);
      for (const f of t.frames) {
        expect(f.real.length).toBeLessThanOrEqual(WT_HARMONICS + 1);
        expect(f.imag.length).toBeLessThanOrEqual(WT_HARMONICS + 1);
      }
      for (const pos of [0, 0.37, 1]) {
        for (const w of WARPS) {
          const s = tableSeries(t.id, pos, w, 0.6)!;
          expect(s.real.length).toBeLessThanOrEqual(WT_HARMONICS + 1);
          let energy = 0;
          for (let k = 0; k < s.real.length; k++) {
            expect(Number.isFinite(s.real[k]!) && Number.isFinite(s.imag[k]!)).toBe(true);
            energy += s.real[k]! ** 2 + s.imag[k]! ** 2;
          }
          expect(energy, `${t.id} ${pos} ${w}`).toBeGreaterThan(0);
          const c = cycleOf(s, 512);
          let peak = 0;
          let dc = 0;
          for (const v of c) {
            expect(Number.isFinite(v)).toBe(true);
            peak = Math.max(peak, Math.abs(v));
            dc += v / c.length;
          }
          expect(peak, `${t.id} ${pos} ${w}`).toBeLessThan(4);
          expect(Math.abs(dc), `${t.id} ${pos} ${w}`).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('draws a cycle for the picture', () => {
    const c = tableCycle('basic', 0.5, 'none', 0, 128);
    expect(c.length).toBe(128);
    expect(c.some((v) => Math.abs(v) > 0.1)).toBe(true);
  });

  it('renders a wavetable sound without NaN (reference renderer)', () => {
    const p = clone(preset('y-neon-supersaw').patch);
    p.osc[0] = { ...p.osc[0]!, table: 'vowels', pos: 0.4, warp: 'bend+', warpAmt: 0.5 };
    const r = renderNote(p, 60, 0.8, { seconds: 0.3 });
    let peak = 0;
    for (const v of r.left) {
      expect(Number.isFinite(v)).toBe(true);
      peak = Math.max(peak, Math.abs(v));
    }
    expect(peak).toBeGreaterThan(0.01);
  });
});

describe('preset files from before version 2', () => {
  it('reads every preset as a version 1 file unchanged, and plays it the same', () => {
    expect(PATCH_VERSION).toBe(2);
    for (let i = 0; i < SYNTH_PRESETS.length; i += 3) {
      const p = SYNTH_PRESETS[i]!;
      const v1 = { format: 'lumora-synth', version: 1, patch: clone(p.patch) };
      expect(parsePatch(v1), p.id).toEqual(p.patch);
    }
    for (let i = 0; i < SYNTH_PRESETS.length; i += 97) {
      const p = SYNTH_PRESETS[i]!;
      const a = renderNote(p.patch, 60, 0.8, { seconds: 0.3, hold: 0.2 });
      const b = renderNote(parsePatch({ format: 'lumora-synth', version: 1, patch: clone(p.patch) }), 60, 0.8, { seconds: 0.3, hold: 0.2 });
      let worst = 0;
      for (let k = 0; k < a.left.length; k++) worst = Math.max(worst, Math.abs(a.left[k]! - b.left[k]!), Math.abs(a.right[k]! - b.right[k]!));
      expect(worst, p.id).toBeLessThan(1e-6);
    }
  });

  it('round-trips the new settings through a file', () => {
    const p: Patch = clone(preset('y-neon-supersaw').patch);
    p.osc[0] = { ...p.osc[0]!, table: 'growl', pos: 0.3, warp: 'pwm', warpAmt: 0.4, blend: 0.7, pan: -0.2 };
    p.mod = [{ source: 'macro1', target: 'filter.cutoff', amount: -0.6 }];
    p.macros = [{ name: 'Brightness', value: 0.5 }];
    p.chain = [fxUnit('phaser'), { ...fxUnit('delay', { pingpong: 1 }), on: false }];
    p.menv = { a: 0.01, d: 0.3, s: 0.2, r: 0.4 };
    p.voices = 6;
    p.legato = true;
    const back = parsePatch(clone(serializePatch(p)));
    expect(back).toEqual(p);
  });

  it('drops routes to unknown places and units of unknown kinds', () => {
    const p = clone(preset('y-neon-supersaw').patch) as Patch & Record<string, unknown>;
    const raw = { ...p, mod: [{ source: 'lfo9', target: 'filter.cutoff', amount: 1 }, { source: 'lfo1', target: 'x', amount: 1 }, { source: 'lfo1', target: 'volume', amount: 4 }], chain: [{ kind: 'nope' }, { kind: 'reverb' }] };
    const back = parsePatch({ format: 'lumora-synth', version: 2, patch: raw });
    expect(back.mod).toEqual([{ source: 'lfo1', target: 'volume', amount: 1 }]);
    expect(back.chain?.map((u) => u.kind)).toEqual(['reverb']);
  });
});

describe('kept sounds', () => {
  let store: PatchStore;
  beforeEach(() => {
    store = memoryPatchStore();
    setPatchStore(store);
  });
  afterEach(() => setPatchStore(null));

  it('makes ids of the form p-<uuid>, each one new', () => {
    const ids = new Set(Array.from({ length: 200 }, newPatchId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(isUserPatchId(id)).toBe(true);
    expect(isUserPatchId('p-draft')).toBe(false);
    expect(isUserPatchId('y-neon-supersaw')).toBe(false);
  });

  it('saves a copy of a preset as a new sound, keeps its id on Save and gives Save as a new one', async () => {
    const doc = docFrom('y-neon-supersaw')!;
    expect(doc.id).toBeNull();
    expect(doc.basedOn).toBe('y-neon-supersaw');
    const first = await saveUserPatch(toUserPatch({ ...doc, name: 'My Lead' }, false, 1000));
    expect(isUserPatchId(first.id)).toBe(true);
    const again = await saveUserPatch(toUserPatch({ ...doc, id: first.id, name: 'My Lead 2' }, false, 2000));
    expect(again.id).toBe(first.id);
    expect(again.created).toBe(1000);
    const copy = await saveUserPatch(toUserPatch({ ...doc, id: first.id }, true, 3000));
    expect(copy.id).not.toBe(first.id);
    expect(userPatches().map((p) => p.id).sort()).toEqual([first.id, copy.id].sort());

    // Read back from the store as on the next start.
    setPatchStore(store);
    await loadUserPatches();
    expect(userPatch(first.id)?.name).toBe('My Lead 2');
    expect(userPatch(first.id)?.patch).toEqual(again.patch);
    expect(docFrom(first.id)?.id).toBe(first.id);

    await deleteUserPatch(copy.id);
    expect(userPatch(copy.id)).toBeUndefined();
  });

  it('repairs or refuses damaged sounds', () => {
    expect(repairUserPatch(null)).toBeNull();
    expect(repairUserPatch({ id: 'y-x', patch: {} })).toBeNull();
    const ok = repairUserPatch({ id: newPatchId(), name: '  ', group: 'Nope', patch: preset('y-neon-supersaw').patch });
    expect(ok?.name).toBe('My Sound');
    expect(ok?.group).toBe('Synth Lead');
  });

  it('takes the newer copy of a sound that comes with a style', async () => {
    const mine = await saveUserPatch(toUserPatch({ ...newDoc(), name: 'Old' }, false, 1000));
    expect(await adoptUserPatches([{ ...mine, name: 'Older', updated: 500 }])).toBe(0);
    expect(await adoptUserPatches([{ ...mine, name: 'Newer', updated: 5000 }])).toBe(1);
    expect(userPatch(mine.id)?.name).toBe('Newer');
  });

  it('sends the sounds a style uses along with it, and keeps the ones that arrive', async () => {
    const a = await saveUserPatch(toUserPatch({ ...newDoc(), name: 'A' }, false, 1000));
    const style = { id: 's', tracks: [{ voice: a.id }, { voice: 's-pro-grand' }], sections: { MAIN_A: { voice: 'p-not-scanned' } }, live: { right1: { voice: a.id } } } as unknown as Style;
    expect(patchesUsedBy(style)).toEqual([a.id]);
    const sent = withPatches(style);
    expect(sent.synths?.map((p) => p.id)).toEqual([a.id]);
    setPatchStore(memoryPatchStore());
    expect(userPatch(a.id)).toBeUndefined();
    expect(await adoptStylePatches(clone(sent))).toBe(1);
    expect(userPatch(a.id)?.name).toBe('A');
  });
});

describe('designer helpers', () => {
  it('turns knob positions into values and back (log knobs by octaves)', () => {
    const cut = { min: 20, max: 20000, log: true, type: 'number' as const };
    expect(fromKnob(cut, 0)).toBeCloseTo(20);
    expect(fromKnob(cut, 1)).toBeCloseTo(20000);
    expect(fromKnob(cut, 0.5)).toBeCloseTo(Math.sqrt(20 * 20000), 3);
    for (const v of [30, 440, 5000]) expect(fromKnob(cut, toKnob(cut, v))).toBeCloseTo(v, 6);
    const att = { min: 0, max: 10, log: true, type: 'number' as const };
    for (const v of [0, 0.01, 1, 10]) expect(fromKnob(att, toKnob(att, v))).toBeCloseTo(v, 6);
  });

  it('shows and reads values in their units', () => {
    expect(formatValue('Hz', 1200)).toBe('1.2 kHz');
    expect(formatValue('Hz', 350)).toBe('350 Hz');
    expect(formatValue('s', 0.035)).toBe('35 ms');
    expect(formatValue('semitones', 7)).toBe('+7 st');
    expect(formatValue('', 0, 'pan')).toBe('C');
    expect(formatValue('', -0.5, 'osc.0.pan')).toBe('50L');
    expect(parseValue('Hz', '2k')).toBe(2000);
    expect(parseValue('s', '350 ms')).toBeCloseTo(0.35);
    expect(parseValue('%', '45')).toBeCloseTo(0.45);
    expect(parseValue('Hz', 'abc')).toBeUndefined();
  });

  it('randomizes within range and keeps the sound audible', () => {
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const p = docFrom('y-neon-supersaw')!.patch;
    for (let i = 0; i < 20; i++) {
      const q = randomize(p, 1, random);
      expect(parsePatch(clone(serializePatch(q)))).toEqual(q);
      if (q.filter.type === 'lp') expect(q.filter.cutoff).toBeGreaterThanOrEqual(300);
    }
    expect(randomize(p, 0, random)).toEqual(p);
  });

  it('undoes and redoes, one step per drag', () => {
    const a = newDoc().patch;
    const b = { ...a, glide: 0.1 };
    const c = { ...a, glide: 0.2 };
    let h = record(emptyHistory(), a, 'glide');
    h = record(h, b, 'glide');
    expect(h.past.length).toBe(1);
    const u = undoStep(h, c)!;
    expect(u.patch).toBe(a);
    const r = redoStep(u.h, u.patch)!;
    expect(r.patch).toBe(c);
    expect(undoStep(emptyHistory(), a)).toBeNull();
  });
});

describe('keyboard sample pack', () => {
  it('writes WAV files with the sampler chunks (root key, key range, loop)', () => {
    const n = 1000;
    const x = new Float32Array(n).map((_, i) => Math.sin(i / 10) * 0.5);
    const wav = samplerWav(x, x, 60, 57, 62, [200, 900], 44100);
    const v = new DataView(wav.buffer);
    const text = (at: number, len = 4) => String.fromCharCode(...wav.slice(at, at + len));
    expect(text(0)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(wav.length - 8);
    expect(text(8)).toBe('WAVE');
    expect(v.getUint32(24, true)).toBe(44100);
    // Walk the chunks.
    const chunks = new Map<string, number>();
    for (let at = 12; at + 8 <= wav.length; ) {
      const size = v.getUint32(at + 4, true);
      chunks.set(text(at), at + 8);
      at += 8 + size + (size % 2);
    }
    expect([...chunks.keys()]).toEqual(['fmt ', 'data', 'smpl', 'inst']);
    const smpl = chunks.get('smpl')!;
    expect(v.getUint32(smpl + 12, true)).toBe(60);
    expect(v.getUint32(smpl + 28, true)).toBe(1);
    expect(v.getUint32(smpl + 36 + 8, true)).toBe(200);
    expect(v.getUint32(smpl + 36 + 12, true)).toBe(899);
    const inst = chunks.get('inst')!;
    expect([...wav.slice(inst, inst + 7)]).toEqual([60, 0, 0, 57, 62, 1, 127]);
  });

  it('covers the whole keyboard with zones that touch', () => {
    const z = packZones([36, 96]);
    expect(z[0]!.lo).toBe(0);
    expect(z[z.length - 1]!.hi).toBe(127);
    for (let i = 1; i < z.length; i++) expect(z[i]!.lo).toBe(z[i - 1]!.hi + 1);
    for (const r of z) expect(r.root).toBeGreaterThanOrEqual(r.lo);
  });
});
