import { describe, expect, it } from 'vitest';
import type { AudioClip } from '../model';
import { defaultTune, isTuned, repairTune, tuneSettings } from './tune';
import { clipRender, repairAudioTracks, songTime } from './audioTracks';
import { needsRender } from './warp';

const clip = (patch: Partial<AudioClip> = {}): AudioClip => ({
  id: 'c1',
  name: 'Vocal',
  audio: 'a1',
  bar: 0,
  offset: 0,
  in: 0,
  length: 4,
  gain: 0,
  fadeIn: 0,
  fadeOut: 0,
  mute: false,
  ...patch,
});
const time = songTime({ beatsPerBar: 4, beatUnit: 4, tempo: 120 }, [{ id: 'p', section: 'mainA', bars: 8, chords: [] }]);

describe('Tune on an audio clip', () => {
  it('starts in the style’s Scale lock key, else C major', () => {
    expect(defaultTune({ scale: { root: 9, scale: 'minor', snap: false, fold: false } })).toMatchObject({ on: true, root: 9, scale: 'minor' });
    expect(defaultTune({})).toMatchObject({ root: 0, scale: 'major' });
  });

  it('is made through the renderer only while on, with its settings in the key', () => {
    const off = clip({ tune: { ...defaultTune({}), on: false } });
    expect(isTuned(off)).toBe(false);
    expect(needsRender(off)).toBe(false);
    expect(clipRender(time, off)).toBeNull();
    const on = clip({ tune: defaultTune({}) });
    const r = clipRender(time, on)!;
    expect(r.tune).toMatchObject({ root: 0, amount: 0.85, speed: 0.65, shift: 0 });
    const hard = clipRender(time, clip({ tune: { ...defaultTune({}), speed: 0 } }))!;
    expect(hard.key).not.toBe(r.key);
    // Transposed afterwards: the tuner is told, so the voice still lands in key.
    expect(tuneSettings(on, 2)?.shift).toBe(2);
    expect(clipRender(time, clip({ tune: defaultTune({}), pitch: 2 }))!.tune?.shift).toBe(2);
  });

  it('is kept through saving and opening, and broken values are mended', () => {
    const [track] = repairAudioTracks([{ id: 't', name: 'Vox', clips: [clip({ tune: { on: true, root: 14, scale: 'dorian', amount: 3, speed: -1 } })] }])!;
    expect(track!.clips[0]!.tune).toEqual({ on: true, root: 2, scale: 'dorian', amount: 1, speed: 0 });
    expect(repairTune({ on: true, scale: 'nope' })).toMatchObject({ scale: 'major', root: 0 });
    expect(repairTune('x')).toBeUndefined();
  });
});
