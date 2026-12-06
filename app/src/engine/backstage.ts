// Backstage: a chat between the crew and each guest waiting to go on. The
// guest opens their backstage page (on the audience page's internet link):
// their camera goes to Lumora as with the plain guest link, and beside it a
// chat with the crew and whether they are waiting, next or live.

import { useSyncExternalStore } from 'react';
import type { BackstageChat, RemoteStatus } from './client';
import type { Guest } from './types/Guest';

/** The guest's backstage page under the internet link. */
export const backstageUrl = (base: string, g: Guest, name: string) =>
  `${base.replace(/\/+$/, '')}/backstage?room=${g.room}&label=${name.replace(/[^A-Za-z0-9]/g, '').slice(0, 30)}`;

/** The internet link's address, once it is connected. */
export const internetBase = (s: RemoteStatus | null) => (s?.internet.on && s.internet.phase === 'on' && s.internet.url) || null;

export const chatOf = (s: RemoteStatus | null, room: string): BackstageChat['lines'] => s?.backstage?.find((c) => c.room === room)?.lines ?? [];

/** How many of the guest's lines there are (what "seen" counts). */
export const guestLines = (lines: BackstageChat['lines']) => lines.filter((l) => !l.crew).length;

// How many of each guest's lines the crew has seen (the Guest window was open).
const seen = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;

export function markSeen(room: string, count: number) {
  if ((seen.get(room) ?? 0) === count) return;
  seen.set(room, count);
  version++;
  listeners.forEach((l) => l());
}

/** The guest's lines the crew hasn't seen yet. */
export function unread(s: RemoteStatus | null, room: string): number {
  return Math.max(0, guestLines(chatOf(s, room)) - (seen.get(room) ?? 0));
}

/** Re-renders when something is marked seen. */
export function useSeen(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
}
