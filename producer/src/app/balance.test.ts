import { describe, expect, it } from 'vitest';
import type { Style, Track } from '../model';
import { BUILT_IN_TEMPLATES, styleFromBuiltIn } from './templates';
import {
  HEADROOM,
  TARGETS,
  applyProposals,
  applyShapes,
  eqLevelChange,
  masking,
  measurePart,
  pickWindow,
  planBalance,
  shapeKey,
  targetsFor,
  type PartMeasure,
} from './balance';
import { FLAT_EQ, eqFilter, eqResponse } from '../audio/mixFx';
import { readProject, writeProject } from '../formats/project';
import { DEFAULT_SHAPER } from '../audio/shaper/settings';

const RATE = 48000;
const SECONDS = 4;
const BEAT = 60 / 124;

/** A part's sound: `fn(t)` per sample, the same in both channels unless `side` is given. */
function signal(fn: (t: number, i: number) => number, side?: (t: number) => number): Float32Array[] {
  const n = RATE * SECONDS;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const m = fn(t, i);
    const s = side ? side(t) : 0;
    l[i] = m + s;
    r[i] = m - s;
  }
  return [l, r];
}

// A simple random source, so the noise is the same every run.
let seed = 1;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647 - 0.5;
};

/** Four on the floor: a 55 Hz kick with a quick pitch drop, and a noisy hat between. */
const kick = (t: number) => {
  const p = t % BEAT;
  const k = Math.exp(-p * 14) * Math.sin(2 * Math.PI * (55 * p + (40 * (1 - Math.exp(-p * 30))) / 30));
  const h = (t + BEAT / 2) % BEAT < 0.03 ? rand() * 0.2 : 0;
  return 0.8 * k + h;
};
/** A bass on the beat (clashing with the kick), root 55 Hz with a harmonic. */
const bassOn = (t: number) => {
  const p = t % BEAT;
  const env = p < BEAT * 0.9 ? 1 : 0;
  return env * 0.5 * (Math.sin(2 * Math.PI * 55 * t) + 0.4 * Math.sin(2 * Math.PI * 110 * t));
};
/** The same bass between the kicks (off-beat). */
const bassOff = (t: number) => {
  const p = (t + BEAT / 2) % BEAT;
  return p < BEAT * 0.4 ? 0.5 * (Math.sin(2 * Math.PI * 55 * t) + 0.4 * Math.sin(2 * Math.PI * 110 * t)) : 0;
};
const tones = (freqs: number[], amp: number) => (t: number) => amp * freqs.reduce((s, f, k) => s + Math.sin(2 * Math.PI * f * t) / (k + 1), 0);

function measureAll(style: Style, parts: Record<string, Float32Array[]>): PartMeasure[] {
  return style.tracks.filter((t) => parts[t.part] && !t.mute).map((t) => measurePart(t.id, parts[t.part]!, RATE));
}

/** A House template's parts with sounds of the right kind (volumes from the template). */
function houseParts(): Record<string, Float32Array[]> {
  return {
    rhythm1: signal(kick),
    rhythm2: signal((t) => (((t * 4) / BEAT) % 1 < 0.05 ? rand() * 0.3 : 0)),
    bass: signal(bassOn),
    chord1: signal(tones([220, 330, 440, 80, 660, 880, 2500, 3200], 0.2)),
    chord2: signal(tones([90, 261, 392, 523, 784, 2800], 0.2)),
    pad: signal(tones([196, 261, 2600, 65, 130, 392, 3300, 4000], 0.15), tones([200, 300], 0.05)),
    phrase1: signal(tones([440, 880, 1320, 2640, 3000, 3520, 4400], 0.2)),
    phrase2: signal(tones([110, 587, 1174, 2349], 0.15)),
  };
}

const fader = (v: number) => 40 * Math.log10(Math.max(v, 1e-6));

/**
 * The parts' loudness once `after` is played, worked out from what was
 * measured: each part's volume change, plus its EQ change (as predicted).
 */
function simulated(before: Style, after: Style, ms: PartMeasure[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of ms) {
    const a = before.tracks.find((t) => t.id === m.track)!;
    const b = after.tracks.find((t) => t.id === m.track)!;
    out.set(m.track, m.lufs + fader(b.volume) - fader(a.volume) + eqLevelChange(m, a.fx?.eq?.on ? a.fx.eq : undefined, b.fx?.eq));
  }
  return out;
}

describe('measuring a part', () => {
  it('reads loudness, the low end, crest and width', () => {
    const sine = measurePart(
      'a',
      signal((t) => 0.1 * Math.sin(2 * Math.PI * 1000 * t)),
      RATE,
    );
    // A 1 kHz sine peaking at −20 dBFS in both channels: −23 dB RMS each, +3 for the two, −0.7 + 0.7 for the weighting.
    expect(sine.lufs).toBeGreaterThan(-20.5);
    expect(sine.lufs).toBeLessThan(-19.5);
    expect(sine.crest).toBeCloseTo(3, 0);
    expect(sine.width).toBeLessThan(0.01);
    const low = measurePart(
      'k',
      signal((t) => 0.5 * Math.sin(2 * Math.PI * 57 * t)),
      RATE,
    );
    expect(Math.abs(low.lowHz - 57)).toBeLessThan(2);
    const wide = measurePart(
      'w',
      signal(
        () => 0,
        (t) => 0.1 * Math.sin(2 * Math.PI * 500 * t),
      ),
      RATE,
    );
    expect(wide.width).toBeGreaterThan(0.95);
    expect(wide.correlation).toBeLessThan(-0.95);
    const drums = measurePart('d', signal(kick), RATE);
    expect(drums.crest).toBeGreaterThan(sine.crest + 3);
  });

  it('sees the kick and bass clash, and less of it when the bass plays between the kicks', () => {
    const k = measurePart('k', signal(kick), RATE);
    const on = measurePart('b', signal(bassOn), RATE);
    const off = measurePart('b', signal(bassOff), RATE);
    expect(masking(k, on)).toBeGreaterThan(0.8);
    expect(masking(k, off)).toBeLessThan(0.3);
    // Levels don't change it.
    const quiet = measurePart(
      'b',
      signal((t) => 0.1 * bassOn(t)),
      RATE,
    );
    expect(masking(k, quiet)).toBeCloseTo(masking(k, on), 3);
  });

  it('works out what an EQ does to the loudness', () => {
    const m = measurePart('p', signal(tones([60, 1000], 0.2)), RATE);
    const cut = eqLevelChange(m, undefined, { ...FLAT_EQ, lowCut: 200 });
    expect(cut).toBeLessThan(-0.3);
    expect(eqLevelChange(m, undefined, { ...FLAT_EQ })).toBeCloseTo(0, 5);
  });
});

describe('an EQ on a part already drawn', () => {
  it('filters as the EQ curve says', () => {
    const eq = { ...FLAT_EQ, lowCut: 150, midGain: -6, midFreq: 1000, midQ: 2 };
    for (const f of [60, 1000, 5000]) {
      const [l] = eqFilter(
        eq,
        signal((t) => 0.5 * Math.sin(2 * Math.PI * f * t)),
        RATE,
      );
      let p = 0;
      for (let i = RATE; i < l!.length; i++) p = Math.max(p, Math.abs(l![i]!));
      expect(20 * Math.log10(p / 0.5)).toBeCloseTo(eqResponse(eq, [f])[0]!, 1);
    }
  });
});

describe('the window heard', () => {
  it('is the busiest Main section, about 8 bars', () => {
    const s = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
    const w = pickWindow(s)!;
    expect(w.section.startsWith('main')).toBe(true);
    expect(w.bars).toBeGreaterThanOrEqual(4);
    expect(w.bars).toBeLessThanOrEqual(16);
  });
});

describe('the plan', () => {
  const base = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
  const parts = houseParts();

  /** The template with each part's volume and pan moved at random (±12 dB, anywhere left to right). */
  function shuffled(n: number): Style {
    let x = n * 7919 + 13;
    const r = () => {
      x = (x * 48271) % 2147483647;
      return x / 2147483647;
    };
    return {
      ...base,
      tracks: base.tracks.map((t) => ({ ...t, volume: Math.min(1, t.volume * 10 ** ((r() * 24 - 12) / 40)), pan: Math.round((r() * 2 - 1) * 100) / 100 })),
    };
  }

  it('lands every part within ±2 dB of its target and keeps faders in range', () => {
    for (let n = 0; n < 6; n++) {
      const style = shuffled(n);
      // Each part as measured at its own volume.
      const ms = measureAll(style, parts).map((m) => {
        const t = style.tracks.find((x) => x.id === m.track)!;
        const b = base.tracks.find((x) => x.id === m.track)!;
        return { ...m, lufs: m.lufs + fader(t.volume) - fader(b.volume) };
      });
      const w = pickWindow(style)!;
      for (const mix of ['club', 'radio', 'chill'] as const) {
        const plan = planBalance(style, ms, w.section, { mix, focus: null });
        const after = applyProposals(style, plan.proposals);
        for (const t of after.tracks) {
          expect(t.volume).toBeGreaterThan(0);
          expect(t.volume).toBeLessThanOrEqual(1);
        }
        const lv = simulated(style, after, ms);
        const anchor = lv.get(plan.anchor!)!;
        for (const p of plan.parts) {
          if (p.now === null) continue;
          expect(Math.abs(lv.get(p.track)! - anchor - p.target)).toBeLessThan(2);
        }
      }
    }
  });

  it('proposes the moves that clear the low end', () => {
    const ms = measureAll(base, parts);
    const plan = planBalance(base, ms, pickWindow(base)!.section, { mix: 'club', focus: null });
    const of = (part: string, kind: string) => plan.proposals.find((p) => p.kind === kind && base.tracks.find((t) => t.id === p.track)!.part === part);
    expect(of('bass', 'dip')?.eq?.midFreq).toBeGreaterThan(40);
    expect(of('bass', 'dip')?.eq?.midFreq).toBeLessThan(80);
    expect(of('bass', 'pump')?.duck?.source).toBe('kick');
    expect(of('pad', 'pump')).toBeTruthy();
    expect(of('chord1', 'lowcut')?.eq?.lowCut).toBe(150);
    expect(of('pad', 'presence')?.eq?.midFreq).toBe(3000);
    // The kick's part and the lead (the focus) are never low-cut.
    expect(of('rhythm1', 'lowcut')).toBeUndefined();
    expect(of('phrase1', 'lowcut')).toBeUndefined();
    // Panned-off parts come back to the middle: the lead (focus) was at R8.
    expect(of('phrase1', 'pan')?.pan).toBe(0);
    expect(plan.masking!.before).toBeGreaterThan(0.8);
  });

  it('puts the focus part forward and follows the style', () => {
    const tracks = base.tracks;
    const lead = tracks.find((t) => t.part === 'phrase1')!.id;
    const pad = tracks.find((t) => t.part === 'pad')!.id;
    const club = targetsFor(tracks, 'club', lead);
    const chill = targetsFor(tracks, 'chill', lead);
    const padFocus = targetsFor(tracks, 'club', pad);
    expect(club.get(lead)!).toBeGreaterThan(TARGETS.club.lead);
    expect(chill.get(pad)!).toBeGreaterThan(club.get(pad)!);
    expect(padFocus.get(pad)!).toBeGreaterThan(club.get(pad)!);
    expect(padFocus.get(lead)!).toBeLessThan(club.get(lead)!);
  });

  it('never touches a locked or muted part', () => {
    const bass = base.tracks.find((t) => t.part === 'bass')!;
    const pad = base.tracks.find((t) => t.part === 'pad')!;
    const style: Style = { ...base, tracks: base.tracks.map((t) => (t.id === bass.id ? { ...t, mixLock: true } : t.id === pad.id ? { ...t, mute: true } : t)) };
    const ms = measureAll(style, parts);
    const plan = planBalance(style, ms, pickWindow(style)!.section, { mix: 'club', focus: null });
    expect(plan.proposals.some((p) => p.track === bass.id || p.track === pad.id)).toBe(false);
    const after = applyProposals(style, plan.proposals);
    expect(after.tracks.find((t) => t.id === bass.id)).toBe(style.tracks.find((t) => t.id === bass.id));
    expect(after.tracks.find((t) => t.id === pad.id)).toBe(style.tracks.find((t) => t.id === pad.id));
    // The others are set against the locked bass.
    const lv = simulated(style, after, ms);
    const bassPlan = plan.parts.find((p) => p.track === bass.id)!;
    const drums = plan.parts.find((p) => p.role === 'drums')!;
    const drumsLevel = lv.get(drums.track)! - lv.get(bass.id)!;
    expect(Math.abs(drumsLevel - (drums.target - bassPlan.target))).toBeLessThan(2);
  });

  it('uses measured levels after a change, and trims for headroom', () => {
    const ms = measureAll(base, parts);
    const section = pickWindow(base)!.section;
    const plan = planBalance(base, ms, section, { mix: 'club', focus: null });
    const shapes = plan.proposals.filter((p) => p.kind !== 'volume');
    const bass = base.tracks.find((t) => t.part === 'bass')!;
    // Say the pump took 3 dB off the bass.
    const m = ms.find((x) => x.track === bass.id)!;
    const levels = new Map([[shapeKey(bass.id, shapes), m.lufs - 3]]);
    const again = planBalance(base, ms, section, { mix: 'club', focus: null, levels });
    const vol = (p: typeof plan) => applyProposals(base, p.proposals).tracks.find((t) => t.id === bass.id)!.volume;
    expect(fader(vol(again)) - fader(vol(plan))).toBeGreaterThan(1);
    const trimmed = planBalance(base, ms, section, { mix: 'club', focus: null, levels, trim: -4 });
    const a = applyProposals(base, again.proposals);
    const b = applyProposals(base, trimmed.proposals);
    for (const t of b.tracks) {
      const before = a.tracks.find((x) => x.id === t.id)!;
      expect(fader(t.volume) - fader(before.volume)).toBeCloseTo(-4, 0);
    }
    expect(HEADROOM).toBe(-6);
  });

  it('leaves unchecked proposals out, and the shapes apply without volumes', () => {
    const ms = measureAll(base, parts);
    const section = pickWindow(base)!.section;
    const plan = planBalance(base, ms, section, { mix: 'radio', focus: null });
    const pump = plan.proposals.find((p) => p.kind === 'pump')!;
    const without = planBalance(base, ms, section, { mix: 'radio', focus: null, without: new Set([pump.id]) });
    expect(without.proposals.some((p) => p.id === pump.id)).toBe(false);
    // An unchecked volume keeps that part where it is, and the rest are set against it.
    const drums = base.tracks.find((t) => t.part === 'rhythm1')!;
    const kept = planBalance(base, ms, section, { mix: 'radio', focus: null, without: new Set([`${drums.id}:volume`]) });
    const lv = simulated(base, applyProposals(base, kept.proposals), ms);
    for (const p of kept.parts) if (p.now !== null) expect(Math.abs(lv.get(p.track)! - lv.get(drums.id)! - p.target)).toBeLessThan(2);
    expect(lv.get(drums.id)).toBeCloseTo(ms.find((m) => m.track === drums.id)!.lufs, 5);
    const shaped = applyShapes(base, plan.proposals);
    shaped.tracks.forEach((t, i) => expect(t.volume).toBe(base.tracks[i]!.volume));
    expect(shaped.tracks.find((t) => t.id === pump.track)!.fx?.duck?.on).toBe(true);
  });

  it('keeps a track with a bypassed EQ of its own as it is', () => {
    const chord = base.tracks.find((t) => t.part === 'chord1')!;
    const own: Track = { ...chord, fx: { eq: { ...FLAT_EQ, on: false, highGain: 5 } } };
    const style = { ...base, tracks: base.tracks.map((t) => (t.id === chord.id ? own : t)) };
    const plan = planBalance(style, measureAll(style, parts), pickWindow(style)!.section, { mix: 'club', focus: null });
    expect(plan.proposals.some((p) => p.track === chord.id && p.eq)).toBe(false);
  });
});

describe('the lock in project files', () => {
  it('is kept', async () => {
    const s = styleFromBuiltIn(BUILT_IN_TEMPLATES[1]!);
    s.tracks[2] = { ...s.tracks[2]!, mixLock: true };
    const back = readProject(writeProject(s))!;
    expect(back.tracks[2]!.mixLock).toBe(true);
    expect(back.tracks[1]!.mixLock).toBeUndefined();
  });
});

describe('parts that already pump', () => {
  it('get no pump from the kick when a Shaper already shapes their volume', () => {
    const base = styleFromBuiltIn(BUILT_IN_TEMPLATES[0]!);
    const ms = measureAll(base, houseParts());
    const section = pickWindow(base)!.section;
    const pumped = (s: Style) =>
      new Set(
        planBalance(s, ms, section, { mix: 'club', focus: null })
          .proposals.filter((p) => p.kind === 'pump')
          .map((p) => p.track),
      );
    const before = pumped(base);
    expect(before.size).toBeGreaterThan(0);
    const shaped = { ...base, tracks: base.tracks.map((t) => (before.has(t.id) ? { ...t, fx: { ...t.fx, shaper: { ...DEFAULT_SHAPER } } } : t)) };
    expect(pumped(shaped).size).toBe(0);
    // A Shaper on the filter or left-right only leaves the volume free to pump.
    const panOnly = {
      ...base,
      tracks: base.tracks.map((t) => (before.has(t.id) ? { ...t, fx: { ...t.fx, shaper: { ...DEFAULT_SHAPER, depth: 0, pan: 0.8 } } } : t)),
    };
    expect(pumped(panOnly)).toEqual(before);
  });
});
