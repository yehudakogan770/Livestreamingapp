// The beat library on the account: signing in (optional, the same Lumora
// account as every app) and keeping this device's library and the account's
// the same, both ways (supabase/update-13-producer.sql). Without signing in
// everything stays on this device, as before. Any account that is not
// blocked may sync its own beats (no approval needed, like Planner
// teammates); the server checks it too.
//
// It syncs when someone signs in, when Producer starts signed in, when the
// page comes back into view or the internet comes back, every two minutes
// while it is in view, and a few seconds after each save. What to do is
// worked out in sync.ts; nothing made is ever lost (when two devices changed
// the same beat, both versions are kept).

import { useEffect, useSyncExternalStore } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AUTH_KEY, AUTH_URL, authOn } from '../../../app/src/auth/config';
import { accessFrom, isOffline, type Profile } from '../../../app/src/auth/access';
import { DEFAULT_RULES, rulesFrom, type SignInRules } from '../../../app/src/auth/rules';
import { aalOf, enterCode } from '../../../app/src/auth/mfa';
import { MIN_PASSWORD, weakPassword } from '../../../app/src/auth/password';
import { newId, type Style } from '../model';
import { repairStyle } from '../formats/project';
import { deleteSyncedStyle, deletedStyles, forgetDeleted, listStyles, loadStyle, onLocalChange, saveSyncedStyle } from './library';
import { flush, getState, replaceOpen } from './state';
import { baseAfter, planSync, type RemoteItem, type SyncAction } from './sync';
import { adoptStylePatches, withPatches } from './stylePatches';

export type CloudStatus = 'off' | 'signing-in' | 'syncing' | 'synced' | 'offline' | 'error';

export interface CloudState {
  status: CloudStatus;
  /** The signed-in account. */
  email?: string;
  /** When the last sync finished (ms since 1970). */
  lastSync?: number;
  /** What went wrong, in plain words (offline and error). */
  message?: string;
  /** Signed in with the password; still needed: the two-step code, or setting two-step sign-in up. */
  need?: 'code' | 'setup';
}

const TABLE = 'producer_styles';
/** Rows read in one go. */
const PAGE = 500;
/** A beat larger than this is not sent (the server's limit). */
const MAX_BYTES = 8_000_000;
const AFTER_SAVE_MS = 4000;
const EVERY_MS = 120_000;
export const OFFLINE_MESSAGE = 'Offline — saved on this device';

let client: SupabaseClient | null = null;
/** The account server (its own sign-in, separate from the other web apps on this site). */
export function db(): SupabaseClient {
  client ??= createClient(AUTH_URL, AUTH_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'lumora.producer' } });
  return client;
}

// ---- The state, observable ---------------------------------------------------

let state: CloudState = { status: 'off' };
const listeners = new Set<() => void>();
const libraryListeners = new Set<() => void>();

function set(next: CloudState) {
  state = next;
  for (const l of listeners) l();
}

export function cloudState(): CloudState {
  return state;
}

export function subscribeCloud(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The sync state, for the screen (starts the sync the first time it is used). */
export function useCloud(): CloudState {
  useEffect(() => startCloud(), []);
  return useSyncExternalStore(subscribeCloud, cloudState, cloudState);
}

/** Called after a sync changed the library on this device (to show the new list). */
export function onLibraryChanged(f: () => void): () => void {
  libraryListeners.add(f);
  return () => libraryListeners.delete(f);
}

// ---- What is remembered between visits (per account) ---------------------------

interface Meta {
  /** The `updated` both sides had at the last sync (id → time). */
  base: Record<string, number>;
  lastSync?: number;
}

const metaKey = (userId: string) => `lumora.producer.sync.${userId}`;

export function loadMeta(userId: string): Meta {
  try {
    const raw = JSON.parse(localStorage.getItem(metaKey(userId)) ?? 'null') as Partial<Meta> | null;
    const base: Record<string, number> = {};
    if (raw?.base && typeof raw.base === 'object') for (const [k, v] of Object.entries(raw.base)) if (typeof v === 'number') base[k] = v;
    return { base, lastSync: typeof raw?.lastSync === 'number' ? raw.lastSync : undefined };
  } catch {
    return { base: {} };
  }
}

function saveMeta(userId: string, m: Meta) {
  try {
    localStorage.setItem(metaKey(userId), JSON.stringify(m));
  } catch {
    // Not remembered: the next sync compares everything again (and keeps both where unsure).
  }
}

// ---- Signing in ------------------------------------------------------------------

/** The signed-in account (null: signed out). */
let user: { id: string; email: string } | null = null;
/** Checked with the server: syncing may start. */
let ready = false;

const say = (e: unknown): string => {
  if (isOffline(e)) return 'Cannot reach the Lumora account server. Check the connection.';
  const m = e instanceof Error ? e.message : e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
  return m || 'Something went wrong.';
};

/** The Lumora team's rules for this account (the usual ones before update 9). */
async function rules(): Promise<SignInRules> {
  const r = await db().rpc('sign_in_rules');
  if (r.error) {
    if (isOffline(r.error)) throw r.error;
    return DEFAULT_RULES;
  }
  return rulesFrom(r.data);
}

/** Who is signed in, checked with the server; then a sync. */
async function check(): Promise<void> {
  try {
    const { data } = await db().auth.getSession();
    const session = data.session;
    if (!session) {
      user = null;
      ready = false;
      set({ status: 'off' });
      return;
    }
    user = { id: session.user.id, email: session.user.email ?? '' };
    const base = { email: user.email, lastSync: loadMeta(user.id).lastSync };
    const u = await db().auth.getUser();
    if (u.error) {
      if (isOffline(u.error)) {
        ready = false;
        set({ ...base, status: 'offline', message: OFFLINE_MESSAGE });
        return;
      }
      // The account was deleted, or the session ended elsewhere: signed out (the beats stay here).
      await db()
        .auth.signOut({ scope: 'local' })
        .catch(() => {});
      user = null;
      ready = false;
      set({ status: 'off' });
      return;
    }
    const [{ data: p, error }, r] = await Promise.all([db().from('profiles').select('*').eq('id', session.user.id).single<Profile>(), rules()]);
    if (error) throw error;
    const access = accessFrom(p);
    if (access.state === 'blocked') {
      ready = false;
      set({ ...base, status: 'error', message: 'This account has been turned off. Ask the Lumora team if you think that is a mistake.' });
      return;
    }
    const twoStep = (u.data.user.factors ?? []).some((f) => f.status === 'verified');
    if (twoStep && aalOf(session.access_token) !== 'aal2') {
      ready = false;
      set({ ...base, status: 'signing-in', need: 'code' });
      return;
    }
    if (r.twoStepRequired && !twoStep) {
      ready = false;
      set({ ...base, status: 'signing-in', need: 'setup' });
      return;
    }
    ready = true;
    await syncNow();
  } catch (e) {
    ready = false;
    set({ ...state, status: isOffline(e) ? 'offline' : 'error', message: isOffline(e) ? OFFLINE_MESSAGE : say(e), need: undefined });
  }
}

export async function signIn(email: string, password: string): Promise<void> {
  const before = state;
  set({ status: 'signing-in' });
  const { error } = await db().auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    set(before.status === 'signing-in' ? { status: 'off' } : before);
    if (/invalid login credentials/i.test(error.message)) throw new Error('That email and password do not match.');
    if (/email not confirmed/i.test(error.message)) throw new Error('Please confirm your email first (check your inbox), then sign in.');
    throw new Error(say(error));
  }
  await check();
}

/**
 * Make an account here. It syncs its own beats straight away (no approval
 * needed for that). Returns false if the email must be confirmed first.
 */
export async function signUp(email: string, password: string, name: string): Promise<boolean> {
  const weak = weakPassword(password);
  if (weak) throw new Error(weak);
  const { data, error } = await db().auth.signUp({
    email: email.trim(),
    password,
    // Not asking to use Lumora or Studio (like a Planner teammate), so it does not wait for approval.
    options: { data: { name: name.trim().slice(0, 80), planner: true, producer: true }, emailRedirectTo: location.href.split('#')[0] },
  });
  if (error) {
    if (/already registered|already been registered/i.test(error.message)) throw new Error('There is already an account with that email. Sign in instead.');
    if (/sign-ups are closed|database error saving new user/i.test(error.message))
      throw new Error('New sign-ups are closed. Ask the Lumora team to invite this email first.');
    if (/password/i.test(error.message)) throw new Error(`The password needs at least ${MIN_PASSWORD} characters, with letters and numbers.`);
    throw new Error(say(error));
  }
  if (!data.session) return false;
  await check();
  return true;
}

/** The 6-digit code from the authenticator app (two-step sign-in). */
export async function verifyCode(code: string): Promise<void> {
  await enterCode(db(), code);
  await check();
}

/** Two-step sign-in was just set up (when the Lumora team requires it). */
export async function twoStepDone(): Promise<void> {
  await check();
}

/** Sign out. The beats stay on this device. */
export async function signOut(): Promise<void> {
  ready = false;
  user = null;
  clearTimeout(timer);
  set({ status: 'off' });
  await db()
    .auth.signOut({ scope: 'local' })
    .catch(() => {});
}

// ---- Syncing ------------------------------------------------------------------------

let running: Promise<void> | null = null;
let again = false;

/** Sync now (a sync already running is followed by another one; offline before: checks the sign-in again first). */
export function syncNow(): Promise<void> {
  if (!user) return Promise.resolve();
  if (!ready) return state.need ? Promise.resolve() : check();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      // Something changed while syncing: once more (a few times at most; the next save or visit does the rest).
      for (let round = 0; round < 3; round++) {
        again = false;
        await syncOnce();
        if (!again || !ready) break;
      }
    } finally {
      running = null;
    }
  })();
  return running;
}

interface Row extends RemoteItem {
  data?: unknown;
}

const asRow = (r: Record<string, unknown>): Row => ({
  id: String(r.id),
  name: typeof r.name === 'string' ? r.name : '',
  updated: Number(r.updated) || 0,
  deleted: r.deleted === true,
  data: r.data,
});

async function syncOnce(): Promise<void> {
  const me = user;
  if (!me) return;
  set({ status: 'syncing', email: me.email, lastSync: state.lastSync ?? loadMeta(me.id).lastSync });
  const meta = loadMeta(me.id);
  const problems: string[] = [];
  let libraryChanged = false;
  try {
    // What is on screen is saved first, so it is part of the sync.
    await flush();
    const remote: Row[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db()
        .from(TABLE)
        .select('id,name,updated,deleted')
        .eq('user_id', me.id)
        .order('id')
        .range(from, from + PAGE - 1);
      if (error) throw error;
      const rows = (data ?? []) as Record<string, unknown>[];
      remote.push(...rows.map(asRow));
      if (rows.length < PAGE) break;
    }
    const local = await listStyles();
    const actions = planSync({
      local,
      remote,
      deleted: deletedStyles(),
      base: meta.base,
      newId: () => newId('s'),
      open: getState().style?.id ?? null,
    });
    const localOf = new Map(local.map((l) => [l.id, l.updated]));
    const full = await fetchFull(
      me.id,
      actions.filter((a) => a.kind === 'download' || (a.kind === 'keep-both' && a.keep === 'local')).map((a) => a.id),
    );
    for (const a of actions) {
      if (user !== me) return;
      try {
        const r = await run(me.id, a, full.get(a.id), localOf.get(a.id));
        if (r.changed) libraryChanged = true;
        if (!r.done) {
          again = true;
          continue;
        }
        const b = baseAfter(a);
        if (b === undefined) delete meta.base[a.id];
        else meta.base[a.id] = b;
        if (a.kind === 'keep-both' && r.copy) meta.base[a.copyId] = r.copy;
        if (a.kind === 'delete-remote' || a.kind === 'forget' || a.kind === 'download' || a.kind === 'upload') forgetDeleted([a.id]);
      } catch (e) {
        if (isOffline(e)) throw e;
        problems.push(say(e));
      }
    }
    meta.lastSync = Date.now();
    saveMeta(me.id, meta);
    if (user !== me) return;
    set(
      problems.length
        ? { status: 'error', email: me.email, lastSync: meta.lastSync, message: problems[0] }
        : { status: 'synced', email: me.email, lastSync: meta.lastSync },
    );
  } catch (e) {
    saveMeta(me.id, meta);
    if (user !== me) return;
    again = false;
    set({ status: isOffline(e) ? 'offline' : 'error', email: me.email, lastSync: meta.lastSync, message: isOffline(e) ? OFFLINE_MESSAGE : say(e) });
  } finally {
    if (libraryChanged) for (const f of libraryListeners) f();
  }
}

/** The whole style of these rows. */
async function fetchFull(userId: string, ids: string[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (let i = 0; i < ids.length; i += 20) {
    const { data, error } = await db()
      .from(TABLE)
      .select('id,name,updated,deleted,data')
      .eq('user_id', userId)
      .in('id', ids.slice(i, i + 20));
    if (error) throw error;
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      const row = asRow(r);
      out.set(row.id, row);
    }
  }
  return out;
}

/** A row's style, as this device keeps it (null: not a style). */
function styleOf(row: Row | undefined): Style | null {
  // Sounds made in the Sound Designer that the style uses come with it.
  if (row && !row.deleted) void adoptStylePatches(row.data);
  const s = row && !row.deleted ? repairStyle(row.data) : null;
  return s && row ? { ...s, id: row.id, updated: row.updated } : null;
}

function rowOf(s: Style) {
  const full = withPatches(s);
  const data = JSON.stringify(full);
  if (data.length > MAX_BYTES) throw new Error(`“${s.name}” is too big to sync (over 8 MB). It stays on this device.`);
  return { id: s.id, name: s.name.slice(0, 200), data: full, updated: s.updated, deleted: false };
}

/** Send a style: a new row, or in place of the row as it was (false: it changed meanwhile). */
async function send(userId: string, s: Style, remote?: { updated: number; deleted: boolean }): Promise<boolean> {
  const row = rowOf(s);
  if (!remote) {
    const { error } = await db().from(TABLE).insert(row);
    if (error) {
      if (error.code === '23505') return false;
      throw error;
    }
    return true;
  }
  const { id: _id, ...change } = row;
  const { data, error } = await db()
    .from(TABLE)
    .update(change)
    .eq('user_id', userId)
    .eq('id', s.id)
    .eq('updated', remote.updated)
    .eq('deleted', remote.deleted)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Take the account's version (and show it, if it is the style on screen and nothing changed there). */
async function take(s: Style, localUpdated: number | undefined): Promise<boolean> {
  if (getState().style?.id === s.id && !replaceOpen(s, localUpdated ?? -1)) return false;
  await saveSyncedStyle(s);
  return true;
}

interface Ran {
  /** It went through (else: tried again in the next round). */
  done: boolean;
  /** The library on this device changed. */
  changed?: boolean;
  /** keep-both: the copy's time. */
  copy?: number;
}

async function run(userId: string, a: SyncAction, row: Row | undefined, localUpdated: number | undefined): Promise<Ran> {
  switch (a.kind) {
    case 'agree':
    case 'forget':
      return { done: true };
    case 'upload': {
      const s = await loadStyle(a.id);
      if (!s || s.updated !== a.updated) return { done: false };
      return { done: await send(userId, s, a.remote) };
    }
    case 'download': {
      const s = styleOf(row);
      if (!s || s.updated !== a.updated) return { done: false };
      if (!(await take(s, localUpdated))) return { done: false };
      return { done: true, changed: true };
    }
    case 'delete-local':
      await deleteSyncedStyle(a.id);
      return { done: true, changed: true };
    case 'delete-remote': {
      const { data, error } = await db()
        .from(TABLE)
        .update({ deleted: true })
        .eq('user_id', userId)
        .eq('id', a.id)
        .eq('updated', a.remote.updated)
        .eq('deleted', false)
        .select('id');
      if (error) throw error;
      return { done: (data ?? []).length > 0 };
    }
    case 'keep-both': {
      const mine = await loadStyle(a.id);
      if (!mine || mine.updated !== a.local) return { done: false };
      if (a.keep === 'local') {
        // The account's (older) version becomes the copy; this device's keeps the id.
        const theirs = styleOf(row);
        if (!theirs || theirs.updated !== a.remote.updated) return { done: false };
        const copy: Style = { ...theirs, id: a.copyId, name: a.copyName };
        await saveSyncedStyle(copy);
        await send(userId, copy);
        return { done: await send(userId, mine, a.remote), changed: true, copy: copy.updated };
      }
      // This device's (older) version becomes the copy; the account's keeps the id.
      const full = await fetchFull(userId, [a.id]);
      const theirs = styleOf(full.get(a.id));
      if (!theirs || theirs.updated !== a.remote.updated) return { done: false };
      const copy: Style = { ...mine, id: a.copyId, name: a.copyName };
      await saveSyncedStyle(copy);
      await send(userId, copy);
      if (!(await take(theirs, a.local))) return { done: false, changed: true };
      return { done: true, changed: true, copy: copy.updated };
    }
  }
}

// ---- When to sync -----------------------------------------------------------------

let timer: ReturnType<typeof setTimeout> | undefined;

/** Sync in `ms` (signed in), or check the sign-in again (offline before). */
function later(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (ready) void syncNow();
    else if (user && state.status === 'offline') void check();
  }, ms);
}

let started = false;

/** Start: check the sign-in kept on this device, and sync at the right moments. Safe to call again. */
export function startCloud(): void {
  if (started || !authOn()) return;
  started = true;
  onLocalChange(() => later(AFTER_SAVE_MS));
  if (typeof window !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') later(300);
    });
    window.addEventListener('online', () => later(300));
    setInterval(() => {
      if (document.visibilityState === 'visible') later(0);
    }, EVERY_MS);
  }
  db().auth.onAuthStateChange((event) => {
    // Outside the callback: Supabase calls made inside it wait on each other.
    if (event === 'SIGNED_OUT')
      setTimeout(() => {
        user = null;
        ready = false;
        set({ status: 'off' });
      }, 0);
  });
  void check();
}
