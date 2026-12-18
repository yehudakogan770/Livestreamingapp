import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const use = vi.hoisted(() => ({
  addItemToSong: vi.fn(async () => ({ tracks: [{ id: 'at1', name: 'Drums' }], track: 'at1', clips: [] })),
}));
vi.mock('../library/audio/audioUse', () => ({
  addItemToSong: use.addItemToSong,
  heardBuffer: vi.fn(),
  itemBuffer: vi.fn(),
  samplerClip: vi.fn(),
}));

import { AudioPane } from './AudioLibrary';
import { blankStyle } from '../app/files';
import { closeStyle, openStyle } from '../store/state';
import { allAudioItems } from '../library/audio/audioCatalog';

describe('the audio loops and one-shots', () => {
  it('lists every item, filters one-shots, says honestly how they were made, and adds one to the song', async () => {
    act(() => openStyle(blankStyle()));
    render(<AudioPane words="" />);
    const rows = () => within(screen.getByRole('listbox', { name: 'Audio loops and one-shots' })).getAllByRole('option');
    const all = allAudioItems();
    expect(screen.getByText(new RegExp(`^${all.length} sounds`))).toBeTruthy();
    expect(screen.getByText(/not recorded by musicians/)).toBeTruthy();

    const show = screen.getByRole('radiogroup', { name: 'Loops or one-shots' });
    act(() => fireEvent.click(within(show).getByRole('radio', { name: 'One-shots' })));
    const shots = all.filter((x) => x.kind === 'shot');
    expect(screen.getByText(new RegExp(`^${shots.length} sounds`))).toBeTruthy();
    expect(rows()).toHaveLength(shots.length);

    act(() => fireEvent.click(within(show).getByRole('radio', { name: 'Loops' })));
    const type = screen.getByRole('radiogroup', { name: 'Type' });
    act(() => fireEvent.click(within(type).getByRole('radio', { name: 'Drum loops' })));
    const drums = all.filter((x) => x.type === 'drums');
    expect(rows()).toHaveLength(drums.length);

    const first = rows()[0]!;
    act(() => fireEvent.click(first));
    expect(screen.getByRole('button', { name: /Save WAV/ })).toBeTruthy();
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Add to song' })));
    await waitFor(() => expect(use.addItemToSong).toHaveBeenCalledTimes(1));
    const [item, opts] = use.addItemToSong.mock.calls[0] as unknown as [{ id: string }, { track: string | null; bar: number; times: number }];
    expect(item.id).toBe(drums[0]!.id);
    expect(opts).toMatchObject({ track: null, bar: 0 });
    act(() => closeStyle());
  });
});
