// Kinds of sound: the PSR Voice Selection categories imported sounds are
// filed under, the General MIDI program each one exports as by default, and
// the app's own sound categories (audio/types.ts) they sit next to.

import type { SoundCategory } from '../../audio/types';
import type { PsrCategory } from './types';

/** The category of General MIDI program `program` (0–127), or of a drum kit. */
export function categoryForProgram(program: number, drums: boolean): PsrCategory {
  if (drums) return 'Perc & Drum';
  const p = Math.max(0, Math.min(127, Math.round(program)));
  const family = Math.floor(p / 8);
  // General MIDI's families of eight.
  switch (family) {
    case 0:
      return p >= 4 && p !== 6 ? 'E.Piano' : 'Piano';
    case 1:
      return 'Perc & Drum';
    case 2:
      return p >= 21 && p <= 23 ? 'Accordion' : 'Organ';
    case 3:
      return 'Guitar';
    case 4:
      return 'Bass';
    case 5:
      return 'Strings';
    case 6:
      return p >= 52 && p <= 54 ? 'Choir & Pad' : 'Strings';
    case 7:
      return p >= 62 ? 'Synth' : 'Brass';
    case 8:
    case 9:
      return 'Woodwind';
    case 10:
      return 'Synth';
    case 11:
      return 'Choir & Pad';
    case 12:
      return 'FX';
    case 13:
      return 'World';
    case 14:
      return 'Perc & Drum';
    default:
      return 'FX';
  }
}

/** The General MIDI program a category exports as when nothing better is known. */
export const DEFAULT_PROGRAM: Record<PsrCategory, number> = {
  Piano: 0,
  'E.Piano': 4,
  Organ: 16,
  Accordion: 21,
  Guitar: 25,
  Bass: 33,
  Strings: 48,
  'Choir & Pad': 52,
  Brass: 61,
  Woodwind: 73,
  Synth: 81,
  'Perc & Drum': 0,
  World: 104,
  FX: 99,
};

/** The app's own category closest to a PSR category (for the sound lists and fallbacks). */
export const APP_CATEGORY: Record<PsrCategory, SoundCategory> = {
  Piano: 'Piano',
  'E.Piano': 'Keys',
  Organ: 'Organ',
  Accordion: 'Accordion & harmonica',
  Guitar: 'Guitar',
  Bass: 'Bass',
  Strings: 'Strings',
  'Choir & Pad': 'Pad',
  Brass: 'Brass',
  Woodwind: 'Woodwind',
  Synth: 'Synth lead',
  'Perc & Drum': 'Percussion',
  World: 'World',
  FX: 'FX',
};

/** Seconds a note fades after the key is let go, by category (when the file does not say). */
export const DEFAULT_RELEASE: Record<PsrCategory, number> = {
  Piano: 0.4,
  'E.Piano': 0.35,
  Organ: 0.08,
  Accordion: 0.12,
  Guitar: 0.3,
  Bass: 0.15,
  Strings: 0.45,
  'Choir & Pad': 0.8,
  Brass: 0.2,
  Woodwind: 0.18,
  Synth: 0.2,
  'Perc & Drum': 0.3,
  World: 0.3,
  FX: 0.6,
};

/** A category from words in a name ("Warm Strings" → Strings), or undefined. */
export function categoryFromName(name: string): PsrCategory | undefined {
  const n = ` ${name.toLowerCase().replace(/[_\-.]+/g, ' ')} `;
  const tests: [RegExp, PsrCategory][] = [
    [/\b(kit|drums?|kick|snare|hi ?hat|perc|percussion|cymbal|tom|clap|darbuka|tabla|conga|bongo)\b/, 'Perc & Drum'],
    [/\b(e ?piano|ep|rhodes|wurli|dx ?piano|tine|fm piano|clav)/, 'E.Piano'],
    [/\b(piano|grand|upright|harpsichord)\b/, 'Piano'],
    [/\b(organ|drawbar|b3|hammond|pipe)\b/, 'Organ'],
    [/\b(accordion|musette|bandoneon|harmonica|bayan)\b/, 'Accordion'],
    [/\b(guitar|gtr|nylon|steel|strat|banjo|mandolin)\b/, 'Guitar'],
    [/\b(bass|808 bass|sub ?bass|upright bass)\b/, 'Bass'],
    [/\b(strings?|violin|viola|cello|orchestra|ensemble|pizz)/, 'Strings'],
    [/\b(choir|voice|vox|aah|ooh|pad|vocal)\b/, 'Choir & Pad'],
    [/\b(brass|trumpet|trombone|horn|tuba|sax(ophone)?)\b/, 'Brass'],
    [/\b(flute|clarinet|oboe|bassoon|piccolo|recorder|whistle|woodwind|ney|kaval)\b/, 'Woodwind'],
    [/\b(synth|lead|saw|square|pluck|arp|analog|supersaw)\b/, 'Synth'],
    [/\b(oud|saz|bouzouki|sitar|kanun|qanun|zurna|duduk|baglama|ethnic|world|koto|shamisen|erhu|balalaika)\b/, 'World'],
    [/\b(fx|sfx|effect|riser|impact|noise|hit|sweep)\b/, 'FX'],
  ];
  for (const [re, c] of tests) if (re.test(n)) return c;
  return undefined;
}
