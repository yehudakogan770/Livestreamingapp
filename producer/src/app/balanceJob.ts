// Balance my mix, the listening part (app/balance.ts has the numbers): each
// part drawn on its own over a short, busy stretch (offline, faster than
// real time, without the master limiter), measured, a plan made; the parts
// whose pan or pump changes drawn again with those changes (an EQ change
// alone worked out on the part as drawn) so their volumes land exactly; then
// the parts added up at their new volumes to keep the mix's peaks at or
// under −6 dBFS before mastering. Shown as a sound job with progress
// and Cancel. Everything stays on the device.

import type { SectionId, Style, Track } from '../model';
import { drawScope, soundJob, stemStyle } from './files';
import { eqActive, eqFilter } from '../audio/mixFx';
import { playedFx } from '../audio/oneKnob';
import {
  HEADROOM,
  applyProposals,
  applyShapes,
  measurePart,
  masking,
  pickWindow,
  planBalance,
  roleOf,
  shapeKey,
  type BalancePlan,
  type PartMeasure,
  type PlanOptions,
} from './balance';

export interface BalanceRun {
  /** The style as it was measured (the plan is about it). */
  style: Style;
  section: SectionId;
  times: number;
  bars: number;
  measures: PartMeasure[];
  /** Loudness measured again with the new pan, EQ and pump (by shapeKey). */
  levels: Map<string, number>;
  /** dB the parts came down by for headroom. */
  trim: number;
  plan: BalancePlan;
  /** The balanced mix's highest sample (dBFS) as drawn, before mastering. */
  peak: number;
  /** Milliseconds the whole analysis took. */
  ms: number;
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

function peakOf(channels: readonly Float32Array[]): number {
  let p = 0;
  for (const d of channels)
    for (let i = 0; i < d.length; i++) {
      const v = Math.abs(d[i]!);
      if (v > p) p = v;
    }
  return 20 * Math.log10(Math.max(p, 1e-9));
}

/** True when a part's EQ change can be worked out on its drawn sound (no EQ of its own before, nothing after the EQ that reacts to level). */
function eqOnDrawn(t: Track): boolean {
  const fx = playedFx(t);
  return !eqActive(t.fx?.eq) && !fx?.drive?.on && !fx?.comp?.on && !fx?.multiband?.on;
}

/** The parts drawn on their own add up to the mix, unless the master squashes them together (glue, multiband). */
function mixAddsUp(style: Style): boolean {
  const m = style.mixer?.master;
  return !m?.glue?.on && !m?.multiband?.on;
}

/** Hear the style part by part and make the plan. Rejects with an AbortError on Cancel. */
export async function runBalance(style: Style, opts: Omit<PlanOptions, 'levels' | 'trim' | 'without'>, bars = 8): Promise<BalanceRun> {
  const w = pickWindow(style, bars);
  if (!w) throw new Error('Nothing plays yet: add some notes first.');
  const started = performance.now();
  const scope = { kind: 'sections' as const, sections: [w.section], times: w.times };
  const sec = style.sections[w.section]!;
  const heard = style.tracks.filter((t) => !t.mute && (sec.notes[t.id]?.length ?? 0) > 0);
  if (!heard.length) throw new Error('Nothing plays yet: add some notes first.');
  return soundJob('Balance', 'Listening to each part', {}, async (report, signal) => {
    // The parts, then the ones whose pan or pump changes (about half), drawn again.
    let total = heard.length * 1.5;
    let done = 0;
    const draw = async (s: Style): Promise<Float32Array[]> => {
      const buf = await drawScope(
        s,
        scope,
        (p) => report({ phase: 'rendering', done: Math.min(1, (done + (p.phase === 'loading' ? 0 : p.done)) / total) }),
        signal,
        false,
      );
      done++;
      await yieldNow();
      return [buf.getChannelData(0), buf.getChannelData(1)];
    };
    const rate = 48000;
    const sound = new Map<string, Float32Array[]>();
    const measures: PartMeasure[] = [];
    for (const t of heard) {
      const ch = await draw(stemStyle(style, t.id));
      sound.set(t.id, ch);
      measures.push(measurePart(t.id, ch, rate));
    }
    const first = planBalance(style, measures, w.section, opts);
    // The parts whose pan, EQ or pump changes, measured again with the change:
    // an EQ alone worked out on the drawn sound, anything else drawn again.
    const shapes = first.proposals.filter((p) => p.kind !== 'volume');
    const shapedStyle = applyShapes(style, shapes);
    const changed = heard.filter((t) => shapes.some((p) => p.track === t.id));
    const redraw = changed.filter((t) => shapes.some((p) => p.track === t.id && (p.kind === 'pan' || p.kind === 'pump')) || !eqOnDrawn(t));
    total = heard.length + redraw.length + 1;
    const levels = new Map<string, number>();
    const shapedSound = new Map<string, Float32Array[]>();
    let bassAfter: PartMeasure | null = null;
    for (const t of changed) {
      const eq = shapedStyle.tracks.find((x) => x.id === t.id)!.fx?.eq;
      const ch = redraw.includes(t) ? await draw(stemStyle(shapedStyle, t.id)) : eq ? eqFilter(eq, sound.get(t.id)!, rate) : sound.get(t.id)!;
      const m = measurePart(t.id, ch, rate);
      shapedSound.set(t.id, ch);
      levels.set(shapeKey(t.id, shapes), m.lufs);
      if (roleOf(t) === 'bass') bassAfter = m;
    }
    // The balanced mix: the parts added up at their new volumes (or drawn
    // whole when the master squashes them together), its peaks kept at the
    // headroom: the parts come down together if not.
    const adds = mixAddsUp(style);
    const mixPeak = async (p: BalancePlan): Promise<number> => {
      const after = applyProposals(style, p.proposals);
      if (!adds) return peakOf(await draw(after));
      const n = sound.get(heard[0]!.id)![0]!.length;
      const sum = [new Float32Array(n), new Float32Array(n)];
      for (const t of heard) {
        const v = after.tracks.find((x) => x.id === t.id)!.volume;
        const g = t.volume > 0 ? (v / t.volume) ** 2 : 0;
        const ch = (p.proposals.some((x) => x.track === t.id && x.kind !== 'volume') && shapedSound.get(t.id)) || sound.get(t.id)!;
        for (let c = 0; c < 2; c++) {
          const src = ch[c]!;
          const dst = sum[c]!;
          for (let i = 0; i < Math.min(n, src.length); i++) dst[i]! += src[i]! * g;
        }
      }
      return peakOf(sum);
    };
    let trim = 0;
    let plan = planBalance(style, measures, w.section, { ...opts, levels });
    let peak = await mixPeak(plan);
    // Aimed 1 dB under: drum kits vary their hits a little each time they play, so the mix drawn whole peaks a little differently.
    const aim = HEADROOM - 1;
    for (let pass = 0; pass < 3 && peak > aim; pass++) {
      trim -= peak - aim + 0.2;
      plan = planBalance(style, measures, w.section, { ...opts, levels, trim });
      peak = await mixPeak(plan);
    }
    report({ phase: 'rendering', done: 1 });
    // The kick–bass overlap after: the bass as changed against the drums.
    const drums = heard.find((t) => roleOf(t) === 'drums');
    if (plan.masking && drums) {
      const bass = bassAfter ?? measures.find((m) => m.track === heard.find((t) => roleOf(t) === 'bass')?.id) ?? null;
      const dm = measures.find((m) => m.track === drums.id);
      if (bass && dm) plan = { ...plan, masking: { before: plan.masking.before, after: masking(dm, bass) } };
    }
    return { style, section: w.section, times: w.times, bars: w.bars, measures, levels, trim, plan, peak, ms: performance.now() - started };
  });
}

/** The plan again with some proposals left out (from what was measured: no drawing). */
export function replan(run: BalanceRun, opts: Omit<PlanOptions, 'levels' | 'trim'>): BalancePlan {
  const plan = planBalance(run.style, run.measures, run.section, { ...opts, levels: run.levels, trim: run.trim });
  return run.plan.masking ? { ...plan, masking: run.plan.masking } : plan;
}
