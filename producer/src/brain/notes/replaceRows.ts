// Replace drums' rows and levels, apart from the reading itself
// (drumReplace.ts) so the dialog can use them without loading the reader.

export type ReplaceRow = 'kick' | 'snare' | 'hat';
export const REPLACE_ROWS: readonly ReplaceRow[] = ['kick', 'snare', 'hat'];

/** Quietest level kept, in dB under the row's loudest. */
export const QUIETEST = -48;
