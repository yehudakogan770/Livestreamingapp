// The beat model's starting knowledge and what it learns on the device.
// Base: every starter style and every kind of beat Describe a beat makes
// (built on the device in a moment, so nothing to download). Mine: the
// person's own saved styles, read from the library on this device.

import { GENRE_DEFS } from '../../app/genres';
import { BEAT_PROFILES } from '../../app/beatProfiles';
import { parseBeat, styleFromBrief } from '../../app/describe';
import { styleFromGenre } from '../../app/starter';
import type { Style } from '../../model';
import { listStyles, loadStyle } from '../../store/library';
import { emptyModel, learnStyle, type BeatModel } from './beatModel';
import type { Models } from './vary';

let base: BeatModel | null = null;

/** What the app's own beats teach (made once). */
export function baseBeatModel(): BeatModel {
  if (base) return base;
  const m = emptyModel();
  for (const d of GENRE_DEFS) learnStyle(m, styleFromGenre(d.id));
  for (const p of BEAT_PROFILES.filter((x) => x.def.id.startsWith('d-'))) learnStyle(m, styleFromBrief(parseBeat(p.words[0]!).brief), 1.5);
  return (base = m);
}

/** What the person's beats teach: their saved styles (the open one too), the newest counting most. */
export function myBeatModel(styles: readonly Style[]): BeatModel | null {
  const mine = styles.filter((s) => Object.values(s.sections).some((sec) => sec && Object.values(sec.notes).some((n) => n.length)));
  if (!mine.length) return null;
  const m = emptyModel();
  [...mine].sort((a, b) => b.updated - a.updated).forEach((s, i) => learnStyle(m, s, i < 10 ? 2 : 1));
  return m;
}

let mineCache: { at: number; m: BeatModel | null } | null = null;

/** Both models, the saved styles read from the library (at most 60, re-read after a minute). */
export async function beatModels(): Promise<Models> {
  const b = baseBeatModel();
  if (!mineCache || Date.now() - mineCache.at > 60_000) {
    const list = (await listStyles().catch(() => [])).slice(0, 60);
    const styles = (await Promise.all(list.map((s) => loadStyle(s.id).catch(() => null)))).filter((s): s is Style => !!s);
    // Styles made only from starters teach nothing new about the person: those changed after they were made count.
    mineCache = { at: Date.now(), m: myBeatModel(styles.filter((s) => s.updated - s.created > 5000)) };
  }
  return { base: b, mine: mineCache.m };
}
