// The shapes of sheet music, drawn for Lumora (no music font needed): clefs,
// rests, flags and accidentals as SVG paths. Coordinates are in tenths of a
// staff space (10 = the distance between two staff lines); each glyph says
// where its origin sits.

/**
 * Treble clef. Origin: its left edge, on the top staff line (y grows down;
 * the G line, which the curl circles, is y = 30).
 */
export const TREBLE_CLEF = {
  thick: 'M15.2 31.4C11.3 31.4 10.4 26.3 14.2 24.4C19 22.1 24.2 26.8 23.4 32.4C22.6 38.2 15.6 41.4 10.2 39.2C3.6 36.4 2.2 27.6 7 21.4C10.6 16.8 15.2 13.2 17.2 7.8',
  thin: 'M17.2 7.8C19.2 2 18.3 -6.4 15.3 -8.6C12.2 -10 10.2 -3.6 10.3 2L15.6 45.6C16.3 51.8 11.8 54.4 8.4 52.6',
  ball: { cx: 8.8, cy: 49.6, r: 3.1 },
  width: 25,
};

/** Bass clef. Origin: its left edge, on the top staff line (the F line is y = 10). */
export const BASS_CLEF = {
  body: 'M2.4 10.4C1.8 4.2 6.8 0.2 12.6 0.6C19.6 1.2 22.8 7.4 21.2 15C19.2 24.2 10.6 30.6 1.4 34.8C9.2 29.8 15.4 23.6 16.2 14.6C16.8 8 14.8 2.6 10.8 2.4C7.2 2.2 5 4.6 4.6 7.4Z',
  ball: { cx: 4.6, cy: 10.2, r: 3.3 },
  dots: [
    { cx: 25.6, cy: 5, r: 1.5 },
    { cx: 25.6, cy: 15, r: 1.5 },
  ],
  width: 28,
};

/** Quarter rest. Origin: its left edge, on the staff's middle line. */
export const QUARTER_REST = 'M3.4 -14.2L9.6 -6.8C7.4 -4.6 6.6 -2.2 8.2 0.4L11 4.2C7.8 3 5.4 4 5.6 6.6C5.8 8.6 7.2 10 8.4 11C4.6 9.8 2.2 7.6 2.6 4.8C3 2.4 5.2 1.4 7.6 1.8L3 -3.4C5.4 -5.6 6 -8 4.6 -10.4Z';

/** The hook of an eighth (16th, 32nd) rest: a dot and its stroke. Origin: left edge, at the dot's middle. */
export const REST_HOOK = 'M1.8 -1.6C0.6 -1.6 -0.2 -0.6 -0.2 0.4C-0.2 1.6 0.8 2.4 2 2.4C3.8 2.4 5.6 1.4 7.2 -0.2L7.8 0.2C6.6 1.4 4.2 3 1.8 3C-1.2 3 -1.8 -1.6 1.8 -1.6Z';

/** A flag for a stem going up; its origin at the stem's top (flip it for stems going down). */
export const FLAG_UP = 'M0 0C0.6 4.8 8.4 7.6 7.8 15.8C7.6 17.6 7 19 6.2 20.2C7.6 14.6 3.6 9.8 0 9.4Z';

/** Sharp, centered on its note's line or space (origin: left edge, middle). */
export const SHARP = {
  lines: [
    [2.4, -10, 2.4, 9],
    [5.8, -11, 5.8, 8],
  ],
  bars: ['M0 -2.2L8.2 -4.8L8.2 -2.6L0 0Z', 'M0 4.8L8.2 2.2L8.2 4.4L0 7Z'],
  width: 8.2,
};

/** Flat (origin: left edge, on its note's line or space). */
export const FLAT = {
  stem: [0.6, -13, 0.6, 4],
  bowl: 'M0.6 4C3.6 2.2 7.6 -0.6 7 -3.4C6.4 -5.8 3.2 -4.8 0.6 -2.6L0.6 -0.6C2.8 -2.8 5 -3.6 5.2 -2C5.4 -0.4 3 1.8 0.6 3Z',
  width: 7.2,
};

/** Natural (origin: left edge, middle). */
export const NATURAL = {
  lines: [
    [0.6, -11, 0.6, 5],
    [6, -5, 6, 11],
  ],
  bars: ['M0.6 -2.4L6 -4.2L6 -1.8L0.6 0Z', 'M0.6 4.2L6 2.4L6 4.8L0.6 6.6Z'],
  width: 6.6,
};

/** A brace joining the two staves of a grand staff, for a height of `h` (origin: its right edge, top). */
export function bracePath(h: number): string {
  const m = h / 2;
  return `M0 0C-6 ${h * 0.06} -8 ${h * 0.2} -6 ${m - h * 0.08}C-5 ${m - h * 0.03} -7 ${m - 3} -11 ${m}C-7 ${m + 3} -5 ${m + h * 0.03} -6 ${m + h * 0.08}C-8 ${h * 0.8} -6 ${h * 0.94} 0 ${h}C-3.6 ${h * 0.92} -4.6 ${h * 0.8} -3.4 ${m + h * 0.1}C-2.4 ${m + h * 0.04} -4.4 ${m + 2} -8 ${m}C-4.4 ${m - 2} -2.4 ${m - h * 0.04} -3.4 ${m - h * 0.1}C-4.6 ${h * 0.2} -3.6 ${h * 0.08} 0 0Z`;
}
