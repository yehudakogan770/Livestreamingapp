import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../store/library', () => ({
  listBackups: async () => [],
  saveStyle: vi.fn(async () => {}),
  loadStyle: async () => null,
  listStyles: async () => [],
  onLocalChange: () => () => {},
}));

// The listening itself (drawing each part) is app/balanceJob.ts's: here it finds nothing to change.
vi.mock('../app/balanceJob', () => ({
  runBalance: async (style: Style) => ({
    style,
    section: 'fillAA',
    times: 1,
    bars: 8,
    measures: [],
    levels: new Map(),
    trim: 0,
    plan: { anchor: null, parts: [], proposals: [], notes: [], masking: null, loudness: { before: -Infinity, after: -Infinity } },
    peak: -20,
    ms: 10,
  }),
}));

import type { Style } from '../model';
import { BalancePanel } from './Balance';
import { blankStyle } from '../app/files';
import { getState, openStyle, setTrack } from '../store/state';

describe('Balance my mix', () => {
  it('Listen and Stop with nothing to change leave the last change in place (no undo of it)', async () => {
    const s = blankStyle('Balance');
    act(() => openStyle(s));
    const id = s.tracks[0]!.id;
    act(() => setTrack(id, { volume: 0.33 }));
    const style = getState().style!;
    render(<BalancePanel style={style} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Balance my mix' })));
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(getState().style!.tracks[0]!.volume).toBe(0.33);
  });
});
