import { describe, expect, it } from 'vitest';
import { keyInput, modifiersOf, mouseInput, pageAt, wheelInput } from './pageInput';

const none = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

describe('the mouse and keyboard on a web page', () => {
  it('find the spot on the page, kept on it while dragging off the edge', () => {
    const box = { left: 0, top: 0, width: 200, height: 200 };
    // A 16:9 page in a square box: bars above and below.
    expect(pageAt(box, 1600, 900, 100, 100, false)).toEqual({ x: 0.5, y: 0.5 });
    expect(pageAt(box, 1600, 900, 100, 10, false)).toBeNull();
    expect(pageAt(box, 1600, 900, 300, 10, true)).toEqual({ x: 1, y: 0 });
  });

  it('send clicks, double-clicks, right-clicks and moves', () => {
    const at = { x: 0.1, y: 0.2 };
    expect(mouseInput('pressed', at, { ...none, button: 0, buttons: 1, detail: 1 })).toMatchObject({ button: 'left', clicks: 1, buttons: 1 });
    expect(mouseInput('pressed', at, { ...none, button: 0, buttons: 1, detail: 2 }).clicks).toBe(2);
    expect(mouseInput('released', at, { ...none, button: 2, buttons: 0, detail: 1 }).button).toBe('right');
    expect(mouseInput('moved', at, { ...none, button: 0, buttons: 1, detail: 0 })).toMatchObject({ button: 'none', clicks: 0, buttons: 1 });
    expect(wheelInput(at, { ...none, deltaX: 0, deltaY: 3, deltaMode: 1 }).dy).toBe(120);
  });

  it('send keys with the keys held', () => {
    expect(modifiersOf({ ...none, ctrlKey: true, shiftKey: true })).toBe(10);
    expect(keyInput('down', { ...none, ctrlKey: true, key: 'v', code: 'KeyV', keyCode: 86 })).toEqual({
      kind: 'key',
      event: 'down',
      key: 'v',
      code: 'KeyV',
      keyCode: 86,
      modifiers: 2,
    });
    expect(keyInput('down', { ...none, key: 'Process', code: '', keyCode: 229 })).toBeNull();
  });
});
