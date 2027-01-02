import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DuckPanel } from './Mixer';
import { blankStyle } from '../app/files';
import { DEFAULT_DUCK } from '../audio/mixFx';

const source = () => screen.getByRole('combobox', { name: 'Ducks from' }) as HTMLSelectElement;
const shown = () => source().selectedOptions[0]!.textContent;

describe('Pump source', () => {
  it('says so when the part it ducked from was removed, instead of showing the kick', () => {
    const s = blankStyle('Pump');
    const pad = s.tracks.find((t) => t.part === 'pad')!;
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    const panel = (src: string) => <DuckPanel style={s} track={pad} duck={{ ...DEFAULT_DUCK, source: src }} color="#888" onChange={() => {}} />;
    const { rerender } = render(panel('kick'));
    expect(shown()).toBe('The kick (drum parts)');
    expect(screen.queryByText(/Part removed/)).toBeNull();
    rerender(panel(bass.id));
    expect(source().value).toBe(bass.id);
    rerender(panel('gone-part'));
    expect(source().value).toBe('gone-part');
    expect(shown()).toBe('Part removed (no pumping)');
  });
});
