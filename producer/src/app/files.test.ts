import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { FakeBuffer, FakeContext } from '../audio/fakeAudio';
import { fakeSource } from '../audio/fakeSamples';
import { setSampleSource } from '../audio/sampler';
import { NEEDS_INTERNET, SoundsMissingError } from '../audio/needed';
import { blankStyle, renderJob, renderWav, sectionNotes } from './files';

const BAR = 4 * PPQ;

function styleWith(notes: { start: number; length: number }[], bars = 2): Style {
  const s = blankStyle('Test');
  const drums = s.tracks.find((t) => t.part === 'rhythm1')!;
  const bass = s.tracks.find((t) => t.part === 'bass')!;
  s.sections = {
    mainA: {
      bars,
      notes: {
        [bass.id]: notes.map((n, i) => ({ id: `n${i}`, pitch: 40, velocity: 100, ...n })),
        [drums.id]: [{ id: 'k', pitch: 36, start: 0, length: 60, velocity: 100 }],
      },
    },
  };
  return s;
}

/** An OfflineAudioContext for jsdom: renders silence, and stops at each suspend() as a browser does. */
class FakeOffline extends FakeContext {
  private stops: { at: number; resolve: () => void }[] = [];
  private go: (() => void) | null = null;
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    sampleRate: number,
  ) {
    super(sampleRate);
  }
  suspend(at: number) {
    return new Promise<void>((resolve) => this.stops.push({ at, resolve }));
  }
  resume() {
    this.go?.();
    return Promise.resolve();
  }
  async startRendering() {
    for (const s of this.stops.sort((a, b) => a.at - b.at)) {
      this.currentTime = s.at;
      const resumed = new Promise<void>((r) => (this.go = r));
      s.resolve();
      await resumed;
    }
    this.currentTime = this.length / this.sampleRate;
    return new FakeBuffer(this.numberOfChannels, this.length, this.sampleRate);
  }
}

describe('notes cut at the end of their section', () => {
  it('leaves out notes past the end and shortens notes that run over (Bars lowered)', () => {
    const s = styleWith(
      [
        { start: 0, length: BAR },
        { start: BAR + 240, length: BAR }, // runs over the end of bar 2
        { start: 2 * BAR, length: 120 }, // in bar 3, gone after Bars went from 4 to 2
        { start: 3 * BAR + 10, length: 120 },
      ],
      2,
    );
    const bass = s.tracks.find((t) => t.part === 'bass')!.id;
    const { notes, length } = sectionNotes(s, ['mainA']);
    expect(length).toBe(2 * BAR);
    const own = notes.filter((n) => n.track === bass);
    expect(own.map((n) => [n.start, n.length])).toEqual([
      [0, BAR],
      [BAR + 240, BAR - 240],
    ]);
    for (const n of notes) expect(n.start + n.length).toBeLessThanOrEqual(length);
  });

  it('follows a change from 4/4 to 3/4, and lays each pass after the last', () => {
    const s = styleWith([{ start: 3 * PPQ - 60, length: PPQ }, { start: 3 * PPQ + 10, length: 60 }], 1);
    s.beatsPerBar = 3;
    const bass = s.tracks.find((t) => t.part === 'bass')!.id;
    const { notes, length } = sectionNotes(s, ['mainA'], 2);
    expect(length).toBe(2 * 3 * PPQ);
    expect(notes.filter((n) => n.track === bass).map((n) => [n.start, n.length])).toEqual([
      [3 * PPQ - 60, 60],
      [6 * PPQ - 60, 60],
    ]);
  });
});

describe('making a sound file', () => {
  beforeEach(() => {
    vi.stubGlobal('OfflineAudioContext', FakeOffline);
  });
  afterEach(() => {
    setSampleSource(null);
    vi.unstubAllGlobals();
  });

  it('refuses to make a silent file when sounds could not be loaded (no internet)', async () => {
    setSampleSource(fakeSource({ fail: true }));
    const s = styleWith([{ start: 0, length: BAR }]);
    const p = renderWav(s, ['mainA']);
    await expect(p).rejects.toBeInstanceOf(SoundsMissingError);
    await expect(p).rejects.toThrow(NEEDS_INTERNET);
    expect(renderJob()).toBeNull();
  });

  it('refuses when only some sounds are missing (a part would be silent)', async () => {
    setSampleSource(fakeSource({ fail: (path) => path.includes('kit') }));
    const s = styleWith([{ start: 0, length: BAR }]);
    await expect(renderWav(s, ['mainA'])).rejects.toBeInstanceOf(SoundsMissingError);
  });

  it('reports loading, then how far it is, and makes the file', async () => {
    setSampleSource(fakeSource());
    const s = styleWith([{ start: 0, length: BAR }], 8);
    const seen: string[] = [];
    let jobSeen = false;
    const blob = await renderWav(s, ['mainA'], 1, {
      onProgress: (p) => {
        seen.push(`${p.phase}:${p.done.toFixed(2)}`);
        if (renderJob()) jobSeen = true;
      },
    });
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBeGreaterThan(1000);
    expect(seen[0]).toBe('loading:0.00');
    expect(seen).toContain('rendering:0.00');
    expect(seen.at(-1)).toBe('rendering:1.00');
    const fractions = seen.filter((x) => x.startsWith('rendering')).map((x) => Number(x.split(':')[1]));
    expect(fractions.length).toBeGreaterThan(5);
    expect([...fractions].sort((a, b) => a - b)).toEqual(fractions);
    expect(jobSeen).toBe(true);
    expect(renderJob()).toBeNull();
  });

  it('stops when canceled, and saves nothing', async () => {
    setSampleSource(fakeSource());
    const s = styleWith([{ start: 0, length: BAR }], 8);
    const ctl = new AbortController();
    const p = renderWav(s, ['mainA'], 1, {
      signal: ctl.signal,
      onProgress: (x) => x.phase === 'rendering' && x.done > 0.3 && ctl.abort(),
    });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(renderJob()).toBeNull();
  });

  it('can be canceled from the job shown on the screen', async () => {
    setSampleSource(fakeSource());
    const s = styleWith([{ start: 0, length: BAR }], 8);
    const p = renderWav(s, ['mainA'], 1, {
      onProgress: (x) => {
        if (x.phase === 'rendering' && x.done > 0.3) renderJob()?.cancel();
      },
    });
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });
});
