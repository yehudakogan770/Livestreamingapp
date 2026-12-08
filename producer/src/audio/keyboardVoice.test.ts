import { describe, expect, it } from 'vitest';
import { VOICE_KINDS, isKeyboardVoice, keyboardVoiceFallback, keyboardVoiceId, keyboardVoiceInfo, keyboardVoiceNumbers, parseKeyboardVoice } from './keyboardVoice';
import { soundDef } from './bank';
import { SAMPLED } from './sampled';
import { cleanKeyboardVoices } from '../play/keyboardVoices';
import { blankStyle, soundMatch } from '../app/files';
import { readSty, styleToSty } from '../formats/sty';

describe('keyboard voices', () => {
  it('carry their numbers and kind in the sound id', () => {
    const id = keyboardVoiceId({ msb: 8, lsb: 2, program: 48, kind: 'Strings' });
    expect(id).toBe(`kv-8-2-48-${VOICE_KINDS.indexOf('Strings')}`);
    expect(parseKeyboardVoice(id)).toEqual({ msb: 8, lsb: 2, program: 48, kind: 'Strings' });
    expect(isKeyboardVoice(id)).toBe(true);
    expect(isKeyboardVoice('s-grand')).toBe(false);
    expect(parseKeyboardVoice('kv-128-0-0-0')).toBeUndefined();
    expect(parseKeyboardVoice('kv-0-0-0-99')).toBeUndefined();
    // Out-of-range numbers are kept to 0–127.
    expect(parseKeyboardVoice(keyboardVoiceId({ msb: 300, lsb: -1, program: 127.4, kind: 'Pad' }))).toEqual({ msb: 127, lsb: 0, program: 127, kind: 'Pad' });
  });

  it('fall back to the nearest built-in sound of their kind', () => {
    for (const kind of VOICE_KINDS) {
      const fb = keyboardVoiceFallback(keyboardVoiceId({ msb: 8, lsb: 0, program: 0, kind }));
      const s = SAMPLED.find((x) => x.id === fb);
      expect(s, kind).toBeDefined();
      expect(s!.drums).toBe(kind === 'Drum kits');
    }
    // The same General MIDI program when there is one.
    const strings = SAMPLED.find((s) => s.category === 'Strings')!;
    expect(keyboardVoiceFallback(keyboardVoiceId({ msb: 8, lsb: 0, program: strings.match.program, kind: 'Strings' }))).toBe(
      SAMPLED.find((s) => s.category === 'Strings' && s.match.program === strings.match.program)!.id,
    );
    // The bank plays it (so playback, loading and rendering work with no keyboard).
    const id = keyboardVoiceId({ msb: 104, lsb: 3, program: 10, kind: 'Piano' });
    expect(soundDef(id)?.category).toBe('Piano');
    expect(keyboardVoiceFallback('s-grand')).toBeUndefined();
  });

  it('show as sounds named by the player, or by their numbers', () => {
    const id = keyboardVoiceId({ msb: 8, lsb: 0, program: 41, kind: 'Strings' });
    expect(keyboardVoiceInfo(id, ' My Strings ')).toMatchObject({ id, name: 'My Strings', category: 'Strings', drums: false, match: { msb: 8, lsb: 0, program: 41 } });
    expect(keyboardVoiceInfo(id)!.name).toBe('Keyboard voice 8/0/42');
    expect(keyboardVoiceNumbers({ msb: 8, lsb: 0, program: 41, kind: 'Strings' })).toBe('Bank 8 / 0, voice 42');
  });

  it('keeps only well-formed entries in the saved list', () => {
    const id = keyboardVoiceId({ msb: 8, lsb: 0, program: 41, kind: 'Strings' });
    expect(cleanKeyboardVoices([{ id, name: 'A' }, { id, name: 'B' }, { id: 's-grand', name: 'x' }, null, 'x', { id: 'kv-1-2-3-0' }])).toEqual([
      { id, name: 'A' },
      { id: 'kv-1-2-3-0', name: '' },
    ]);
    expect(cleanKeyboardVoices('nope')).toEqual([]);
  });

  it('save into the style with their exact bank and program', () => {
    const id = keyboardVoiceId({ msb: 8, lsb: 2, program: 48, kind: 'Strings' });
    expect(soundMatch(id)).toEqual({ msb: 8, lsb: 2, program: 48 });
    expect(soundMatch('s-grand')).toEqual(SAMPLED.find((s) => s.id === 's-grand')!.match);
    const style = blankStyle('Expansion');
    const pad = style.tracks.find((t) => t.part === 'pad')!;
    pad.voice = id;
    style.sections = { mainA: { bars: 1, notes: { [pad.id]: [{ id: 'n', pitch: 60, start: 0, length: 480, velocity: 100 }] } } };
    const seen: { program: number; msb: number; lsb: number }[] = [];
    readSty(styleToSty(style, soundMatch), {
      voiceFor: (m, part) => {
        if (part === 'pad') seen.push(m);
        return 's-grand';
      },
    });
    expect(seen[0]).toMatchObject({ msb: 8, lsb: 2, program: 48 });
  });
});
