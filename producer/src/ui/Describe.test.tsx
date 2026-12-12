import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Style } from '../model';
import { Describe } from './Describe';

describe('Describe a beat', () => {
  it('shows what it understood as settings, takes changes, and makes the beat', () => {
    const made: Style[] = [];
    const onMake = vi.fn((s: Style) => made.push(s));
    render(<Describe onMake={onMake} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Describe your beat'), { target: { value: 'dark trap 140 with 808 in F minor' } });
    const chips = screen.getByLabelText('What it understood');
    expect((chips.querySelector('input[type=number]') as HTMLInputElement).value).toBe('140');
    expect(screen.getByRole('button', { name: 'Dark' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('808 bass')).toBeTruthy();
    // A change by hand: the tempo.
    fireEvent.change(chips.querySelector('input[type=number]')!, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ending' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make the beat' }));
    expect(onMake).toHaveBeenCalledOnce();
    const s = made[0]!;
    expect(s.tempo).toBe(150);
    expect(s.name).toBe('Trap in F minor');
    expect(s.tracks.find((t) => t.part === 'bass')!.voice).toBe('y-long-808');
    expect(s.song!.some((p) => p.section.startsWith('ending'))).toBe(false);
  });

  it('lists words it did not use and offers examples when empty', () => {
    render(<Describe onMake={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'uplifting trance' }));
    expect((screen.getByLabelText('Describe your beat') as HTMLTextAreaElement).value).toBe('uplifting trance');
    fireEvent.change(screen.getByLabelText('Describe your beat'), { target: { value: 'trance with kazoo' } });
    expect(screen.getByText(/Not used: kazoo/)).toBeTruthy();
  });
});
