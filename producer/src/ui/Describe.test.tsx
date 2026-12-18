import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('offers examples, lists words it does not know and learns them', async () => {
    render(<Describe onMake={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'uplifting trance' }));
    expect((screen.getByLabelText('Describe your beat') as HTMLTextAreaElement).value).toBe('uplifting trance');
    fireEvent.change(screen.getByLabelText('Describe your beat'), { target: { value: 'trance with kazoo' } });
    expect(screen.getByText(/doesn't know yet/)).toBeTruthy();
    // Teach it: from then on "kazoo" means brass.
    fireEvent.click(screen.getByRole('button', { name: 'kazoo' }));
    fireEvent.change(screen.getByRole('group', { name: 'Teach “kazoo”' }).querySelector('select')!, { target: { value: 'sound:brass' } });
    fireEvent.click(screen.getByRole('button', { name: 'Teach' }));
    await waitFor(() => expect(screen.getByText('Brass')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'kazoo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Your words (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forget “kazoo”' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'kazoo' })).toBeTruthy());
  });
});
