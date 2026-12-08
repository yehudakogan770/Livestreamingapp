import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Style } from '../model';

// ---- A small stand-in for the account server ----------------------------------

interface Row {
  id: string;
  user_id: string;
  name: string;
  data: unknown;
  updated: number;
  deleted: boolean;
}

const server = vi.hoisted(() => ({
  rows: [] as Row[],
  session: null as null | { user: { id: string; email: string }; access_token: string },
  factors: [] as { status: string }[],
  blocked: false,
  offline: false,
  password: 'right password 1',
}));

vi.mock('@supabase/supabase-js', () => {
  const offlineError = () => ({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' });
  function query(table: string) {
    const filters: [string, unknown][] = [];
    let ins: string[] | null = null;
    let op: 'select' | 'insert' | 'update' = 'select';
    let payload: Record<string, unknown> = {};
    let single = false;
    let range: [number, number] | null = null;
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (filters.push([k, v]), q),
      in: (_k: string, v: string[]) => ((ins = v), q),
      order: () => q,
      range: (a: number, b: number) => ((range = [a, b]), q),
      single: () => ((single = true), q),
      insert: (p: Record<string, unknown>) => ((op = 'insert'), (payload = p), q),
      update: (p: Record<string, unknown>) => ((op = 'update'), (payload = p), q),
      then: (ok: (r: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, bad),
    };
    function exec() {
      if (server.offline) return { data: null, error: offlineError() };
      const uid = server.session?.user.id;
      if (table === 'profiles')
        return { data: { id: uid, email: server.session?.user.email, name: '', approved: false, blocked: server.blocked, is_admin: false }, error: null };
      const match = (r: Row) => filters.every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v) && (!ins || ins.includes(r.id));
      if (op === 'insert') {
        if (server.rows.some((r) => r.user_id === uid && r.id === payload.id)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        server.rows.push({ ...(structuredClone(payload) as unknown as Row), user_id: uid! });
        return { data: null, error: null };
      }
      if (op === 'update') {
        const hit = server.rows.filter(match);
        for (const r of hit) {
          Object.assign(r, structuredClone(payload));
          if (r.deleted) r.data = {};
        }
        return { data: hit.map((r) => ({ id: r.id })), error: null };
      }
      let rows = server.rows.filter(match).map((r) => structuredClone(r));
      if (range) rows = rows.slice(range[0], range[1] + 1);
      return { data: single ? rows[0] : rows, error: null };
    }
    return q;
  }
  const client = {
    from: query,
    rpc: async () => ({ data: { two_step_required: false }, error: null }),
    auth: {
      getSession: async () => ({ data: { session: server.session }, error: null }),
      getUser: async () =>
        server.offline
          ? { data: { user: null }, error: offlineError() }
          : { data: { user: { ...server.session?.user, factors: server.factors } }, error: null },
      signInWithPassword: async ({ email, password }: { email: string; password: string }) => {
        if (password !== server.password) return { data: {}, error: { message: 'Invalid login credentials' } };
        server.session = { user: { id: 'user-1', email }, access_token: 'x.e30.y' };
        return { data: { session: server.session }, error: null };
      },
      signOut: async () => {
        server.session = null;
        return { error: null };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      mfa: { challengeAndVerify: async () => ({ error: null }) },
    },
  };
  return { createClient: () => client };
});

// ---- This device's library and the open style ---------------------------------

const device = vi.hoisted(() => ({
  styles: new Map<string, Style>(),
  deleted: {} as Record<string, number>,
  open: null as Style | null,
}));

vi.mock('./library', () => ({
  listStyles: async () => [...device.styles.values()].map((s) => ({ id: s.id, name: s.name, tempo: s.tempo, updated: s.updated, sections: 0 })),
  loadStyle: async (id: string) => structuredClone(device.styles.get(id) ?? null),
  saveSyncedStyle: async (s: Style) => {
    device.styles.set(s.id, structuredClone(s));
    delete device.deleted[s.id];
  },
  deleteSyncedStyle: async (id: string) => void device.styles.delete(id),
  deletedStyles: () => ({ ...device.deleted }),
  forgetDeleted: (ids: string[]) => ids.forEach((id) => delete device.deleted[id]),
  onLocalChange: () => () => {},
}));

vi.mock('./state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./state')>()),
  flush: async () => {},
  getState: () => ({ style: device.open }),
  replaceOpen: (s: Style, expected: number) => {
    if (device.open?.id !== s.id || device.open.updated !== expected) return false;
    device.open = s;
    return true;
  },
}));

import { cloudState, loadMeta, onLibraryChanged, signIn, signOut, syncNow } from './cloud';
import { blankStyle } from '../app/files';

const style = (id: string, name: string, updated: number): Style => ({ ...blankStyle(name), id, updated });
const mine = () => server.rows.filter((r) => r.user_id === 'user-1');

describe('syncing the library with the account', () => {
  beforeEach(async () => {
    await signOut();
    server.rows = [];
    server.factors = [];
    server.blocked = false;
    server.offline = false;
    device.styles.clear();
    device.deleted = {};
    device.open = null;
    localStorage.clear();
  });

  it('is off until someone signs in, and a wrong password says so', async () => {
    expect(cloudState().status).toBe('off');
    await expect(signIn('me@x.org', 'wrong')).rejects.toThrow('That email and password do not match.');
    expect(cloudState().status).toBe('off');
  });

  it('signing in sends this device’s beats and takes the account’s', async () => {
    device.styles.set('here', style('here', 'Made here', 100));
    server.rows.push({ id: 'there', user_id: 'user-1', name: 'Made there', data: style('there', 'Made there', 200), updated: 200, deleted: false });
    server.rows.push({ id: 'other', user_id: 'user-2', name: 'Someone else', data: style('other', 'Someone else', 1), updated: 1, deleted: false });
    const changed = vi.fn();
    const off = onLibraryChanged(changed);
    await signIn('me@x.org', server.password);
    off();
    expect(cloudState()).toMatchObject({ status: 'synced', email: 'me@x.org' });
    expect(cloudState().lastSync).toBeGreaterThan(0);
    expect(
      mine()
        .map((r) => r.id)
        .sort(),
    ).toEqual(['here', 'there']);
    expect(device.styles.get('there')?.name).toBe('Made there');
    // Only this account's beats (the Lumora team's view of everyone's is not pulled in).
    expect(device.styles.has('other')).toBe(false);
    expect(changed).toHaveBeenCalled();
    expect(loadMeta('user-1').base).toEqual({ here: 100, there: 200 });
  });

  it('sends changes and deletes made here; takes changes and deletes made elsewhere', async () => {
    device.styles.set('a', style('a', 'A', 1));
    device.styles.set('b', style('b', 'B', 1));
    device.styles.set('c', style('c', 'C', 1));
    await signIn('me@x.org', server.password);
    // Here: A changed, B deleted. Elsewhere: C changed.
    device.styles.set('a', style('a', 'A2', 5));
    device.styles.delete('b');
    device.deleted.b = 9;
    const c = server.rows.find((r) => r.id === 'c')!;
    Object.assign(c, { name: 'C2', data: style('c', 'C2', 7), updated: 7 });
    await syncNow();
    expect(server.rows.find((r) => r.id === 'a')).toMatchObject({ name: 'A2', updated: 5 });
    expect(server.rows.find((r) => r.id === 'b')).toMatchObject({ deleted: true, data: {} });
    expect(device.styles.get('c')?.name).toBe('C2');
    expect(device.deleted).toEqual({});
    // Then C deleted elsewhere: gone here too.
    Object.assign(c, { deleted: true, data: {} });
    await syncNow();
    expect(device.styles.has('c')).toBe(false);
    expect(cloudState().status).toBe('synced');
  });

  it('changed on both devices: keeps both, the older as a copy', async () => {
    device.styles.set('a', style('a', 'Beat', 1));
    await signIn('me@x.org', server.password);
    device.styles.set('a', style('a', 'Beat (phone)', 10));
    Object.assign(server.rows[0]!, { name: 'Beat (computer)', data: style('a', 'Beat (computer)', 20), updated: 20 });
    await syncNow();
    const names = [...device.styles.values()].map((s) => s.name).sort();
    expect(names).toEqual(['Beat (computer)', 'Beat (phone) (other device)']);
    expect(
      mine()
        .map((r) => r.name)
        .sort(),
    ).toEqual(names);
    // And the next sync has nothing left to do.
    const before = JSON.stringify(server.rows);
    await syncNow();
    expect(JSON.stringify(server.rows)).toBe(before);
  });

  it('shows a newer version of the open style straight away', async () => {
    device.styles.set('a', style('a', 'Open', 1));
    await signIn('me@x.org', server.password);
    device.open = style('a', 'Open', 1);
    Object.assign(server.rows[0]!, { name: 'Open (new)', data: style('a', 'Open (new)', 3), updated: 3 });
    await syncNow();
    expect(device.open?.name).toBe('Open (new)');
  });

  it('offline: says the beats are saved on this device, and loses nothing', async () => {
    device.styles.set('a', style('a', 'A', 1));
    await signIn('me@x.org', server.password);
    server.offline = true;
    device.styles.set('a', style('a', 'A2', 2));
    await syncNow();
    expect(cloudState()).toMatchObject({ status: 'offline', message: 'Offline — saved on this device' });
    expect(device.styles.get('a')?.name).toBe('A2');
    server.offline = false;
    await syncNow();
    expect(server.rows[0]).toMatchObject({ name: 'A2', updated: 2 });
  });

  it('asks for the two-step code before syncing', async () => {
    server.factors = [{ status: 'verified' }];
    device.styles.set('a', style('a', 'A', 1));
    await signIn('me@x.org', server.password);
    expect(cloudState()).toMatchObject({ status: 'signing-in', need: 'code' });
    expect(server.rows).toEqual([]);
  });

  it('a blocked account does not sync', async () => {
    server.blocked = true;
    device.styles.set('a', style('a', 'A', 1));
    await signIn('me@x.org', server.password);
    expect(cloudState().status).toBe('error');
    expect(server.rows).toEqual([]);
  });

  it('signing out keeps the beats on this device', async () => {
    device.styles.set('a', style('a', 'A', 1));
    await signIn('me@x.org', server.password);
    await signOut();
    expect(cloudState().status).toBe('off');
    expect(device.styles.has('a')).toBe(true);
  });
});
