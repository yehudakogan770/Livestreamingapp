import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { stereoWav } from '../brain/stems/splitStems';

// The split itself is tested in brain/stems; here it answers at once (or never, to be cancelled).
const job = vi.hoisted(() => ({ mode: 'done' as 'done' | 'hang', cancelled: 0 }));
vi.mock('../brain/stems/stems', async (orig) => {
  const real = await orig<typeof import('../brain/stems/stems')>();
  const { SplitCancelled } = real;
  return {
    ...real,
    splitSongFile: (_file: Blob, progress: (p: number, step: string) => void) => {
      progress(0.4, 'Hearing each instrument');
      let reject: (e: unknown) => void = () => {};
      const done =
        job.mode === 'done'
          ? Promise.resolve(real.STEM_GROUPS.map((g) => ({ name: g.name, wav: stereoWav(new Int16Array(44100 * 2), 44100) })))
          : new Promise<never>((_, r) => (reject = r));
      return {
        done,
        cancel: () => {
          job.cancelled++;
          reject(new SplitCancelled());
        },
      };
    },
  };
});

import { SplitStems, stemFiles } from './SplitStems';

const song = () => new File([new Uint8Array(16)], 'Night_drive.mp3', { type: 'audio/mpeg' });

function open(container: HTMLElement) {
  const input = container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [song()] } });
}

beforeAll(() => {
  URL.createObjectURL = () => 'blob:stem';
  URL.revokeObjectURL = () => {};
});

afterEach(() => {
  job.mode = 'done';
  job.cancelled = 0;
});

describe('Split stems', () => {
  it('splits a song and lists its stems', async () => {
    const { container } = render(<SplitStems onClose={() => {}} />);
    expect(screen.getByText('Open a song…')).toBeTruthy();
    expect(screen.getByText(/never uploaded/)).toBeTruthy();
    open(container);
    await waitFor(() => expect(screen.getByText('Drums')).toBeTruthy());
    expect(screen.getByText('Bass')).toBeTruthy();
    expect(screen.getByText('Everything else')).toBeTruthy();
    expect(screen.getAllByText('Save WAV')).toHaveLength(3);
    expect(screen.getByText(/Night drive, 0:01/)).toBeTruthy();
  });

  it('shows progress and cancels', async () => {
    job.mode = 'hang';
    const { container } = render(<SplitStems onClose={() => {}} />);
    open(container);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('40%'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(job.cancelled).toBe(1);
    await waitFor(() => expect(screen.getByText('Open a song…')).toBeTruthy());
  });

  it('names the stem files after the song', () => {
    const files = stemFiles('Night drive', [{ name: 'Drums', wav: new Uint8Array(44) }]);
    expect(files[0]!.name).toBe('Night drive - Drums.wav');
    expect(files[0]!.type).toBe('audio/wav');
  });
});
