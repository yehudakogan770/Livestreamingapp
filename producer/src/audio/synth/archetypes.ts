// The hand-designed sounds the synth library grows from: for each kind of
// sound (Synth Lead, Pad, Pluck, Bass…) a dozen or so archetypes, each a
// complete preset in its own right (these are the "Featured" ones), with the
// axes its variations may change and the nouns its variations are named with.
// The Brass, Strings and Bass families play a recorded sound of the bank with
// synth layers on top (see LAYER_FAMILIES).

import type { SoundCategory } from '../types';
import type { Adsr } from '../voice';
import { DEFAULT_FILTER, adsr, osc, type Filter, type Lfo, type Osc, type Patch } from './patch';
import type { AxisId } from './variations';

export const GROUPS = [
  'Synth Lead',
  'Synth Pad',
  'Pluck',
  'Synth Bass',
  'Synth Brass',
  'Synth Strings',
  'Keys & Bells',
  'Arp & Sequence',
  'FX & Risers',
  'Chords & Stabs',
  'Brass',
  'Strings',
  'Bass',
] as const;
export type Group = (typeof GROUPS)[number];

export interface Archetype {
  /** Stable key (never renamed: the library refers to it). */
  key: string;
  group: Group;
  /** Subcategory, shown in the browser. */
  sub: string;
  /** The archetype's own name (its Featured preset). */
  name: string;
  /** Nouns its variations are named with. */
  nouns: string[];
  patch: Patch;
  /** General MIDI program of the nearest keyboard voice (for saving a style). */
  gm: number;
  category: SoundCategory;
  tags: string[];
  axes: AxisId[];
  /** Notes it is measured at (and the keyboard export's range). */
  range: [number, number];
}

type PatchIn = Partial<Omit<Patch, 'filter'>> & { osc: Osc[]; filter?: Partial<Filter> };

function patch(p: PatchIn): Patch {
  return {
    fenv: adsr(0.005, 0.4, 0.4, 0.3),
    amp: adsr(0.005, 0.2, 1, 0.3),
    lfo: [],
    glide: 0,
    mono: false,
    gain: 1,
    ...p,
    filter: { ...DEFAULT_FILTER, ...(p.filter ?? {}) },
  };
}

const lp = (cutoff: number, o: Partial<Filter> = {}): Partial<Filter> => ({ type: 'lp', slope: 12, cutoff, keytrack: 0.4, vel: 0.6, ...o });
const lp24 = (cutoff: number, o: Partial<Filter> = {}): Partial<Filter> => lp(cutoff, { slope: 24, ...o });
const off: Partial<Filter> = { type: 'off' };
const vib = (depth = 16, delay = 0.35, rate = 5.4): Lfo => ({ target: 'pitch', shape: 'sine', rate, depth, delay });
const env = (a: number, d: number, s: number, r: number): Adsr => adsr(a, d, s, r);
const ss = (o: Partial<Osc> = {}) => osc('saw', { unison: 7, detune: 42, spread: 0.85, drift: 2, ...o });

type Def = Omit<Archetype, 'group' | 'category' | 'range'> & { category?: SoundCategory; range?: [number, number] };

function group(g: Group, category: SoundCategory, range: [number, number], defs: Def[]): Archetype[] {
  return defs.map((d) => ({ ...d, group: g, category: d.category ?? category, range: d.range ?? range }));
}

const LEAD_AXES: AxisId[] = ['bright', 'width', 'octave', 'motion', 'drive', 'fx', 'res', 'glide'];
const PAD_AXES: AxisId[] = ['bright', 'width', 'attack', 'release', 'motion', 'octave', 'noise', 'fx'];
const PLUCK_AXES: AxisId[] = ['bright', 'decay', 'width', 'octave', 'res', 'fx', 'wave', 'sub'];
const BASS_AXES: AxisId[] = ['bright', 'res', 'drive', 'sub', 'decay', 'glide', 'width', 'motion'];
const BRASS_AXES: AxisId[] = ['bright', 'attack', 'width', 'octave', 'env', 'fx', 'drive', 'motion'];
const STRING_AXES: AxisId[] = ['bright', 'attack', 'release', 'width', 'octave', 'motion', 'fx', 'noise'];
const KEY_AXES: AxisId[] = ['fm', 'decay', 'bright', 'octave', 'motion', 'fx', 'noise'];
const ARP_AXES: AxisId[] = ['bright', 'decay', 'res', 'width', 'octave', 'fx', 'drive', 'motion'];
const FX_AXES: AxisId[] = ['bright', 'res', 'motion', 'width', 'drive', 'fx', 'octave', 'release'];
const STAB_AXES: AxisId[] = ['chord', 'bright', 'decay', 'width', 'fx', 'drive', 'octave'];

// ---- Synth Lead --------------------------------------------------------------------

const LEADS = group('Synth Lead', 'Synth lead', [48, 84], [
  {
    key: 'lead-supersaw', sub: 'Supersaw', name: 'Neon Supersaw', nouns: ['Supersaw', 'Anthem Lead', 'Saw Stack'], gm: 81,
    tags: ['supersaw', 'trance', 'edm', 'big room', 'lead'], axes: LEAD_AXES,
    patch: patch({ osc: [ss(), ss({ semi: 12, unison: 5, detune: 32, level: 0.42 })], filter: lp24(5200, { res: 0.1, env: 1, vel: 0.5 }), fenv: env(0.005, 0.6, 0.6, 0.3), amp: env(0.004, 0.3, 0.9, 0.35), fx: 'hall' }),
  },
  {
    key: 'lead-festival', sub: 'Big Room', name: 'Festival Lead', nouns: ['Festival Lead', 'Main Stage Lead', 'Drop Lead'], gm: 81,
    tags: ['big room', 'festival', 'edm', 'lead', 'drop'], axes: LEAD_AXES,
    patch: patch({ osc: [ss({ detune: 55 }), osc('square', { semi: -12, unison: 3, detune: 22, spread: 0.6, level: 0.5 }), osc('pulse25', { semi: 12, level: 0.28 })], filter: lp(4200, { env: 1.4, drive: 0.35 }), fenv: env(0.003, 0.35, 0.5, 0.2), amp: env(0.003, 0.2, 1, 0.2), fx: 'space' }),
  },
  {
    key: 'lead-saw', sub: 'Saw', name: 'Classic Saw Lead', nouns: ['Saw Lead', 'Analog Lead', 'Solo Saw'], gm: 81,
    tags: ['saw', 'analog', 'solo', 'lead'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('saw', { drift: 3 }), osc('saw', { cents: 9, level: 0.8, drift: 3 })], filter: lp24(2300, { res: 0.3, env: 2.2 }), fenv: env(0.005, 0.35, 0.35, 0.25), amp: env(0.004, 0.2, 0.95, 0.25), lfo: [vib()], glide: 0.06, mono: true, fx: 'delay' }),
  },
  {
    key: 'lead-square', sub: 'Square', name: 'Velvet Square', nouns: ['Square Lead', 'Pulse Lead', 'Square Solo'], gm: 80,
    tags: ['square', 'lead', 'retro', 'solo'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('square', { drift: 2 }), osc('square', { semi: 12, level: 0.32, cents: 4 })], filter: lp(3400, { env: 1 }), fenv: env(0.005, 0.4, 0.4, 0.25), amp: env(0.005, 0.2, 0.95, 0.22), lfo: [vib(14)], fx: 'delay' }),
  },
  {
    key: 'lead-chip', sub: 'Retro', name: 'Pixel Lead', nouns: ['Chip Lead', '8-Bit Lead', 'Arcade Lead'], gm: 80,
    tags: ['chiptune', '8-bit', 'retro', 'game'], axes: ['bright', 'octave', 'motion', 'fx', 'decay', 'glide', 'wave', 'width'],
    patch: patch({ osc: [osc('pulse25')], filter: off, amp: env(0.001, 0.05, 0.85, 0.05), lfo: [vib(25, 0.25, 6)] }),
  },
  {
    key: 'lead-sine', sub: 'Soft', name: 'Silk Sine Lead', nouns: ['Sine Lead', 'Soft Lead', 'Whistle Lead'], gm: 80,
    tags: ['sine', 'soft', 'smooth', 'whistle'], axes: ['bright', 'octave', 'motion', 'fx', 'attack', 'glide', 'noise', 'drive'],
    patch: patch({ osc: [osc('sine'), osc('triangle', { semi: 12, level: 0.22 })], filter: off, amp: env(0.02, 0.1, 1, 0.25), lfo: [vib(20, 0.3, 5.2)], glide: 0.05, fx: 'hall' }),
  },
  {
    key: 'lead-rave', sub: 'Rave', name: 'Rave Hoover', nouns: ['Hoover', 'Rave Lead', 'Warehouse Lead'], gm: 84,
    tags: ['rave', 'hoover', 'hardcore', 'techno', '90s'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('reed', { unison: 5, detune: 70, spread: 0.8 }), osc('saw', { semi: -12, unison: 3, detune: 40, level: 0.6 })], filter: lp(3000, { env: 0.8 }), pitch: { semis: -3, time: 0.12 }, glide: 0.09, fx: 'chorus' }),
  },
  {
    key: 'lead-vocal', sub: 'Vocal', name: 'Vox Lead', nouns: ['Vocal Lead', 'Choir Lead', 'Formant Lead'], gm: 85,
    tags: ['vocal', 'formant', 'voice', 'lead'], axes: ['bright', 'width', 'octave', 'motion', 'fx', 'attack', 'noise', 'glide'],
    patch: patch({ osc: [osc('vowel-a', { unison: 3, detune: 14, spread: 0.5 }), osc('vowel-o', { semi: 12, level: 0.35 })], filter: lp(4500), amp: env(0.03, 0.2, 1, 0.3), lfo: [vib(22, 0.3, 5)], fx: 'wide' }),
  },
  {
    key: 'lead-fifths', sub: 'Fifths', name: 'Power Fifth Lead', nouns: ['Fifth Lead', 'Power Lead', 'Interval Lead'], gm: 86,
    tags: ['fifths', 'power', 'lead', 'trance'], axes: ['bright', 'width', 'motion', 'drive', 'fx', 'res', 'glide', 'sub'],
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 18, spread: 0.6 }), osc('saw', { semi: 7, unison: 3, detune: 18, spread: 0.6, level: 0.75 })], filter: lp(3300, { env: 1.1 }), fenv: env(0.005, 0.5, 0.5, 0.3), amp: env(0.004, 0.2, 1, 0.25) }),
  },
  {
    key: 'lead-acid', sub: 'Acid', name: 'Acid Line Lead', nouns: ['Acid Lead', 'Squelch Lead', 'Acid Line'], gm: 87,
    tags: ['acid', '303', 'techno', 'house', 'squelch'], axes: ['bright', 'res', 'drive', 'decay', 'fx', 'wave', 'sub', 'motion'],
    patch: patch({ osc: [osc('saw')], filter: lp24(650, { res: 0.75, env: 3.2, drive: 0.5, keytrack: 0.5, vel: 1.2 }), fenv: env(0.002, 0.25, 0.1, 0.15), amp: env(0.002, 0.3, 0.8, 0.08), glide: 0.07, mono: true, fx: 'delay' }),
  },
  {
    key: 'lead-digital', sub: 'Digital', name: 'Crystal Lead', nouns: ['Digital Lead', 'Glass Lead', 'Laser Lead'], gm: 81,
    tags: ['digital', 'bright', 'future', 'lead'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('digital', { unison: 3, detune: 20, spread: 0.6 }), osc('sine', { semi: -12, level: 0.5 })], filter: lp(6200, { env: 0.6 }), amp: env(0.004, 0.3, 0.9, 0.3), fx: 'space' }),
  },
  {
    key: 'lead-pwm', sub: 'Analog', name: 'Analog Pulse Lead', nouns: ['PWM Lead', 'Pulse Lead', 'Vintage Lead'], gm: 80,
    tags: ['pwm', 'analog', 'vintage', 'lead'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('saw', { pwm: { width: 0.3, depth: 0.15, rate: 0.8 }, drift: 3 }), osc('saw', { semi: 12, level: 0.3, drift: 3 })], filter: lp(3000, { env: 1.2, res: 0.15 }), lfo: [vib(12)], fx: 'chorus' }),
  },
  {
    key: 'lead-trance', sub: 'Trance', name: 'Euphoria Lead', nouns: ['Trance Lead', 'Uplift Lead', 'Euphoric Lead'], gm: 81,
    tags: ['trance', 'uplifting', 'supersaw', 'lead'], axes: LEAD_AXES,
    patch: patch({ osc: [ss({ unison: 5, detune: 30 }), ss({ semi: 12, unison: 3, detune: 24, level: 0.45 })], filter: lp24(3500, { res: 0.15, env: 1.3 }), fenv: env(0.004, 0.4, 0.55, 0.3), amp: env(0.003, 0.3, 0.9, 0.3), fx: 'space' }),
  },
  {
    key: 'lead-basslead', sub: 'Bass & Lead', name: 'Low Rider Lead', nouns: ['Bass Lead', 'Low Lead', 'Fat Lead'], gm: 87,
    tags: ['bass', 'lead', 'fat', 'mono'], axes: LEAD_AXES,
    patch: patch({ osc: [osc('saw', { drift: 2 }), osc('saw', { semi: -12, level: 0.7, cents: -6 })], sub: { wave: 'sine', level: 0.4, octave: 1 }, filter: lp24(1800, { res: 0.2, env: 1.8, drive: 0.3 }), fenv: env(0.003, 0.3, 0.4, 0.2), amp: env(0.003, 0.2, 1, 0.15), glide: 0.05, mono: true }),
  },
]);

// ---- Synth Pad ---------------------------------------------------------------------

const PADS = group('Synth Pad', 'Pad', [48, 72], [
  {
    key: 'pad-warm', sub: 'Warm', name: 'Warm Analog Pad', nouns: ['Warm Pad', 'Analog Pad', 'Blanket Pad'], gm: 89, tags: ['warm', 'analog', 'lush'], axes: PAD_AXES,
    patch: patch({ osc: [osc('softsaw', { unison: 3, detune: 18, spread: 0.7, drift: 3 }), osc('softsaw', { semi: -12, level: 0.45, unison: 2, detune: 10, spread: 0.5 })], filter: lp(1400, { env: 0.6 }), fenv: env(1.2, 1.5, 0.7, 1.5), amp: env(0.9, 0.5, 1, 1.6), lfo: [{ target: 'filter', shape: 'sine', rate: 0.15, depth: 0.3, delay: 0 }], fx: 'wide' }),
  },
  {
    key: 'pad-supersaw', sub: 'Supersaw', name: 'Supersaw Horizon', nouns: ['Supersaw Pad', 'Saw Pad', 'Trance Pad'], gm: 90, tags: ['supersaw', 'trance', 'edm', 'chords'], axes: PAD_AXES,
    patch: patch({ osc: [ss({ detune: 40, spread: 0.9 }), ss({ semi: 12, unison: 5, detune: 30, level: 0.35 })], filter: lp24(2600), amp: env(0.5, 0.5, 1, 1.4), fx: 'wide' }),
  },
  {
    key: 'pad-airy', sub: 'Airy', name: 'Cloud Nine Pad', nouns: ['Air Pad', 'Breath Pad', 'Cloud Pad'], gm: 94, tags: ['airy', 'breathy', 'ambient'], axes: PAD_AXES,
    patch: patch({ osc: [osc('triangle', { unison: 3, detune: 12, spread: 0.7 }), osc('sine', { semi: 12, level: 0.3 })], noise: { level: 0.1, decay: 0 }, filter: lp(5000, { res: 0.1 }), amp: env(1.2, 1, 1, 2), fx: 'wide' }),
  },
  {
    key: 'pad-glass', sub: 'Glass', name: 'Frozen Glass Pad', nouns: ['Glass Pad', 'Crystal Pad', 'Ice Pad'], gm: 92, tags: ['glass', 'crystal', 'bright'], axes: PAD_AXES,
    patch: patch({ osc: [osc('glass', { unison: 3, detune: 10, spread: 0.7 }), osc('sine', { semi: 12, level: 0.3 })], filter: lp(7000), amp: env(0.6, 1, 0.9, 2), fx: 'hall' }),
  },
  {
    key: 'pad-dark', sub: 'Dark', name: 'Abyss Pad', nouns: ['Dark Pad', 'Night Pad', 'Deep Pad'], gm: 95, tags: ['dark', 'cinematic', 'deep'], axes: PAD_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 25, spread: 0.8 }), osc('square', { semi: -12, level: 0.45 })], filter: lp24(600, { res: 0.2, env: 0.8 }), fenv: env(2, 2, 0.4, 2), amp: env(1, 1, 1, 2), lfo: [{ target: 'filter', shape: 'triangle', rate: 0.08, depth: 0.4, delay: 0 }], fx: 'hall' }),
  },
  {
    key: 'pad-evolving', sub: 'Evolving', name: 'Slow Motion Pad', nouns: ['Evolving Pad', 'Morph Pad', 'Motion Pad'], gm: 95, tags: ['evolving', 'movement', 'ambient'], axes: PAD_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 16, spread: 0.6 }), osc('vowel-o', { semi: 12, level: 0.5 })], filter: lp(900, { res: 0.3 }), amp: env(1.5, 1, 1, 2.5), lfo: [{ target: 'filter', shape: 'sine', rate: 0.06, depth: 1.2, delay: 0 }, { target: 'pan', shape: 'sine', rate: 0.1, depth: 0.6, delay: 0 }], fx: 'space' }),
  },
  {
    key: 'pad-choir', sub: 'Choir', name: 'Angel Choir Pad', nouns: ['Choir Pad', 'Voice Pad', 'Vocal Pad'], gm: 91, tags: ['choir', 'voices', 'vocal'], axes: PAD_AXES,
    patch: patch({ osc: [osc('vowel-a', { unison: 5, detune: 22, spread: 0.8 }), osc('vowel-o', { semi: -12, level: 0.45 })], filter: lp(3500), amp: env(0.7, 0.5, 1, 1.5), lfo: [vib(6, 0.5, 4.8)], fx: 'wide' }),
  },
  {
    key: 'pad-pwm', sub: 'Analog', name: 'Vintage Poly Pad', nouns: ['PWM Pad', 'Poly Pad', 'Vintage Pad'], gm: 90, tags: ['pwm', 'analog', 'poly', '80s'], axes: PAD_AXES,
    patch: patch({ osc: [osc('saw', { pwm: { width: 0.4, depth: 0.25, rate: 0.5 }, drift: 4 }), osc('saw', { pwm: { width: 0.35, depth: 0.2, rate: 0.37 }, cents: 7, drift: 4 })], filter: lp(1800, { env: 0.5 }), fenv: env(0.5, 1, 0.6, 1), amp: env(0.4, 0.5, 1, 1.2), fx: 'chorus' }),
  },
  {
    key: 'pad-sweep', sub: 'Sweep', name: 'Sunrise Sweep Pad', nouns: ['Sweep Pad', 'Filter Pad', 'Rising Pad'], gm: 95, tags: ['sweep', 'filter', 'build'], axes: PAD_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 28, spread: 0.8 })], noise: { level: 0.05, decay: 0 }, filter: lp24(400, { res: 0.45, env: 3 }), fenv: env(3, 3, 0.3, 2), amp: env(0.6, 1, 1, 1.8), fx: 'hall' }),
  },
  {
    key: 'pad-hollow', sub: 'Hollow', name: 'Hollow Flute Pad', nouns: ['Hollow Pad', 'Flute Pad', 'Wood Pad'], gm: 88, tags: ['hollow', 'soft', 'mellow'], axes: PAD_AXES,
    patch: patch({ osc: [osc('hollow', { unison: 3, detune: 12, spread: 0.6 }), osc('hollow', { semi: 12, level: 0.35 })], filter: lp(2500), amp: env(0.8, 0.5, 1, 1.6), fx: 'chorus' }),
  },
  {
    key: 'pad-ambient', sub: 'Ambient', name: 'Distant Shore Pad', nouns: ['Ambient Pad', 'Drone Pad', 'Space Pad'], gm: 88, tags: ['ambient', 'drone', 'calm'], axes: PAD_AXES,
    patch: patch({ osc: [osc('sine', { unison: 3, detune: 8, spread: 0.8 }), osc('triangle', { semi: 19, level: 0.25 }), osc('glass', { semi: 24, level: 0.12 })], filter: off, amp: env(2, 1, 1, 3), lfo: [{ target: 'amp', shape: 'sine', rate: 0.2, depth: 0.2, delay: 0 }], fx: 'space' }),
  },
  {
    key: 'pad-digital', sub: 'Digital', name: 'Prism Pad', nouns: ['Digital Pad', 'Prism Pad', 'Data Pad'], gm: 88, tags: ['digital', 'bright', 'modern'], axes: PAD_AXES,
    patch: patch({ osc: [osc('digital', { unison: 3, detune: 15, spread: 0.7 }), osc('softsaw', { semi: -12, level: 0.4 })], filter: lp(3000, { res: 0.2 }), amp: env(0.6, 0.5, 1, 1.5), lfo: [{ target: 'filter', shape: 'sine', rate: 0.2, depth: 0.5, delay: 0 }], fx: 'wide' }),
  },
  {
    key: 'pad-pumping', sub: 'Pumping', name: 'Sidechain Glow Pad', nouns: ['Pumping Pad', 'Sidechain Pad', 'Pulse Pad'], gm: 90, tags: ['sidechain', 'pumping', 'house', 'edm'], axes: ['bright', 'width', 'octave', 'noise', 'fx', 'release', 'drive', 'res'],
    patch: patch({ osc: [ss({ unison: 5, detune: 34 }), osc('softsaw', { semi: -12, level: 0.4 })], filter: lp(2400), amp: env(0.08, 0.3, 1, 0.6), lfo: [{ target: 'amp', shape: 'saw', rate: 2, beats: 1, depth: 0.75, delay: 0 }], fx: 'hall' }),
  },
]);

// ---- Pluck ---------------------------------------------------------------------------

const PLUCKS = group('Pluck', 'Synth lead', [48, 84], [
  {
    key: 'pluck-house', sub: 'House', name: 'Deep House Pluck', nouns: ['House Pluck', 'Club Pluck', 'Groove Pluck'], gm: 81, tags: ['house', 'pluck', 'deep house'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 18, spread: 0.6 }), osc('square', { semi: -12, level: 0.4 })], filter: lp24(600, { res: 0.25, env: 4 }), fenv: env(0.001, 0.25, 0, 0.2), amp: env(0.001, 0.45, 0, 0.3), fx: 'delay' }),
  },
  {
    key: 'pluck-future', sub: 'Future Bass', name: 'Future Pluck', nouns: ['Future Pluck', 'Kawaii Pluck', 'Sparkle Pluck'], gm: 81, tags: ['future bass', 'pluck', 'edm'], axes: PLUCK_AXES,
    patch: patch({ osc: [ss({ detune: 35, spread: 0.9 })], filter: lp(800, { env: 4.5 }), fenv: env(0.001, 0.18, 0, 0.2), amp: env(0.001, 0.6, 0, 0.4), fx: 'space' }),
  },
  {
    key: 'pluck-tropical', sub: 'Tropical', name: 'Island Pluck', nouns: ['Tropical Pluck', 'Marimba Pluck', 'Beach Pluck'], gm: 12, tags: ['tropical', 'marimba', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('triangle'), osc('sine', { semi: 12, level: 0.4 })], noise: { level: 0.05, decay: 0.03 }, filter: lp(3000), amp: env(0.001, 0.35, 0, 0.2), fx: 'delay' }),
  },
  {
    key: 'pluck-bell', sub: 'Bell', name: 'Bell Pluck', nouns: ['Bell Pluck', 'Chime Pluck', 'Ding Pluck'], gm: 14, tags: ['bell', 'fm', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 3.5, index: 2, sustain: 0.1, decay: 0.3 } }), osc('sine', { semi: 12, level: 0.2 })], filter: off, amp: env(0.001, 0.9, 0, 0.5), fx: 'hall' }),
  },
  {
    key: 'pluck-trance', sub: 'Trance', name: 'Trance Pluck', nouns: ['Trance Pluck', 'Gated Pluck', 'Arp Pluck'], gm: 81, tags: ['trance', 'pluck', 'arp'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 25, spread: 0.7 }), osc('saw', { semi: 12, level: 0.4 })], filter: lp24(1000, { res: 0.3, env: 3.5 }), fenv: env(0.001, 0.15, 0, 0.15), amp: env(0.001, 0.3, 0, 0.25), fx: 'space' }),
  },
  {
    key: 'pluck-kalimba', sub: 'Mallet', name: 'Thumb Piano Pluck', nouns: ['Kalimba Pluck', 'Mbira Pluck', 'Wood Pluck'], gm: 108, tags: ['kalimba', 'fm', 'mallet'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 5, index: 1.2, sustain: 0, decay: 0.08 } })], filter: off, amp: env(0.001, 0.5, 0, 0.4), fx: 'hall' }),
  },
  {
    key: 'pluck-square', sub: 'Retro', name: 'Retro Square Pluck', nouns: ['Square Pluck', 'Pulse Pluck', 'Game Pluck'], gm: 80, tags: ['square', 'retro', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('pulse25'), osc('square', { semi: -12, level: 0.5 })], filter: lp(1500, { env: 3 }), fenv: env(0.001, 0.2, 0, 0.1), amp: env(0.001, 0.3, 0, 0.2), fx: 'delay' }),
  },
  {
    key: 'pluck-glass', sub: 'Glass', name: 'Glass Drop Pluck', nouns: ['Glass Pluck', 'Ice Pluck', 'Crystal Pluck'], gm: 98, tags: ['glass', 'crystal', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('glass'), osc('sine', { semi: 24, level: 0.15 })], filter: off, amp: env(0.001, 0.6, 0, 0.5), fx: 'wide' }),
  },
  {
    key: 'pluck-deep', sub: 'Deep', name: 'Velvet Deep Pluck', nouns: ['Deep Pluck', 'Low Pluck', 'Dub Pluck'], gm: 81, tags: ['deep', 'dub', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('softsaw'), osc('sine', { semi: -12, level: 0.6 })], filter: lp(300, { env: 3, res: 0.2 }), fenv: env(0.001, 0.2, 0, 0.15), amp: env(0.001, 0.5, 0, 0.3), fx: 'delay' }),
  },
  {
    key: 'pluck-harp', sub: 'Harp', name: 'Synth Harp Pluck', nouns: ['Harp Pluck', 'String Pluck', 'Lyre Pluck'], gm: 46, tags: ['harp', 'pluck', 'soft'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('triangle', { unison: 2, detune: 6, spread: 0.5 }), osc('sine', { semi: 12, level: 0.3 })], filter: lp(4000, { env: 1 }), fenv: env(0.001, 0.4, 0, 0.3), amp: env(0.001, 1.2, 0, 0.8), fx: 'hall' }),
  },
  {
    key: 'pluck-digital', sub: 'Digital', name: 'Byte Pluck', nouns: ['Digital Pluck', 'Data Pluck', 'Glitch Pluck'], gm: 81, tags: ['digital', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('digital', { unison: 3, detune: 16, spread: 0.6 })], filter: lp(1200, { env: 3, res: 0.35 }), fenv: env(0.001, 0.18, 0, 0.12), amp: env(0.001, 0.35, 0, 0.25), fx: 'delay' }),
  },
  {
    key: 'pluck-vocal', sub: 'Vocal', name: 'Vocal Chop Pluck', nouns: ['Vocal Pluck', 'Chop Pluck', 'Voice Pluck'], gm: 85, tags: ['vocal', 'chop', 'pluck'], axes: PLUCK_AXES,
    patch: patch({ osc: [osc('vowel-a', { unison: 2, detune: 10, spread: 0.4 })], filter: { type: 'bp', slope: 12, cutoff: 1200, res: 0.4, env: 1.5, keytrack: 0.6, vel: 0.4, drive: 0 }, fenv: env(0.001, 0.2, 0, 0.12), amp: env(0.001, 0.25, 0, 0.15), fx: 'space' }),
  },
]);

// ---- Synth Bass ------------------------------------------------------------------------

const BASSES = group('Synth Bass', 'Bass', [28, 52], [
  {
    key: 'bass-sub', sub: 'Sub', name: 'Pure Sub Bass', nouns: ['Sub Bass', 'Deep Sub', 'Sine Sub'], gm: 38, tags: ['sub', 'sine', 'bass', 'edm'], axes: ['drive', 'decay', 'glide', 'punch', 'sub', 'release', 'octave'],
    patch: patch({ osc: [osc('sine'), osc('triangle', { level: 0.15 })], filter: off, amp: env(0.004, 0.1, 1, 0.08), mono: true }),
  },
  {
    key: 'bass-reese', sub: 'Reese', name: 'Midnight Reese', nouns: ['Reese Bass', 'Reese', 'Neuro Bass'], gm: 38, tags: ['reese', 'drum & bass', 'dnb', 'dark'], axes: BASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 28, spread: 0.5 }), osc('saw', { cents: 17, unison: 2, detune: 36, spread: 0.5 })], sub: { wave: 'sine', level: 0.6, octave: 1 }, filter: lp24(900, { res: 0.1, drive: 0.35 }), lfo: [{ target: 'filter', shape: 'sine', rate: 0.25, depth: 0.4, delay: 0 }], amp: env(0.004, 0.2, 1, 0.12), mono: true }),
  },
  {
    key: 'bass-808', sub: '808', name: 'Long 808', nouns: ['808', '808 Bass', 'Boom 808'], gm: 38, tags: ['808', 'trap', 'hip hop', 'sub', 'glide'], axes: ['drive', 'decay', 'glide', 'punch', 'bright', 'sub', 'release'],
    patch: patch({ osc: [osc('sine'), osc('triangle', { level: 0.2 })], pitch: { semis: 7, time: 0.06 }, filter: lp(2000, { drive: 0.45, keytrack: 0.3 }), amp: env(0.001, 2.2, 0, 0.25), glide: 0.08, mono: true }),
  },
  {
    key: 'bass-acid', sub: 'Acid', name: 'Acid Bass', nouns: ['Acid Bass', 'Squelch Bass', 'Silver Box'], gm: 38, tags: ['acid', '303', 'techno'], axes: BASS_AXES,
    patch: patch({ osc: [osc('saw')], filter: lp24(400, { res: 0.8, env: 3, drive: 0.4, keytrack: 0.3, vel: 1.2 }), fenv: env(0.001, 0.22, 0.05, 0.1), amp: env(0.002, 0.25, 0.8, 0.08), glide: 0.06, mono: true }),
  },
  {
    key: 'bass-wobble', sub: 'Wobble', name: 'Wobble Monster', nouns: ['Wobble Bass', 'Wub Bass', 'Dub Wobble'], gm: 39, tags: ['wobble', 'dubstep', 'wub'], axes: BASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 15, spread: 0.4 }), osc('square', { semi: -12, level: 0.7 })], filter: lp24(500, { res: 0.35, drive: 0.6 }), lfo: [{ target: 'filter', shape: 'sine', rate: 2, beats: 0.5, depth: 2.5, delay: 0 }], amp: env(0.003, 0.2, 1, 0.1), mono: true }),
  },
  {
    key: 'bass-analog', sub: 'Analog', name: 'Analog Mono Bass', nouns: ['Analog Bass', 'Mono Bass', 'Ladder Bass'], gm: 38, tags: ['analog', 'mono', 'synth bass'], axes: BASS_AXES,
    patch: patch({ osc: [osc('saw', { drift: 3 }), osc('square', { semi: -12, level: 0.6, drift: 3 })], filter: lp24(500, { res: 0.25, env: 2 }), fenv: env(0.001, 0.3, 0.2, 0.1), amp: env(0.002, 0.2, 0.9, 0.1), mono: true }),
  },
  {
    key: 'bass-fm', sub: 'FM', name: 'FM Rubber Bass', nouns: ['FM Bass', 'Rubber Bass', 'Electric Bass'], gm: 39, tags: ['fm', '80s', 'funk'], axes: ['fm', 'decay', 'drive', 'sub', 'glide', 'bright', 'octave'],
    patch: patch({ osc: [osc('sine', { fm: { ratio: 1, index: 3, sustain: 0.3, decay: 0.2 } })], sub: { wave: 'sine', level: 0.5, octave: 1 }, filter: off, amp: env(0.002, 0.3, 0.8, 0.1) }),
  },
  {
    key: 'bass-house', sub: 'House', name: 'House Organ Bass', nouns: ['House Bass', 'Organ Bass', 'Garage Bass'], gm: 38, tags: ['house', 'organ', 'garage', '90s'], axes: BASS_AXES,
    patch: patch({ osc: [osc('organ')], sub: { wave: 'sine', level: 0.4, octave: 1 }, filter: lp(2000), amp: env(0.002, 0.25, 0.6, 0.08) }),
  },
  {
    key: 'bass-growl', sub: 'Growl', name: 'Growl Bass', nouns: ['Growl Bass', 'Mid Bass', 'Roar Bass'], gm: 39, tags: ['growl', 'dubstep', 'riddim', 'mid bass'], axes: BASS_AXES,
    patch: patch({ osc: [osc('reed', { unison: 3, detune: 20, spread: 0.3 }), osc('saw', { semi: -12, level: 0.6 })], sub: { wave: 'sine', level: 0.5, octave: 1 }, filter: { type: 'bp', slope: 12, cutoff: 900, res: 0.5, env: 0, keytrack: 0.3, vel: 0.3, drive: 0.8 }, lfo: [{ target: 'filter', shape: 'triangle', rate: 4, beats: 0.25, depth: 1.5, delay: 0 }], amp: env(0.003, 0.2, 1, 0.1), mono: true }),
  },
  {
    key: 'bass-pluck', sub: 'Pluck', name: 'Plucky House Bass', nouns: ['Pluck Bass', 'Bouncy Bass', 'Funk Bass'], gm: 38, tags: ['pluck', 'house', 'bouncy'], axes: BASS_AXES,
    patch: patch({ osc: [osc('saw')], sub: { wave: 'sine', level: 0.55, octave: 1 }, filter: lp(300, { env: 3.5, res: 0.2 }), fenv: env(0.001, 0.18, 0, 0.1), amp: env(0.001, 0.5, 0.3, 0.1) }),
  },
  {
    key: 'bass-garage', sub: 'Garage', name: 'Two-Step Bass', nouns: ['Garage Bass', 'Square Bass', 'Speed Bass'], gm: 39, tags: ['garage', 'ukg', 'square'], axes: BASS_AXES,
    patch: patch({ osc: [osc('square')], sub: { wave: 'sine', level: 0.6, octave: 1 }, filter: lp(700, { env: 1.5, res: 0.3 }), fenv: env(0.002, 0.25, 0.3, 0.1), amp: env(0.003, 0.3, 0.7, 0.1), glide: 0.05 }),
  },
  {
    key: 'bass-dark', sub: 'Dark', name: 'Shadow Bass', nouns: ['Dark Bass', 'Deep Bass', 'Night Bass'], gm: 38, tags: ['dark', 'deep', 'techno'], axes: BASS_AXES,
    patch: patch({ osc: [osc('softsaw', { unison: 3, detune: 12, spread: 0.3 })], sub: { wave: 'sine', level: 0.6, octave: 1 }, filter: lp24(350, { res: 0.15, env: 0.6 }), amp: env(0.005, 0.4, 0.85, 0.15), mono: true }),
  },
  {
    key: 'bass-pulse', sub: 'Funk', name: 'Pulse Funk Bass', nouns: ['Pulse Bass', 'Funk Bass', 'Slap Synth'], gm: 39, tags: ['funk', 'pulse', 'disco'], axes: BASS_AXES,
    patch: patch({ osc: [osc('pulse25'), osc('pulse12', { semi: -12, level: 0.5 })], filter: lp(900, { env: 2 }), fenv: env(0.001, 0.2, 0.2, 0.08), amp: env(0.002, 0.25, 0.7, 0.08), glide: 0.04, mono: true }),
  },
  {
    key: 'bass-808-dist', sub: '808', name: 'Distorted 808', nouns: ['Dirty 808', 'Clipped 808', 'Drill 808'], gm: 38, tags: ['808', 'drill', 'distorted', 'trap'], axes: ['drive', 'decay', 'glide', 'punch', 'bright', 'sub', 'release'],
    patch: patch({ osc: [osc('sine'), osc('square', { level: 0.12 })], pitch: { semis: 12, time: 0.04 }, filter: lp(1400, { drive: 0.95, keytrack: 0.4 }), amp: env(0.001, 2.6, 0, 0.3), glide: 0.1, mono: true }),
  },
]);

// ---- Synth Brass ------------------------------------------------------------------------

const SBRASS = group('Synth Brass', 'Synth brass', [48, 79], [
  { key: 'sbrass-saw', sub: 'Saw', name: 'Saw Brass', nouns: ['Saw Brass', 'Synth Horns', 'Brass Stack'], gm: 62, tags: ['synth brass', 'saw'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 16, spread: 0.6, drift: 2 }), osc('saw', { cents: 8, level: 0.7 })], filter: lp(1400, { env: 2.2, vel: 1 }), fenv: env(0.06, 0.5, 0.5, 0.25), amp: env(0.03, 0.3, 0.85, 0.25) }) },
  { key: 'sbrass-poly', sub: '80s', name: 'Eighties Poly Brass', nouns: ['Poly Brass', '80s Brass', 'Retro Brass'], gm: 63, tags: ['80s', 'poly', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 12, spread: 0.6 }), osc('pulse25', { level: 0.6 })], filter: lp(1100, { env: 2.5 }), fenv: env(0.08, 0.6, 0.4, 0.3), amp: env(0.05, 0.2, 0.9, 0.3), fx: 'chorus' }) },
  { key: 'sbrass-stab', sub: 'Stab', name: 'Brass Stab', nouns: ['Brass Stab', 'Horn Hit', 'Stab Brass'], gm: 62, tags: ['stab', 'brass', 'hit'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 25, spread: 0.7 }), osc('saw', { semi: -12, level: 0.5 })], filter: lp24(900, { env: 3 }), fenv: env(0.005, 0.2, 0.2, 0.15), amp: env(0.003, 0.25, 0.3, 0.15), fx: 'hall' }) },
  { key: 'sbrass-bigroom', sub: 'Big Room', name: 'Arena Brass', nouns: ['Big Room Brass', 'Arena Brass', 'Drop Brass'], gm: 62, tags: ['big room', 'edm', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [ss({ detune: 45 }), osc('square', { semi: -12, level: 0.5 })], filter: lp(2000, { env: 2, drive: 0.4 }), fenv: env(0.005, 0.3, 0.5, 0.2), amp: env(0.005, 0.2, 0.8, 0.2), fx: 'hall' }) },
  { key: 'sbrass-soft', sub: 'Soft', name: 'Soft Synth Horns', nouns: ['Soft Brass', 'Mellow Brass', 'Velvet Horns'], gm: 63, tags: ['soft', 'mellow', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('softsaw', { unison: 2, detune: 10, spread: 0.4 }), osc('triangle', { semi: 12, level: 0.3 })], filter: lp(700, { env: 1.5 }), fenv: env(0.2, 0.6, 0.5, 0.4), amp: env(0.15, 0.4, 0.9, 0.4), fx: 'chorus' }) },
  { key: 'sbrass-fanfare', sub: 'Fanfare', name: 'Fanfare Brass', nouns: ['Fanfare', 'Royal Brass', 'Herald Brass'], gm: 62, tags: ['fanfare', 'bright', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 14, spread: 0.6 }), osc('saw', { semi: 12, level: 0.4 })], pitch: { semis: -1, time: 0.05 }, filter: lp(1800, { env: 2 }), fenv: env(0.03, 0.4, 0.5, 0.2), amp: env(0.02, 0.2, 0.9, 0.2), fx: 'hall' }) },
  { key: 'sbrass-horns', sub: 'Horns', name: 'Synth Horn Section', nouns: ['Synth Horns', 'Horn Section', 'Hollow Horns'], gm: 62, tags: ['horns', 'section', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('hollow', { unison: 2, detune: 10, spread: 0.5 }), osc('saw', { level: 0.5 })], filter: lp(1000, { env: 1.8 }), fenv: env(0.1, 0.5, 0.5, 0.3), amp: env(0.06, 0.3, 0.9, 0.3), lfo: [vib(10, 0.4)] }) },
  { key: 'sbrass-rave', sub: 'Rave', name: 'Rave Horns', nouns: ['Rave Brass', 'Hoover Brass', 'Hardcore Horns'], gm: 62, tags: ['rave', 'hoover', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('reed', { unison: 5, detune: 40, spread: 0.7 })], pitch: { semis: -3, time: 0.12 }, filter: lp(2500, { env: 1 }), amp: env(0.01, 0.2, 0.9, 0.2) }) },
  { key: 'sbrass-detuned', sub: 'Detuned', name: 'Detuned Brass Wall', nouns: ['Detuned Brass', 'Brass Wall', 'Thick Brass'], gm: 63, tags: ['detuned', 'thick', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 30, spread: 0.6 }), osc('saw', { semi: -12, unison: 2, detune: 30, spread: 0.6 })], filter: lp(1500, { env: 2, res: 0.2 }), fenv: env(0.05, 0.5, 0.5, 0.3), amp: env(0.03, 0.3, 0.9, 0.3) }) },
  { key: 'sbrass-swell', sub: 'Swell', name: 'Brass Swell Pad', nouns: ['Brass Swell', 'Swelling Brass', 'Brass Pad'], gm: 63, tags: ['swell', 'pad', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 22, spread: 0.7 })], filter: lp(900, { env: 2 }), fenv: env(1, 1, 0.6, 0.6), amp: env(0.8, 0.3, 1, 0.8), fx: 'hall' }) },
  { key: 'sbrass-funk', sub: 'Funk', name: 'Funk Synth Brass', nouns: ['Funk Brass', 'Disco Brass', 'Punch Brass'], gm: 62, tags: ['funk', 'disco', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('pulse25'), osc('saw', { level: 0.8 })], filter: lp(1600, { env: 2.5 }), fenv: env(0.01, 0.15, 0.3, 0.1), amp: env(0.005, 0.15, 0.7, 0.1) }) },
  { key: 'sbrass-bright', sub: 'Bright', name: 'Bright Synth Brass', nouns: ['Bright Brass', 'Shiny Brass', 'Gold Brass'], gm: 62, tags: ['bright', 'brass'], axes: BRASS_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 14, spread: 0.6 }), osc('digital', { semi: 12, level: 0.3 })], filter: lp(2500, { env: 1.5, res: 0.2 }), fenv: env(0.04, 0.4, 0.6, 0.25), amp: env(0.03, 0.3, 0.9, 0.25) }) },
]);

// ---- Synth Strings --------------------------------------------------------------------------

const SSTRINGS = group('Synth Strings', 'Strings', [48, 79], [
  { key: 'sstr-machine', sub: 'String Machine', name: 'Vintage String Machine', nouns: ['String Machine', 'Ensemble', 'Retro Strings'], gm: 50, tags: ['string machine', 'vintage', 'disco'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 20, spread: 0.6, drift: 3 })], filter: lp(2800), amp: env(0.25, 0.5, 1, 0.8), fx: 'chorus' }) },
  { key: 'sstr-supersaw', sub: 'Supersaw', name: 'Supersaw Strings', nouns: ['Supersaw Strings', 'Saw Strings', 'Anthem Strings'], gm: 50, tags: ['supersaw', 'strings', 'edm'], axes: STRING_AXES,
    patch: patch({ osc: [ss({ detune: 30, spread: 0.9 }), osc('saw', { semi: 12, unison: 3, detune: 20, spread: 0.7, level: 0.3 })], filter: lp(3500), amp: env(0.3, 0.5, 1, 0.9), fx: 'wide' }) },
  { key: 'sstr-slow', sub: 'Slow', name: 'Slow Synth Strings', nouns: ['Slow Strings', 'Legato Strings', 'Gentle Strings'], gm: 51, tags: ['slow', 'soft', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('softsaw', { unison: 5, detune: 20, spread: 0.8 }), osc('softsaw', { semi: -12, level: 0.4 })], filter: lp(2000), amp: env(1.2, 0.5, 1, 1.5), lfo: [vib(8, 0.6, 5)], fx: 'hall' }) },
  { key: 'sstr-ensemble', sub: 'Ensemble', name: 'Synth Ensemble', nouns: ['Synth Ensemble', 'String Section', 'Section Strings'], gm: 50, tags: ['ensemble', 'section', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 22, spread: 0.8 }), osc('pulse25', { unison: 3, detune: 14, spread: 0.6, level: 0.4 })], filter: lp24(2500, { res: 0.1 }), amp: env(0.15, 0.5, 0.95, 0.7), fx: 'chorus' }) },
  { key: 'sstr-pizz', sub: 'Pizzicato', name: 'Synth Pizzicato', nouns: ['Synth Pizz', 'Plucked Strings', 'Pizz'], gm: 45, tags: ['pizzicato', 'plucked'], axes: ['bright', 'decay', 'width', 'octave', 'fx', 'res', 'wave'],
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 12, spread: 0.5 }), osc('triangle', { level: 0.6 })], filter: lp(1200, { env: 2 }), fenv: env(0.001, 0.15, 0, 0.1), amp: env(0.001, 0.25, 0, 0.2), fx: 'hall' }) },
  { key: 'sstr-octave', sub: 'Octave', name: 'Octave Strings', nouns: ['Octave Strings', 'High Strings', 'Soaring Strings'], gm: 50, tags: ['octave', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 18, spread: 0.7 }), osc('saw', { semi: 12, unison: 3, detune: 18, spread: 0.7, level: 0.7 })], filter: lp(3000), amp: env(0.2, 0.4, 1, 0.8) }) },
  { key: 'sstr-dark', sub: 'Dark', name: 'Dark Synth Strings', nouns: ['Dark Strings', 'Low Strings', 'Somber Strings'], gm: 51, tags: ['dark', 'cinematic', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('softsaw', { unison: 5, detune: 18, spread: 0.8 })], filter: lp24(900, { res: 0.15, env: 0.6 }), fenv: env(0.6, 1, 0.5, 1), amp: env(0.5, 0.5, 1, 1.2), fx: 'hall' }) },
  { key: 'sstr-tremolo', sub: 'Tremolo', name: 'Tremolo Synth Strings', nouns: ['Tremolo Strings', 'Tense Strings', 'Shivering Strings'], gm: 50, tags: ['tremolo', 'tension', 'strings'], axes: ['bright', 'attack', 'release', 'width', 'octave', 'fx', 'noise'],
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 16, spread: 0.7 })], filter: lp(2500), amp: env(0.2, 0.4, 1, 0.6), lfo: [{ target: 'amp', shape: 'sine', rate: 7, depth: 0.6, delay: 0 }] }) },
  { key: 'sstr-cinematic', sub: 'Cinematic', name: 'Cinematic Synth Strings', nouns: ['Cinematic Strings', 'Epic Strings', 'Score Strings'], gm: 50, tags: ['cinematic', 'epic', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 22, spread: 0.8 }), osc('saw', { semi: -12, unison: 3, detune: 16, spread: 0.6, level: 0.6 })], noise: { level: 0.03, decay: 0 }, filter: lp(1800, { env: 0.8 }), fenv: env(1, 1, 0.6, 1), amp: env(0.7, 0.5, 1, 1.6), fx: 'hall' }) },
  { key: 'sstr-pwm', sub: 'Analog', name: 'Analog Pulse Strings', nouns: ['PWM Strings', 'Analog Strings', 'Pulse Strings'], gm: 51, tags: ['pwm', 'analog', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { pwm: { width: 0.35, depth: 0.2, rate: 0.7 } }), osc('saw', { pwm: { width: 0.3, depth: 0.18, rate: 0.53 }, cents: -9 })], filter: lp(2400), amp: env(0.3, 0.5, 1, 0.9), fx: 'chorus' }) },
  { key: 'sstr-bright', sub: 'Bright', name: 'Silver Synth Strings', nouns: ['Bright Strings', 'Silver Strings', 'Shining Strings'], gm: 50, tags: ['bright', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 20, spread: 0.8 }), osc('digital', { semi: 12, level: 0.25 })], filter: lp(6000), amp: env(0.12, 0.3, 1, 0.6) }) },
  { key: 'sstr-glass', sub: 'Glassy', name: 'Glass Strings', nouns: ['Glass Strings', 'Frost Strings', 'Crystal Strings'], gm: 51, tags: ['glass', 'airy', 'strings'], axes: STRING_AXES,
    patch: patch({ osc: [osc('glass', { unison: 3, detune: 12, spread: 0.7 }), osc('saw', { unison: 3, detune: 16, spread: 0.7, level: 0.5 })], filter: lp(4000), amp: env(0.4, 0.5, 1, 1), fx: 'wide' }) },
]);

// ---- Keys & Bells (FM) ------------------------------------------------------------------------

const KEYS = group('Keys & Bells', 'Keys', [48, 84], [
  { key: 'keys-fmep', sub: 'FM Piano', name: 'FM Ballad Piano', nouns: ['FM Piano', 'Digital EP', 'Crystal EP'], gm: 5, tags: ['fm', 'electric piano', '80s', 'ballad'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 1, index: 1.8, sustain: 0.2, decay: 0.6 } }), osc('sine', { fm: { ratio: 14, index: 0.25, sustain: 0, decay: 0.05 }, level: 0.25 })], filter: off, amp: env(0.001, 2.5, 0, 0.4), fx: 'chorus' }) },
  { key: 'keys-tine', sub: 'Tine', name: 'Tine Electric Piano', nouns: ['Tine Piano', 'Stage Piano', 'Soul Keys'], gm: 4, tags: ['electric piano', 'tine', 'soul'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 1, index: 1, sustain: 0.3, decay: 1 } }), osc('sine', { semi: 12, level: 0.15 })], filter: off, amp: env(0.001, 2.5, 0, 0.5), lfo: [{ target: 'amp', shape: 'sine', rate: 4.5, depth: 0.25, delay: 0 }], fx: 'chorus' }) },
  { key: 'keys-bell', sub: 'Bells', name: 'Silver Bells', nouns: ['Bell Keys', 'FM Bells', 'Chime Keys'], gm: 14, category: 'Bells', tags: ['bells', 'fm', 'chime'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 3.5, index: 2.5, sustain: 0.2, decay: 1.2 } })], filter: off, amp: env(0.001, 3, 0, 1.5), fx: 'hall' }) },
  { key: 'keys-tubular', sub: 'Chimes', name: 'Tower Chimes', nouns: ['Chimes', 'Tubular Chime', 'Clock Chime'], gm: 14, category: 'Bells', tags: ['chimes', 'tubular', 'bell'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 2.76, index: 1.6, sustain: 0.3, decay: 2 } }), osc('sine', { semi: 12, level: 0.2 })], filter: off, amp: env(0.001, 4, 0, 2), fx: 'hall' }) },
  { key: 'keys-mallet', sub: 'Mallets', name: 'Rosewood Mallet', nouns: ['Mallet', 'Marimba Synth', 'Wood Mallet'], gm: 12, category: 'Bells', tags: ['mallet', 'marimba', 'wood'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 4, index: 1.5, sustain: 0, decay: 0.06 } }), osc('sine', { level: 0.5 })], filter: off, amp: env(0.001, 0.6, 0, 0.4), fx: 'room' }) },
  { key: 'keys-musicbox', sub: 'Music Box', name: 'Toy Music Box', nouns: ['Music Box', 'Lullaby Box', 'Tiny Bells'], gm: 10, category: 'Bells', tags: ['music box', 'toy', 'lullaby'], axes: KEY_AXES,
    patch: patch({ osc: [osc('triangle', { fm: { ratio: 5, index: 0.6, sustain: 0, decay: 0.1 } }), osc('sine', { semi: 24, level: 0.25 })], filter: off, amp: env(0.001, 1.5, 0, 0.8), fx: 'hall' }) },
  { key: 'keys-glassbell', sub: 'Glass', name: 'Glass Bells', nouns: ['Glass Bells', 'Crystal Keys', 'Ice Bells'], gm: 98, category: 'Bells', tags: ['glass', 'crystal', 'bell'], axes: KEY_AXES,
    patch: patch({ osc: [osc('glass', { fm: { ratio: 2, index: 0.8, sustain: 0.1, decay: 0.5 } })], filter: off, amp: env(0.001, 2, 0, 1.2), fx: 'wide' }) },
  { key: 'keys-drawbar', sub: 'Organ', name: 'Drawbar Synth Organ', nouns: ['Synth Organ', 'Drawbar Keys', 'Tonewheel'], gm: 16, category: 'Organ', tags: ['organ', 'drawbar', 'gospel'], axes: ['bright', 'motion', 'octave', 'fx', 'drive', 'attack', 'release'],
    patch: patch({ osc: [osc('organ')], filter: off, amp: env(0.005, 0.1, 1, 0.06), lfo: [{ target: 'pitch', shape: 'sine', rate: 6.5, depth: 7, delay: 0 }, { target: 'amp', shape: 'sine', rate: 6.5, depth: 0.15, delay: 0 }] }) },
  { key: 'keys-houseorgan', sub: 'Organ', name: '90s House Organ', nouns: ['House Organ', 'Club Organ', 'Garage Organ'], gm: 17, category: 'Organ', tags: ['house', 'organ', '90s'], axes: ['bright', 'decay', 'octave', 'fx', 'drive', 'res', 'sub'],
    patch: patch({ osc: [osc('organ'), osc('square', { semi: 12, level: 0.2 })], filter: lp(4000), amp: env(0.002, 0.25, 0.5, 0.05), fx: 'room' }) },
  { key: 'keys-clav', sub: 'Clav', name: 'Funky Synth Clav', nouns: ['Synth Clav', 'Funk Clav', 'Pluck Keys'], gm: 7, tags: ['clav', 'funk'], axes: ['bright', 'decay', 'res', 'octave', 'fx', 'drive', 'wave'],
    patch: patch({ osc: [osc('pulse12'), osc('saw', { level: 0.4 })], filter: lp(3000, { env: 2, res: 0.3 }), fenv: env(0.001, 0.15, 0.1, 0.05), amp: env(0.001, 0.6, 0.2, 0.05) }) },
  { key: 'keys-vibes', sub: 'Vibraphone', name: 'Midnight Vibes', nouns: ['Synth Vibes', 'Vibes', 'Jazz Mallet'], gm: 11, category: 'Bells', tags: ['vibraphone', 'jazz', 'mallet'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 4, index: 0.8, sustain: 0.05, decay: 0.3 } })], filter: off, amp: env(0.001, 2, 0, 0.8), lfo: [{ target: 'amp', shape: 'sine', rate: 5, depth: 0.3, delay: 0 }], fx: 'room' }) },
  { key: 'keys-digital', sub: 'Digital Keys', name: 'Digital Stage Keys', nouns: ['Digital Keys', 'Synth Keys', 'Pop Keys'], gm: 4, tags: ['digital', 'keys', 'pop'], axes: KEY_AXES,
    patch: patch({ osc: [osc('triangle', { fm: { ratio: 2, index: 1.2, sustain: 0.1, decay: 0.4 } }), osc('saw', { level: 0.15 })], filter: lp(5000), amp: env(0.001, 1.8, 0, 0.4), fx: 'chorus' }) },
  { key: 'keys-celesta', sub: 'Celesta', name: 'Snowfall Celesta', nouns: ['Celesta', 'Sparkle Keys', 'Star Keys'], gm: 8, category: 'Bells', tags: ['celesta', 'sparkle', 'magic'], axes: KEY_AXES,
    patch: patch({ osc: [osc('sine', { fm: { ratio: 4, index: 0.6, sustain: 0, decay: 0.2 } }), osc('sine', { semi: 12, level: 0.3 })], filter: off, amp: env(0.001, 1.2, 0, 0.6), fx: 'hall' }) },
]);

// ---- Arp & Sequence --------------------------------------------------------------------------------

const ARPS = group('Arp & Sequence', 'Synth lead', [48, 84], [
  { key: 'arp-saw', sub: 'Saw', name: 'Arp Saw', nouns: ['Arp Saw', 'Sequence Saw', 'Step Saw'], gm: 81, tags: ['arp', 'sequence', 'saw'], axes: ARP_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 10, spread: 0.4 })], filter: lp24(1500, { res: 0.35, env: 2.5 }), fenv: env(0.001, 0.12, 0.1, 0.08), amp: env(0.001, 0.15, 0.4, 0.08), fx: 'delay' }) },
  { key: 'arp-square', sub: 'Square', name: 'Arp Square', nouns: ['Arp Square', 'Step Square', 'Square Seq'], gm: 80, tags: ['arp', 'square'], axes: ARP_AXES,
    patch: patch({ osc: [osc('square'), osc('pulse25', { semi: 12, level: 0.3 })], filter: lp(2500, { env: 1.5 }), fenv: env(0.001, 0.12, 0.2, 0.06), amp: env(0.001, 0.12, 0.3, 0.06), fx: 'delay' }) },
  { key: 'arp-seqbass', sub: 'Sequence Bass', name: 'Sequence Bass', nouns: ['Seq Bass', 'Pulse Bass', 'Step Bass'], gm: 38, tags: ['sequence', 'bass', 'arp'], range: [36, 60], axes: ARP_AXES,
    patch: patch({ osc: [osc('saw')], sub: { wave: 'sine', level: 0.5, octave: 1 }, filter: lp24(500, { res: 0.4, env: 3 }), fenv: env(0.001, 0.12, 0.1, 0.05), amp: env(0.001, 0.15, 0.2, 0.05) }) },
  { key: 'arp-gated', sub: 'Gated', name: 'Gated Saw', nouns: ['Gated Saw', 'Chopped Saw', 'Gate Synth'], gm: 81, tags: ['gated', 'trance', 'rhythm'], axes: ['bright', 'width', 'octave', 'fx', 'drive', 'res', 'attack'],
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 24, spread: 0.7 })], filter: lp(2800), amp: env(0.005, 0.2, 1, 0.2), lfo: [{ target: 'amp', shape: 'square', rate: 8, beats: 0.25, depth: 0.95, delay: 0 }], fx: 'delay' }) },
  { key: 'arp-bouncy', sub: 'Bouncy', name: 'Bouncy Blip', nouns: ['Bouncy Arp', 'Bounce Synth', 'Hop Arp'], gm: 81, tags: ['bouncy', 'arp'], axes: ARP_AXES,
    patch: patch({ osc: [osc('triangle'), osc('square', { semi: 12, level: 0.2 })], filter: lp(2000, { env: 2 }), fenv: env(0.001, 0.1, 0, 0.05), amp: env(0.001, 0.2, 0, 0.1), fx: 'delay' }) },
  { key: 'arp-trancegate', sub: 'Trance Gate', name: 'Trance Gate', nouns: ['Trance Gate', 'Pulse Gate', 'Gate Pad'], gm: 81, tags: ['trance', 'gate', 'pad'], axes: ['bright', 'width', 'octave', 'fx', 'drive', 'res', 'noise'],
    patch: patch({ osc: [ss({ detune: 30 })], filter: lp(3000), amp: env(0.01, 0.2, 1, 0.3), lfo: [{ target: 'amp', shape: 'square', rate: 8, beats: 0.25, depth: 0.95, delay: 0 }], fx: 'space' }) },
  { key: 'arp-syncfilter', sub: 'Filter', name: 'Synced Filter Arp', nouns: ['Filter Arp', 'Sweep Seq', 'Filter Step'], gm: 81, tags: ['filter', 'arp', 'synced'], axes: ['bright', 'res', 'width', 'octave', 'fx', 'drive', 'wave'],
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 14, spread: 0.5 })], filter: lp24(700, { res: 0.5 }), amp: env(0.003, 0.2, 1, 0.1), lfo: [{ target: 'filter', shape: 'saw', rate: 8, beats: 0.25, depth: 2, delay: 0 }] }) },
  { key: 'arp-blip', sub: 'Blip', name: 'Laser Blip', nouns: ['Blip', 'Ping', 'Dot'], gm: 80, tags: ['blip', 'ping', 'arp'], axes: ['bright', 'decay', 'octave', 'fx', 'wave', 'drive', 'width'],
    patch: patch({ osc: [osc('sine')], pitch: { semis: 12, time: 0.02 }, filter: off, amp: env(0.001, 0.08, 0, 0.05), fx: 'delay' }) },
  { key: 'arp-chip', sub: 'Chip', name: 'Chip Arp', nouns: ['Chip Arp', 'Bit Arp', 'Console Arp'], gm: 80, tags: ['chiptune', 'arp'], axes: ['decay', 'octave', 'fx', 'wave', 'bright', 'motion'],
    patch: patch({ osc: [osc('pulse12')], filter: off, amp: env(0.001, 0.1, 0.5, 0.03) }) },
  { key: 'arp-fm', sub: 'FM', name: 'FM Sequence', nouns: ['FM Arp', 'FM Seq', 'Metal Seq'], gm: 81, tags: ['fm', 'arp'], axes: ['fm', 'decay', 'octave', 'fx', 'bright', 'width', 'motion'],
    patch: patch({ osc: [osc('sine', { fm: { ratio: 2, index: 2, sustain: 0, decay: 0.1 } })], filter: off, amp: env(0.001, 0.25, 0, 0.1), fx: 'delay' }) },
  { key: 'arp-acid', sub: 'Acid', name: 'Acid Sequence', nouns: ['Acid Seq', 'Acid Arp', 'Squelch Seq'], gm: 87, tags: ['acid', 'sequence', 'techno'], range: [36, 72], axes: ['bright', 'res', 'drive', 'decay', 'fx', 'wave', 'sub'],
    patch: patch({ osc: [osc('saw')], filter: lp24(500, { res: 0.85, env: 2.8, drive: 0.5, vel: 1.2 }), fenv: env(0.001, 0.15, 0.05, 0.05), amp: env(0.001, 0.2, 0.3, 0.05), glide: 0.05, mono: true }) },
  { key: 'arp-digital', sub: 'Digital', name: 'Digital Sequence', nouns: ['Digital Seq', 'Data Arp', 'Code Arp'], gm: 81, tags: ['digital', 'sequence'], axes: ARP_AXES,
    patch: patch({ osc: [osc('digital', { unison: 3, detune: 14, spread: 0.6 })], filter: lp(2500, { env: 1.5, res: 0.2 }), fenv: env(0.001, 0.12, 0.1, 0.05), amp: env(0.001, 0.15, 0.2, 0.05), fx: 'delay' }) },
]);

// ---- FX & Risers ------------------------------------------------------------------------------------

const FXS = group('FX & Risers', 'FX', [48, 72], [
  { key: 'fx-riser', sub: 'Riser', name: 'White Noise Riser', nouns: ['Riser', 'Noise Riser', 'Build Riser'], gm: 119, tags: ['riser', 'build', 'noise', 'edm'], axes: FX_AXES,
    patch: patch({ osc: [osc('noise', { level: 0.9 }), osc('saw', { unison: 5, detune: 40, spread: 0.8, level: 0.3 })], pitch: { semis: 12, time: 8, rise: true }, filter: { type: 'hp', slope: 12, cutoff: 200, res: 0.2, env: 5, keytrack: 0, vel: 0, drive: 0 }, fenv: env(8, 0.1, 1, 1), amp: env(4, 0.1, 1, 1.5), fx: 'hall' }) },
  { key: 'fx-down', sub: 'Downlifter', name: 'Downlifter', nouns: ['Downlifter', 'Fall Sweep', 'Drop Sweep'], gm: 119, tags: ['downlifter', 'sweep', 'edm'], axes: FX_AXES,
    patch: patch({ osc: [osc('noise', { level: 0.8 }), osc('saw', { level: 0.3, unison: 3, detune: 30, spread: 0.7 })], pitch: { semis: 12, time: 3 }, filter: lp(300, { env: 5, keytrack: 0 }), fenv: env(0.001, 3, 0, 1), amp: env(0.005, 3.5, 0, 1), fx: 'hall' }) },
  { key: 'fx-impact', sub: 'Impact', name: 'Cinematic Impact', nouns: ['Impact', 'Boom Hit', 'Slam'], gm: 116, tags: ['impact', 'boom', 'hit'], axes: FX_AXES,
    patch: patch({ osc: [osc('sine')], noise: { level: 0.5, decay: 0.3 }, pitch: { semis: 24, time: 0.15 }, filter: lp(3000, { env: 3, drive: 0.5, keytrack: 0 }), fenv: env(0.001, 0.3, 0, 1), amp: env(0.001, 2.5, 0, 1.5), fx: 'hall' }) },
  { key: 'fx-sweep', sub: 'Sweep', name: 'Sweep Up', nouns: ['Sweep', 'Filter Sweep', 'Rising Sweep'], gm: 95, tags: ['sweep', 'build'], axes: FX_AXES,
    patch: patch({ osc: [osc('saw', { unison: 7, detune: 60, spread: 0.9 })], noise: { level: 0.2, decay: 0 }, filter: lp24(200, { res: 0.55, env: 6, keytrack: 0 }), fenv: env(4, 1, 1, 1), amp: env(0.5, 1, 1, 1), fx: 'space' }) },
  { key: 'fx-zap', sub: 'Zap', name: 'Laser Zap', nouns: ['Zap', 'Laser', 'Pew'], gm: 118, tags: ['laser', 'zap'], axes: FX_AXES,
    patch: patch({ osc: [osc('square')], pitch: { semis: 36, time: 0.25 }, filter: lp(4000), amp: env(0.001, 0.3, 0, 0.1), fx: 'delay' }) },
  { key: 'fx-siren', sub: 'Siren', name: 'Rave Siren', nouns: ['Siren', 'Alarm', 'Warning'], gm: 102, tags: ['siren', 'alarm', 'rave'], axes: FX_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 20, spread: 0.6 })], filter: lp(3000), amp: env(0.01, 0.2, 1, 0.3), lfo: [{ target: 'pitch', shape: 'triangle', rate: 0.5, depth: 500, delay: 0 }], fx: 'delay' }) },
  { key: 'fx-drone', sub: 'Drone', name: 'Deep Space Drone', nouns: ['Drone', 'Space Drone', 'Hum'], gm: 101, tags: ['drone', 'dark', 'ambient'], axes: FX_AXES,
    patch: patch({ osc: [osc('saw', { unison: 7, detune: 80, spread: 0.9 }), osc('sine', { semi: -12, level: 0.6 })], filter: lp(500, { res: 0.5, keytrack: 0 }), amp: env(2, 1, 1, 3), lfo: [{ target: 'filter', shape: 'sine', rate: 0.05, depth: 1.5, delay: 0 }], fx: 'space' }) },
  { key: 'fx-wash', sub: 'Atmosphere', name: 'Noise Wash', nouns: ['Noise Wash', 'Static Wash', 'Hiss'], gm: 99, tags: ['noise', 'atmosphere', 'wash'], axes: FX_AXES,
    patch: patch({ osc: [osc('noise', { level: 0.8 })], filter: { type: 'bp', slope: 12, cutoff: 1500, res: 0.6, env: 0, keytrack: 0.5, vel: 0, drive: 0 }, amp: env(1.5, 1, 1, 3), lfo: [{ target: 'filter', shape: 'sine', rate: 0.1, depth: 2, delay: 0 }], fx: 'wide' }) },
  { key: 'fx-subdrop', sub: 'Drop', name: 'Sub Drop', nouns: ['Sub Drop', 'Bass Drop', 'Low Drop'], gm: 118, tags: ['sub drop', 'drop', 'edm'], axes: ['drive', 'decay', 'release', 'fx', 'octave', 'bright'],
    patch: patch({ osc: [osc('sine')], pitch: { semis: 24, time: 1.5 }, filter: off, amp: env(0.001, 2, 0, 0.5) }) },
  { key: 'fx-risetone', sub: 'Riser', name: 'Tension Riser', nouns: ['Tone Riser', 'Tension Riser', 'Pitch Riser'], gm: 119, tags: ['riser', 'build', 'tension'], axes: FX_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 35, spread: 0.8 })], noise: { level: 0.3, decay: 0 }, pitch: { semis: 12, time: 4, rise: true }, filter: lp(1000, { env: 4, keytrack: 0 }), fenv: env(4, 0.1, 1, 0.5), amp: env(2, 0.1, 1, 0.5), fx: 'space' }) },
  { key: 'fx-glitch', sub: 'Glitch', name: 'Glitch Zap', nouns: ['Glitch', 'Bit Zap', 'Error Tone'], gm: 103, tags: ['glitch', 'zap'], axes: FX_AXES,
    patch: patch({ osc: [osc('square', { fm: { ratio: 7.3, index: 6, sustain: 0.2, decay: 0.1 } })], filter: lp(6000), amp: env(0.001, 0.12, 0, 0.05), fx: 'delay' }) },
  { key: 'fx-alarm', sub: 'Siren', name: 'Two-Tone Alert', nouns: ['Alert', 'Two-Tone', 'Beacon'], gm: 102, tags: ['alarm', 'siren'], axes: FX_AXES,
    patch: patch({ osc: [osc('square')], filter: lp(3500), amp: env(0.005, 0.2, 1, 0.1), lfo: [{ target: 'pitch', shape: 'square', rate: 4, depth: 300, delay: 0 }] }) },
  { key: 'fx-wind', sub: 'Atmosphere', name: 'Desert Wind', nouns: ['Wind', 'Storm', 'Breeze'], gm: 122, tags: ['wind', 'atmosphere', 'nature'], axes: FX_AXES,
    patch: patch({ osc: [osc('noise', { level: 0.9 })], filter: { type: 'bp', slope: 12, cutoff: 600, res: 0.3, env: 0, keytrack: 0.3, vel: 0, drive: 0 }, amp: env(1, 1, 1, 2), lfo: [{ target: 'filter', shape: 'sine', rate: 0.2, depth: 1.5, delay: 0 }, { target: 'pan', shape: 'sine', rate: 0.15, depth: 0.8, delay: 0 }], fx: 'hall' }) },
  { key: 'fx-swell', sub: 'Swell', name: 'Reverse Swell', nouns: ['Reverse Swell', 'Swell', 'Suck Back'], gm: 119, tags: ['reverse', 'swell'], axes: FX_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 30, spread: 0.8 })], noise: { level: 0.2, decay: 0 }, filter: lp(400, { env: 4, keytrack: 0 }), fenv: env(2.5, 0.01, 1, 0.2), amp: env(2.5, 0.01, 1, 0.15), fx: 'hall' }) },
]);

// ---- Chords & Stabs -----------------------------------------------------------------------------------

const STABS = group('Chords & Stabs', 'Synth lead', [48, 72], [
  { key: 'stab-house', sub: 'House', name: 'Classic House Stab', nouns: ['House Stab', 'Club Chord', 'Deep Chord'], gm: 81, tags: ['house', 'stab', 'chord'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 10, spread: 0.5 })], chord: [0, 3, 7, 10], filter: lp(1200, { env: 2.5 }), fenv: env(0.001, 0.2, 0.1, 0.15), amp: env(0.001, 0.35, 0, 0.25), fx: 'room' }) },
  { key: 'stab-trance', sub: 'Trance', name: 'Trance Stab', nouns: ['Trance Stab', 'Uplift Stab', 'Anthem Stab'], gm: 81, tags: ['trance', 'stab'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 25, spread: 0.7 })], chord: [0, 7, 12], filter: lp(2500, { env: 2 }), fenv: env(0.001, 0.25, 0.1, 0.2), amp: env(0.001, 0.3, 0, 0.2), fx: 'space' }) },
  { key: 'stab-future', sub: 'Future Bass', name: 'Future Bass Chord', nouns: ['Future Chord', 'Kawaii Chord', 'Wavy Chord'], gm: 81, tags: ['future bass', 'chord', 'edm'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 30, spread: 0.9 })], chord: [0, 4, 7, 11], filter: lp(2200, { env: 1 }), fenv: env(0.01, 0.4, 0.5, 0.3), amp: env(0.01, 0.5, 0.7, 0.3), lfo: [{ target: 'pitch', shape: 'sine', rate: 5, depth: 10, delay: 0.2 }], fx: 'wide' }) },
  { key: 'stab-rave', sub: 'Rave', name: 'Rave Stab', nouns: ['Rave Stab', 'Hardcore Stab', 'Warehouse Stab'], gm: 55, tags: ['rave', 'stab', '90s'], axes: STAB_AXES,
    patch: patch({ osc: [osc('reed', { unison: 3, detune: 30, spread: 0.6 })], chord: [0, 7, 12], pitch: { semis: -2, time: 0.06 }, filter: lp(3000, { drive: 0.5 }), amp: env(0.001, 0.4, 0, 0.3), fx: 'room' }) },
  { key: 'stab-dub', sub: 'Dub', name: 'Dub Techno Chord', nouns: ['Dub Chord', 'Echo Chord', 'Fog Chord'], gm: 81, tags: ['dub techno', 'chord', 'echo'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 2, detune: 12, spread: 0.4 })], chord: [0, 3, 7, 10], filter: lp(800, { res: 0.3, env: 1.5 }), fenv: env(0.001, 0.2, 0, 0.2), amp: env(0.001, 0.25, 0, 0.2), fx: 'space' }) },
  { key: 'stab-bigroom', sub: 'Big Room', name: 'Big Room Stab', nouns: ['Big Room Stab', 'Drop Stab', 'Main Stage Stab'], gm: 81, tags: ['big room', 'stab', 'edm'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 5, detune: 40, spread: 0.8 }), osc('square', { semi: -12, level: 0.5 })], chord: [0, 12], filter: lp(3000, { env: 1.5, drive: 0.3 }), fenv: env(0.001, 0.2, 0.2, 0.15), amp: env(0.001, 0.25, 0.2, 0.15), fx: 'hall' }) },
  { key: 'stab-minor', sub: 'Classic', name: 'Minor Chord Stab', nouns: ['Minor Stab', 'Chord Hit', 'Square Chord'], gm: 80, tags: ['minor', 'stab', 'chord'], axes: STAB_AXES,
    patch: patch({ osc: [osc('square')], chord: [0, 3, 7], filter: lp(2000, { env: 2 }), fenv: env(0.001, 0.2, 0.1, 0.1), amp: env(0.001, 0.3, 0, 0.2) }) },
  { key: 'stab-organ', sub: '90s', name: '90s Organ Stab', nouns: ['Organ Stab', 'Piano House Stab', 'Classic Stab'], gm: 17, tags: ['90s', 'organ', 'house', 'stab'], axes: STAB_AXES,
    patch: patch({ osc: [osc('organ')], chord: [0, 7], filter: lp(5000), amp: env(0.001, 0.3, 0.3, 0.1), fx: 'room' }) },
  { key: 'stab-detroit', sub: 'Techno', name: 'Detroit Chord', nouns: ['Detroit Chord', 'Motor Chord', 'Techno Chord'], gm: 81, tags: ['detroit', 'techno', 'chord'], axes: STAB_AXES,
    patch: patch({ osc: [osc('pulse25')], chord: [0, 3, 7, 10], filter: lp(1500, { res: 0.25, env: 1.5 }), fenv: env(0.001, 0.25, 0.1, 0.2), amp: env(0.001, 0.4, 0, 0.3), fx: 'chorus' }) },
  { key: 'stab-sus', sub: 'Progressive', name: 'Progressive Sus Stab', nouns: ['Sus Stab', 'Prog Stab', 'Open Stab'], gm: 81, tags: ['progressive', 'sus', 'stab'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 18, spread: 0.6 })], chord: [0, 5, 7], filter: lp(1800, { env: 2 }), fenv: env(0.001, 0.25, 0.1, 0.2), amp: env(0.001, 0.35, 0, 0.25), fx: 'delay' }) },
  { key: 'stab-major', sub: 'Pop', name: 'Pop Major Stab', nouns: ['Major Stab', 'Pop Stab', 'Bright Chord'], gm: 81, tags: ['pop', 'major', 'stab'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 16, spread: 0.6 })], chord: [0, 4, 7], filter: lp(2500, { env: 1.5 }), fenv: env(0.001, 0.2, 0.1, 0.15), amp: env(0.001, 0.3, 0, 0.2) }) },
  { key: 'stab-swell', sub: 'Swell', name: 'Chord Swell', nouns: ['Chord Swell', 'Swell Chord', 'Bloom Chord'], gm: 90, category: 'Pad', tags: ['chord', 'swell', 'pad'], axes: STAB_AXES,
    patch: patch({ osc: [osc('saw', { unison: 3, detune: 16, spread: 0.7 })], chord: [0, 3, 7], filter: lp(1500), amp: env(0.3, 0.5, 0.8, 0.5), fx: 'wide' }) },
]);

/** Every synth archetype. */
export const SYNTH_ARCHETYPES: Archetype[] = [...LEADS, ...PADS, ...PLUCKS, ...BASSES, ...SBRASS, ...SSTRINGS, ...KEYS, ...ARPS, ...FXS, ...STABS];

// ---- Families on recorded sounds (Brass, Strings, Bass) ----------------------------------------

export interface LayerSource {
  sound: string;
  /** Short name used in preset names ("Trumpet"). */
  label: string;
  gm: number;
  range: [number, number];
}

export interface LayerRecipe {
  key: string;
  /** Builds the preset name from the source's label. */
  name: (label: string) => string;
  sub: string;
  patch: (src: LayerSource) => Patch;
}

export interface LayerFamily {
  group: 'Brass' | 'Strings' | 'Bass';
  category: SoundCategory;
  sources: LayerSource[];
  recipes: LayerRecipe[];
  axes: AxisId[];
  tags: string[];
}

const L = (sound: string, level = 1, semi = 0) => ({ sound, level, semi });

const BRASS_SOURCES: LayerSource[] = [
  { sound: 's-pro-brass', label: 'Studio Brass', gm: 61, range: [48, 79] },
  { sound: 's-brass', label: 'Brass Section', gm: 61, range: [48, 79] },
  { sound: 's-brass2', label: 'Bright Section', gm: 61, range: [48, 79] },
  { sound: 's-pro-trumpet', label: 'Studio Trumpet', gm: 56, range: [55, 82] },
  { sound: 's-trumpet', label: 'Trumpet', gm: 56, range: [55, 82] },
  { sound: 's-trumpet-muted', label: 'Muted Trumpet', gm: 59, range: [55, 82] },
  { sound: 's-pro-trombone', label: 'Studio Trombone', gm: 57, range: [40, 70] },
  { sound: 's-trombone', label: 'Trombone', gm: 57, range: [40, 70] },
  { sound: 's-pro-horn', label: 'Studio Horn', gm: 60, range: [41, 72] },
  { sound: 's-horn', label: 'French Horn', gm: 60, range: [41, 72] },
  { sound: 's-tuba', label: 'Tuba', gm: 58, range: [28, 55] },
  { sound: 's-synth-brass1', label: 'Synth Brass', gm: 62, range: [48, 79] },
  { sound: 's-synth-brass2', label: 'Analog Brass', gm: 63, range: [48, 79] },
  { sound: 's-edm-saw-brass', label: 'EDM Saw Brass', gm: 62, range: [48, 79] },
];

const STRING_SOURCES: LayerSource[] = [
  { sound: 's-pro-strings', label: 'Studio Strings', gm: 48, range: [43, 84] },
  { sound: 's-strings', label: 'String Ensemble', gm: 48, range: [43, 84] },
  { sound: 's-strings-slow', label: 'Slow Strings', gm: 49, range: [43, 84] },
  { sound: 's-pro-violin', label: 'Solo Violin', gm: 40, range: [55, 88] },
  { sound: 's-violin', label: 'Violin', gm: 40, range: [55, 88] },
  { sound: 's-viola', label: 'Viola', gm: 41, range: [48, 79] },
  { sound: 's-pro-cellos', label: 'Cellos', gm: 42, range: [36, 67] },
  { sound: 's-cello', label: 'Cello', gm: 42, range: [36, 67] },
  { sound: 's-contrabass', label: 'Contrabass', gm: 43, range: [28, 55] },
  { sound: 's-pro-pizz', label: 'Studio Pizzicato', gm: 45, range: [43, 84] },
  { sound: 's-strings-tremolo', label: 'Tremolo Strings', gm: 44, range: [43, 84] },
  { sound: 's-pro-harp', label: 'Concert Harp', gm: 46, range: [36, 91] },
  { sound: 's-synth-strings1', label: 'Synth Strings', gm: 50, range: [43, 84] },
  { sound: 's-orchestra-pad', label: 'Orchestra Pad', gm: 48, range: [43, 84] },
];

const BASS_SOURCES: LayerSource[] = [
  { sound: 's-pro-bass-finger', label: 'Finger Bass', gm: 33, range: [28, 55] },
  { sound: 's-bass-pick', label: 'Pick Bass', gm: 34, range: [28, 55] },
  { sound: 's-pro-bass-upright', label: 'Upright Bass', gm: 32, range: [28, 55] },
  { sound: 's-bass-fretless', label: 'Fretless Bass', gm: 35, range: [28, 55] },
  { sound: 's-bass-slap', label: 'Slap Bass', gm: 36, range: [28, 55] },
  { sound: 's-bass-synth1', label: 'Synth Bass', gm: 38, range: [28, 55] },
  { sound: 's-bass-synth2', label: 'Warm Synth Bass', gm: 39, range: [28, 55] },
  { sound: 's-bass-synth3', label: 'Resonant Bass', gm: 38, range: [28, 55] },
  { sound: 's-edm-dark-bass', label: 'Dark Bass', gm: 38, range: [28, 55] },
  { sound: 's-edm-reese', label: 'Reese', gm: 38, range: [28, 55] },
  { sound: 's-edm-808', label: '808', gm: 38, range: [28, 52] },
  { sound: 's-bass-finger', label: 'Electric Bass', gm: 33, range: [28, 55] },
];

const noFilter = (): Partial<Filter> => ({ type: 'off' });

/** The ways a recorded sound is layered and shaped (honest names: the recorded sound is named in each). */
function recipes(kind: 'brass' | 'strings' | 'bass'): LayerRecipe[] {
  const sustain = kind === 'bass' ? env(0.002, 0.3, 1, 0.12) : env(0.01, 0.3, 1, kind === 'strings' ? 0.5 : 0.25);
  const base = (s: LayerSource, o: PatchIn) => patch({ amp: sustain, ...o, layers: o.layers ?? [L(s.sound)] });
  const r: LayerRecipe[] = [
    { key: 'saw', sub: 'Synth Layer', name: (l) => `${l} & Saw`, patch: (s) => base(s, { osc: [osc('saw', { unison: 3, detune: 14, spread: 0.6, level: 0.3 })], filter: lp(2600, { env: 0.8 }), fenv: env(0.05, 0.5, 0.6, 0.3) }) },
    { key: 'supersaw', sub: 'Synth Layer', name: (l) => `${l} & Supersaw`, patch: (s) => base(s, { osc: [ss({ level: 0.32, detune: 36 })], filter: lp(4000), fx: kind === 'bass' ? undefined : 'wide' }) },
    { key: 'pulse', sub: 'Synth Layer', name: (l) => `${l} & Pulse`, patch: (s) => base(s, { osc: [osc('pulse25', { level: 0.25, unison: 2, detune: 10, spread: 0.5 })], filter: lp(3000) }) },
    { key: 'warm', sub: 'Filtered', name: (l) => `Warm ${l}`, patch: (s) => base(s, { osc: [], filter: lp(kind === 'bass' ? 600 : 1300, { keytrack: 0.6 }) }) },
    { key: 'dark', sub: 'Filtered', name: (l) => `Dark ${l}`, patch: (s) => base(s, { osc: [], filter: lp24(kind === 'bass' ? 350 : 700, { keytrack: 0.5 }) }) },
    { key: 'octaves', sub: 'Octave Layer', name: (l) => `${l} Octaves`, patch: (s) => base(s, { osc: [], layers: [L(s.sound, 0.8), L(s.sound, 0.5, kind === 'bass' ? 12 : -12)], filter: noFilter() }) },
  ];
  if (kind !== 'bass') {
    r.push(
      { key: 'swell', sub: 'Swell', name: (l) => `${l} Swell`, patch: (s) => base(s, { osc: [], filter: lp(900, { env: 2.2, keytrack: 0.5 }), fenv: env(0.7, 0.6, 0.85, 0.5), amp: env(0.6, 0.3, 1, 0.6) }) },
      { key: 'stab', sub: 'Stab', name: (l) => `${l} Stab`, patch: (s) => base(s, { osc: [osc('saw', { level: 0.18, unison: 3, detune: 20, spread: 0.6 })], filter: lp(3500, { env: 1.2 }), fenv: env(0.002, 0.2, 0.3, 0.1), amp: env(0.002, 0.25, 0.12, 0.15), fx: 'room' }) },
      { key: 'pad', sub: 'Pad', name: (l) => `${l} Pad`, patch: (s) => base(s, { osc: [osc('softsaw', { level: 0.25, unison: 5, detune: 22, spread: 0.8 })], filter: lp(2200), amp: env(0.5, 0.4, 1, 1.4), fx: 'wide' }) },
      { key: 'sweep', sub: 'Filtered', name: (l) => `Sweeping ${l}`, patch: (s) => base(s, { osc: [], filter: lp(700, { res: 0.3, keytrack: 0.4 }), lfo: [{ target: 'filter', shape: 'sine', rate: 0.5, beats: 2, depth: 1.5, delay: 0 }] }) },
      { key: 'glass', sub: 'Synth Layer', name: (l) => `${l} & Glass`, patch: (s) => base(s, { osc: [osc('glass', { semi: 12, level: 0.18, unison: 2, detune: 8, spread: 0.6 })], filter: noFilter(), fx: 'hall' }) },
      { key: 'staccato', sub: 'Short', name: (l) => `Short ${l}`, patch: (s) => base(s, { osc: [], filter: noFilter(), amp: env(0.002, 0.18, 0.15, 0.08) }) },
    );
  } else {
    r.push(
      { key: 'sub', sub: 'Sub Layer', name: (l) => `${l} & Sub`, patch: (s) => base(s, { osc: [osc('sine', { level: 0.55 })], filter: noFilter() }) },
      { key: 'drive', sub: 'Driven', name: (l) => `Driven ${l}`, patch: (s) => base(s, { osc: [], filter: lp(2200, { drive: 0.7 }) }) },
      { key: 'pluck', sub: 'Short', name: (l) => `Plucked ${l}`, patch: (s) => base(s, { osc: [osc('saw', { level: 0.25 })], filter: lp(350, { env: 3, keytrack: 0.5 }), fenv: env(0.001, 0.2, 0, 0.1), amp: env(0.002, 0.4, 0.4, 0.1) }) },
      { key: 'wobble', sub: 'Wobble', name: (l) => `Wobble ${l}`, patch: (s) => base(s, { osc: [osc('saw', { level: 0.3 })], filter: lp24(600, { res: 0.3, drive: 0.3 }), lfo: [{ target: 'filter', shape: 'sine', rate: 2, beats: 0.5, depth: 1.8, delay: 0 }] }) },
      { key: 'fm', sub: 'Synth Layer', name: (l) => `${l} & FM`, patch: (s) => base(s, { osc: [osc('sine', { level: 0.35, fm: { ratio: 1, index: 2.2, sustain: 0.2, decay: 0.15 } })], filter: noFilter() }) },
      { key: 'glide', sub: 'Glide', name: (l) => `Gliding ${l}`, patch: (s) => base(s, { osc: [osc('sine', { level: 0.4 })], filter: noFilter(), glide: 0.07, mono: true }) },
    );
  }
  return r;
}

export const LAYER_FAMILIES: LayerFamily[] = [
  { group: 'Brass', category: 'Brass', sources: BRASS_SOURCES, recipes: recipes('brass'), axes: ['bright', 'attack', 'release', 'width', 'fx', 'motion'], tags: ['brass', 'layered', 'horns'] },
  { group: 'Strings', category: 'Strings', sources: STRING_SOURCES, recipes: recipes('strings'), axes: ['bright', 'attack', 'release', 'width', 'fx', 'motion'], tags: ['strings', 'layered', 'orchestra'] },
  { group: 'Bass', category: 'Bass', sources: BASS_SOURCES, recipes: recipes('bass'), axes: ['bright', 'drive', 'decay', 'release', 'sub', 'glide'], tags: ['bass', 'layered'] },
];

/** The layered archetype of `family`, `source`, `recipe` (its key "fam:sound:recipe"). */
export function layerArchetype(f: LayerFamily, s: LayerSource, r: LayerRecipe): Archetype {
  return {
    key: `${f.group.toLowerCase()}:${s.sound}:${r.key}`,
    group: f.group,
    sub: r.sub,
    name: r.name(s.label),
    nouns: [r.name(s.label)],
    patch: r.patch(s),
    gm: s.gm,
    category: f.category,
    tags: [...f.tags, s.label.toLowerCase(), r.sub.toLowerCase()],
    axes: f.axes,
    range: s.range,
  };
}

/** Every layered archetype. */
export const LAYER_ARCHETYPES: Archetype[] = LAYER_FAMILIES.flatMap((f) => f.sources.flatMap((s) => f.recipes.map((r) => layerArchetype(f, s, r))));

/** Every archetype by key. */
export const ARCHETYPES = new Map<string, Archetype>([...SYNTH_ARCHETYPES, ...LAYER_ARCHETYPES].map((a) => [a.key, a]));
