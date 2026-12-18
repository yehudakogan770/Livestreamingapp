import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { StyleSummary } from '../store/library';
import { blankStyle } from '../app/files';

const lib = vi.hoisted(() => {
  const styles = new Map<string, unknown>();
  return {
    styles,
    deleteStyle: vi.fn(async (id: string) => {
      const style = styles.get(id);
      styles.delete(id);
      return style ? { style, backups: [] } : null;
    }),
    restoreStyle: vi.fn(async (d: { style: { id: string } }) => void styles.set(d.style.id, d.style)),
  };
});

vi.mock('../store/library', () => ({
  listStyles: async (): Promise<StyleSummary[]> =>
    [...lib.styles.values()].map((s) => {
      const st = s as { id: string; name: string; tempo: number; updated: number };
      return { id: st.id, name: st.name, tempo: st.tempo, updated: st.updated, sections: 0 };
    }),
  loadStyle: async (id: string) => lib.styles.get(id) ?? null,
  saveStyle: async (s: { id: string }) => void lib.styles.set(s.id, s),
  listBackups: async () => [],
  onLocalChange: () => () => {},
  deleteStyle: lib.deleteStyle,
  restoreStyle: lib.restoreStyle,
}));
vi.mock('../store/cloud', () => ({ onLibraryChanged: () => () => {} }));
vi.mock('./Account', () => ({ AccountButton: () => null }));

import { Library, openError } from './Library';
import { MidiFormatError } from '../formats/midi';

describe('the library', () => {
  beforeEach(() => {
    lib.styles.clear();
    const a = { ...blankStyle('Sunday groove'), id: 'a', updated: 2 };
    const b = { ...blankStyle('Ballad'), id: 'b', updated: 1 };
    lib.styles.set('a', a);
    lib.styles.set('b', b);
  });

  it('shows your styles before the kinds of music', async () => {
    render(<Library />);
    await screen.findByText('Sunday groove');
    const heads = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(heads.indexOf('Your styles')).toBeLessThan(heads.indexOf('Start from a kind of music'));
  });

  it('asks in the app before deleting, and Undo brings the style back', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    render(<Library />);
    await screen.findByText('Ballad');
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]!);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /Delete Ballad/ })).toBeTruthy();
    // Escape closes the question without deleting.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lib.deleteStyle).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[1]!);
    const dialog = screen.getByRole('dialog');
    await act(async () => fireEvent.click(dialog.querySelector('.btn--danger')!));
    expect(lib.deleteStyle).toHaveBeenCalledWith('b');
    await waitFor(() => expect(screen.queryByText('Ballad')).toBeNull());

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Undo' })));
    expect(lib.restoreStyle).toHaveBeenCalled();
    expect(await screen.findByText('Ballad')).toBeTruthy();
  });

  it('renames a style', async () => {
    render(<Library />);
    await screen.findByText('Ballad');
    fireEvent.click(screen.getAllByRole('button', { name: 'Rename' })[1]!);
    const input = screen.getByRole('textbox', { name: 'New name' });
    fireEvent.change(input, { target: { value: 'Slow ballad' } });
    await act(async () => fireEvent.blur(input));
    expect(await screen.findByText('Slow ballad')).toBeTruthy();
  });

  it('says plainly when a file cannot be read', () => {
    const plain = "This file isn't a style or MIDI file Lumora can read.";
    expect(openError(new MidiFormatError('The MIDI file header is too short.'))).toBe(plain);
    expect(openError(new RangeError('end'))).toBe(plain);
    expect(openError(new Error('Lumora Producer opens its own projects (.lumbeat), Yamaha styles (.sty) and MIDI files (.mid).'))).toMatch(/opens its own/);
  });
});
