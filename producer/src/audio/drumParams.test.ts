import { describe, expect, it } from 'vitest';
import type { Track } from '../model';
import { noteVelocity } from '../model';
import {
  DRUM_PARAMS,
  DRUM_PARAM,
  SETUP_KEYS,
  attackSeconds,
  clampParam,
  cutoffHz,
  decaySeconds,
  drumValue,
  drumValues,
  editedKeys,
  keyEdited,
  keyTone,
  panOf,
  parseDrumValue,
  repairDrumSetup,
  resonanceQ,
  showDrumValue,
  toneRing,
  withDrumValue,
  withKeyValues,
} from './drumParams';

const drums = (extra: Partial<Track> = {}): Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'> => ({ follow: 'fixed', ...extra });

describe('Drum Setup parameters', () => {
  it('has every per-key parameter of the keyboard, with its range and default', () => {
    expect(DRUM_PARAMS.map((p) => p.id)).toEqual([
      'level',
      'pan',
      'reverb',
      'chorus',
      'variation',
      'coarse',
      'fine',
      'cutoff',
      'resonance',
      'attack',
      'decay',
      'group',
      'keyOff',
    ]);
    for (const p of DRUM_PARAMS) {
      expect(p.def).toBeGreaterThanOrEqual(p.min);
      expect(p.def).toBeLessThanOrEqual(p.max);
      if (p.relative) expect([p.min, p.max, p.def]).toEqual([-64, 63, 0]);
    }
    expect(DRUM_PARAM.level).toMatchObject({ min: 0, max: 127, def: 127, nrpn: 0x1a });
    expect(DRUM_PARAM.pan).toMatchObject({ min: 0, max: 127, def: 64, nrpn: 0x1c });
    expect(DRUM_PARAM.group.nrpn).toBeUndefined();
    expect(DRUM_PARAM.keyOff.nrpn).toBeUndefined();
    expect(SETUP_KEYS).not.toContain('level');
    // Each page as on the keyboard.
    expect(DRUM_PARAMS.filter((p) => p.page === 'mix').map((p) => p.name)).toEqual(['Volume', 'Pan', 'Reverb Depth', 'Chorus Depth', 'DSP Depth']);
    expect(DRUM_PARAMS.filter((p) => p.page === 'tone').map((p) => p.short)).toEqual(['Coarse', 'Fine', 'Cutoff', 'Resonance', 'Attack', 'Decay']);
  });

  it('shows and reads values the way the keyboard writes them', () => {
    expect(showDrumValue('pan', 64)).toBe('C');
    expect(showDrumValue('pan', 1)).toBe('L63');
    expect(showDrumValue('pan', 127)).toBe('R63');
    expect(showDrumValue('pan', 0)).toBe('Rnd');
    expect(showDrumValue('coarse', 12)).toBe('+12');
    expect(showDrumValue('coarse', -5)).toBe('\u22125');
    expect(parseDrumValue('coarse', '\u22125')).toBe(-5);
    expect(showDrumValue('group', 0)).toBe('Kit');
    expect(showDrumValue('keyOff', 1)).toBe('On');
    expect(parseDrumValue('pan', 'L20')).toBe(44);
    expect(parseDrumValue('pan', 'r 5')).toBe(69);
    expect(parseDrumValue('pan', 'c')).toBe(64);
    expect(parseDrumValue('pan', 'Rnd')).toBe(0);
    expect(parseDrumValue('coarse', '+70')).toBe(63);
    expect(parseDrumValue('coarse', '-12')).toBe(-12);
    expect(parseDrumValue('keyOff', 'on')).toBe(1);
    expect(parseDrumValue('group', 'kit')).toBe(0);
    expect(parseDrumValue('level', 'loud')).toBeNull();
    expect(parseDrumValue('level', '')).toBeNull();
    expect(clampParam('level', NaN)).toBe(127);
    expect(clampParam('fine', 3.6)).toBe(4);
  });

  it('keeps only values changed from their defaults', () => {
    let t: Pick<Track, 'follow' | 'drumLevel' | 'drumSetup'> = drums();
    t = { ...t, ...withDrumValue(t, 38, 'coarse', 5) };
    t = { follow: 'fixed', ...withDrumValue(t, 38, 'level', 90) };
    expect(t.drumSetup).toEqual({ 38: { coarse: 5 } });
    expect(t.drumLevel).toEqual({ 38: 90 });
    expect(drumValue(t, 38, 'coarse')).toBe(5);
    expect(drumValue(t, 36, 'coarse')).toBe(0);
    expect(drumValues(t, 38).pan).toBe(64);
    expect(keyEdited(t, 38)).toBe(true);
    expect(editedKeys(t)).toEqual([38]);
    // Back to the default: the key is left out again.
    t = { follow: 'fixed', ...withDrumValue(t, 38, 'coarse', 0) };
    t = { follow: 'fixed', ...withDrumValue(t, 38, 'level', 127) };
    expect(t).toEqual({ follow: 'fixed' });
    expect(editedKeys(t)).toEqual([]);
    // A whole key at once; missing values go back to the defaults.
    const pasted = withKeyValues({ drumSetup: { 42: { pan: 20 } } }, 42, { cutoff: -10, group: 3 });
    expect(pasted).toEqual({ drumSetup: { 42: { cutoff: -10, group: 3 } } });
  });

  it('repairs what a saved style or file has, keeping old styles loading', () => {
    expect(repairDrumSetup(undefined)).toBeUndefined();
    expect(repairDrumSetup([1, 2])).toBeUndefined();
    expect(
      repairDrumSetup({
        38: { pan: 30, coarse: 99, cutoff: 'dark', fine: 0, nope: 4 },
        200: { pan: 10 },
        x: { pan: 10 },
        40: { fine: 0 },
        42: { keyOff: 1, group: 1.4 },
      }),
    ).toEqual({ 38: { pan: 30, coarse: 63 }, 42: { keyOff: 1, group: 1 } });
  });

  it('a level is a volume (applied by the engine), 0 still leaves the key out', () => {
    expect(noteVelocity({ drumLevel: { 36: 64 } }, 36, 100)).toBe(100);
    expect(noteVelocity({ drumLevel: { 36: 0 } }, 36, 100)).toBe(0);
    expect(keyTone(drums({ drumLevel: { 36: 64 } }), 36)?.gain).toBeCloseTo((64 / 127) ** 2);
  });
});

describe('what the values do to the sound', () => {
  it('leaves a key as it was when nothing is changed, and parts that follow the chord alone', () => {
    expect(keyTone(drums(), 38)).toBeUndefined();
    expect(keyTone({ follow: 'chord', drumSetup: { 38: { coarse: 3 } } }, 38)).toBeUndefined();
  });

  it('turns every value into sound', () => {
    const tone = keyTone(
      drums({
        drumLevel: { 38: 127 },
        drumSetup: {
          38: { pan: 1, reverb: 64, chorus: 127, variation: 32, coarse: -12, fine: 10, cutoff: -16, resonance: 16, attack: 14, decay: -8, group: 2, keyOff: 1 },
        },
      }),
      38,
    )!;
    expect(tone).toMatchObject({ key: 38, gain: 1, pan: -1, cents: -1190, group: 2, keyOff: true });
    expect(tone.reverb).toBeCloseTo(64 / 127);
    expect(tone.chorus).toBe(1);
    expect(tone.variation).toBeCloseTo(32 / 127);
    expect(tone.cutoff).toBeCloseTo(4500);
    expect(tone.q).toBeCloseTo(Math.SQRT2);
    expect(tone.attack).toBeCloseTo(0.004);
    expect(tone.decay).toBeCloseTo(1);
    expect(tone.bright).toBeUndefined();
  });

  it('maps the ranges sensibly', () => {
    expect(cutoffHz(0)).toBe(18000);
    expect(cutoffHz(-64)).toBeCloseTo(70.3, 0);
    expect(resonanceQ(0)).toBeCloseTo(Math.SQRT1_2);
    expect(resonanceQ(63)).toBeGreaterThan(10);
    expect(attackSeconds(0)).toBe(0);
    expect(attackSeconds(-30)).toBe(0);
    expect(attackSeconds(63)).toBeCloseTo(0.512, 2);
    expect(decaySeconds(0)).toBeUndefined();
    expect(decaySeconds(20)).toBeUndefined();
    expect(decaySeconds(-64)).toBeCloseTo(0.0078, 3);
    expect(panOf(64)).toBe(0);
    expect(panOf(127)).toBe(1);
    expect(panOf(0)).toBe('random');
    // A raised cutoff brightens (a high shelf), with no low-pass.
    const bright = keyTone(drums({ drumSetup: { 42: { cutoff: 63 } } }), 42)!;
    expect(bright.bright).toBeCloseTo(9);
    expect(bright.cutoff).toBeUndefined();
    // Resonance alone: a resonant low-pass high up.
    expect(keyTone(drums({ drumSetup: { 42: { resonance: 32 } } }), 42)!.cutoff).toBe(16000);
  });

  it('works out how long a shaped hit rings', () => {
    expect(toneRing(undefined, 1)).toBe(1);
    const down = keyTone(drums({ drumSetup: { 38: { coarse: -12 } } }), 38);
    expect(toneRing(down, 1)).toBeCloseTo(2);
    const short = keyTone(drums({ drumSetup: { 49: { decay: -24 } } }), 49);
    expect(toneRing(short, 3)).toBeCloseTo(0.25);
  });
});
