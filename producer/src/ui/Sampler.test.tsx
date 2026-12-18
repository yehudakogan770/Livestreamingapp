import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Sampler } from './Sampler';
import { setUserSoundStore, userSoundMetas } from '../audio/userBank';
import { memoryStore } from '../store/userSounds';
import { writeInstrumentWav } from '../formats/sounds/wavRead';

// The sound model is read from its file here (the app fetches it).
vi.mock('../brain/sounds/hearInstrument', async () => {
  const { loadSoundModel } = await import('../brain/sounds/soundModel');
  const m = loadSoundModel(new Uint8Array(readFileSync(resolve(__dirname, '../brain/weights/sounds.bin'))));
  return { loadSounds: () => Promise.resolve(m) };
});

const RATE = 22050;

/** A WAV of four hits half a second apart. */
function beatWav(): File {
  const n = RATE * 2;
  const data = new Int16Array(n);
  for (let k = 0; k < 4; k++)
    for (let i = 0; i < RATE * 0.2; i++) data[k * (RATE / 2) + i] = Math.round(20000 * Math.exp(-i / (RATE * 0.03)) * Math.sin(i * 0.3 + (i % 7)));
  return new File([writeInstrumentWav(data, 1, RATE) as BlobPart], 'Break.wav');
}

/** A WAV of a held A4. */
function toneWav(): File {
  const n = RATE;
  const data = new Int16Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / RATE));
  return new File([writeInstrumentWav(data, 1, RATE) as BlobPart], 'Tone.wav');
}

const g = globalThis as { ResizeObserver?: unknown };
let had: unknown;
beforeAll(() => {
  had = g.ResizeObserver;
  g.ResizeObserver ??= class {
    observe() {}
    disconnect() {}
  };
});
afterAll(() => {
  g.ResizeObserver = had;
});
afterEach(() => setUserSoundStore(null));

async function open(container: HTMLElement | Document, file: File) {
  const input = document.querySelector('.sp input[type=file]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    fireEvent.change(input);
  });
  void container;
}

describe('the Sampler', () => {
  it('opens a file, finds its root key and keeps it as an instrument in My sounds', async () => {
    setUserSoundStore(memoryStore());
    let saved = '';
    render(<Sampler onClose={() => undefined} onSaved={(id) => (saved = id)} />);
    expect(screen.getByRole('dialog', { name: 'Sampler' })).toBeTruthy();
    expect(screen.getByText('Bring in a sound')).toBeTruthy();
    await open(document, toneWav());
    await waitFor(() => expect(screen.getByRole('img', { name: 'Waveform' })).toBeTruthy());
    expect((screen.getByRole('textbox', { name: 'Sound name' }) as HTMLInputElement).value).toBe('Tone');
    expect(screen.getByText(/Root key found: A3/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Envelope' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await waitFor(() => expect(saved).toMatch(/^u-/));
    const m = userSoundMetas().find((x) => x.id === saved)!;
    expect(m.name).toBe('Tone');
    expect(m.drums).toBe(false);
    expect(m.regions[0]!.root).toBe(69);
    // Saved: the next Save changes the same sound, and Save as new is offered.
    expect(screen.getByRole('button', { name: 'Save as new' })).toBeTruthy();
  });

  it('slices a beat into a kit by its hits, by equal parts, and keeps it with named slices', async () => {
    setUserSoundStore(memoryStore());
    render(<Sampler onClose={() => undefined} kit />);
    await open(document, beatWav());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Slices (4)' })).toBeTruthy());
    expect(screen.getAllByRole('button', { name: /^Pad \d+: / })).toHaveLength(4);
    fireEvent.click(screen.getByRole('tab', { name: 'Equal' }));
    expect(screen.getByRole('heading', { name: 'Slices (8)' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Transients' }));
    expect(screen.getByRole('heading', { name: 'Slices (4)' })).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of slice 1' }), { target: { value: 'Kick' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Key of slice 2' }), { target: { value: '38' } });
    // Joining slice 4 to slice 3: three slices, now placed by hand.
    fireEvent.click(screen.getByRole('button', { name: 'Join slice 4 to the one before' }));
    expect(screen.getByRole('heading', { name: 'Slices (3)' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'By hand' }).getAttribute('aria-selected')).toBe('true');
    // Undo brings it back.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('heading', { name: 'Slices (4)' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });
    await waitFor(() => expect(userSoundMetas()).toHaveLength(1));
    const m = userSoundMetas()[0]!;
    expect(m.drums).toBe(true);
    expect(m.keyNames).toMatchObject({ 36: 'Kick', 38: 'Slice 2' });
    // Slice 2 took key 38 from slice 3, which took slice 2's old key.
    expect(m.regions.map((r) => r.lo)).toEqual([36, 38, 37, 39]);
    expect(m.sampler?.mode).toBe('kit');
  });

  it('names slices by how they sound', async () => {
    setUserSoundStore(memoryStore());
    render(<Sampler onClose={() => undefined} kit />);
    await open(document, beatWav());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Slices (4)' })).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Name by sound' }));
    });
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'Name of slice 1' }) as HTMLInputElement).value).not.toBe(''));
    const names = [1, 2, 3, 4].map((i) => (screen.getByRole('textbox', { name: `Name of slice ${i}` }) as HTMLInputElement).value);
    const keys = [1, 2, 3, 4].map((i) => (screen.getByRole('combobox', { name: `Key of slice ${i}` }) as HTMLSelectElement).value);
    // Four of the same hit: numbered in turn, each on a key of its own.
    expect(new Set(names).size).toBe(4);
    expect(new Set(keys).size).toBe(4);
    // One step to undo.
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect((screen.getByRole('textbox', { name: 'Name of slice 1' }) as HTMLInputElement).value).toBe('');
  });

  it('asks before closing with changes not saved', async () => {
    setUserSoundStore(memoryStore());
    let closed = false;
    render(<Sampler onClose={() => (closed = true)} />);
    await open(document, toneWav());
    await waitFor(() => expect(screen.getByRole('img', { name: 'Waveform' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Close the Sampler' }));
    expect(closed).toBe(false);
    expect(screen.getByRole('alertdialog', { name: 'Unsaved changes' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close without saving' }));
    expect(closed).toBe(true);
  });

  it('says so when a file is not audio', async () => {
    setUserSoundStore(memoryStore());
    render(<Sampler onClose={() => undefined} />);
    await open(document, new File([new Uint8Array([1, 2, 3, 4])], 'notes.txt'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/could not be read as audio|cannot play/));
  });
});
