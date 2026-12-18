import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adoptAudio, audioStore, audioType, fromBase64, memoryAudioStore, packAudio, readProjectAudio, setAudioStore, toBase64 } from './audioStore';
import { blankStyle, openFile, projectBytes } from '../app/files';
import { readProjectFile } from '../formats/project';
import { makeAudioTrack } from '../app/audioTracks';
import type { Style } from '../model';

describe('the audio tracks’ audio in project files', () => {
  beforeEach(() => setAudioStore(memoryAudioStore()));
  afterEach(() => setAudioStore(null));

  it('base64 round-trips any bytes', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => (i * 37) & 255);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it('saves the song’s audio in the project and brings it to another device, with its clips', async () => {
    const wav = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4, 5]);
    await audioStore().put({ id: 'au-take1', name: 'Vocal take 1', type: 'audio/wav', bytes: wav, created: 1 });
    await audioStore().put({ id: 'au-unused', name: 'Other song', type: 'audio/wav', bytes: wav, created: 1 });
    const style: Style = {
      ...blankStyle('With vocals'),
      audioTracks: [
        {
          ...makeAudioTrack([]),
          id: 'a1',
          name: 'Lead vocal',
          volume: 0.7,
          pan: -0.2,
          clips: [{ id: 'c1', name: 'Verse', audio: 'au-take1', takes: ['au-gone', 'au-take1'], bar: 4, offset: 0.25, in: 0.1, length: 3, gain: -2, fadeIn: 0.05, fadeOut: 0.5, mute: false }],
        },
      ],
    };
    const bytes = await projectBytes(style);
    const read = readProjectFile(bytes)!;
    expect(read.style.audioTracks).toEqual(style.audioTracks);
    // Only what the song uses and this device has.
    expect(read.audio.map((a) => a.id)).toEqual(['au-take1']);

    // Another device: nothing kept yet.
    setAudioStore(memoryAudioStore());
    const opened = await openFile(new File([bytes as BlobPart], 'With vocals.lumbeat'));
    expect(opened.style.audioTracks![0]!.clips[0]!.audio).toBe('au-take1');
    const kept = await audioStore().get('au-take1');
    expect(kept?.bytes).toEqual(wav);
    expect(kept?.name).toBe('Vocal take 1');
    expect(await audioStore().get('au-unused')).toBeUndefined();
  });

  it('leaves out audio that is not here, keeps what is already here, and reads only well-formed entries', async () => {
    expect(await packAudio(['au-nope'])).toEqual([]);
    await audioStore().put({ id: 'au-1', name: 'Mine', type: 'audio/wav', bytes: new Uint8Array([1]), created: 1 });
    expect(await adoptAudio([{ id: 'au-1', name: 'Theirs', type: 'audio/wav', data: toBase64(new Uint8Array([9])) }])).toBe(0);
    expect((await audioStore().get('au-1'))?.bytes).toEqual(new Uint8Array([1]));
    expect(readProjectAudio([{ id: '../x', name: 'a', type: 'b', data: '' }, { id: 'au-2', name: 'a', type: 'audio/wav', data: 'AA==' }, 3]).map((a) => a.id)).toEqual(['au-2']);
    expect(readProjectAudio('x')).toEqual([]);
  });

  it('a project without audio tracks has no audio in it', async () => {
    const text = new TextDecoder().decode(await projectBytes(blankStyle('Plain')));
    expect(text).not.toContain('"audio"');
    expect(readProjectFile(text)!.audio).toEqual([]);
    expect(readProjectFile(text)!.style.audioTracks).toBeUndefined();
  });

  it('knows sound files’ types by their names', () => {
    expect(audioType('take.WAV')).toBe('audio/wav');
    expect(audioType('beat.mp3')).toBe('audio/mpeg');
    expect(audioType('x.flac')).toBe('audio/flac');
    expect(audioType('x.ogg', 'audio/ogg; codecs=vorbis')).toBe('audio/ogg; codecs=vorbis');
  });
});
