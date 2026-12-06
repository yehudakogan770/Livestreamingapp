import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOUSE_SHOW_MS, loadShowMouse, saveShowMouse, useOutputMouse } from './outputMouse';

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('the mouse on the output screens', () => {
  it('is never seen, even when moved across the screen', () => {
    expect(loadShowMouse()).toBe(false);
    const { result } = renderHook(() => useOutputMouse());
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.show).toBe(false);
  });

  it('with "Show the mouse" on: shows while moving, hides after a moment, and follows the setting at once', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useOutputMouse());
    saveShowMouse(true);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'lumora.showMouse' })));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.show).toBe(true);
    act(() => void vi.advanceTimersByTime(MOUSE_SHOW_MS + 10));
    expect(result.current.show).toBe(false);
    saveShowMouse(false);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'lumora.showMouse' })));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current.show).toBe(false);
  });
});
