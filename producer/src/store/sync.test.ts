import { describe, expect, it } from 'vitest';
import { baseAfter, copyName, planSync, type LocalItem, type RemoteItem, type SyncInput } from './sync';

const L = (id: string, updated: number, name = id): LocalItem => ({ id, name, updated });
const R = (id: string, updated: number, deleted = false, name = id): RemoteItem => ({ id, name, updated, deleted });

function plan(p: Partial<SyncInput>) {
  let n = 0;
  return planSync({ local: [], remote: [], deleted: {}, base: {}, newId: () => `copy${++n}`, ...p });
}

describe('two-way sync plan', () => {
  it('does nothing when both sides are empty, or already the same', () => {
    expect(plan({})).toEqual([]);
    expect(plan({ local: [L('a', 5)], remote: [R('a', 5)], base: { a: 5 } })).toEqual([]);
  });

  it('sends a style made on this device', () => {
    expect(plan({ local: [L('a', 5)] })).toEqual([{ kind: 'upload', id: 'a', updated: 5 }]);
  });

  it('takes a style made on another device', () => {
    expect(plan({ remote: [R('a', 5)] })).toEqual([{ kind: 'download', id: 'a', updated: 5 }]);
  });

  it('only remembers a style both sides already have the same (first sync of a second device)', () => {
    expect(plan({ local: [L('a', 5)], remote: [R('a', 5)] })).toEqual([{ kind: 'agree', id: 'a', updated: 5 }]);
  });

  it('sends a change made here, takes a change made there', () => {
    expect(plan({ local: [L('a', 9)], remote: [R('a', 5)], base: { a: 5 } })).toEqual([
      { kind: 'upload', id: 'a', updated: 9, remote: { updated: 5, deleted: false } },
    ]);
    expect(plan({ local: [L('a', 5)], remote: [R('a', 9)], base: { a: 5 } })).toEqual([{ kind: 'download', id: 'a', updated: 9 }]);
  });

  it('goes by "changed since the last sync", not by the clock (a device whose clock is behind)', () => {
    // The other device's clock is an hour behind: its newer change has an earlier time. It still wins.
    expect(plan({ local: [L('a', 10_000_000)], remote: [R('a', 6_400_000)], base: { a: 10_000_000 } })).toEqual([
      { kind: 'download', id: 'a', updated: 6_400_000 },
    ]);
    // This device's clock is behind: its change is still sent.
    expect(plan({ local: [L('a', 100)], remote: [R('a', 500)], base: { a: 500 } })).toEqual([
      { kind: 'upload', id: 'a', updated: 100, remote: { updated: 500, deleted: false } },
    ]);
  });

  it('keeps both when both changed: the newer keeps the id, the older becomes a copy', () => {
    expect(plan({ local: [L('a', 20, 'Mine')], remote: [R('a', 15, false, 'Theirs')], base: { a: 10 } })).toEqual([
      { kind: 'keep-both', id: 'a', keep: 'local', local: 20, remote: { updated: 15, deleted: false }, copyId: 'copy1', copyName: 'Theirs (other device)' },
    ]);
    expect(plan({ local: [L('a', 15, 'Mine')], remote: [R('a', 20, false, 'Theirs')], base: { a: 10 } })).toEqual([
      { kind: 'keep-both', id: 'a', keep: 'remote', local: 15, remote: { updated: 20, deleted: false }, copyId: 'copy1', copyName: 'Mine (other device)' },
    ]);
  });

  it('keeps both when the same id differs and was never synced', () => {
    const [a] = plan({ local: [L('a', 3)], remote: [R('a', 4)] });
    expect(a).toMatchObject({ kind: 'keep-both', keep: 'remote' });
  });

  it('the style open on screen keeps its id when both changed (the account’s version becomes the copy)', () => {
    const [a] = plan({ local: [L('a', 15)], remote: [R('a', 20)], base: { a: 10 }, open: 'a' });
    expect(a).toMatchObject({ kind: 'keep-both', keep: 'local' });
  });

  it('deletes on the account a style deleted here', () => {
    expect(plan({ remote: [R('a', 5)], base: { a: 5 }, deleted: { a: 99 } })).toEqual([
      { kind: 'delete-remote', id: 'a', remote: { updated: 5, deleted: false } },
    ]);
  });

  it('deletes here a style deleted on another device', () => {
    expect(plan({ local: [L('a', 5)], remote: [R('a', 5, true)], base: { a: 5 } })).toEqual([{ kind: 'delete-local', id: 'a' }]);
  });

  it('a change wins over a delete, either way round', () => {
    // Deleted here, changed on another device: it comes back.
    expect(plan({ remote: [R('a', 8)], base: { a: 5 }, deleted: { a: 99 } })).toEqual([{ kind: 'download', id: 'a', updated: 8 }]);
    // Changed here, deleted on another device: it is sent again.
    expect(plan({ local: [L('a', 8)], remote: [R('a', 5, true)], base: { a: 5 } })).toEqual([
      { kind: 'upload', id: 'a', updated: 8, remote: { updated: 5, deleted: true } },
    ]);
    // Changed on a device that then deleted it, unchanged here: it goes.
    expect(plan({ local: [L('a', 5)], remote: [R('a', 7, true)], base: { a: 5 } })).toEqual([{ kind: 'delete-local', id: 'a' }]);
  });

  it('a style never synced from here that the account marks deleted is sent (nothing lost)', () => {
    expect(plan({ local: [L('a', 5)], remote: [R('a', 5, true)] })).toEqual([{ kind: 'upload', id: 'a', updated: 5, remote: { updated: 5, deleted: true } }]);
  });

  it('does not delete the style open on screen (it waits for the next sync)', () => {
    expect(plan({ local: [L('a', 5)], remote: [R('a', 5, true)], base: { a: 5 }, open: 'a' })).toEqual([]);
  });

  it('forgets deletes the account already has, or never had', () => {
    expect(plan({ remote: [R('a', 5, true)], base: { a: 5 }, deleted: { a: 9 } })).toEqual([{ kind: 'forget', id: 'a' }]);
    expect(plan({ deleted: { a: 9 } })).toEqual([{ kind: 'forget', id: 'a' }]);
    expect(plan({ base: { a: 9 } })).toEqual([{ kind: 'forget', id: 'a' }]);
    // A deleted row this device never had: nothing to do.
    expect(plan({ remote: [R('a', 5, true)] })).toEqual([]);
  });

  it('sends again a style whose row is gone from the account (never lost)', () => {
    expect(plan({ local: [L('a', 5)], base: { a: 5 } })).toEqual([{ kind: 'upload', id: 'a', updated: 5 }]);
  });

  it('takes again a style the account has but this device lost (no delete made here)', () => {
    expect(plan({ remote: [R('a', 5)], base: { a: 5 } })).toEqual([{ kind: 'download', id: 'a', updated: 5 }]);
  });

  it('handles many styles at once, one action each, in id order', () => {
    const actions = plan({
      local: [L('new-here', 1), L('same', 2), L('changed-here', 9), L('gone-there', 3), L('both', 30)],
      remote: [R('new-there', 1), R('same', 2), R('changed-here', 4), R('gone-there', 3, true), R('both', 25), R('deleted-here', 6)],
      base: { same: 2, 'changed-here': 4, 'gone-there': 3, both: 20, 'deleted-here': 6 },
      deleted: { 'deleted-here': 1 },
    });
    expect(actions.map((a) => [a.id, a.kind])).toEqual([
      ['both', 'keep-both'],
      ['changed-here', 'upload'],
      ['deleted-here', 'delete-remote'],
      ['gone-there', 'delete-local'],
      ['new-here', 'upload'],
      ['new-there', 'download'],
    ]);
  });

  it('names copies, within the 200-character limit', () => {
    expect(copyName('Club night')).toBe('Club night (other device)');
    expect(copyName('  ')).toBe('Untitled (other device)');
    const long = copyName('x'.repeat(300));
    expect(long.length).toBe(200);
    expect(long.endsWith(' (other device)')).toBe(true);
  });

  it('works out the base after each action', () => {
    expect(baseAfter({ kind: 'upload', id: 'a', updated: 7 })).toBe(7);
    expect(baseAfter({ kind: 'download', id: 'a', updated: 8 })).toBe(8);
    expect(baseAfter({ kind: 'agree', id: 'a', updated: 9 })).toBe(9);
    expect(baseAfter({ kind: 'keep-both', id: 'a', keep: 'local', local: 3, remote: { updated: 4, deleted: false }, copyId: 'c', copyName: 'n' })).toBe(3);
    expect(baseAfter({ kind: 'keep-both', id: 'a', keep: 'remote', local: 3, remote: { updated: 4, deleted: false }, copyId: 'c', copyName: 'n' })).toBe(4);
    expect(baseAfter({ kind: 'delete-local', id: 'a' })).toBeUndefined();
    expect(baseAfter({ kind: 'forget', id: 'a' })).toBeUndefined();
  });
});
