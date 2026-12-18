// Yamaha Mega Voices for guitar: one voice that plays a different way of
// playing for each velocity range (open soft to hard, dead and muted notes,
// hammer-ons, slides, harmonics) and guitar noises on the keys above the
// playing range (strum noise, fret and slide noise, knocks on the body).
// Played by hand they are hard to control, so the keyboard's own styles
// write them as parts with exact velocities, and Lumora's guitar player
// does the same (app/guitarPlayer.ts).
//
// The ranges follow Yamaha's Mega Voice Map (the Data List of the Tyros and
// PSR arrangers): 1–20 open soft, 21–40 open medium, 41–60 open hard, 61–75
// dead, 76–90 mute, 91–105 hammer, 106–120 slide, 121–127 harmonics; notes
// up to B5 play the guitar, C6 and up the noises. A few voices place their
// noises a little differently; the keyboard's Data List has the exact keys.
//
// Lumora's own Mega guitar sounds (audio/megaGuitar.ts) answer to the same
// ranges, so a part sounds alike in the app and on the keyboard.

/** The ways of playing a Mega guitar note, each a velocity range. */
export const MEGA_ZONES = ['openSoft', 'openMedium', 'openHard', 'dead', 'mute', 'hammer', 'slide', 'harmonics'] as const;
export type MegaZone = (typeof MEGA_ZONES)[number];

/** Each zone's velocities (both ends included). */
export const MEGA_ZONE_RANGE: Record<MegaZone, readonly [number, number]> = {
  openSoft: [1, 20],
  openMedium: [21, 40],
  openHard: [41, 60],
  dead: [61, 75],
  mute: [76, 90],
  hammer: [91, 105],
  slide: [106, 120],
  harmonics: [121, 127],
};

export const MEGA_ZONE_NAMES: Record<MegaZone, string> = {
  openSoft: 'Open, soft',
  openMedium: 'Open, medium',
  openHard: 'Open, hard',
  dead: 'Dead note',
  mute: 'Muted',
  hammer: 'Hammer-on',
  slide: 'Slide',
  harmonics: 'Harmonic',
};

/** The highest key that plays the guitar (B5); every key above plays a noise. */
export const MEGA_TOP = 83;
/** The lowest noise key (C6). */
export const MEGA_NOISE_LOW = 84;

/** The noises on the keys above the guitar. */
export const MEGA_NOISES = ['strumDown', 'strumUp', 'fret', 'slideNoise', 'body'] as const;
export type MegaNoise = (typeof MEGA_NOISES)[number];

/** Where each noise is: its key ranges (both ends included) and the key the guitar player writes. */
export const MEGA_NOISE_KEYS: Record<MegaNoise, { lo: number; hi: number; key: number }> = {
  // C6–F6: strum noise of a down stroke; F#6–B6: of an up stroke.
  strumDown: { lo: 84, hi: 89, key: 84 },
  strumUp: { lo: 90, hi: 95, key: 90 },
  // C7–F7: fret noise (fingers moving on the strings); F#7–B7: a slide along them.
  fret: { lo: 96, hi: 101, key: 96 },
  slideNoise: { lo: 102, hi: 107, key: 102 },
  // C8 and up: a knock on the guitar's body.
  body: { lo: 108, hi: 127, key: 108 },
};

export const MEGA_NOISE_NAMES: Record<MegaNoise, string> = {
  strumDown: 'Strum noise (down)',
  strumUp: 'Strum noise (up)',
  fret: 'Fret noise',
  slideNoise: 'Slide noise',
  body: 'Body knock',
};

/** The zone a velocity plays (1–127). */
export function megaZone(velocity: number): MegaZone {
  const v = Math.max(1, Math.min(127, Math.round(velocity)));
  for (const z of MEGA_ZONES) if (v <= MEGA_ZONE_RANGE[z][1]) return z;
  return 'harmonics';
}

/** The noise key `pitch` plays (null: a guitar note). */
export function megaNoise(pitch: number): MegaNoise | null {
  if (pitch < MEGA_NOISE_LOW) return null;
  for (const n of MEGA_NOISES) {
    const k = MEGA_NOISE_KEYS[n];
    if (pitch >= k.lo && pitch <= k.hi) return n;
  }
  return 'body';
}

/**
 * A velocity inside `zone`, from 0 (its softest) to 1 (its loudest). Kept two
 * steps away from the zone's edges (where the zone has room), so a small
 * change later (a groove's accents, humanize) can't tip it into the next one.
 */
export function megaVelocity(zone: MegaZone, strength = 0.5): number {
  const [lo, hi] = MEGA_ZONE_RANGE[zone];
  const margin = hi - lo >= 8 ? 2 : 0;
  const a = lo + margin;
  const b = hi - margin;
  const s = Math.max(0, Math.min(1, Number.isFinite(strength) ? strength : 0.5));
  return Math.round(a + s * (b - a));
}

/**
 * A velocity moved from `written` toward `wanted` without leaving the zone
 * `written` is in (for anything that changes velocities on a Mega Voice
 * part: humanize, a groove's accents).
 */
export function keepMegaZone(written: number, wanted: number): number {
  const [lo, hi] = MEGA_ZONE_RANGE[megaZone(written)];
  return Math.max(lo, Math.min(hi, Math.round(wanted)));
}

// ---- The voices ------------------------------------------------------------------------

/** Yamaha's bank for Mega Voices (Bank Select MSB). */
export const MEGA_BANK_MSB = 8;

export interface MegaGuitar {
  id: string;
  name: string;
  /** The keyboard's Mega Voice: General MIDI program 0–127 in bank MSB 8, LSB 0. */
  program: number;
  /** Lumora's recorded guitar its open, hammer and slide notes play. */
  sample: string;
  /** Its muted and dead notes. */
  muted: string;
  tags: string[];
}

export const MEGA_GUITARS: readonly MegaGuitar[] = [
  {
    id: 'mg-steel',
    name: 'Mega Steel Guitar',
    program: 25,
    sample: 's-guitar-steel',
    muted: 's-guitar-muted',
    tags: ['mega voice', 'guitar', 'steel', 'acoustic', 'strum'],
  },
  {
    id: 'mg-nylon',
    name: 'Mega Nylon Guitar',
    program: 24,
    sample: 's-guitar-nylon',
    muted: 's-guitar-muted',
    tags: ['mega voice', 'guitar', 'nylon', 'classical', 'arpeggio'],
  },
  {
    id: 'mg-clean',
    name: 'Mega Clean Guitar',
    program: 27,
    sample: 's-pro-guitar-clean',
    muted: 's-guitar-muted',
    tags: ['mega voice', 'guitar', 'electric', 'clean', 'funk'],
  },
  {
    id: 'mg-overdrive',
    name: 'Mega Overdrive Guitar',
    program: 29,
    sample: 's-guitar-overdrive',
    muted: 's-guitar-muted',
    tags: ['mega voice', 'guitar', 'overdrive', 'rock', 'power chord'],
  },
  {
    id: 'mg-distortion',
    name: 'Mega Distortion Guitar',
    program: 30,
    sample: 's-guitar-distortion',
    muted: 's-guitar-muted',
    tags: ['mega voice', 'guitar', 'distortion', 'power chord', 'metal'],
  },
];

const BY_ID = new Map(MEGA_GUITARS.map((g) => [g.id, g]));

/** The Mega guitar sound `id` is (undefined: another sound). */
export function megaGuitar(id: string | undefined): MegaGuitar | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** Whether `voice` is one of Lumora's Mega guitars (its notes' velocities choose the way of playing). */
export function isMegaVoice(voice: string | undefined): boolean {
  return !!voice && BY_ID.has(voice);
}
