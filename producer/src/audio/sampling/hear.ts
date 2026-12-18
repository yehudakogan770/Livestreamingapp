// Naming a kit's slices by what they sound like, with Lumora's own sound model
// (the one that tags imported sounds): each slice is heard on the device, then
// named Kick, Snare, Hat... and put on the drum key a beat uses for it.

import { hearSound, isDrumClass, SOUND_CLASS_NAMES, type SoundClass, type SoundModel } from '../../brain/sounds/soundModel';
import type { SamplerDoc } from '../../formats/sounds/samplerDoc';
import { MAX_SLICES } from '../../formats/sounds/samplerDoc';
import { docSlices, DRUM_ORDER, renderSlice } from './build';
import { mono, soundBounds, type Clip } from './clip';

/** Slices the model is less sure about than this keep their name and key. */
export const SURE_ENOUGH = 0.35;

const SHORT_NAMES: Partial<Record<SoundClass, string>> = { hat: 'Hat', cymbal: 'Cymbal', perc: 'Perc', pad: 'Pad', lead: 'Synth' };

/** The drum keys for each kind of hit, best first. */
const KIND_KEYS: Partial<Record<SoundClass, number[]>> = {
  kick: [36, 35],
  snare: [38, 40, 37],
  clap: [39],
  hat: [42, 44, 46],
  cymbal: [46, 49, 57, 51, 55, 52],
  tom: [45, 47, 48, 50, 43, 41],
  perc: [37, 54, 56, 60, 61, 62, 63, 64, 69, 70, 75, 76, 77],
};

export interface Heard {
  kind: SoundClass;
  sure: number;
}

/**
 * Names and keys for slices heard as `heard` (null: not heard). Repeats are
 * numbered (Kick, Kick 2); a slice not heard surely enough keeps `names[i]`
 * and `keys[i]` when it has them; every slice gets a key of its own.
 */
export function kitFromHeard(heard: (Heard | null)[], names: string[] = [], keys: number[] = []): { names: string[]; keys: number[] } {
  const n = Math.min(heard.length, MAX_SLICES);
  const outNames: string[] = new Array(n).fill('');
  const outKeys: (number | undefined)[] = new Array(n).fill(undefined);
  const used = new Set<number>();
  const count = new Map<string, number>();
  const sure = (i: number) => {
    const h = heard[i];
    return h && h.sure >= SURE_ENOUGH ? h : null;
  };
  // Slices not heard keep their key first, so heard ones go around them.
  for (let i = 0; i < n; i++) {
    if (sure(i)) continue;
    outNames[i] = names[i] ?? '';
    const k = keys[i];
    if (k !== undefined && !used.has(k)) {
      outKeys[i] = k;
      used.add(k);
    }
  }
  for (let i = 0; i < n; i++) {
    const h = sure(i);
    if (!h) continue;
    const base = SHORT_NAMES[h.kind] ?? SOUND_CLASS_NAMES[h.kind];
    const c = (count.get(base) ?? 0) + 1;
    count.set(base, c);
    outNames[i] = c > 1 ? `${base} ${c}` : base;
    const want = KIND_KEYS[isDrumClass(h.kind) ? h.kind : 'perc'] ?? [];
    const k = want.find((x) => !used.has(x));
    if (k !== undefined) {
      outKeys[i] = k;
      used.add(k);
    }
  }
  // Whatever is left goes on the free drum keys in the order a beat needs them.
  const free = DRUM_ORDER.filter((k) => !used.has(k));
  return { names: outNames, keys: outKeys.map((k) => k ?? free.shift() ?? 36) };
}

/** What each slice of `doc` sounds like (null for a slice too short to tell). */
export function hearSlices(m: SoundModel, src: Clip, doc: Pick<SamplerDoc, 'markers' | 'edit'>): (Heard | null)[] {
  return docSlices(doc)
    .slice(0, MAX_SLICES)
    .map((s) => {
      const c = renderSlice(src, doc, s);
      const [a, b] = soundBounds(c);
      const x = mono(c, a, Math.min(b, a + Math.round(c.rate * 2)));
      if (x.length < Math.max(256, c.rate * 0.02)) return null;
      const h = hearSound(m, x, c.rate);
      return { kind: h.kind, sure: h.sure };
    });
}
