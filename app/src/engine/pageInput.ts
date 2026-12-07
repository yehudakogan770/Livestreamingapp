// Real mouse and keyboard on a web page's picture (the web page card): each
// event becomes the page window's own input (src-tauri/src/browser.rs,
// `PageInput`), so hovering, dragging, right-click, typing and shortcuts all
// work as if the page itself were in front.

export type PageInput = MouseInput | KeyInput;
export interface MouseInput {
  kind: 'mouse';
  event: 'pressed' | 'released' | 'moved' | 'wheel';
  x: number;
  y: number;
  button: 'left' | 'middle' | 'right' | 'none';
  buttons: number;
  clicks: number;
  dx: number;
  dy: number;
  modifiers: number;
}
export interface KeyInput {
  kind: 'key';
  event: 'down' | 'up';
  key: string;
  code: string;
  keyCode: number;
  modifiers: number;
}

interface Mods {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** The keys held: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
export function modifiersOf(e: Mods): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

/** Where on the page (0 – 1 across and down), kept on the page while a button is held and the mouse leaves it. */
export function pageAt(
  box: { left: number; top: number; width: number; height: number },
  pageW: number,
  pageH: number,
  clientX: number,
  clientY: number,
  clamp: boolean,
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0 || pageW <= 0 || pageH <= 0) return null;
  const scale = Math.min(box.width / pageW, box.height / pageH);
  const w = pageW * scale;
  const h = pageH * scale;
  let x = (clientX - box.left - (box.width - w) / 2) / w;
  let y = (clientY - box.top - (box.height - h) / 2) / h;
  if (clamp) {
    x = Math.min(1, Math.max(0, x));
    y = Math.min(1, Math.max(0, y));
  }
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
}

const BUTTONS = ['left', 'middle', 'right'] as const;

/** A mouse event on the picture as page input. */
export function mouseInput(
  event: 'pressed' | 'released' | 'moved',
  at: { x: number; y: number },
  e: Mods & { button: number; buttons: number; detail: number },
): MouseInput {
  return {
    kind: 'mouse',
    event,
    ...at,
    button: event === 'moved' ? 'none' : (BUTTONS[e.button] ?? 'none'),
    buttons: e.buttons & 7,
    clicks: event === 'moved' ? 0 : Math.max(1, Math.min(3, e.detail || 1)),
    dx: 0,
    dy: 0,
    modifiers: modifiersOf(e),
  };
}

/** A turn of the wheel (in pixels) as page input. */
export function wheelInput(at: { x: number; y: number }, e: Mods & { deltaX: number; deltaY: number; deltaMode: number }): MouseInput {
  // Lines and pages (some mice) in pixels, as the browser would scroll them.
  const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
  return { kind: 'mouse', event: 'wheel', ...at, button: 'none', buttons: 0, clicks: 0, dx: e.deltaX * k, dy: e.deltaY * k, modifiers: modifiersOf(e) };
}

/** A key as page input (null for one that only Lumora's window should see: the modifier keys alone still go through). */
export function keyInput(event: 'down' | 'up', e: Mods & { key: string; code: string; keyCode: number }): KeyInput | null {
  if (!e.key || e.key === 'Unidentified' || e.key === 'Process' || e.key === 'Dead') return null;
  return { kind: 'key', event, key: e.key, code: e.code, keyCode: e.keyCode & 255, modifiers: modifiersOf(e) };
}
