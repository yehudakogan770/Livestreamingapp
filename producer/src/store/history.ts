// Version history: copies of the open style kept on this device (IndexedDB,
// never uploaded) when it is saved (Ctrl+S, or saving a file), every few
// minutes while it is being changed, when it is opened and closed, and just
// before an older version is restored. At most HISTORY_CAP for each style.
// The library's own earlier versions (one a minute, the last 20) are listed
// with them, so styles made before this still have a history.

import type { Style } from '../model';
import { repairStyle } from '../formats/project';
import { AUTO_EVERY_MS, autoDue, overCap, sameContent, type SnapshotReason } from '../app/history';
import { idbKept, type Kept } from './kept';
import { listBackups } from './library';
import { flush, getState, subscribe, toast } from './state';

export interface Snapshot {
  /** `${styleId}:${time, 13 digits}` */
  key: string;
  styleId: string;
  time: number;
  reason: SnapshotReason;
  style: Style;
}

/** A version as the History dialog lists it ('kept': one of the library's earlier versions). */
export interface Version {
  key: string;
  time: number;
  reason: SnapshotReason | 'kept';
  style: Style;
}

let store: Kept<Snapshot> = idbKept<Snapshot>('lumora-producer-history');

/** Tests: keep versions somewhere else. */
export function setHistoryStore(s: Kept<Snapshot>) {
  store = s;
}

const keyOf = (styleId: string, time: number) => `${styleId}:${String(time).padStart(13, '0')}`;

async function snapshotsOf(styleId: string): Promise<Snapshot[]> {
  return (await store.list(`${styleId}:`)).sort((a, b) => a.time - b.time);
}

const listeners = new Set<() => void>();
export function onHistoryChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Keep a version of `style`. Nothing is kept when it is the same as the
 * latest version (returns null).
 */
export async function keepVersion(style: Style, reason: SnapshotReason, time = Date.now()): Promise<Snapshot | null> {
  const list = await snapshotsOf(style.id);
  const last = list[list.length - 1];
  if (last && sameContent(last.style, style)) return null;
  const t = last && time <= last.time ? last.time + 1 : time;
  const snap: Snapshot = { key: keyOf(style.id, t), styleId: style.id, time: t, reason, style: structuredClone(style) };
  await store.put(snap);
  await store.delete(overCap([...list, snap]));
  for (const l of listeners) l();
  return snap;
}

/** Every version of a style, newest first, without repeats of the same content in a row. */
export async function listVersions(styleId: string): Promise<Version[]> {
  const [snaps, backups] = await Promise.all([snapshotsOf(styleId), listBackups(styleId).catch(() => [])]);
  const all: Version[] = [
    ...snaps.map((s) => ({ key: s.key, time: s.time, reason: s.reason, style: repairStyle(s.style) })),
    ...backups.map((b) => ({ key: `backup:${b.key}`, time: b.time, reason: 'kept' as const, style: b.style })),
  ].filter((v): v is Version => v.style !== null);
  all.sort((a, b) => b.time - a.time);
  const out: Version[] = [];
  for (const v of all) {
    const prev = out[out.length - 1];
    if (prev && sameContent(prev.style, v.style)) {
      // The same content twice: keep the older (when it first looked like this), with the better reason.
      out[out.length - 1] = { ...v, reason: prev.reason === 'kept' ? v.reason : prev.reason };
      continue;
    }
    out.push(v);
  }
  return out;
}

// ---- Keeping versions of the open style as it is worked on ------------------------------

let watching = false;
let openId: string | null = null;
let lastStyle: Style | null = null;
let lastKept = 0;
let firstEdit: number | null = null;

/** Start keeping versions of the open style (once, when the app starts). */
export function startHistory(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  subscribe(() => {
    const s = getState().style;
    if ((s?.id ?? null) !== openId) {
      // Another style (or the library): the one closed is kept if it changed.
      if (lastStyle && firstEdit !== null) void keepVersion(lastStyle, 'closed').catch(() => {});
      openId = s?.id ?? null;
      lastStyle = s;
      firstEdit = null;
      lastKept = Date.now();
      if (s) void keepVersion(s, 'opened').catch(() => {});
      return;
    }
    if (s && s !== lastStyle) {
      if (firstEdit === null && lastStyle && s.updated !== lastStyle.updated) firstEdit = Date.now();
      lastStyle = s;
    }
  });
  setInterval(() => void tick(), Math.min(20_000, AUTO_EVERY_MS / 6));
  window.addEventListener('pagehide', () => {
    if (lastStyle && firstEdit !== null) void keepVersion(lastStyle, 'closed').catch(() => {});
  });
}

async function tick(now = Date.now()) {
  if (!lastStyle || !autoDue(now, lastKept, firstEdit)) return;
  const s = lastStyle;
  firstEdit = null;
  lastKept = now;
  await keepVersion(s, 'auto').catch(() => {});
}

/** Save now and keep this version in History (Ctrl+S, and after saving a file). */
export async function saveVersion(quiet = false): Promise<void> {
  const s = getState().style;
  if (!s) return;
  await flush();
  try {
    await keepVersion(s, 'saved');
    firstEdit = null;
    lastKept = Date.now();
    if (!quiet) toast('Saved. This version is in History.');
  } catch {
    if (!quiet) toast('Saved on this device. History could not keep this version.');
  }
}
