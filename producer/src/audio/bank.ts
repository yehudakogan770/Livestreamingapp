// Lumora Producer's sound bank: recorded instruments (sampled.ts, played by
// sampler.ts), the 200 drum kits of the recipe kit library (kits/recipeKits.ts:
// the kits of sampled.ts and kits/edmKits.ts keep their ids there), Lumora Synth's
// presets (synth/presets.ts, played by synth/play.ts), and the sounds imported on this device (userBank.ts:
// listed after the built-in ones, kept up to date as they change). Sounds of earlier versions (made by synthesis) are no
// longer offered; a style saved with one plays the sampled sound that takes
// its place (migrateVoice).

import { DRUM_NOTE_NAMES } from './drums';
import { EDM_KITS } from './kits/edmKits';
import { RECIPE_KIT_SOUNDS, isRecipeKit } from './kits/recipeKits';
import { keyboardVoiceFallback } from './keyboardVoice';
import { RETIRED, SAMPLED, type SampledSound, type SoundFx } from './sampled';
import type { SynthFx } from './synth/patch';
import { playSample, requestSound, sampleNote } from './sampler';
import { loadGrainSource, setSourceLoader } from './synth/grainSources';
import { loadAudio } from '../play/audioBuffers';
import { playSynth, type LayerPlayer } from './synth/play';
import { SYNTH_PRESETS, presetLevel, synthPreset, type SynthPreset } from './synth/presets';
import { buildChain, chainFromFx, chainKey, registerChain, tapChain } from './synth/fxchain';
import { synthFxInput } from './synth/fx';
import { GROUP_VOICE, isUserPatchId, loadUserPatches, onUserPatchesChange, playablePatch, userPatches, DRAFT_ID, type UserPatch } from './synth/userPatches';
import type { SoundInfo } from './types';
import { isUserSoundId, onUserSoundsChange as onImportedChange, userSoundFallback, userSoundInfos, type UserSoundInfo } from './userBank';
import type { Voice } from './voice';
import { FX_SOUND_DEFS } from '../library/fx/fxSounds';
import { MEGA_GUITAR_DEFS } from './megaGuitar';

/** How a sound is played. */
export interface SoundDef extends SoundInfo {
  /** Loudness of the sound against the others (the engine's gain for a note at full velocity). */
  level: number;
  /** Seconds a note takes to fade after the key is let go. */
  release: number;
  fx?: SoundFx | SynthFx;
  /**
   * A Sound Designer sound's own effects chain (in place of `fx`), asked for
   * each note: the engine makes one per track for each `key` and sends the
   * sound into it.
   */
  insert?: () => SoundInsert | undefined;
  /** The sample sets the sound plays (loaded before it sounds): itself for a recorded sound, its layers for a synth preset (often none). */
  samples: string[];
  /** Load what the sound needs beyond its sample sets (a granular sound's source), before it sounds. */
  prepare?: () => Promise<unknown>;
  /** Add the nodes of one note to `v` (`vel` 0–1). Returns false when this key plays nothing (or the samples aren't in yet). */
  build(v: Voice, pitch: number, vel: number): boolean;
}

/** An effects chain in front of a track's channel (see SoundDef.insert). */
export interface SoundInsert {
  key: string;
  make(ctx: BaseAudioContext, out: AudioNode, lfo: (hz: number) => OscillatorNode): AudioNode;
}

function def(s: SampledSound | UserSoundInfo): SoundDef {
  const { id, name, category, drums, match, tags, release, level } = s;
  const fx = 'fx' in s ? s.fx : undefined;
  // A sound made in the Sampler shapes its notes with its own envelope and filter.
  const play = 'play' in s ? s.play : undefined;
  return {
    id,
    name,
    category,
    drums,
    match,
    tags,
    release,
    level,
    ...(fx ? { fx } : {}),
    samples: [id],
    build: (v, pitch, vel) => playSample(v, id, pitch, vel, release, play),
  };
}

/** A synth preset's recorded layer: the sampler's note into the synth's voice. */
const layer: LayerPlayer = (h, sound, pitch, vel) => {
  const d = BY_ID.get(sound);
  return d ? playSample(h as Voice, sound, pitch, vel, d.release) : false;
};

function synthDef(p: SynthPreset): SoundDef {
  const { id, name, category, drums, match, tags, release, level, fx, samples, patch } = p;
  return {
    id,
    name,
    category,
    drums,
    match,
    tags,
    release,
    level,
    ...(fx ? { fx } : {}),
    samples,
    build: (v, pitch, vel) => playSynth(v, id, patch, pitch, vel, layer),
  };
}

/** A Sound Designer sound (kept, or the one being edited): it plays its patch as it is at each note. */
function patchDef(u: UserPatch): SoundDef {
  const { id } = u;
  const voice = GROUP_VOICE[u.group];
  const based = u.basedOn ? synthPreset(u.basedOn) : undefined;
  const current = () => playablePatch(id) ?? u;
  return {
    id,
    name: u.name,
    category: voice.category,
    drums: false,
    match: based && based.group === u.group ? { ...based.match } : { program: voice.program, msb: 0, lsb: 0 },
    tags: ['my sounds', 'synth', u.group.toLowerCase()],
    get release() {
      return current().patch.amp.r;
    },
    level: presetLevel(voice.category),
    get fx() {
      const p = current().patch;
      return p.chain ? undefined : p.fx;
    },
    get samples() {
      return [...new Set((current().patch.layers ?? []).map((l) => l.sound))];
    },
    prepare: async () => {
      const src = current().patch.grain?.source;
      if (src) await loadGrainSource(src);
    },
    insert: () => {
      const p = current().patch;
      // The sound being edited always gets one (its meters listen there).
      if (!p.chain && id !== DRAFT_ID) return undefined;
      // A preset's one-word effect, until the FX rack is changed: its own delay or hall, or the rack's chorus or room.
      const legacy = !p.chain && p.fx && p.fx !== 'chorus' && p.fx !== 'room' ? p.fx : undefined;
      const units = p.chain ?? (legacy ? [] : chainFromFx(p.fx));
      return {
        key: `chain:${id}:${legacy ?? ''}:${chainKey(units)}`,
        make: (ctx, out, lfo) => {
          const tap = ctx.createGain();
          tap.connect(out);
          if (legacy) {
            tapChain(ctx, id, tap);
            return synthFxInput(ctx, legacy, tap, lfo) ?? tap;
          }
          const c = buildChain(ctx, units, tap, lfo);
          registerChain(ctx, id, c);
          tapChain(ctx, id, tap);
          return c.input;
        },
      };
    },
    build: (v, pitch, vel) => playSynth(v, id, current().patch, pitch, vel, layer),
  };
}

// Where the granular engine's recorded sounds and the device's audio come from.
setSourceLoader({
  sampled: async (id) => {
    await requestSound(id);
    return sampleNote(id, 60);
  },
  audio: async (id) => (await loadAudio(id))?.buffer ?? null,
});

const info = ({ id, name, category, drums, match, tags }: SoundDef): SoundInfo => ({ id, name, category, drums, match, tags });

// Recorded sounds first (a style's keyboard voice is matched to the first sound with its program), then
// the synth presets. The drum kits are the recipe kit library's, in its order (category by category,
// Standard first), where the first kit was; the kits of the packs are among them with the same ids.
const RECORDED = [...SAMPLED, ...EDM_KITS].filter((s) => !isRecipeKit(s.id));
const KITS_AT = Math.max(
  0,
  SAMPLED.findIndex((s) => isRecipeKit(s.id)),
);
const DEFS: SoundDef[] = [
  ...RECORDED.slice(0, KITS_AT).map(def),
  ...RECIPE_KIT_SOUNDS.map(def),
  ...RECORDED.slice(KITS_AT).map(def),
  ...SYNTH_PRESETS.map(synthDef),
  // Mega guitars (megaGuitar.ts): the keyboard's Mega Voices, each velocity a way of playing.
  ...MEGA_GUITAR_DEFS,
];
const BUILT_IN: SoundInfo[] = DEFS.map(info);
const BY_ID = new Map(DEFS.map((d) => [d.id, d]));
// The EDM FX library's kits play everywhere a sound can, but are chosen from the Loops & FX library, not the voice browser.
for (const d of FX_SOUND_DEFS) BY_ID.set(d.id, d);

/**
 * Every sound in the bank, for the sound browser and the engine: the built-in
 * ones, then the ones imported on this device (the array is updated in place
 * when they change; onUserSoundsChange says when).
 */
export const SOUNDS: SoundInfo[] = [...BUILT_IN];

function syncUserSounds() {
  for (const id of [...BY_ID.keys()]) if (isUserSoundId(id) || isUserPatchId(id)) BY_ID.delete(id);
  const user = userSoundInfos().map(def);
  const made = userPatches().map(patchDef);
  for (const d of [...user, ...made]) BY_ID.set(d.id, d);
  SOUNDS.splice(BUILT_IN.length, SOUNDS.length, ...user.map(info), ...made.map(info));
}

type BankChange = { removed: string[]; changed: string[] };
const bankListeners = new Set<(change: BankChange) => void>();
function bankChanged(change: BankChange) {
  syncUserSounds();
  for (const f of bankListeners) f(change);
}
onImportedChange(bankChanged);
onUserPatchesChange(() => bankChanged({ removed: [], changed: [] }));
syncUserSounds();
void loadUserPatches();

/** Told when sounds of this device change (imported sounds, and sounds made in the Sound Designer). */
export function onUserSoundsChange(fn: (change: BankChange) => void): () => void {
  bankListeners.add(fn);
  return () => bankListeners.delete(fn);
}

/** The sound a part plays when its sound is unknown. */
export const FALLBACK_SOUND = 's-grand';
export const FALLBACK_KIT = 's-kit-standard';

/**
 * The sound id to use for `id`: itself for a sound of the bank, the sampled
 * sound that took its place for a sound of an earlier version, else unchanged
 * (unknown; the engine plays the grand piano). Call it when a style opens.
 */
export function migrateVoice(id: string): string {
  return BY_ID.has(id) || isUserSoundId(id) || isUserPatchId(id) ? id : (RETIRED[id] ?? id);
}

/** What plays a Sound Designer sound this device doesn't have (yet): a plain saw lead. */
export const MISSING_PATCH_SOUND = 'y-classic-saw-lead';

/**
 * How sound `id` is played (undefined for an unknown id); sounds of earlier
 * versions give their replacement, and a voice of the keyboard
 * (keyboardVoice.ts) Lumora's nearest sound, heard when it isn't played on
 * the keyboard.
 */
export function soundDef(id: string): SoundDef | undefined {
  const m = migrateVoice(id);
  const d = BY_ID.get(m);
  if (d) return d;
  // The Sound Designer's sound being edited, or a made sound not on this device.
  if (m === DRAFT_ID) {
    const u = playablePatch(m);
    return u ? patchDef(u) : undefined;
  }
  if (isUserPatchId(m)) return BY_ID.get(MISSING_PATCH_SOUND) ?? BY_ID.get(FALLBACK_SOUND);
  // An imported sound that isn't on this device (a style from another device): the closest built-in sound.
  if (isUserSoundId(m)) return BY_ID.get(userSoundFallback(m, BUILT_IN) ?? '');
  return BY_ID.get(keyboardVoiceFallback(id) ?? '');
}

/** Names of the keys of a drum kit (General MIDI map plus Lumora's extras). */
export { DRUM_NOTE_NAMES };
