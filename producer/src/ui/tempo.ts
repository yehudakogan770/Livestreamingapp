// Tempo: what a typed tempo becomes, and tap tempo.

export const TEMPO_MIN = 30;
export const TEMPO_MAX = 300;

/** A tempo kept between 30 and 300, whole beats a minute. */
export function clampTempo(v: number): number {
  return Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, Math.round(v)));
}

/** What typed text sets the tempo to: kept in range; `current` when it is not a number. */
export function typedTempo(text: string, current: number): number {
  const v = Number(text.trim().replace(',', '.'));
  return text.trim() === '' || !Number.isFinite(v) ? current : clampTempo(v);
}

/** Taps further apart than this start counting again. */
const TAP_GAP = 2000;
/** Taps averaged (the latest ones). */
const TAP_KEEP = 8;

/**
 * Tap tempo: `taps` are the times (ms) of the taps so far; a new tap at `now`
 * gives the taps to keep and, from the second tap on, the tempo they make.
 */
export function tap(taps: number[], now: number): { taps: number[]; tempo: number | null } {
  const last = taps[taps.length - 1];
  const kept = last !== undefined && now - last <= TAP_GAP && now > last ? [...taps, now].slice(-TAP_KEEP) : [now];
  if (kept.length < 2) return { taps: kept, tempo: null };
  const beat = (kept[kept.length - 1]! - kept[0]!) / (kept.length - 1);
  return { taps: kept, tempo: clampTempo(60000 / beat) };
}
