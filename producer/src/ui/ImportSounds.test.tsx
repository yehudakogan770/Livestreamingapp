import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ImportSounds } from './ImportSounds';
import { setUserSoundStore, userSoundInfos } from '../audio/userBank';
import { memoryStore } from '../store/userSounds';
import { writeInstrumentWav } from '../formats/sounds/wavRead';
import { sine, hzOf } from '../formats/sounds/testFiles';

afterEach(() => setUserSoundStore(null));

const wavFile = (name: string, midi: number) => new File([writeInstrumentWav(sine(hzOf(midi), 22050, 500), 1, 22050) as BlobPart], name);

describe('Import purchased sounds and styles', () => {
  it('reads chosen files, lets them be named and filed, imports them and lists them in My sounds', async () => {
    setUserSoundStore(memoryStore());
    const { container } = render(<ImportSounds onClose={() => undefined} />);
    expect(screen.getByRole('dialog', { name: 'Import purchased sounds and styles' })).toBeTruthy();
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    const files = [wavFile('Choir_C2.wav', 48), wavFile('Choir_C3.wav', 60), wavFile('Locked.ppi', 60)];
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => {
      fireEvent.change(input);
    });
    await screen.findByText('Sounds found (1)');
    const name = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Big Choir' } });
    expect(screen.getByText(/1 file not imported/)).toBeTruthy();
    expect(screen.getByText(/locked so only the keyboard can read them/)).toBeTruthy();
    // The one sound found opens by itself: its category and its keys.
    expect((screen.getByLabelText('Category') as HTMLSelectElement).value).toBe('Choir & Pad');
    const keys = screen.getByRole('group', { name: 'Try the sound' });
    fireEvent.pointerDown(keys.querySelector('[aria-label="C3"]')!);
    // Named C2/C3 in the files: Yamaha naming, and it can be flipped.
    expect(screen.getByRole('button', { name: 'C3 (Yamaha)' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^Import 1$/ }));
    await screen.findByText(/1 sound added to My sounds/);
    expect(userSoundInfos().map((s) => [s.name, s.psr])).toEqual([['Big Choir', 'Choir & Pad']]);
    fireEvent.click(screen.getByRole('button', { name: 'Show My sounds' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'My sounds (1)' }).getAttribute('aria-selected')).toBe('true'));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Big Choir');
  });
});
