// What a section is called on the screen: the names on the keyboard's own
// panel (PSR-SX720): Intro 1–3, Main A–D, Fill A–D, Break, Ending 1–3. The
// file keeps Yamaha's internal names (model.ts SECTION_NAMES).

import type { SectionId } from '../model';

const NAMES: Record<SectionId, string> = {
  introA: 'Intro 1',
  introB: 'Intro 2',
  introC: 'Intro 3',
  mainA: 'Main A',
  mainB: 'Main B',
  mainC: 'Main C',
  mainD: 'Main D',
  fillA: 'Fill A',
  fillB: 'Fill B',
  fillC: 'Fill C',
  fillD: 'Fill D',
  break: 'Break',
  endingA: 'Ending 1',
  endingB: 'Ending 2',
  endingC: 'Ending 3',
};

/** The section's name as the keyboard's panel writes it ("Intro 1", "Main A", "Ending 3"). */
export function sectionName(id: SectionId): string {
  return NAMES[id];
}

/** The part after the kind, for a button under a heading ("1", "A"); Break stays "Break". */
export function sectionKey(id: SectionId): string {
  return NAMES[id].replace(/^(Intro|Main|Fill|Ending) /, '');
}

/** A short name for a small button ("End 1" for Ending 1); the rest as sectionName. */
export function sectionShort(id: SectionId): string {
  return NAMES[id].replace(/^Ending /, 'End ');
}

/** The panel's groups of section buttons, in order. */
export const SECTION_GROUPS: { title: string; ids: SectionId[] }[] = [
  { title: 'Intro', ids: ['introA', 'introB', 'introC'] },
  { title: 'Main', ids: ['mainA', 'mainB', 'mainC', 'mainD'] },
  { title: 'Fill', ids: ['fillA', 'fillB', 'fillC', 'fillD'] },
  { title: 'Break and ending', ids: ['break', 'endingA', 'endingB', 'endingC'] },
];
