import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../audio/sampler', async (orig) => ({ ...(await orig<object>()), kitKeys: async () => null }));

import { KeySoundPicker, KITS } from './KeySoundPicker';
import { blankStyle } from '../app/files';
import { closeStyle, getState, openStyle } from '../store/state';
import { favorites, setFavorites } from '../store/favorites';

describe('the drum key sound window', () => {
  it('stars the kit shown, and lists starred kits first', () => {
    setFavorites('sound', []);
    act(() => openStyle(blankStyle()));
    const track = getState().style!.tracks.find((t) => t.part.startsWith('rhythm'))!;
    render(<KeySoundPicker track={track} pitch={36} onClose={() => {}} />);
    const star = screen.getByRole('button', { name: /^Add .* to Favorites$/ });
    act(() => fireEvent.click(star));
    expect(favorites('sound')).toHaveLength(1);
    const kit = favorites('sound')[0]!;
    expect(KITS.some((k) => k.id === kit)).toBe(true);
    const groups = screen.getAllByRole('group');
    expect(groups[0]!.getAttribute('aria-label')).toBe('Favorites');
    expect(screen.getByRole('button', { name: /Take .* out of Favorites/ }).getAttribute('aria-pressed')).toBe('true');
    act(() => fireEvent.click(screen.getByRole('button', { name: /Take .* out of Favorites/ })));
    expect(favorites('sound')).toEqual([]);
    act(() => closeStyle());
  });
});
