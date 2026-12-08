// Working out what a two-way sync of the beat library must do (pure: no
// database, no network, so it can be tested on its own). cloud.ts runs it.
//
// Each side is compared with the "base": the `updated` time both sides had
// at the end of the last sync. A side whose time differs from the base was
// changed since (a plain "is different", never "is later", so a device whose
// clock is wrong still syncs the right way). When only one side changed, it
// wins. When both changed, both are kept: the newer stays, the older is
// saved as a copy. A delete on one side and a change on the other: the
// change wins (nothing made is ever lost to a delete).

/** A style on this device. */
export interface LocalItem {
  id: string;
  name: string;
  updated: number;
}

/** A style's row on the account. */
export interface RemoteItem {
  id: string;
  name: string;
  updated: number;
  deleted: boolean;
}

export type SyncAction =
  /** Send this device's version (`remote`: the row it replaces, checked so a change from elsewhere is not overwritten). */
  | { kind: 'upload'; id: string; updated: number; remote?: { updated: number; deleted: boolean } }
  /** Take the account's version. */
  | { kind: 'download'; id: string; updated: number }
  /** Deleted on another device, unchanged here: delete here. */
  | { kind: 'delete-local'; id: string }
  /** Deleted here, unchanged on the account: mark it deleted there. */
  | { kind: 'delete-remote'; id: string; remote: { updated: number; deleted: boolean } }
  /**
   * Changed on both sides: the newer keeps the id, the older is kept as a
   * copy (`copyId`, named `copyName`) on both sides.
   */
  | {
      kind: 'keep-both';
      id: string;
      keep: 'local' | 'remote';
      local: number;
      remote: { updated: number; deleted: boolean };
      copyId: string;
      copyName: string;
    }
  /** Both sides already agree: only remember it. */
  | { kind: 'agree'; id: string; updated: number }
  /** Nothing left to do with this id: forget its delete marker and base. */
  | { kind: 'forget'; id: string };

export interface SyncInput {
  local: LocalItem[];
  remote: RemoteItem[];
  /** Styles deleted on this device since (id → when). */
  deleted: Record<string, number>;
  /** The `updated` both sides had at the last sync (id → time). */
  base: Record<string, number>;
  /** Makes the id of a copy. */
  newId: () => string;
  /** The style open on screen: not deleted under the person's hands (next time). */
  open?: string | null;
}

export const COPY_SUFFIX = ' (other device)';

/** The name of the copy kept when both devices changed a style. */
export function copyName(name: string): string {
  const base = name.trim() || 'Untitled';
  return base.slice(0, 200 - COPY_SUFFIX.length) + COPY_SUFFIX;
}

/** Everything the sync must do, one action per style id (sorted by id). */
export function planSync(input: SyncInput): SyncAction[] {
  const local = new Map(input.local.map((l) => [l.id, l]));
  const remote = new Map(input.remote.map((r) => [r.id, r]));
  const ids = new Set([...local.keys(), ...remote.keys(), ...Object.keys(input.deleted), ...Object.keys(input.base)]);
  const out: SyncAction[] = [];
  for (const id of [...ids].sort()) {
    const a = decide(id, local.get(id), remote.get(id), id in input.deleted, has(input.base, id) ? input.base[id] : undefined, input);
    if (a) out.push(a);
  }
  return out;
}

const has = (o: Record<string, number>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function decide(
  id: string,
  l: LocalItem | undefined,
  r: RemoteItem | undefined,
  deletedHere: boolean,
  base: number | undefined,
  input: SyncInput,
): SyncAction | null {
  const rr = r ? { updated: r.updated, deleted: r.deleted } : undefined;
  if (l) {
    const localChanged = l.updated !== base;
    if (!r) return { kind: 'upload', id, updated: l.updated };
    if (r.deleted) {
      // Deleted elsewhere: a change here since wins; otherwise it goes here too.
      if (localChanged) return { kind: 'upload', id, updated: l.updated, remote: rr };
      if (input.open === id) return null;
      return { kind: 'delete-local', id };
    }
    if (l.updated === r.updated) return base === l.updated ? null : { kind: 'agree', id, updated: l.updated };
    const remoteChanged = r.updated !== base;
    if (localChanged && !remoteChanged) return { kind: 'upload', id, updated: l.updated, remote: rr };
    if (!localChanged && remoteChanged) return { kind: 'download', id, updated: r.updated };
    // Both changed since the last sync (or never synced and different): keep both.
    // (The style open on screen always keeps its id: the account's version becomes the copy.)
    const keep = input.open === id || l.updated >= r.updated ? 'local' : 'remote';
    const older = keep === 'local' ? r.name : l.name;
    return { kind: 'keep-both', id, keep, local: l.updated, remote: rr!, copyId: input.newId(), copyName: copyName(older) };
  }
  if (!r) return deletedHere || base !== undefined ? { kind: 'forget', id } : null;
  if (r.deleted) return deletedHere || base !== undefined ? { kind: 'forget', id } : null;
  if (deletedHere) {
    // Deleted here: a change on the account since wins; otherwise delete it there.
    if (r.updated !== base) return { kind: 'download', id, updated: r.updated };
    return { kind: 'delete-remote', id, remote: rr! };
  }
  // On the account only (new from another device, or this device's copy is gone).
  return { kind: 'download', id, updated: r.updated };
}

/** The base after an action went through (undefined: forget it). */
export function baseAfter(a: SyncAction): number | undefined {
  switch (a.kind) {
    case 'upload':
    case 'download':
    case 'agree':
      return a.updated;
    case 'keep-both':
      return a.keep === 'local' ? a.local : a.remote.updated;
    default:
      return undefined;
  }
}
