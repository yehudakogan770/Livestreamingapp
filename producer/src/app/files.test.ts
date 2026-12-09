import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { FakeBuffer, FakeBufferSource, FakeContext } from '../audio/fakeAudio';
import { fakeSource } from '../audio/fakeSamples';
import { setSampleSource } from '../audio/sampler';
import { NEEDS_INTERNET, SoundsMissingError } from '../audio/needed';
import { blankStyle, renderJob, renderPieces, renderSongWav, renderStems, renderWav, sectionNotes, songClock, stemsFileName, stemsOf } from './files';
import { crc32 } from './zip';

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

/** As FakeOffline, but the file has sound once any note was played in it. */
class FakeLoud extends FakeOffline {
  override async startRendering() {
    const buf = await super.startRendering();
    if (this.created.some((n) => n instanceof FakeBufferSource)) for (let c = 0; c < buf.numberOfChannels; c++) buf.getChannelData(c).fill(0.1);
    return buf;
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

  it('draws a song part with its own tempo at that tempo (the file is longer)', async () => {
    setSampleSource(fakeSource());
    const s = styleWith([{ start: 0, length: BAR }], 1);
    // 24-bit stereo at 48 kHz: 6 bytes a frame after the 44-byte header; 0.05 s lead and 2.5 s tail.
    const frames = async () => ((await renderSongWav(s)).size - 44) / 6;
    s.song = [
      { id: 'a', section: 'mainA', bars: 2, chords: [] },
      { id: 'b', section: 'mainA', bars: 2, chords: [] },
    ];
    expect(await frames()).toBe(Math.ceil((0.05 + 8 + 2.5) * 48000));
    s.song[1] = { ...s.song[1]!, tempo: 60 };
    // Two bars at 120 (4 s), two at 60 (8 s).
    expect(await frames()).toBe(Math.ceil((0.05 + 12 + 2.5) * 48000));
    const clock = songClock(s, s.song);
    expect(clock(2 * BAR)).toBeCloseTo(4);
    expect(clock(3 * BAR)).toBeCloseTo(8);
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

describe('each part as its own file', () => {
  function fullStyle(): Style {
    const s = blankStyle('Parts');
    const notes: Record<string, { id: string; pitch: number; start: number; length: number; velocity: number }[]> = {};
    s.tracks.forEach((t, i) => (notes[t.id] = i === 6 ? [] : [{ id: `n${i}`, pitch: 48 + i, start: i * 60, length: 240, velocity: 100 }]));
    s.sections = { mainA: { bars: 2, notes } };
    return s;
  }

  it('lists the parts heard that have notes, in the keyboard order', () => {
    const s = fullStyle();
    const { notes } = sectionNotes(s, ['mainA']);
    const stems = stemsOf(s, notes);
    // Phrase 1 has no notes: left out.
    expect(stems.map((x) => x.name)).toEqual(['1 Rhythm 1', '2 Rhythm 2', '3 Bass', '4 Chord 1', '5 Chord 2', '6 Pad', '8 Phrase 2']);
    for (const st of stems) expect(st.notes.every((n) => n.track === st.track)).toBe(true);
    // Muted parts are left out, and with one soloed only it (as in the mix).
    s.tracks[1]!.mute = true;
    expect(stemsOf(s, notes).map((x) => x.name)).not.toContain('2 Rhythm 2');
    s.tracks[2]!.solo = true;
    expect(stemsOf(s, notes).map((x) => x.name)).toEqual(['3 Bass']);
  });

  it('names a second track on the same part after the track', () => {
    const s = fullStyle();
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    s.tracks.push({ ...bass, id: 'bass2', name: 'Slap/Bass' });
    s.sections.mainA!.notes.bass2 = [{ id: 'x', pitch: 40, start: 0, length: 100, velocity: 90 }];
    const names = stemsOf(s, sectionNotes(s, ['mainA']).notes).map((x) => x.name);
    expect(names.filter((n) => n.startsWith('3 '))).toEqual(['3 Bass', '3 SlapBass']);
  });

  it('splits a long file into pieces that join exactly, each starting early enough for the notes still heard', () => {
    const rate = 48000;
    const frames = rate * 120;
    const spans = [
      { at: 1, until: 5 },
      { at: 30, until: 70 }, // a long held note across the first boundary (40 s)
      { at: 79, until: 82 }, // over before the second boundary (80 s) minus settling
      { at: 78.5, until: 81 },
    ];
    const pieces = renderPieces(frames, rate, spans, 3);
    expect(pieces).toHaveLength(3);
    expect(pieces[0]).toEqual({ from: 0, keep: 0, to: pieces[1]!.keep });
    expect(pieces[1]!.to).toBe(pieces[2]!.keep);
    expect(pieces[2]!.to).toBe(frames);
    for (const p of pieces) {
      expect(p.keep % 128).toBe(0);
      expect(p.from % 128).toBe(0);
      expect(p.from).toBeLessThanOrEqual(p.keep);
    }
    // The held note from 30 s still sounds at 40 s: the second piece starts with it.
    expect(pieces[1]!.from).toBeLessThanOrEqual(30 * rate);
    // At 80 s the notes from 78.5 s still ring: the third piece starts there; nothing earlier is needed.
    expect(pieces[2]!.from).toBeLessThanOrEqual(78.5 * rate);
    expect(pieces[2]!.from).toBeGreaterThan(70 * rate);
    // Drums all the way (each rings 13 s at most): a piece reaches back only to the hits still ringing at its boundary.
    const drums = Array.from({ length: 240 }, (_, i) => ({ at: i * 0.5, until: i * 0.5 + 13 }));
    const dense = renderPieces(frames, rate, drums, 3);
    expect(dense[1]!.from).toBeGreaterThan((40 - 13.6) * rate);
    expect(dense[2]!.from).toBeGreaterThan((80 - 13.6) * rate);
    // One piece asked for, or a very short file: drawn whole.
    expect(renderPieces(frames, rate, spans, 1)).toEqual([{ from: 0, keep: 0, to: frames }]);
    expect(renderPieces(500, rate, spans, 4)).toEqual([{ from: 0, keep: 0, to: 500 }]);
  });

  describe('the .zip', () => {
    beforeEach(() => {
      vi.stubGlobal('OfflineAudioContext', FakeOffline);
    });
    afterEach(() => {
      setSampleSource(null);
      vi.unstubAllGlobals();
    });

    it('holds the full mix and each part with notes, all the same length', async () => {
      vi.stubGlobal('OfflineAudioContext', FakeLoud);
      setSampleSource(fakeSource());
      const s = fullStyle();
      const seen: number[] = [];
      const zip = await renderStems(s, ['mainA'], 1, { onProgress: (p) => p.phase === 'rendering' && seen.push(p.done) });
      expect(zip.type).toBe('application/zip');
      const buf = new Uint8Array(await zip.arrayBuffer());
      const v = new DataView(buf.buffer);
      const end = buf.length - 22;
      const count = v.getUint16(end + 10, true);
      let p = v.getUint32(end + 16, true);
      const files: { name: string; size: number }[] = [];
      for (let i = 0; i < count; i++) {
        const size = v.getUint32(p + 24, true);
        const len = v.getUint16(p + 28, true);
        const at = v.getUint32(p + 42, true);
        const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + len));
        const data = buf.subarray(at + 30 + v.getUint16(at + 26, true), at + 30 + v.getUint16(at + 26, true) + size);
        expect(crc32(data)).toBe(v.getUint32(p + 16, true));
        expect(new TextDecoder().decode(data.subarray(0, 4))).toBe('RIFF');
        files.push({ name, size });
        p += 46 + len;
      }
      expect(files.map((f) => f.name)).toEqual(['Full mix.wav', '1 Rhythm 1.wav', '2 Rhythm 2.wav', '3 Bass.wav', '4 Chord 1.wav', '5 Chord 2.wav', '6 Pad.wav', '8 Phrase 2.wav']);
      // Every file the same length, so they line up.
      expect(new Set(files.map((f) => f.size)).size).toBe(1);
      expect([...seen].sort((a, b) => a - b)).toEqual(seen);
      expect(seen.at(-1)).toBe(1);
      expect(stemsFileName(s)).toBe('Parts (parts).zip');
      expect(stemsFileName(s, true)).toBe('Parts (song parts).zip');
      expect(renderJob()).toBeNull();
    });

    it('leaves out a part that comes out silent', async () => {
      setSampleSource(fakeSource());
      const zip = await renderStems(fullStyle(), ['mainA']);
      // The plain fake draws silence: only the mix is left.
      const buf = new Uint8Array(await zip.arrayBuffer());
      expect(new DataView(buf.buffer).getUint16(buf.length - 22 + 10, true)).toBe(1);
    });
  });
});
