// The EDM FX library as sounds of the bank: one kit for each kind of FX ("EDM FX · Risers" …), each
// FX on its own key from C7 (96) up, where no drum key has a choke group. An FX is made the first
// time it is played (or before, see prepareFx) at the song's tempo, and kept for the next time; a
// riser written as 4 bars is made again when the tempo changes, so it still lasts 4 bars.
//
// Other parts of the app put an FX on a drum part's key with fxKeySound (the key then plays it, the
// way a key can play any kit's sound): fxSoundIds('riser') lists the risers, longest last.

import type { KeySound } from '../../model';
import type { SoundDef } from '../../audio/bank';
import type { Voice } from '../../audio/voice';
import { FX_KINDS, FX_KIND_NAMES, FX_LIST, fxDef, fxSeconds, renderFx, type FxDef, type FxKind } from './fxCatalog';
import { SR, type Stereo } from './fxDsp';

export { FX_KINDS, FX_KIND_NAMES, FX_LIST, fxDef, type FxDef, type FxKind };

/** The first key of each FX kit (C7): above every kit's own keys and choke groups. */
export const FX_FIRST_KEY = 96;

const KIT_PREFIX = 'fx-kit-';

export function fxKitId(kind: FxKind): string {
  return KIT_PREFIX + kind;
}

export function isFxKit(id: string): boolean {
  return id.startsWith(KIT_PREFIX) && (FX_KINDS as readonly string[]).includes(id.slice(KIT_PREFIX.length));
}

const BY_KIND = new Map<FxKind, FxDef[]>(FX_KINDS.map((k) => [k, FX_LIST.filter((d) => d.kind === k)]));

/** The FX of `kind`, in the library's order (each kind's shortest first). */
export function fxOfKind(kind: FxKind): FxDef[] {
  return BY_KIND.get(kind) ?? [];
}

/**
 * The ids of the FX of one kind ('riser', 'build', 'downlifter', 'impact', 'subdrop', 'reverse',
 * 'sweep', 'vocal', 'zap', 'laser', 'tapestop'), for any part of the app that wants one (a build-up
 * maker choosing a riser). Turn an id into a playable key with fxKeySound.
 */
export function fxSoundIds(kind: FxKind): string[] {
  return fxOfKind(kind).map((d) => d.id);
}

/** The kit and key that play FX `id` (undefined for an id the library doesn't have). */
export function fxKeySound(id: string): KeySound | undefined {
  const d = fxDef(id);
  if (!d) return undefined;
  return { voice: fxKitId(d.kind), pitch: FX_FIRST_KEY + fxOfKind(d.kind).indexOf(d) };
}

/** The FX on key `pitch` of FX kit `kit`. */
export function fxAt(kit: string, pitch: number): FxDef | undefined {
  if (!isFxKit(kit)) return undefined;
  return fxOfKind(kit.slice(KIT_PREFIX.length) as FxKind)[pitch - FX_FIRST_KEY];
}

/** The keys an FX kit has a sound on. */
export function fxKitKeys(kit: string): number[] {
  if (!isFxKit(kit)) return [];
  return fxOfKind(kit.slice(KIT_PREFIX.length) as FxKind).map((_, i) => FX_FIRST_KEY + i);
}

/** The name of key `pitch` of FX kit `kit` ("Key 101" when it has none). */
export function fxKeyName(kit: string, pitch: number): string {
  return fxAt(kit, pitch)?.name ?? `Key ${pitch}`;
}

/** FX `id`'s length in beats at `tempo` (with its tail). */
export function fxBeats(id: string, tempo: number): number {
  const d = fxDef(id);
  return d ? (fxSeconds(d, tempo) * tempo) / 60 : 0;
}

// ---- The tempo the FX are made at -----------------------------------------------------------------------

let tempo = 128;
const tempoListeners = new Set<() => void>();

/** The song's tempo: FX written in beats are made to last that many beats at it. */
export function setFxTempo(bpm: number) {
  const t = Math.round(Math.min(400, Math.max(20, bpm)) * 100) / 100;
  if (t === tempo || !Number.isFinite(t)) return;
  tempo = t;
  for (const f of tempoListeners) f();
}

export function fxTempo(): number {
  return tempo;
}

export function onFxTempoChange(f: () => void): () => void {
  tempoListeners.add(f);
  return () => tempoListeners.delete(f);
}

// ---- Made FX, kept ------------------------------------------------------------------------------------

/** Most samples (both channels) kept made: about 48 MB. The least recently used go first. */
const KEEP_SAMPLES = 12_000_000;
const made = new Map<string, Stereo>();
let keptSamples = 0;
const buffers = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function cacheKey(d: FxDef, t: number): string {
  // An FX written in seconds is the same at every tempo.
  return d.beats !== undefined ? `${d.id}@${t}` : d.id;
}

/** FX `d` made at tempo `t` (made now when it isn't kept). */
export function fxAudio(d: FxDef, t = tempo): Stereo {
  const key = cacheKey(d, t);
  const hit = made.get(key);
  if (hit) {
    made.delete(key);
    made.set(key, hit);
    return hit;
  }
  const out = renderFx(d, t);
  made.set(key, out);
  keptSamples += out[0].length * 2;
  for (const [k, v] of made) {
    if (keptSamples <= KEEP_SAMPLES || k === key) break;
    made.delete(k);
    keptSamples -= v[0].length * 2;
  }
  return out;
}

/** True when FX `id` is made at the current tempo (it then plays with no wait). */
export function fxReady(id: string, t = tempo): boolean {
  const d = fxDef(id);
  return !!d && made.has(cacheKey(d, t));
}

/** Make the FX `ids` ahead of time, one at a time between other work, so the first note doesn't wait. */
export async function prepareFx(ids: readonly string[], t = tempo): Promise<void> {
  for (const id of ids) {
    const d = fxDef(id);
    if (!d || made.has(cacheKey(d, t))) continue;
    await new Promise((r) => setTimeout(r, 0));
    fxAudio(d, t);
  }
}

function audioBuffer(ctx: BaseAudioContext, d: FxDef): AudioBuffer {
  const key = cacheKey(d, tempo);
  let byKey = buffers.get(ctx);
  if (!byKey) buffers.set(ctx, (byKey = new Map()));
  let b = byKey.get(key);
  if (!b) {
    const [l, r] = fxAudio(d);
    b = ctx.createBuffer(2, l.length, SR);
    b.getChannelData(0).set(l);
    b.getChannelData(1).set(r);
    // Only the last few per context: the made samples are kept above anyway.
    if (byKey.size > 24) byKey.delete(byKey.keys().next().value!);
    byKey.set(key, b);
  }
  return b;
}

// ---- The kits as sounds of the bank ----------------------------------------------------------------------

/** Play one FX note into `v` (a one-shot: it plays to its end whatever the note's length). */
function playFx(v: Voice, kit: string, pitch: number): boolean {
  const d = fxAt(kit, pitch);
  if (!d) return false;
  const buf = audioBuffer(v.ctx, d);
  const src = v.buffer(buf, 1, v.t);
  src.connect(v.out);
  v.oneShotEnd = v.t + buf.duration;
  return true;
}

/** The FX kits, for the sound bank (audio/bank.ts): not listed in the voice browser (the Loops & FX library shows them). */
export const FX_SOUND_DEFS: SoundDef[] = FX_KINDS.map((kind) => {
  const id = fxKitId(kind);
  return {
    id,
    name: `EDM FX · ${FX_KIND_NAMES[kind]}`,
    category: 'FX',
    drums: true,
    // On a keyboard: its SFX kit (bank MSB 127, program 56).
    match: { program: 56, msb: 127, lsb: 0 },
    tags: ['fx', 'edm', kind],
    level: 1,
    release: 0,
    samples: [],
    build: (v: Voice, pitch: number) => playFx(v, id, pitch),
  };
});
