// "Sounds like this": the sounds closest to a chosen one by ear. The
// built-in recorded sounds were measured when the model was trained (the
// index in sounds.bin); imported sounds are listened to on the device the
// first time they're needed (kept in memory while the app is open).

import { SOUNDS } from '../../audio/bank';
import { userSoundAudio } from '../../audio/userBank';
import { isUserSoundId } from '../../store/userSounds';
import { hearInstrument, loadSounds } from './hearInstrument';
import { soundsLike, type SoundModel } from './soundModel';

const heard = new Map<string, Promise<Float32Array | null>>();

function vecOfUser(m: SoundModel, id: string): Promise<Float32Array | null> {
  let v = heard.get(id);
  if (!v) {
    v = userSoundAudio(id)
      .then((a) => (a ? hearInstrument(m, a) : null))
      .then((h) => h?.vec ?? null)
      .catch(() => null);
    heard.set(id, v);
  }
  return v;
}

/** Whether "Sounds like this" can be offered for `id` (a recorded or imported sound that plays notes). */
export function canFindLike(id: string, model: SoundModel | null): boolean {
  const s = SOUNDS.find((x) => x.id === id);
  if (!s || s.drums || !model) return false;
  return isUserSoundId(id) || model.index.some((e) => e.id === id);
}

/** The ids of the sounds most like `id`, closest first (it is not in the list). */
export async function soundsLikeThis(id: string, count = 24): Promise<string[]> {
  const m = await loadSounds();
  if (!m) return [];
  const own = m.index.find((e) => e.id === id)?.vec ?? (isUserSoundId(id) ? await vecOfUser(m, id) : null);
  if (!own) return [];
  const users = SOUNDS.filter((s) => isUserSoundId(s.id) && !s.drums && s.id !== id);
  const extra: { id: string; vec: Float32Array }[] = [];
  for (const u of users) {
    const v = await vecOfUser(m, u.id);
    if (v) extra.push({ id: u.id, vec: v });
  }
  const known = new Set(SOUNDS.map((s) => s.id));
  return soundsLike(m, own, count + 8, id, extra)
    .map((x) => x.id)
    .filter((x) => known.has(x))
    .slice(0, count);
}
