// Lumora Synth's preset library: every preset of catalog.gen.ts (made by
// producer/tools/make-synth-presets.ts) as a sound of the bank, with the
// fields the browser and the keyboard export need.
//
// Ids are "y-" and the name in lower case with dashes ("Neon Supersaw" ->
// "y-neon-supersaw"); the recorded sounds' ids start with "s-", so they never
// collide. A preset keeps its name (and id) once it has shipped.

import type { SoundCategory, SoundInfo } from '../types';
import { ARCHETYPES, GROUPS, type Group } from './archetypes';
import { CATALOG } from './catalog.gen';
import type { Patch, SynthFx } from './patch';
import { applyVariation } from './variations';

export { GROUPS, type Group };

export interface SynthPreset extends SoundInfo {
  /** The browser's group (Synth Lead, Synth Pad, … Brass, Strings, Bass). */
  group: Group;
  /** Subcategory within the group (Supersaw, Reese, 808, …). */
  sub: string;
  /** One of about 20 picks per group, shown first. */
  featured: boolean;
  /** Gain at full velocity (as SampledSound.level). */
  level: number;
  /** Seconds a note takes to fade after the key is let go (the amp envelope's release). */
  release: number;
  fx?: SynthFx;
  /** The sound itself (a fresh copy per call of presetPatch; this one is shared, do not change it). */
  patch: Patch;
  /** Recorded sounds it plays under the synth (must be loaded before it sounds). */
  samples: string[];
  /** The archetype and variation it was made from (for the editor's "based on"). */
  archetype: string;
  variation: string;
}

/**
 * Gain by kind of sound, the same as the recorded sounds' (sampled.ts): the
 * presets are leveled like the sample files (ear-weighted -20 dBFS), so a
 * preset sits with a recorded sound of its kind.
 */
const LEVEL: Partial<Record<SoundCategory, number>> = {
  Guitar: 1.8,
  Bass: 1.8,
  Brass: 1.7,
  Woodwind: 1.9,
  Strings: 1.3,
  Vocal: 1.2,
};

/** The bank level of a synth sound of `category` (a Sound Designer sound too). */
export function presetLevel(category: SoundCategory): number {
  return LEVEL[category] ?? 1.4;
}

export function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Tags that put a preset under the EDM tab of the browser. */
const EDM_TAGS = new Set(['edm', 'big room', 'trance', 'dubstep', 'riddim', 'future bass', 'house', 'future house', 'bass house', 'techno', 'drum & bass', 'dnb', 'trap', 'hardstyle', 'festival', 'electro', 'reese', '808', 'supersaw', 'wobble']);

function build(): SynthPreset[] {
  const out: SynthPreset[] = [];
  for (const [arch, code, name, gainDb, featured] of CATALOG) {
    const a = ARCHETYPES.get(arch);
    if (!a) throw new Error(`synth preset ${name}: unknown archetype ${arch}`);
    const patch = applyVariation(a.patch, a.axes, code);
    patch.gain = patch.gain * 10 ** (gainDb / 20);
    const tags = [...new Set([...a.tags, a.sub.toLowerCase(), 'synth'])];
    if (!tags.includes('edm') && tags.some((t) => EDM_TAGS.has(t))) tags.push('edm');
    out.push({
      id: `y-${slug(name)}`,
      name,
      category: a.category,
      drums: false,
      match: { program: a.gm, msb: 0, lsb: 0 },
      tags,
      group: a.group,
      sub: a.sub,
      featured: featured === 1,
      level: LEVEL[a.category] ?? 1.4,
      release: patch.amp.r,
      ...(patch.fx ? { fx: patch.fx } : {}),
      patch,
      samples: [...new Set((patch.layers ?? []).map((l) => l.sound))],
      archetype: arch,
      variation: code,
    });
  }
  return out;
}

/** Every preset, by group, featured first within each archetype's place in the catalog. */
export const SYNTH_PRESETS: SynthPreset[] = build();

const BY_ID = new Map(SYNTH_PRESETS.map((p) => [p.id, p]));

export function synthPreset(id: string): SynthPreset | undefined {
  return BY_ID.get(id);
}

/** A copy of a preset's patch, to change (the editor). */
export function presetPatch(id: string): Patch | undefined {
  const p = BY_ID.get(id);
  return p ? (JSON.parse(JSON.stringify(p.patch)) as Patch) : undefined;
}

export const isSynthId = (id: string) => id.startsWith('y-');

/** Presets of a group (and subcategory), featured first. */
export function presetsOf(group: Group, sub?: string): SynthPreset[] {
  const list = SYNTH_PRESETS.filter((p) => p.group === group && (!sub || p.sub === sub));
  return [...list.filter((p) => p.featured), ...list.filter((p) => !p.featured)];
}

/** The subcategories of a group, in catalog order. */
export function subsOf(group: Group): string[] {
  return [...new Set(SYNTH_PRESETS.filter((p) => p.group === group).map((p) => p.sub))];
}
