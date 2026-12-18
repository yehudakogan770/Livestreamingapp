// The Build-up dialog's hooks for the library's EDM FX: a riser that ends on the drop, an impact on the 1.
import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { blankStyle } from '../app/files';
import { IMPACT_KEY, RISER_KEY, defaultBuildUp, makeBuildUp } from '../app/buildup';
import { fxKeySound, fxSoundIds } from './fx/fxSounds';

const BAR = PPQ * 4;

function style(tempo = 128): Style {
  const s = blankStyle('Build');
  s.tempo = tempo;
  s.sections = { mainB: { bars: 8, notes: {} }, mainC: { bars: 4, notes: {} } };
  return s;
}
const id = (s: Style, part: string) => s.tracks.find((t) => t.part === part)!.id;

describe('build-up with library FX', () => {
  it('lists risers and impacts for the dialog', () => {
    expect(fxSoundIds('riser')).toContain('fx-riser-white-4');
    expect(fxSoundIds('impact')).toContain('fx-impact-bigroom');
  });

  it('puts an FX riser on the riser key so it ends exactly on the drop', () => {
    for (const [riser, bars] of [
      ['fx-riser-white-4', 4],
      ['fx-riser-white-2', 2],
      ['fx-riser-white-8', 8],
    ] as const) {
      const s = style();
      const out = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), riser: { riserSoundId: riser } });
      const note = out.sections.mainB!.notes[id(s, 'rhythm2')]!.find((n) => n.pitch === RISER_KEY)!;
      expect(note.start).toBe(8 * BAR - bars * BAR);
      expect(note.start + note.length).toBe(8 * BAR);
      expect(out.tracks.find((t) => t.id === id(s, 'rhythm2'))!.keySounds![RISER_KEY]).toEqual(fxKeySound(riser));
    }
  });

  it('plays an FX impact on the 1 of the drop instead of the kit’s', () => {
    const s = style();
    const drum = id(s, 'rhythm1');
    const out = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), impact: { section: 'mainC', track: drum, soundId: 'fx-impact-bigroom' } });
    expect(out.sections.mainC!.notes[drum]!.some((n) => n.pitch === IMPACT_KEY && n.start === 0)).toBe(true);
    expect(out.tracks.find((t) => t.id === drum)!.keySounds![IMPACT_KEY]).toEqual(fxKeySound('fx-impact-bigroom'));
    // Without one the kit's impact stays.
    const plain = makeBuildUp(s, { ...defaultBuildUp(s, 'mainB'), impact: { section: 'mainC', track: drum } });
    expect(plain.tracks.find((t) => t.id === drum)!.keySounds?.[IMPACT_KEY]).toBeUndefined();
  });
});
