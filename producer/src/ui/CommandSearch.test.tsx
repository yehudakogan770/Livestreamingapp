import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../store/library', () => ({
  listBackups: async () => [],
  saveStyle: vi.fn(async () => {}),
  loadStyle: async () => null,
  listStyles: async () => [],
  onLocalChange: () => () => {},
}));

import { registerCommands } from '../app/commands';
import { DialogHost } from './DialogHost';
import { closeDialog, openDialog, shownDialog } from './dialogs';
import { memoryKept } from '../store/kept';
import { keepVersion, setHistoryStore } from '../store/history';
import { blankStyle } from '../app/files';
import { getState, openStyle, undo, closeStyle } from '../store/state';

describe('the command search', () => {
  beforeEach(() => {
    act(() => closeDialog());
    localStorage.clear();
  });

  it('finds a command by typing and runs it with Enter, then closes', () => {
    const mixer = vi.fn();
    const off = registerCommands([
      { id: 't-mixer', title: 'Mixer', group: 'Make', words: 'volume', keys: ['Alt+M'], run: mixer },
      { id: 't-sampler', title: 'Sampler', group: 'Sounds and tools', run: () => {} },
    ]);
    render(<DialogHost />);
    act(() => openDialog({ kind: 'commands' }));
    const box = screen.getByRole('combobox', { name: 'Search commands' });
    fireEvent.change(box, { target: { value: 'volu' } });
    const first = screen.getAllByRole('option')[0]!;
    expect(first.textContent).toContain('Mixer');
    // Its shortcut is shown.
    expect(first.textContent).toMatch(/Alt|⌥/);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(mixer).toHaveBeenCalledTimes(1);
    expect(shownDialog()).toBeNull();
    off();
  });

  it('moves with the arrow keys, skips what can’t run, and says when nothing is found', () => {
    const a = vi.fn();
    const b = vi.fn();
    const off = registerCommands([
      { id: 't-a', title: 'Zebra one', group: 'Edit', run: a },
      { id: 't-off', title: 'Zebra two', group: 'Edit', enabled: () => false, run: () => {} },
      { id: 't-b', title: 'Zebra three', group: 'Edit', run: b },
    ]);
    render(<DialogHost />);
    act(() => openDialog({ kind: 'commands' }));
    const box = screen.getByRole('combobox');
    fireEvent.change(box, { target: { value: 'zebra' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    act(() => openDialog({ kind: 'commands' }));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'qqqqqq' } });
    expect(screen.getByText('Nothing found. Try another word.')).toBeTruthy();
    off();
  });

  it('the shortcuts sheet lists every key by group', () => {
    const off = registerCommands([
      { id: 't-play', title: 'Play or stop', group: 'Play', keys: ['Space'], run: () => {} },
      { id: 't-oct', title: 'Octave down', group: 'Playing notes', keys: ['Z'], bind: false },
      { id: 't-none', title: 'No key', group: 'Play', run: () => {} },
    ]);
    render(<DialogHost />);
    act(() => openDialog({ kind: 'shortcuts' }));
    const sheet = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(sheet.textContent).toContain('Play or stop');
    expect(sheet.textContent).toContain('Octave down');
    expect(sheet.textContent).not.toContain('No key');
    off();
  });
});

describe('the History dialog', () => {
  it('lists versions with what changed, restores one (undoable) and keeps what was there first', async () => {
    setHistoryStore(memoryKept());
    const s = blankStyle('Drop');
    s.sections.mainA = { bars: 4, notes: {} };
    act(() => openStyle(s));
    await keepVersion(s, 'opened', 1000);
    await keepVersion({ ...s, tempo: 128 }, 'saved', 2000);
    // What is open now: tempo 140.
    act(() => openStyle({ ...s, tempo: 140 }));
    render(<DialogHost />);
    act(() => openDialog({ kind: 'history' }));
    await screen.findByText('Tempo 120 → 128');
    // The oldest is chosen: restoring it changes the tempo back to 120.
    fireEvent.click(screen.getByText('Earliest version kept'));
    expect(screen.getByText(/Restoring it changes: Tempo 140 → 120/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(getState().style?.tempo).toBe(120));
    expect(getState().style?.id).toBe(s.id);
    act(() => undo());
    expect(getState().style?.tempo).toBe(140);
    act(() => closeStyle());
  });
});
