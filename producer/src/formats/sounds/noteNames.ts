// What a sample's file name says about it: its key ("C3", "A#2", "Db4",
// "060"), its strength ("v80", "vel100", "ff", "soft") and, for drum
// samples, which drum it is ("Kick.wav" goes on the bass drum key).
//
// Yamaha keyboards call middle C (MIDI note 60) C3; most other software and
// the MIDI standard's own tables call it C4. A set of names can be read either
// way: `pickNaming` chooses the one that puts the set where instruments play,
// and the person can flip it.

export type Naming = 'yamaha' | 'scientific';

const PITCH: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** The MIDI note of a note name (letter, accidental, octave) in `naming`, or null when outside 0–127. */
export function noteNumber(letter: string, accidental: string, octave: number, naming: Naming): number | null {
  const pc = PITCH[letter.toLowerCase()];
  if (pc === undefined || !Number.isInteger(octave)) return null;
  const acc =
    accidental === '#' || accidental === '♯' || /^s(harp)?$/i.test(accidental)
      ? 1
      : accidental === 'b' || accidental === '♭' || /^flat$/i.test(accidental)
        ? -1
        : 0;
  const n = (octave + (naming === 'yamaha' ? 2 : 1)) * 12 + pc + acc;
  return n >= 0 && n <= 127 ? n : null;
}

/** The name of MIDI note `n` ("C3" for 60 in Yamaha naming, "C4" in scientific). */
export function noteName(n: number, naming: Naming = 'yamaha'): string {
  const k = Math.round(n);
  return `${NAMES[((k % 12) + 12) % 12]}${Math.floor(k / 12) - (naming === 'yamaha' ? 2 : 1)}`;
}

/** A note name written in a file name: its parts, to be read in either naming. */
export interface WrittenNote {
  letter: string;
  accidental: string;
  octave: number;
}

/** What a file name says. */
export interface NameHints {
  /** A note name in it ("C#3"). */
  note?: WrittenNote;
  /** A MIDI note number in it ("060"); `numberSure` when it is three digits or next to a note name. */
  number?: number;
  numberSure?: boolean;
  /** A velocity (1–127) from "v80", "vel100", or a dynamic marking ("mf", "soft"). */
  velocity?: number;
  /** A round-robin or alternate take number ("rr2", "alt2"); only the first take is used. */
  take?: number;
  /** The General MIDI drum key its words name ("Kick" → 36). */
  drum?: number;
  /** The name with the note, number and velocity taken out ("Piano"). */
  stem: string;
}

const DYNAMICS: Record<string, number> = {
  ppp: 16,
  pp: 33,
  p: 49,
  mp: 64,
  mf: 80,
  f: 96,
  ff: 112,
  fff: 127,
  soft: 40,
  medium: 80,
  med: 80,
  mid: 80,
  hard: 112,
  loud: 112,
};

/**
 * Drum words, the most specific first, and the General MIDI key they go on.
 * Matched against the file name's words in lower case.
 */
const DRUMS: [RegExp, number][] = [
  [/\b(?:pedal|foot)[ -]?(?:hi[ -]?hat|hh|hat)|\bphh\b/, 44],
  [/\b(?:open|opn)[ -]?(?:hi[ -]?hat|hh|hat)|\bohh?\b|\bhh[ -]?open\b|\bhat[ -]?open\b/, 46],
  [/\b(?:closed?|cls)[ -]?(?:hi[ -]?hat|hh|hat)|\bchh?\b|\bhh[ -]?closed?\b|\bhat[ -]?closed?\b/, 42],
  [/\bhi[ -]?hat\b|\bhihat\b|\bhh\b|\bhat\b/, 42],
  [/\bride[ -]?bell\b|\bbell[ -]?ride\b/, 53],
  [/\bride\b/, 51],
  [/\bcrash\b/, 49],
  [/\bsplash\b/, 55],
  [/\bchina\b/, 52],
  [/\b(?:side[ -]?stick|rim[ -]?shot|rim|cross[ -]?stick|stick)\b/, 37],
  [/\b(?:hand)?clap|\bclp\b/, 39],
  [/\b(?:snare|snr|sd)\b/, 38],
  [/\b(?:kick|bass[ -]?drum|bd|kik|kck)\b/, 36],
  [/\b(?:floor[ -]?tom|low[ -]?tom|tom[ -]?(?:low|lo|floor|3|4))\b/, 43],
  [/\b(?:mid[ -]?tom|tom[ -]?(?:mid|2))\b/, 47],
  [/\b(?:hi(?:gh)?[ -]?tom|tom[ -]?(?:hi(?:gh)?|1))\b/, 50],
  [/\btom\b/, 45],
  [/\btamb(?:ourine)?\b/, 54],
  [/\bcow[ -]?bell\b/, 56],
  [/\bvibra[ -]?slap\b/, 58],
  [/\b(?:hi(?:gh)?[ -]?bongo|bongo[ -]?hi(?:gh)?)\b/, 60],
  [/\bbongo\b/, 61],
  [/\b(?:mute[ -]?conga|conga[ -]?mute)\b/, 62],
  [/\b(?:low[ -]?conga|conga[ -]?low)\b/, 64],
  [/\bconga\b/, 63],
  [/\btimbale\b/, 65],
  [/\bagogo\b/, 67],
  [/\bcabasa\b/, 69],
  [/\b(?:shaker|maracas?)\b/, 70],
  [/\bguiro\b/, 73],
  [/\bclaves?\b/, 75],
  [/\bwood[ -]?block\b/, 76],
  [/\bcuica\b/, 78],
  [/\btriangle\b/, 81],
  [/\b(?:darbuka|doumbek|dumbek)\b/, 60],
  [/\bsnap\b/, 39],
];

/** Lower-case words of a name: separators become spaces, camelCase is split ("KickDrum" → "kick drum"). */
function words(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.()[\]{},+]+/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The drum key `name` names (General MIDI drum map), if any. */
export function drumKeyFor(name: string): number | undefined {
  const w = ` ${words(name)} `;
  for (const [re, key] of DRUMS) if (re.test(w)) return key;
  return undefined;
}

/** The file name without its folder and extension. */
export function baseName(path: string): string {
  return (path.split(/[\\/]/).pop() ?? path).replace(/\.[a-z0-9]{1,5}$/i, '');
}

/** Read what a file name says (the path's folder and extension are ignored). */
export function readName(path: string): NameHints {
  let s = baseName(path);
  const hints: NameHints = { stem: '' };
  const cut = (m: RegExpExecArray) => {
    s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
  };

  // Velocity: "v80", "vel100", "velocity_64", "V3"? (a single digit is a layer number, not a velocity).
  const vel = /(?:^|[^a-z0-9])v(?:el(?:ocity)?)?[ _-]?(\d{2,3})(?![0-9])/i.exec(s);
  if (vel) {
    const v = Number(vel[1]);
    if (v >= 1 && v <= 127) hints.velocity = v;
    cut(vel);
  }
  // Round robin / alternate take.
  const take = /(?:^|[^a-z0-9])(?:rr|alt|take|var)[ _-]?(\d{1,2})(?![0-9])/i.exec(s);
  if (take) {
    hints.take = Number(take[1]);
    cut(take);
  }
  // A note name: a letter on its own (not inside a word), an optional sharp or flat, an octave −2…9.
  const note = /(?:^|[^a-z0-9#])([A-Ga-g])(#|♯|b|♭|s(?=-?\d))?(-?\d)(?![0-9])/.exec(s);
  if (note) {
    hints.note = { letter: note[1]!, accidental: note[2] ?? '', octave: Number(note[3]) };
    cut(note);
  }
  // A MIDI note number: two or three digits on their own (three digits, or next to a note name, are trusted).
  const num = /(?:^|[^a-z0-9#])(\d{2,3})(?![0-9])/i.exec(s);
  if (num) {
    const n = Number(num[1]);
    if (n <= 127) {
      hints.number = n;
      hints.numberSure = num[1]!.length === 3 || !!hints.note;
      cut(num);
    }
  }
  // A dynamic marking as a word of its own, when there was no "v80".
  if (hints.velocity === undefined) {
    const dyn = /(?:^|[^a-z0-9])(ppp|pp|mp|mf|fff|ff|soft|medium|med|hard|loud|p|f)(?![a-z0-9])/i.exec(s);
    // A lone "f" or "p" is a dynamic only next to a separator at both ends (not "F" as in a note, cut already).
    if (dyn) {
      hints.velocity = DYNAMICS[dyn[1]!.toLowerCase()];
      cut(dyn);
    }
  }
  hints.drum = drumKeyFor(baseName(path));
  hints.stem = s.replace(/[_\-.\s]+/g, ' ').trim();
  return hints;
}

/** The key a file name gives in `naming`: its note name, else a trusted number. */
export function keyOf(h: NameHints, naming: Naming): number | undefined {
  if (h.note) {
    const n = noteNumber(h.note.letter, h.note.accidental, h.note.octave, naming);
    if (n !== null) return n;
  }
  if (h.number !== undefined && h.numberSure) return h.number;
  return undefined;
}

/**
 * Which naming a set of file names uses. Evidence first: a name with both a
 * number and a note ("060-C3") or a recorded root key that agrees with the
 * note; a name that exists in one naming only ("C-2", "G9"). Then the range:
 * the naming that keeps the set inside the keys instruments play (A−1 … C7 in
 * Yamaha naming). Yamaha naming when nothing tells them apart.
 */
export function pickNaming(sets: { hints: NameHints; root?: number }[]): Naming {
  let yamaha = 0;
  let sci = 0;
  const notes = sets.filter((x) => x.hints.note);
  if (!notes.length) return 'yamaha';
  for (const { hints, root } of notes) {
    const w = hints.note!;
    const y = noteNumber(w.letter, w.accidental, w.octave, 'yamaha');
    const s = noteNumber(w.letter, w.accidental, w.octave, 'scientific');
    const known = root ?? (hints.numberSure ? hints.number : undefined);
    if (known !== undefined) {
      if (y === known) yamaha += 100;
      if (s === known) sci += 100;
    }
    if (y === null) sci += 50;
    if (s === null) yamaha += 50;
    // Outside a piano's keys (MIDI 21–108) counts against a naming.
    if (y !== null && (y < 21 || y > 108)) yamaha -= 1;
    if (s !== null && (s < 21 || s > 108)) sci -= 1;
  }
  return sci > yamaha ? 'scientific' : 'yamaha';
}

/**
 * Split lo…hi between sorted `values` at the midpoints (the way Lumora's own
 * keyboard packs set key and velocity ranges): [lo_i, hi_i] for each value.
 */
export function midpointRanges(values: number[], lo: number, hi: number): [number, number][] {
  return values.map((v, i) => [i === 0 ? lo : Math.floor((values[i - 1]! + v) / 2) + 1, i === values.length - 1 ? hi : Math.floor((v + values[i + 1]!) / 2)]);
}
