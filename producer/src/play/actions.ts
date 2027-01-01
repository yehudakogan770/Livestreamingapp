// Things a MIDI control (play/midiLearn.ts) or the keyboard's clock
// (play/follow.ts) can do that a screen owns: Play live's Start and its
// section buttons, the Sound Designer's macros. The screen showing provides
// them while it is mounted (the last one mounted wins); with none, a
// fallback given here runs, or nothing.

type Handler = (value: number) => void;
type Getter = () => number;

const stacks = new Map<string, Handler[]>();
const getters = new Map<Handler, Getter>();
const fallbacks = new Map<string, Handler>();

/** While the returned function isn't called, `id` runs `fn` (and `get` tells its value now, 0–1). */
export function provide(id: string, fn: Handler, get?: Getter): () => void {
  let stack = stacks.get(id);
  if (!stack) stacks.set(id, (stack = []));
  stack.push(fn);
  if (get) getters.set(fn, get);
  return () => {
    getters.delete(fn);
    const s = stacks.get(id);
    if (!s) return;
    const i = s.lastIndexOf(fn);
    if (i >= 0) s.splice(i, 1);
  };
}

/** What `id` does when no screen provides it. */
export function fallback(id: string, fn: Handler) {
  fallbacks.set(id, fn);
}

/** Someone provides `id` now (a screen, or the fallback). */
export function available(id: string): boolean {
  return !!stacks.get(id)?.length || fallbacks.has(id);
}

/** The value of `id` now, from the screen providing it (undefined: not known). */
export function valueOf(id: string): number | undefined {
  const stack = stacks.get(id);
  const fn = stack?.[stack.length - 1];
  return fn ? getters.get(fn)?.() : undefined;
}

/** Do `id` with `value` (0–1 for a knob; 1 pressed, 0 let go for a button). False when nothing does it now. */
export function perform(id: string, value = 1): boolean {
  const stack = stacks.get(id);
  const fn = stack?.[stack.length - 1] ?? fallbacks.get(id);
  if (!fn) return false;
  fn(value);
  return true;
}
