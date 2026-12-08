// Variations of a hand-designed preset (an archetype, archetypes.ts): each
// axis is one musical change (darker or brighter, wider, an octave layer, a
// slower attack, movement, drive, an effect…) with the words that describe it.
// A variation is one option per axis, written as a code of digits ("0" keeps
// the archetype as designed), so the library stores only the code and every
// device builds the same patch from it.

import { MAX_OSCILLATORS, clonePatch, oscCount, osc, type Lfo, type Osc, type Patch, type SynthFx } from './patch';

export interface Option {
  /** Words that name this change (one is picked); empty for the archetype as it is. */
  words: string[];
  apply(p: Patch): void;
}

export interface Axis {
  id: AxisId;
  options: Option[];
}

const keep: Option = { words: [], apply() {} };

const sawLike = (o: Osc) => o.wave === 'saw' || o.wave === 'softsaw' || o.wave === 'square' || o.wave === 'pulse25' || o.wave === 'reed' || o.wave === 'digital' || o.wave === 'vowel-a' || o.wave === 'hollow';
const tonal = (p: Patch) => p.osc.filter((o) => o.wave !== 'noise' && o.level > 0);

function cutoff(p: Patch, k: number) {
  if (p.filter.type === 'off') {
    if (k >= 1) return;
    p.filter = { ...p.filter, type: 'lp', slope: 12, cutoff: 9000 * k, keytrack: 0.5 };
    return;
  }
  p.filter.cutoff = Math.min(18000, Math.max(60, p.filter.cutoff * k));
}

function lfo(p: Patch, l: Partial<Lfo> & Pick<Lfo, 'target' | 'depth'>) {
  p.lfo = p.lfo.filter((x) => x.target !== l.target);
  p.lfo.push({ shape: 'sine', rate: 1, delay: 0, ...l });
}

function second(p: Patch): Osc | undefined {
  return tonal(p)[1];
}

/** Add or retune the layer oscillator at `semi` (copying the first oscillator, quieter). */
function layerAt(p: Patch, semi: number, level = 0.45) {
  const t = tonal(p);
  const first = t[0];
  if (!first) return;
  const s = t[1];
  if (s && !s.fm) {
    s.semi = semi;
    s.level = Math.min(s.level, level + 0.1);
  } else p.osc.push({ ...first, semi: first.semi + semi, level, fm: first.fm ? { ...first.fm } : undefined, unison: Math.min(first.unison, 3) });
}

function fx(kind: SynthFx): Option['apply'] {
  return (p) => {
    p.fx = kind;
  };
}

/** Every axis and its options (option 0 always keeps the archetype). */
export const AXES = {
  bright: [
    keep,
    { words: ['Dark', 'Velvet', 'Smoky', 'Midnight', 'Shadow'], apply: (p) => cutoff(p, 0.45) },
    { words: ['Warm', 'Mellow', 'Soft', 'Amber', 'Round'], apply: (p) => cutoff(p, 0.7) },
    { words: ['Bright', 'Crisp', 'Clear', 'Open'], apply: (p) => cutoff(p, 1.55) },
    { words: ['Shiny', 'Brilliant', 'Glossy', 'Sparkling'], apply: (p) => cutoff(p, 2.3) },
  ],
  res: [
    keep,
    { words: ['Resonant', 'Peaky', 'Vowel'], apply: (p) => (p.filter.res = Math.min(0.8, p.filter.res + 0.3)) },
    { words: ['Squelchy', 'Liquid', 'Rubber'], apply: (p) => (p.filter.res = Math.min(0.9, p.filter.res + 0.55)) },
  ],
  env: [
    keep,
    {
      words: ['Steady', 'Even', 'Smooth'],
      apply: (p) => {
        p.filter.env *= 0.35;
        cutoff(p, 1.6);
      },
    },
    {
      words: ['Sweeping', 'Snappy', 'Zappy', 'Biting'],
      apply: (p) => {
        p.filter.env = p.filter.env === 0 ? 2 : p.filter.env * 1.7;
        cutoff(p, 0.6);
      },
    },
  ],
  width: [
    keep,
    {
      words: ['Focused', 'Narrow', 'Centered', 'Solid'],
      apply: (p) => {
        for (const o of tonal(p)) {
          o.unison = 1;
          o.detune = 0;
          o.drift = Math.max(o.drift ?? 0, 3);
        }
      },
    },
    {
      words: ['Wide', 'Huge', 'Massive', 'Giant', 'Stadium'],
      apply: (p) => {
        for (const o of tonal(p))
          if (sawLike(o)) {
            o.unison = 7;
            o.detune = Math.max(30, o.detune * 1.3);
            o.spread = 0.9;
          }
      },
    },
    { words: ['Tight', 'Clean', 'Polished'], apply: (p) => tonal(p).forEach((o) => (o.detune *= 0.45)) },
    {
      words: ['Hazy', 'Detuned', 'Washed', 'Drifting'],
      apply: (p) =>
        tonal(p).forEach((o) => {
          o.detune = o.unison > 1 ? o.detune * 1.9 : 0;
          o.drift = (o.drift ?? 0) + 6;
        }),
    },
  ],
  octave: [
    keep,
    { words: ['Octave', 'Soaring', 'Lifted'], apply: (p) => layerAt(p, 12) },
    { words: ['Deep', 'Low', 'Grounded'], apply: (p) => layerAt(p, -12, 0.55) },
    { words: ['Fifth', 'Power', 'Fifths'], apply: (p) => layerAt(p, 7, 0.4) },
    { words: ['Twin Octave', 'Tall', 'Towering'], apply: (p) => layerAt(p, 24, 0.25) },
  ],
  wave: [
    keep,
    { words: ['Square', 'Hollow', 'Boxy'], apply: (p) => waveOf(p, 'square') },
    { words: ['Nasal', 'Reedy', 'Thin'], apply: (p) => waveOf(p, 'pulse25') },
    { words: ['Round', 'Soft Edge', 'Gentle'], apply: (p) => waveOf(p, 'triangle') },
    { words: ['Digital', 'Crystal', 'Pixel', 'Binary'], apply: (p) => waveOf(p, 'digital') },
    { words: ['Vocal', 'Human', 'Singing'], apply: (p) => waveOf(p, 'vowel-a') },
    { words: ['Smooth', 'Silk', 'Satin'], apply: (p) => waveOf(p, 'softsaw') },
    { words: ['Raw', 'Analog', 'Classic'], apply: (p) => waveOf(p, 'saw') },
  ],
  motion: [
    keep,
    { words: ['Moving', 'Breathing', 'Drifting', 'Flowing'], apply: (p) => lfo(p, { target: 'filter', shape: 'sine', rate: 0.18, depth: 0.7 }) },
    { words: ['Expressive', 'Singing', 'Vibrato'], apply: (p) => lfo(p, { target: 'pitch', shape: 'sine', rate: 5.4, depth: 18, delay: 0.35 }) },
    { words: ['Pulsing', 'Rhythmic', 'Throbbing'], apply: (p) => lfo(p, { target: 'filter', shape: 'triangle', rate: 2, beats: 0.5, depth: 1.4 }) },
    { words: ['Gated', 'Chopped', 'Stutter', 'Sliced'], apply: (p) => lfo(p, { target: 'amp', shape: 'square', rate: 8, beats: 0.25, depth: 0.92 }) },
    { words: ['Spinning', 'Orbiting', 'Circling'], apply: (p) => lfo(p, { target: 'pan', shape: 'sine', rate: 0.3, depth: 0.7 }) },
    { words: ['Shimmering', 'Trembling', 'Fluttering'], apply: (p) => lfo(p, { target: 'amp', shape: 'sine', rate: 6, depth: 0.35 }) },
    { words: ['Pumping', 'Ducking', 'Sidechained'], apply: (p) => lfo(p, { target: 'amp', shape: 'saw', rate: 2, beats: 1, depth: 0.75 }) },
  ],
  drive: [
    keep,
    { words: ['Gritty', 'Driven', 'Hot'], apply: (p) => (p.filter.drive = Math.max(p.filter.drive, 0.45)) },
    { words: ['Dirty', 'Distorted', 'Fuzzy', 'Crushed'], apply: (p) => (p.filter.drive = 0.9) },
  ],
  sub: [
    keep,
    { words: ['Heavy', 'Sub', 'Weighty'], apply: (p) => (p.sub = { wave: 'sine', level: 0.5, octave: 1 }) },
    { words: ['Fat', 'Thick', 'Chunky'], apply: (p) => (p.sub = { wave: 'square', level: 0.3, octave: 1 }) },
  ],
  noise: [
    keep,
    { words: ['Breathy', 'Airy', 'Misty'], apply: (p) => (p.noise = { level: 0.07, decay: 0 }) },
    { words: ['Chiff', 'Percussive', 'Clicky'], apply: (p) => (p.noise = { level: 0.22, decay: 0.05 }) },
  ],
  fx: [
    keep,
    { words: ['Lush', 'Chorus', 'Silky'], apply: fx('chorus') },
    { words: ['Echo', 'Delayed', 'Dub'], apply: fx('delay') },
    { words: ['Hall', 'Cathedral Free', 'Spacious'].filter((w) => w !== 'Cathedral Free'), apply: fx('hall') },
    { words: ['Dreamy', 'Wide Hall', 'Cloud'], apply: fx('wide') },
    { words: ['Cosmic', 'Spaced', 'Astral'], apply: fx('space') },
  ],
  attack: [
    keep,
    { words: ['Quick', 'Punchy', 'Instant'], apply: (p) => (p.amp.a = Math.max(0.003, p.amp.a * 0.25)) },
    {
      words: ['Slow', 'Swelling', 'Rising', 'Blooming'],
      apply: (p) => {
        p.amp.a = p.amp.a * 3 + 0.25;
        p.fenv.a = p.fenv.a * 2 + 0.2;
      },
    },
  ],
  release: [
    keep,
    { words: ['Short', 'Clipped', 'Dry'], apply: (p) => (p.amp.r = Math.max(0.04, p.amp.r * 0.4)) },
    {
      words: ['Lingering', 'Long', 'Floating', 'Endless'],
      apply: (p) => {
        p.amp.r = Math.min(6, p.amp.r * 2.2 + 0.2);
        p.fenv.r = Math.min(p.amp.r, p.fenv.r * 2);
      },
    },
  ],
  decay: [
    keep,
    {
      words: ['Short', 'Tight', 'Snappy', 'Staccato'],
      apply: (p) => {
        p.amp.d *= 0.45;
        p.fenv.d *= 0.5;
        p.amp.r = Math.min(p.amp.r, Math.max(0.05, p.amp.d));
      },
    },
    {
      words: ['Long', 'Ringing', 'Sustained', 'Glowing'],
      apply: (p) => {
        p.amp.d *= 1.9;
        p.fenv.d *= 1.6;
        p.amp.r *= 1.5;
      },
    },
  ],
  glide: [keep, { words: ['Gliding', 'Sliding', 'Portamento'], apply: (p) => ((p.glide = 0.08), (p.mono = true)) }],
  fm: [
    keep,
    { words: ['Mellow', 'Soft', 'Warm'], apply: (p) => fmEach(p, (m) => (m.index *= 0.45)) },
    { words: ['Metallic', 'Hard', 'Tine', 'Steel'], apply: (p) => fmEach(p, (m) => (m.index *= 1.9)) },
    { words: ['Hollow', 'Woody', 'Wooden'], apply: (p) => fmEach(p, (m) => (m.ratio = m.ratio === 2 ? 3 : 2)) },
    { words: ['Glowing', 'Blooming'], apply: (p) => fmEach(p, (m) => ((m.decay *= 2.2), (m.sustain = Math.min(1, m.sustain + 0.15)))) },
    { words: ['Bell', 'Chime', 'Glass'], apply: (p) => fmEach(p, (m) => (m.ratio = m.ratio < 3 ? 3.5 : 1.5)) },
  ],
  chord: [
    keep,
    { words: ['Major'], apply: (p) => (p.chord = [0, 4, 7]) },
    { words: ['Minor'], apply: (p) => (p.chord = [0, 3, 7]) },
    { words: ['Power'], apply: (p) => (p.chord = [0, 7, 12]) },
    { words: ['Minor 7'], apply: (p) => (p.chord = [0, 3, 7, 10]) },
    { words: ['Major 7'], apply: (p) => (p.chord = [0, 4, 7, 11]) },
    { words: ['Sus'], apply: (p) => (p.chord = [0, 5, 7]) },
    { words: ['Minor 9'], apply: (p) => (p.chord = [0, 3, 10, 14]) },
  ],
  punch: [
    keep,
    { words: ['Punchy', 'Thumping', 'Knocking'], apply: (p) => (p.pitch = { semis: 12, time: 0.04 }) },
    { words: ['Boomy', 'Dropping', 'Falling'], apply: (p) => (p.pitch = { semis: 7, time: 0.15 }) },
  ],
} satisfies Record<string, Option[]>;

export type AxisId = keyof typeof AXES;

function waveOf(p: Patch, wave: Osc['wave']) {
  const t = tonal(p);
  const target = t[1] && !t[1].fm ? t[1] : t[0];
  if (target && !target.fm) target.wave = wave;
}

function fmEach(p: Patch, fn: (m: NonNullable<Osc['fm']>) => void) {
  for (const o of p.osc) if (o.fm) fn(o.fm);
}

/** Keep a note within MAX_OSCILLATORS (fewer unison voices, the widest stacks first). */
export function fitOscillators(p: Patch) {
  for (let guard = 0; guard < 40 && oscCount(p) > MAX_OSCILLATORS; guard++) {
    const widest = tonal(p).reduce<Osc | undefined>((a, o) => (!a || o.unison > a.unison ? o : a), undefined);
    if (!widest || widest.unison <= 1) {
      // Still too many (a chord of FM voices): drop the quietest oscillator.
      const t = tonal(p).sort((a, b) => a.level - b.level);
      if (t.length <= 1) break;
      p.osc.splice(p.osc.indexOf(t[0]!), 1);
    } else widest.unison -= widest.unison > 3 ? 2 : 1;
  }
}

/** The patch of variation `code` (one digit per axis, in `axes` order) of `base`. */
export function applyVariation(base: Patch, axes: readonly AxisId[], code: string): Patch {
  const p = clonePatch(base);
  axes.forEach((a, i) => {
    const k = Number(code[i] ?? '0');
    const opt = AXES[a][k];
    if (opt) opt.apply(p);
  });
  fitOscillators(p);
  return p;
}

/** The words of a variation's changes, in axis order (one per changed axis). */
export function variationWords(axes: readonly AxisId[], code: string, seed: number): string[] {
  const out: string[] = [];
  axes.forEach((a, i) => {
    const opt = AXES[a][Number(code[i] ?? '0')];
    if (opt && opt.words.length) out.push(opt.words[(seed + i * 7) % opt.words.length]!);
  });
  return out;
}

/** Exported for the archetypes. */
export { osc };
