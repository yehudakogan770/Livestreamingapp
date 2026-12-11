// The arpeggiator: the keys held (or the notes chosen in the note editor)
// played one after another at a steady rate, as an arranger keyboard's or a
// synth's arpeggio does. The same steps drive playing live (play/liveArp.ts)
// and "Arpeggiate" in the note editor, which writes the steps as real notes
// (so they are saved into the .sty and MIDI files too).

import type { Note } from '../model';
import { PPQ, newId } from '../model';
import { seededRandom } from './quantize';

export const ARP_MODES = ['up', 'down', 'upDown', 'random', 'asPlayed', 'chord'] as const;
export type ArpMode = (typeof ARP_MODES)[number];

export const ARP_MODE_NAMES: Record<ArpMode, string> = {
  up: 'Up',
  down: 'Down',
  upDown: 'Up and down',
  random: 'Random',
  asPlayed: 'As played',
  chord: 'Chord',
};

/** Step lengths: plain, dotted (D) and triplet (T). */
export const ARP_RATES = ['1/4', '1/4D', '1/4T', '1/8', '1/8D', '1/8T', '1/16', '1/16D', '1/16T', '1/32', '1/32T'] as const;
export type ArpRate = (typeof ARP_RATES)[number];

export const ARP_RATE_NAMES: Record<ArpRate, string> = {
  '1/4': '1/4',
  '1/4D': '1/4 dotted',
  '1/4T': '1/4 triplet',
  '1/8': '1/8',
  '1/8D': '1/8 dotted',
  '1/8T': '1/8 triplet',
  '1/16': '1/16',
  '1/16D': '1/16 dotted',
  '1/16T': '1/16 triplet',
  '1/32': '1/32',
  '1/32T': '1/32 triplet',
};

/** A part's arpeggiator (Lumora's own data: the keyboard has none in a style). */
export interface ArpSettings {
  /** Playing live: keys held on this part are arpeggiated. */
  on: boolean;
  mode: ArpMode;
  rate: ArpRate;
  /** How many octaves the pattern climbs (1–4). */
  octaves: number;
  /** How long each note sounds, as a share of its step (0.05–1). */
  gate: number;
  /** Where every second step falls in its pair, in percent (50 straight … 75). */
  swing: number;
  /** Keys let go keep playing until new keys are pressed. */
  latch: boolean;
}

export const DEFAULT_ARP: ArpSettings = { on: false, mode: 'up', rate: '1/16', octaves: 1, gate: 0.8, swing: 50, latch: false };

/** A part's arpeggiator settings (the defaults when it has none). */
export function arpOf(track: { arp?: ArpSettings } | null | undefined): ArpSettings {
  return track?.arp ?? DEFAULT_ARP;
}

/** Ticks one step lasts at `rate`. */
export function rateTicks(rate: ArpRate): number {
  const [, den, kind] = /^1\/(\d+)([DT]?)$/.exec(rate)!;
  const plain = (PPQ * 4) / Number(den);
  return kind === 'D' ? plain * 1.5 : kind === 'T' ? (plain * 2) / 3 : plain;
}

/** Where step `k` starts (ticks from the first step): every second step moved later by swing. */
export function stepTime(k: number, step: number, swing = 50): number {
  const s = Math.min(75, Math.max(50, swing)) / 100;
  const pair = Math.floor(k / 2) * 2 * step;
  return k % 2 === 0 ? pair : pair + s * 2 * step;
}

/** A key held: its pitch, how hard it was played, and when (its place in "As played"). */
export interface HeldKey {
  pitch: number;
  velocity: number;
  order: number;
}

/**
 * The pattern for `held`: the keys in the mode's order over `octaves`
 * octaves, one key a step (Chord: every key at once, an octave a step).
 * Random returns the pool the steps are picked from.
 */
export function arpPattern(held: readonly HeldKey[], mode: ArpMode, octaves: number): HeldKey[][] {
  const oct = Math.min(4, Math.max(1, Math.round(octaves)));
  const sorted = [...held].sort((a, b) => a.pitch - b.pitch);
  const byOrder = [...held].sort((a, b) => a.order - b.order);
  const lift = (keys: HeldKey[]) => {
    const out: HeldKey[] = [];
    for (let o = 0; o < oct; o++) for (const k of keys) if (k.pitch + 12 * o <= 127) out.push({ ...k, pitch: k.pitch + 12 * o });
    return out;
  };
  if (!held.length) return [];
  switch (mode) {
    case 'up':
    case 'random':
      return lift(sorted).map((k) => [k]);
    case 'down':
      return lift(sorted)
        .reverse()
        .map((k) => [k]);
    case 'upDown': {
      const up = lift(sorted);
      const back = up.slice(1, -1).reverse();
      return [...up, ...back].map((k) => [k]);
    }
    case 'asPlayed':
      return lift(byOrder).map((k) => [k]);
    case 'chord': {
      const out: HeldKey[][] = [];
      for (let o = 0; o < oct; o++) {
        const chord = sorted.filter((k) => k.pitch + 12 * o <= 127).map((k) => ({ ...k, pitch: k.pitch + 12 * o }));
        if (chord.length) out.push(chord);
      }
      return out;
    }
  }
}

/**
 * Steps one after another, as an arpeggiator plays them: `next(held)` gives
 * the keys of the next step. The place in the pattern carries on while keys
 * are added or let go, and starts over once every key was let go.
 */
export class ArpStepper {
  private i = 0;
  private last: number | null = null;
  private rand: () => number;

  constructor(seed = 1) {
    this.rand = seededRandom(seed);
  }

  reset() {
    this.i = 0;
    this.last = null;
  }

  next(held: readonly HeldKey[], mode: ArpMode, octaves: number): HeldKey[] {
    const pattern = arpPattern(held, mode, octaves);
    if (!pattern.length) {
      this.reset();
      return [];
    }
    let step: HeldKey[];
    if (mode === 'random') {
      // Never the same note twice in a row when there is another to play.
      let k = Math.floor(this.rand() * pattern.length);
      if (pattern.length > 1 && pattern[k]![0]!.pitch === this.last) k = (k + 1 + Math.floor(this.rand() * (pattern.length - 1))) % pattern.length;
      step = pattern[k]!;
    } else step = pattern[this.i % pattern.length]!;
    this.i++;
    this.last = step[0]?.pitch ?? null;
    return step;
  }
}

/**
 * "Arpeggiate" in the note editor: `notes` (the chosen ones) become the
 * arpeggiator's steps over the time they cover. At each step the notes
 * sounding then are the keys held; the steps start where the first note
 * starts and stop where the last one ends (or at `end`, the section's end).
 * Each step plays as loud as the key it comes from.
 */
export function arpeggiate(notes: readonly Note[], arp: ArpSettings, opts: { end?: number; seed?: number } = {}): Note[] {
  if (!notes.length) return [];
  const from = Math.min(...notes.map((n) => n.start));
  const until = Math.min(opts.end ?? Infinity, Math.max(...notes.map((n) => n.start + n.length)));
  const step = rateTicks(arp.rate);
  const order = new Map([...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch).map((n, i) => [n.id, i]));
  const stepper = new ArpStepper(opts.seed ?? 1);
  const out: Note[] = [];
  for (let k = 0; ; k++) {
    const at = from + stepTime(k, step, arp.swing);
    if (at >= until) break;
    // The keys held are read on the beat grid (a swung step still reads the keys of its own step).
    const grid = from + k * step;
    const held = notes
      .filter((n) => n.start <= grid + 1e-6 && n.start + n.length > grid)
      .map((n) => ({ pitch: n.pitch, velocity: n.velocity, order: order.get(n.id) ?? 0 }));
    if (!held.length) {
      stepper.reset();
      continue;
    }
    const span = from + stepTime(k + 1, step, arp.swing) - at;
    const length = Math.max(1, Math.min(Math.round(span * Math.min(1, Math.max(0.05, arp.gate))), until - Math.round(at)));
    for (const key of stepper.next(held, arp.mode, arp.octaves)) {
      out.push({ id: newId('n'), pitch: key.pitch, start: Math.round(at), length, velocity: key.velocity });
    }
  }
  return out;
}

/** A clean arpeggiator from anything stored, or undefined when there is none. */
export function repairArp(x: unknown): ArpSettings | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const o = x as Record<string, unknown>;
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    on: o.on === true,
    mode: typeof o.mode === 'string' && (ARP_MODES as readonly string[]).includes(o.mode) ? (o.mode as ArpMode) : DEFAULT_ARP.mode,
    rate: typeof o.rate === 'string' && (ARP_RATES as readonly string[]).includes(o.rate) ? (o.rate as ArpRate) : DEFAULT_ARP.rate,
    octaves: Math.round(num(o.octaves, 1, 1, 4)),
    gate: num(o.gate, DEFAULT_ARP.gate, 0.05, 1),
    swing: num(o.swing, 50, 50, 75),
    latch: o.latch === true,
  };
}
