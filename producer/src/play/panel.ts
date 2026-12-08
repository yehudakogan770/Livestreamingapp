// Play live's memories, as on the keyboard: four One Touch Settings a style
// (the hand voices), OTS Link (Main A–D recall OTS 1–4), and eight
// Registration Memories a style (the whole panel, the tempo and the Main).
// Pure functions on a style's LiveSetup; store/state.ts saves the results.

import type { LivePanel, LiveSetup, OneTouch, Registration, SectionId } from '../model';
import { LIVE_PARTS, OTS_COUNT, REGISTRATION_COUNT } from '../model';

const copyVoices = (p: OneTouch): OneTouch => ({ right1: { ...p.right1 }, right2: { ...p.right2 }, left: { ...p.left } });

/** `setup` with the panel's hand voices stored as One Touch Setting `n` (0–3). */
export function storeOts(setup: LiveSetup, n: number): LiveSetup {
  if (n < 0 || n >= OTS_COUNT) return setup;
  const ots = Array.from({ length: OTS_COUNT }, (_, i) => setup.ots[i] ?? null);
  ots[n] = copyVoices(setup.panel);
  return { ...setup, ots };
}

/** `setup` with One Touch Setting `n` (0–3) called up into the panel; unchanged when it is empty. */
export function recallOts(setup: LiveSetup, n: number): LiveSetup {
  const o = setup.ots[n];
  if (!o) return setup;
  const panel: LivePanel = { ...setup.panel };
  for (const part of LIVE_PARTS) panel[part] = { ...o[part] };
  return { ...setup, panel };
}

/** The One Touch Setting OTS Link calls up for `section` (Main A–D: 0–3), or null. */
export function otsForSection(section: SectionId): number | null {
  const i = (['mainA', 'mainB', 'mainC', 'mainD'] as SectionId[]).indexOf(section);
  return i < 0 ? null : i;
}

/** `setup` with the panel, `tempo` and `section` stored as Registration Memory `n` (0–7). */
export function storeRegistration(setup: LiveSetup, n: number, tempo: number, section: SectionId): LiveSetup {
  if (n < 0 || n >= REGISTRATION_COUNT) return setup;
  const registrations = Array.from({ length: REGISTRATION_COUNT }, (_, i) => setup.registrations[i] ?? null);
  const panel: LivePanel = { ...setup.panel, ...copyVoices(setup.panel) };
  registrations[n] = { panel, tempo, section };
  return { ...setup, registrations };
}

/** Registration Memory `n` (0–7) called up: the setup with its panel, and the tempo and Main it keeps (null when empty). */
export function recallRegistration(setup: LiveSetup, n: number): { setup: LiveSetup; registration: Registration } | null {
  const r = setup.registrations[n];
  if (!r) return null;
  return { setup: { ...setup, panel: { ...r.panel, ...copyVoices(r.panel) } }, registration: r };
}

/** A short description of stored hand voices for a button's title ("Grand Piano + Strings"). */
export function voicesLabel(o: OneTouch, name: (id: string) => string): string {
  const right = [o.right1, o.right2].filter((v) => v.on).map((v) => name(v.voice));
  const left = o.left.on ? `, left: ${name(o.left.voice)}` : '';
  return `${right.length ? right.join(' + ') : 'No right-hand voice'}${left}`;
}
