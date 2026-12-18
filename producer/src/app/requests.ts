// Asking a screen to do something it owns (open its Mixer tab, its Humanize
// dialog, its export menu) from elsewhere: the command search, a shortcut.
// A request waits until the screen takes it, so a command can switch to the
// screen first and the screen does it as soon as it shows.

import { useEffect, useRef } from 'react';

const pending = new Set<string>();
const listeners = new Map<string, Set<() => void>>();

/** Ask for `what` ("make:mix", "topbar:export"…): done now if its screen shows, else when it next does. */
export function request(what: string): void {
  pending.add(what);
  for (const l of listeners.get(what) ?? []) l();
}

/** True once after request(what). */
export function takeRequest(what: string): boolean {
  return pending.delete(what);
}

export function onRequest(what: string, l: () => void): () => void {
  let set = listeners.get(what);
  if (!set) listeners.set(what, (set = new Set()));
  set.add(l);
  return () => set.delete(l);
}

/** Forget every waiting request (a new style opened). */
export function clearRequests(): void {
  pending.clear();
}

/** While mounted, `fn` runs for each request of `what` (one waiting from before runs at once). */
export function useRequest(what: string, fn: () => void): void {
  const f = useRef(fn);
  f.current = fn;
  useEffect(() => {
    const take = () => {
      if (takeRequest(what)) f.current();
    };
    take();
    return onRequest(what, take);
  }, [what]);
}
