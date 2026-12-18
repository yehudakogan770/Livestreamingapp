import { beforeAll, describe, expect, it } from 'vitest';
import { EXCLUSIVE } from '../../audio/drums';
import { soundDef } from '../../audio/bank';
import { kitKeyName } from '../../audio/kits/keyNames';
import { createEngine } from '../../audio/engine';
import { FakeBufferSource, FakeContext, asContext } from '../../audio/fakeAudio';
import { FX_KINDS, FX_LIST, fxSeconds, renderFx, type FxDef } from './fxCatalog';
import { SR, type Stereo } from './fxDsp';
import { FX_FIRST_KEY, fxAt, fxAudio, fxBeats, fxKeySound, fxKitId, fxKitKeys, fxOfKind, fxReady, fxSoundIds, isFxKit, prepareFx, setFxTempo } from './fxSounds';

/** Loudness (RMS) of a stretch of both channels, from `a` to `b` (fractions of the length). */
function rms(x: Stereo, a: number, b: number): number {
  const n = x[0].length;
  let s = 0;
  let c = 0;
  for (let i = Math.floor(a * n); i < Math.floor(b * n); i++) {
    s += x[0][i]! ** 2 + x[1][i]! ** 2;
    c += 2;
  }
  return Math.sqrt(s / Math.max(1, c));
}

const made = new Map<string, Stereo>();

beforeAll(() => {
  for (const d of FX_LIST) made.set(d.id, renderFx(d, 128));
}, 180_000);

describe('the EDM FX library', () => {
  it('has at least 80 FX, every kind well stocked, each with its own id and name', () => {
    expect(FX_LIST.length).toBeGreaterThanOrEqual(80);
    expect(new Set(FX_LIST.map((d) => d.id)).size).toBe(FX_LIST.length);
    expect(new Set(FX_LIST.map((d) => d.name)).size).toBe(FX_LIST.length);
    for (const k of FX_KINDS) expect(fxOfKind(k).length, k).toBeGreaterThanOrEqual(5);
    // The asked-for lengths of noise risers: 1, 2, 4 and 8 bars.
    for (const b of [1, 2, 4, 8]) expect(FX_LIST.some((d) => d.kind === 'riser' && d.beats === b * 4 && d.tags.includes('noise'))).toBe(true);
  });

  it('tags every FX and gives it a length', () => {
    for (const d of FX_LIST) {
      expect(FX_KINDS).toContain(d.kind);
      expect(d.tags.length, d.id).toBeGreaterThan(0);
      expect(d.beats !== undefined || d.seconds !== undefined, d.id).toBe(true);
      expect(['start', 'end']).toContain(d.place);
      expect(d.name).not.toMatch(/colour|flavour/i);
    }
  });

  it('makes every FX clean: the right length, nothing out of range, not silent', () => {
    for (const d of FX_LIST) {
      const x = made.get(d.id)!;
      expect(x[0].length, d.id).toBe(Math.max(1, Math.round(fxSeconds(d, 128) * SR)));
      expect(x[1].length).toBe(x[0].length);
      let peak = 0;
      let bad = 0;
      for (const ch of x)
        for (let i = 0; i < ch.length; i++) {
          const v = ch[i]!;
          if (!Number.isFinite(v)) bad++;
          else if (v > peak) peak = v;
          else if (-v > peak) peak = -v;
        }
      expect(bad, d.id).toBe(0);
      expect(peak, d.id).toBeLessThanOrEqual(1);
      expect(peak, d.id).toBeGreaterThan(0.25);
      // Fades in and out: no click at either end.
      expect(Math.abs(x[0][0]!), d.id).toBeLessThan(0.01);
      expect(Math.abs(x[0][x[0].length - 1]!), d.id).toBeLessThan(0.01);
    }
  });

  it('makes every FX different from every other', () => {
    const sig = (x: Stereo) => {
      // Loudness in 32 slices, rounded: the shape of the sound over time.
      const out: number[] = [];
      for (let k = 0; k < 32; k++) out.push(Math.round(rms(x, k / 32, (k + 1) / 32) * 1000));
      return `${x[0].length}:${out.join(',')}`;
    };
    const seen = new Map<string, string>();
    for (const d of FX_LIST) {
      const s = sig(made.get(d.id)!);
      expect(seen.get(s), `${d.id} sounds like ${seen.get(s)}`).toBeUndefined();
      seen.set(s, d.id);
    }
  });

  it('builds risers up to the bar line and lets downlifters and impacts fall away', () => {
    const check = (d: FxDef, x: Stereo) => {
      const head = rms(x, 0, 0.2);
      const tail = rms(x, 0.75, 0.97);
      if (d.kind === 'riser' || d.kind === 'build' || d.kind === 'reverse') expect(tail, d.id).toBeGreaterThan(head);
      if (d.kind === 'downlifter' || d.kind === 'impact' || d.kind === 'subdrop') expect(head, d.id).toBeGreaterThan(tail);
    };
    for (const d of FX_LIST) check(d, made.get(d.id)!);
  });

  it('makes FX written in bars at the song tempo, so they still last their bars', () => {
    const riser = FX_LIST.find((d) => d.id === 'fx-riser-white-4')!;
    for (const tempo of [100, 128, 174]) {
      const x = renderFx(riser, tempo);
      expect(x[0].length / SR).toBeCloseTo((16 * 60) / tempo, 3);
    }
    // One written in seconds is the same at any tempo.
    const boom = FX_LIST.find((d) => d.kind === 'impact')!;
    expect(renderFx(boom, 90)[0].length).toBe(renderFx(boom, 160)[0].length);
  });
});

describe('the FX kits', () => {
  it('puts each FX on its own key of its kind’s kit, above every choke group', () => {
    const seen = new Set<string>();
    for (const d of FX_LIST) {
      const ks = fxKeySound(d.id)!;
      expect(ks.voice).toBe(fxKitId(d.kind));
      expect(isFxKit(ks.voice)).toBe(true);
      expect(ks.pitch).toBeGreaterThanOrEqual(FX_FIRST_KEY);
      expect(ks.pitch).toBeLessThanOrEqual(127);
      expect(EXCLUSIVE[ks.pitch]).toBeUndefined();
      expect(fxAt(ks.voice, ks.pitch)?.id).toBe(d.id);
      expect(kitKeyName(ks.voice, ks.pitch)).toBe(d.name);
      seen.add(`${ks.voice}:${ks.pitch}`);
    }
    expect(seen.size).toBe(FX_LIST.length);
    for (const k of FX_KINDS) expect(fxKitKeys(fxKitId(k))).toHaveLength(fxOfKind(k).length);
    expect(fxKeySound('nope')).toBeUndefined();
    expect(isFxKit('s-kit-edm')).toBe(false);
  });

  it('lists the FX of a kind for other parts of the app (fxSoundIds)', () => {
    const risers = fxSoundIds('riser');
    expect(risers.length).toBeGreaterThanOrEqual(10);
    expect(risers.every((id) => fxKeySound(id) !== undefined)).toBe(true);
    expect(fxSoundIds('impact')).toContain('fx-impact-bigroom');
  });

  it('are sounds of the bank, playable by the engine as one-shots', async () => {
    setFxTempo(128);
    const ks = fxKeySound('fx-impact-punch')!;
    const d = soundDef(ks.voice)!;
    expect(d.drums).toBe(true);
    expect(d.samples).toEqual([]);
    await prepareFx(['fx-impact-punch']);
    expect(fxReady('fx-impact-punch')).toBe(true);
    const ctx = new FakeContext();
    const engine = createEngine(asContext(ctx));
    const from = ctx.created.length;
    engine.play('t', ks.voice, ks.pitch, 110, 0.1, 0.05);
    const src = ctx.created.slice(from).filter((n): n is FakeBufferSource => n instanceof FakeBufferSource);
    expect(src).toHaveLength(1);
    expect(src[0]!.buffer!.numberOfChannels).toBe(2);
    expect(src[0]!.buffer!.duration).toBeCloseTo(1.2, 2);
    // A key with no FX plays nothing.
    const before = ctx.created.length;
    engine.play('t', ks.voice, 20, 110, 0.2, 0.1);
    expect(ctx.created.slice(before).some((n) => n instanceof FakeBufferSource)).toBe(false);
  });

  it('remakes a riser for a new tempo, and keeps one written in seconds', () => {
    setFxTempo(128);
    const a = fxAudio(FX_LIST.find((d) => d.id === 'fx-riser-white-1')!);
    setFxTempo(64);
    const b = fxAudio(FX_LIST.find((d) => d.id === 'fx-riser-white-1')!);
    expect(Math.abs(b[0].length - a[0].length * 2)).toBeLessThanOrEqual(1);
    expect(fxBeats('fx-riser-white-1', 64)).toBeCloseTo(4, 5);
    setFxTempo(128);
  });
});
