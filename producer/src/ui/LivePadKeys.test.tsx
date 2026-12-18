import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Live } from './Live';
import { blankStyle } from '../app/files';
import { closeStyle, openStyle } from '../store/state';

/** Screens that match `short` (a phone held sideways) or not (a computer or tablet). */
function screenIs(short: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: short && q.includes('max-height: 600px'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

const root = (c: HTMLElement) => c.querySelector('.livegrid') as HTMLElement;

describe('playing live with the clip grid', () => {
  afterEach(() => {
    cleanup();
    act(() => closeStyle());
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('puts the keys away for the clip grid on a short screen, and brings them back with Keys', () => {
    screenIs(true);
    act(() => openStyle(blankStyle()));
    const { container } = render(<Live />);
    const keys = screen.getByRole('button', { name: 'Keys' });
    expect(keys.getAttribute('aria-pressed')).toBe('true');
    act(() => fireEvent.click(screen.getByRole('tab', { name: /Clip grid/ })));
    expect(root(container).dataset.keys).toBe('false');
    expect(keys.getAttribute('aria-pressed')).toBe('false');
    act(() => fireEvent.click(keys));
    expect(root(container).dataset.keys).toBe('true');
    expect(root(container).dataset.padkeys).toBe('keys');
    // Back to the sections: the keys as they were there.
    act(() => fireEvent.click(screen.getByRole('tab', { name: /Sections/ })));
    expect(root(container).dataset.padkeys).toBeUndefined();
    expect(root(container).dataset.keys).toBe('true');
  });

  it('leaves the computer and tablet layout as it was', () => {
    screenIs(false);
    act(() => openStyle(blankStyle()));
    const { container } = render(<Live />);
    act(() => fireEvent.click(screen.getByRole('tab', { name: /Clip grid/ })));
    expect(root(container).className).toBe('livegrid');
    expect(root(container).dataset.keys).toBe('true');
    expect(root(container).dataset.padkeys).toBeUndefined();
  });
});
