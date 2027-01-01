// A granular sound travels whole: its patch (with every grain setting) in the
// project file, and, when its sound is the device's own audio (a file, clip,
// recording or stem), that audio too. Plus its command and help entry.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blankStyle, projectBytes } from './files';
import { readProjectFile } from '../formats/project';
import { memoryPatchStore, newPatchId, saveUserPatch, setPatchStore, type UserPatch } from '../audio/synth/userPatches';
import { memoryAudioStore, setAudioStore } from '../store/audioStore';
import { GRAIN_PRESETS } from '../audio/synth/grainPresets';
import { docFrom, newGrain, randomize, toUserPatch } from './soundDesigner';
import { searchHelp } from './helpSearch';

describe('granular sounds in projects', () => {
  beforeEach(() => setPatchStore(memoryPatchStore()));
  afterEach(() => {
    setPatchStore(null);
    setAudioStore(null);
  });

  it('keeps every grain setting, and carries the sound’s own audio in the file', async () => {
    const audio = memoryAudioStore();
    setAudioStore(audio);
    const id = 'au-11111111-2222-3333-4444-555555555555';
    await audio.put({ id, name: 'My vocal.wav', type: 'audio/wav', bytes: new Uint8Array([1, 2, 3, 4]), created: 1 });
    const patch = { ...GRAIN_PRESETS[0]!.patch, grain: { ...newGrain(id), name: 'My vocal', freeze: true, snap: 'minor' as const, mode: 'formant' as const } };
    const u: UserPatch = { id: newPatchId(), name: 'Vocal Cloud', group: 'Synth Pad', patch, created: 1, updated: 2 };
    const kept = await saveUserPatch(u);
    expect(kept.patch.grain).toEqual(patch.grain);
    const s = blankStyle('Granular');
    s.tracks[3]!.voice = kept.id;
    const read = readProjectFile(await projectBytes(s))!;
    expect((read.synths as UserPatch[])[0]!.patch.grain).toEqual(patch.grain);
    expect(read.audio.map((a) => a.id)).toEqual([id]);
  });

  it('opens a granular preset as a copy to edit, and Randomize keeps it granular', () => {
    const d = docFrom('g-vocal-stutter')!;
    expect(d.name).toBe('Vocal Stutter Copy');
    expect(d.patch.grain?.source).toContain('y-vox-lead');
    const r = randomize(d.patch, 0.5, () => 0.7);
    expect(r.grain).toBeDefined();
    expect(r.grain!.size).not.toBe(d.patch.grain!.size);
    expect(toUserPatch(d, true).patch.grain?.source).toBe(d.patch.grain!.source);
  });

  it('is found by help search', () => {
    expect(searchHelp('granular')[0]?.entry.id).toBe('granular');
    expect(searchHelp('freeze a sound into a pad')[0]?.entry.id).toBe('granular');
  });
});
