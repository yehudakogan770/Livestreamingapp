import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOUSE_SHOW_MS, loadAlwaysHide, saveAlwaysHide, useOutputMouse } from './outputMouse';

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('the mouse on the output screens', () => {
  it('is hidden, shows for a moment when moved, then hides again', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useOutputMouse());
    expect(result.current).toBe(false);
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current).toBe(true);
    act(() => void vi.advanceTimersByTime(MOUSE_SHOW_MS + 10));
    expect(result.current).toBe(false);
  });

  it('never shows with "Always hide" on, and follows the setting at once', () => {
    expect(loadAlwaysHide()).toBe(false);
    saveAlwaysHide(true);
    const { result } = renderHook(() => useOutputMouse());
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current).toBe(false);
    saveAlwaysHide(false);
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'lumora.hideMouse' })));
    act(() => void window.dispatchEvent(new Event('pointermove')));
    expect(result.current).toBe(true);
  });
});
