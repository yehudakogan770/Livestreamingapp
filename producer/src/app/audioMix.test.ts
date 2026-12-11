import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { FakeBuffer, FakeBufferSource, FakeContext } from '../audio/fakeAudio';
import { fakeSource } from '../audio/fakeSamples';
import { setSampleSource } from '../audio/sampler';
import { blankStyle, renderSongMp3, renderSongStems, renderSongWav } from './files';
import { AudioMissingError, addBuffers, audioStemName, softClip } from './audioMix';
import { makeAudioTrack } from './audioTracks';
import { forgetAudio, keepLoaded } from '../play/audioBuffers';
import { memoryAudioStore, setAudioStore } from '../store/audioStore';
import { mp3Frames } from './mp3';

/** An OfflineAudioContext for jsdom: the file has sound (0.1) once anything was played in it. */
class FakeOffline extends FakeContext {
  constructor(
    readonly numberOfChannels: number,
    readonly length: number,
    sampleRate: number,
  ) {
    super(sampleRate);
  }
  suspend() {
    return new Promise<void>(() => undefined);
  }
  resume() {
    return Promise.resolve();
  }
  async startRendering() {
    const buf = new FakeBuffer(this.numberOfChannels, this.length, this.sampleRate);
    if (this.created.some((n) => n instanceof FakeBufferSource)) for (let c = 0; c < buf.numberOfChannels; c++) buf.getChannelData(c).fill(0.1);
    return buf;
  }
}
// No suspend: each file drawn in one go.
delete (FakeOffline.prototype as { suspend?: unknown }).suspend;

class FakeAudioBuffer extends FakeBuffer {
  constructor(o: { numberOfChannels: number; length: number; sampleRate: number }) {
    super(o.numberOfChannels, o.length, o.sampleRate);
  }
}

/** A one-bar song (2 s at 120) with one audio clip of `seconds` from bar 1. */
function songWithVocal(seconds: number): Style {
  const s = blankStyle('Vocals');
  const bass = s.tracks.find((t) => t.part === 'bass')!;
  s.sections = { mainA: { bars: 1, notes: { [bass.id]: [{ id: 'n', pitch: 40, start: 0, length: PPQ, velocity: 100 }] } } };
  s.song = [{ id: 'p', section: 'mainA', bars: 1, chords: [''] }];
  s.audioTracks = [
    {
      ...makeAudioTrack([]),
      id: 'a1',
      name: 'Lead vocal',
      clips: [{ id: 'c1', name: 'Verse', audio: 'au-vox', bar: 0, offset: 0.5, in: 0, length: seconds, gain: 0, fadeIn: 0, fadeOut: 0, mute: false }],
    },
  ];
  return s;
}

describe('the song’s audio tracks in the exports', () => {
  beforeEach(() => {
    vi.stubGlobal('OfflineAudioContext', FakeOffline);
    vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
    setSampleSource(fakeSource());
    setAudioStore(memoryAudioStore());
    keepLoaded('au-vox', new FakeBuffer(1, 48000 * 10, 48000) as unknown as AudioBuffer);
  });
  afterEach(() => {
    setSampleSource(null);
    setAudioStore(null);
    forgetAudio('au-vox');
    vi.unstubAllGlobals();
  });

  it('makes the song file long enough for a clip that goes on past the song’s end', async () => {
    // The song: 2 s, plus 0.05 s lead and 2.5 s of tail. The clip: from 0.5 s for 6 s.
    const frames = async (s: Style) => ((await renderSongWav(s)).size - 44) / 6;
    expect(await frames(songWithVocal(1))).toBe(Math.ceil((0.05 + 2 + 2.5) * 48000));
    expect(await frames(songWithVocal(6))).toBe(Math.ceil((0.05 + 0.5 + 6 + 0.05) * 48000));
  });

  it('saves the song as an MP3 with its audio', async () => {
    const blob = await renderSongMp3(songWithVocal(1), undefined, 192);
    expect(blob.type).toBe('audio/mpeg');
    const f = mp3Frames(new Uint8Array(await blob.arrayBuffer()));
    expect(f.bitrate).toBe(192);
    expect(f.channels).toBe(2);
    // About 4.55 s: some 190 frames of 1152 samples.
    expect(f.count).toBeGreaterThan(185);
  });

  it('gives each audio track its own file beside the parts’, all the same length', async () => {
    const zip = new Uint8Array(await (await renderSongStems(songWithVocal(6))).arrayBuffer());
    const v = new DataView(zip.buffer);
    const end = zip.length - 22;
    const count = v.getUint16(end + 10, true);
    let p = v.getUint32(end + 16, true);
    const files: { name: string; size: number }[] = [];
    for (let i = 0; i < count; i++) {
      const len = v.getUint16(p + 28, true);
      files.push({ name: new TextDecoder().decode(zip.subarray(p + 46, p + 46 + len)), size: v.getUint32(p + 24, true) });
      p += 46 + len;
    }
    expect(files.map((f) => f.name)).toEqual(['Full mix.wav', '3 Bass.wav', 'A1 Lead vocal.wav']);
    expect(new Set(files.map((f) => f.size)).size).toBe(1);
  });

  it('says so instead of leaving out audio that isn’t on this device', async () => {
    const s = songWithVocal(1);
    s.audioTracks![0]!.clips[0]!.audio = 'au-elsewhere';
    await expect(renderSongWav(s)).rejects.toBeInstanceOf(AudioMissingError);
    // Muted, it is left out without a word.
    s.audioTracks![0]!.clips[0]!.mute = true;
    await expect(renderSongWav(s)).resolves.toBeInstanceOf(Blob);
  });
});

describe('adding audio to the mix', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('leaves quiet samples as they are and keeps loud ones under full scale', () => {
    expect(softClip(0.5)).toBe(0.5);
    expect(softClip(-0.9)).toBe(-0.9);
    expect(softClip(1.5)).toBeLessThan(1);
    expect(softClip(1.5)).toBeGreaterThan(0.9);
    expect(softClip(-3)).toBeGreaterThanOrEqual(-1);
    expect(softClip(0.95)).toBeGreaterThan(softClip(0.92));
  });

  it('adds two buffers into a longer one', () => {
    vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
    const a = new FakeBuffer(2, 4, 48000);
    a.getChannelData(0).set([0.1, 0.2, 0.3, 0.4]);
    const b = new FakeBuffer(1, 6, 48000);
    b.getChannelData(0).set([0.1, 0.1, 0.1, 0.1, 0.5, 0.6]);
    const out = addBuffers(a as unknown as AudioBuffer, b as unknown as AudioBuffer, 6, false);
    expect([...out.getChannelData(0)].map((x) => +x.toFixed(3))).toEqual([0.2, 0.3, 0.4, 0.5, 0.5, 0.6]);
    expect([...out.getChannelData(1)].map((x) => +x.toFixed(3))).toEqual([0.1, 0.1, 0.1, 0.1, 0.5, 0.6]);
  });

  it('names each audio track’s file after it, never twice the same', () => {
    const taken = new Set(['Full mix']);
    const t = { ...makeAudioTrack([]), name: 'Lead: vocal!' };
    expect(audioStemName(t, 0, taken)).toBe('A1 Lead vocal');
    expect(audioStemName({ ...t, name: '' }, 1, taken)).toBe('A2 Audio');
  });
});
