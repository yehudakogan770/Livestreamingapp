// Voices of the keyboard itself (its own voices, and Expansion voices bought
// for it, which only the keyboard can play): a part set to one is played on
// the keyboard over MIDI (play/midiOut.ts) and saved into the style with the
// voice's exact bank and program, so the style on the keyboard uses it too.
//
// The sound id carries the numbers and a kind of sound, "kv-MSB-LSB-PROGRAM-
// KIND" (program 0–127 as sent; shown 1–128): a style keeps working on any
// device, and where no keyboard is connected the part plays Lumora's nearest
// sound of that kind. The names the player gives them are kept on the device
// (keyboardVoices.ts in play/).

import { SAMPLED } from './sampled';
import type { SoundCategory, SoundInfo } from './types';

/** The kinds of sound, in the order of the sound browser (the KIND in an id is the index here). */
export const VOICE_KINDS: readonly SoundCategory[] = [
  'Piano',
  'Keys',
  'Organ',
  'Accordion & harmonica',
  'Guitar',
  'Bass',
  'Strings',
  'Vocal',
  'Brass',
  'Synth brass',
  'Woodwind',
  'Synth lead',
  'Pad',
  'Bells',
  'World',
  'Percussion',
  'FX',
  'Drum kits',
];

export interface KeyboardVoiceRef {
  msb: number;
  lsb: number;
  /** 0–127, as sent in the Program Change (the keyboard shows 1–128). */
  program: number;
  kind: SoundCategory;
}

const ID = /^kv-(\d{1,3})-(\d{1,3})-(\d{1,3})-(\d{1,2})$/;
const byte = (n: number) => Math.max(0, Math.min(127, Math.round(Number.isFinite(n) ? n : 0)));

/** The sound id of a keyboard voice. */
export function keyboardVoiceId(v: KeyboardVoiceRef): string {
  const kind = Math.max(0, VOICE_KINDS.indexOf(v.kind));
  return `kv-${byte(v.msb)}-${byte(v.lsb)}-${byte(v.program)}-${kind}`;
}

/** The keyboard voice a sound id stands for (undefined: a sound of Lumora's own). */
export function parseKeyboardVoice(id: string): KeyboardVoiceRef | undefined {
  const m = ID.exec(id);
  if (!m) return undefined;
  const [msb, lsb, program, kind] = m.slice(1).map(Number) as [number, number, number, number];
  if (msb > 127 || lsb > 127 || program > 127 || kind >= VOICE_KINDS.length) return undefined;
  return { msb, lsb, program, kind: VOICE_KINDS[kind]! };
}

export function isKeyboardVoice(id: string): boolean {
  return parseKeyboardVoice(id) !== undefined;
}

/**
 * Lumora's own sound closest to a keyboard voice, played when no keyboard is
 * connected: of the same kind, the same General MIDI program when there is
 * one, else the same family of eight programs, else the first of that kind.
 */
export function keyboardVoiceFallback(id: string): string | undefined {
  const v = parseKeyboardVoice(id);
  if (!v) return undefined;
  const drums = v.kind === 'Drum kits';
  const same = SAMPLED.filter((s) => s.category === v.kind && s.drums === drums);
  const pick =
    same.find((s) => s.match.program === v.program) ??
    same.find((s) => Math.floor(s.match.program / 8) === Math.floor(v.program / 8)) ??
    same[0] ??
    SAMPLED.find((s) => s.drums === drums);
  return pick?.id;
}

/** "Bank 8 / 0, voice 42": the numbers as the keyboard's voice list shows them. */
export function keyboardVoiceNumbers(v: KeyboardVoiceRef): string {
  return `Bank ${v.msb} / ${v.lsb}, voice ${v.program + 1}`;
}

/** A keyboard voice as a sound of the sound browser ("On my keyboard"). */
export function keyboardVoiceInfo(id: string, name?: string): SoundInfo | undefined {
  const v = parseKeyboardVoice(id);
  if (!v) return undefined;
  return {
    id,
    name: name?.trim() || `Keyboard voice ${v.msb}/${v.lsb}/${v.program + 1}`,
    category: v.kind,
    drums: v.kind === 'Drum kits',
    match: { program: v.program, msb: v.msb, lsb: v.lsb },
    tags: ['keyboard', 'on my keyboard'],
  };
}
