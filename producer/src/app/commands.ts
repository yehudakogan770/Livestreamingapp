// Every action and dialog of the app as a command: a name to find it by in
// the command search (Ctrl/Cmd+K), the group it is listed under, and its
// keyboard shortcut, if it has one. Screens add the commands that only make
// sense while they show (the note editor's zoom, Song's "Add part") and take
// them away when they close. One key handler (ui/App.tsx) runs the shortcuts.

export interface Command {
  /** Unique: a later command with the same id replaces the earlier one. */
  id: string;
  title: string;
  /** Where it is listed: "Screens", "Play", "Edit", "Make", "Files"… */
  group: string;
  /** Other words it is found by ("mix", "fader", "export"). */
  words?: string;
  /** Shortcuts, e.g. "Mod+K", "Shift+R", "Alt+1", "Space", "?". The first is shown. */
  keys?: string[];
  /** For the sheet only: keys described as text ("A–;") in place of `keys`. */
  keyText?: string;
  /**
   * False: the key is handled by the screen itself (listed in the sheet and
   * shown in the search, not run by the shared key handler).
   */
  bind?: boolean;
  /** The key also works while typing in a text box (Ctrl+K, Ctrl+S). */
  inFields?: boolean;
  /** Whether it can run now (it is listed greyed out when not). */
  enabled?: () => boolean;
  /** Run it. Absent: a key listed for reference only (playing notes on Z X). */
  run?: () => void;
  /** Listed in the search (default true). Reference keys are only on the sheet. */
  searchable?: boolean;
}

// ---- The registry -----------------------------------------------------------------

const sources = new Map<symbol, () => readonly Command[]>();
const listeners = new Set<() => void>();
let version = 0;

/** Add commands (a list, or a function that makes the list when it is read). Returns the undo. */
export function registerCommands(list: readonly Command[] | (() => readonly Command[])): () => void {
  const key = Symbol('commands');
  sources.set(key, typeof list === 'function' ? list : () => list);
  changed();
  return () => {
    sources.delete(key);
    changed();
  };
}

function changed() {
  version++;
  for (const l of listeners) l();
}

export function commandsVersion(): number {
  return version;
}

export function onCommandsChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Every command now, the latest registration winning for an id (one that runs always beats a key listed for reference). */
export function allCommands(): Command[] {
  const byId = new Map<string, Command>();
  for (const make of sources.values())
    for (const c of make()) {
      const had = byId.get(c.id);
      if (had?.run && !c.run) continue;
      byId.set(c.id, c);
    }
  return [...byId.values()];
}

export function isEnabled(c: Command): boolean {
  if (!c.run) return false;
  try {
    return c.enabled ? c.enabled() : true;
  } catch {
    return false;
  }
}

/** Run a command if it can run now; true when it ran. */
export function runCommand(c: Command): boolean {
  if (!isEnabled(c)) return false;
  c.run!();
  return true;
}

// ---- Shortcuts ----------------------------------------------------------------------

export interface KeyCombo {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** The key: a KeyboardEvent.code ("KeyK", "Digit1", "Space", "Equal") or a typed character ("?"). */
  key: string;
}

/** Keys named by what is typed, matched on `event.key` (their Shift is part of the character). */
const BY_CHAR = new Set(['?']);

const CODE_OF: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Escape: 'Escape',
  Esc: 'Escape',
  Delete: 'Delete',
  Backspace: 'Backspace',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  '=': 'Equal',
  '-': 'Minus',
  '[': 'BracketLeft',
  ']': 'BracketRight',
  ';': 'Semicolon',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
};

/** "Mod+Shift+Z" → its parts. Mod is Ctrl, or Cmd on a Mac or iPad. */
export function parseKeys(text: string): KeyCombo {
  const parts = text.split('+');
  // "Mod++" would be a plus key; none is used, so a trailing "" means the key was "+".
  const raw = parts.pop() || '+';
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  let key: string;
  if (BY_CHAR.has(raw)) key = raw;
  else if (CODE_OF[raw]) key = CODE_OF[raw]!;
  else if (/^[a-z]$/i.test(raw)) key = `Key${raw.toUpperCase()}`;
  else if (/^[0-9]$/.test(raw)) key = `Digit${raw}`;
  else key = raw;
  return { mod: mods.has('mod') || mods.has('ctrl') || mods.has('cmd'), shift: mods.has('shift'), alt: mods.has('alt'), key };
}

export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Whether the key event is the shortcut `text`. */
export function matchesKeys(e: KeyLike, text: string): boolean {
  const k = parseKeys(text);
  const mod = e.ctrlKey || e.metaKey;
  if (mod !== k.mod || e.altKey !== k.alt) return false;
  if (BY_CHAR.has(k.key)) return e.key === k.key;
  if (e.shiftKey !== k.shift) return false;
  return e.code === k.key;
}

/** On a Mac or an iPad: ⌘ in place of Ctrl, ⌥ for Alt, ⇧ for Shift. */
export const isApple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

const SHOWN: Record<string, string> = {
  Space: 'Space',
  Escape: 'Esc',
  Delete: 'Delete',
  Backspace: 'Backspace',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Equal: '=',
  Minus: '−',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Enter: 'Enter',
};

/** The shortcut as the keys to press, one label each: ["Ctrl", "Shift", "Z"] or ["⌘", "⇧", "Z"]. */
export function keyLabels(text: string, apple = isApple): string[] {
  const k = parseKeys(text);
  const out: string[] = [];
  if (k.mod) out.push(apple ? '⌘' : 'Ctrl');
  if (k.alt) out.push(apple ? '⌥' : 'Alt');
  if (k.shift) out.push(apple ? '⇧' : 'Shift');
  out.push(SHOWN[k.key] ?? (k.key.startsWith('Key') ? k.key.slice(3) : k.key.startsWith('Digit') ? k.key.slice(5) : k.key));
  return out;
}

/** The shortcut as one line of text: "Ctrl+Shift+Z" or "⌘⇧Z". */
export function formatKeys(text: string, apple = isApple): string {
  return keyLabels(text, apple).join(apple ? '' : '+');
}

/** The command a key event runs (only commands bound to the shared handler), if any. */
export function commandForKey(list: readonly Command[], e: KeyLike, typing: boolean): Command | null {
  for (const c of list) {
    if (c.bind === false || !c.run || !c.keys) continue;
    if (typing && !c.inFields) continue;
    if (c.keys.some((k) => matchesKeys(e, k))) return c;
  }
  return null;
}

// ---- Search --------------------------------------------------------------------------

/** Lower case without accents. */
function plain(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * How well `query` finds `c` (0: not at all). Every typed word must be found:
 * the start of the title scores most, then the start of a word, then anywhere,
 * then the other words it is known by, then its letters in order ("lfx" for
 * Loops & FX).
 */
export function scoreCommand(c: Command, query: string): number {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const title = plain(c.title);
  const extra = plain(`${c.words ?? ''} ${c.group}`);
  const titleWords = title.split(/[^a-z0-9]+/).filter(Boolean);
  let total = 0;
  for (const w of words) {
    let s = 0;
    if (title.startsWith(w)) s = 100;
    else if (titleWords.some((t) => t.startsWith(w))) s = 70;
    else if (title.includes(w)) s = 45;
    else if (extra.split(/[^a-z0-9]+/).some((t) => t.startsWith(w))) s = 30;
    else if (extra.includes(w)) s = 20;
    else if (w.length >= 2 && inOrder(titleWords.map((t) => t[0]).join(''), w)) s = 15;
    else if (w.length >= 3 && inOrder(title, w)) s = 5;
    if (!s) return 0;
    total += s;
  }
  // Shorter titles first when equally good ("Mixer" before "Mixer presets").
  return total - title.length / 100;
}

function inOrder(text: string, letters: string): boolean {
  let i = 0;
  for (const ch of text) if (ch === letters[i]) i++;
  return i === letters.length;
}

/** The commands `query` finds, best first; with no query, every searchable command in its group's order. */
export function searchCommands(list: readonly Command[], query: string, groups: readonly string[] = []): Command[] {
  const shown = list.filter((c) => c.searchable !== false && c.run);
  const q = query.trim();
  const order = (g: string) => {
    const i = groups.indexOf(g);
    return i < 0 ? groups.length : i;
  };
  if (!q) return [...shown].sort((a, b) => order(a.group) - order(b.group));
  return shown
    .map((c) => ({ c, s: scoreCommand(c, q) + (isEnabled(c) ? 0.5 : 0) }))
    .filter((x) => x.s > 0.5)
    .sort((a, b) => b.s - a.s || order(a.c.group) - order(b.c.group))
    .map((x) => x.c);
}
