import { describe, expect, it } from 'vitest';
import type { TrackFx } from '../model';
import { editDistance, planForMaster, planForPart, readFx } from './fxWords';
import { ONE_KNOBS, setKnob, trackMix, withTraits } from '../audio/oneKnob';
import { repairTrackFx } from '../audio/mixFx';

const dry = { fx: undefined as TrackFx | undefined, reverb: 0.1 };

/** What a phrase must do to a dry part. */
type Check = (r: { fx: TrackFx | undefined; reverb: number }) => boolean;
const reverbUp: Check = (r) => r.reverb >= 0.35;
const delayOn: Check = (r) => (r.fx?.delay ?? 0) > 0.1;
const brighter: Check = (r) => (r.fx?.eq?.highGain ?? 0) > 1;
const darker: Check = (r) => !!r.fx?.eq && (r.fx.eq.highCut < 12000 || r.fx.eq.highGain < -1);
const driven: Check = (r) => !!r.fx?.drive?.on && r.fx.drive.amount >= 0.2;
const lofi: Check = (r) => !!r.fx?.eq && r.fx.eq.lowCut >= 100 && r.fx.eq.highCut <= 6000;
const punchy: Check = (r) => !!r.fx?.transient?.on && r.fx.transient.attack >= 0.3;
const tight: Check = (r) => !!r.fx?.transient?.on && r.fx.transient.sustain <= -0.3;
const compOn: Check = (r) => !!r.fx?.comp?.on;
const pumping: Check = (r) => !!r.fx?.duck?.on && r.fx.duck.amount >= 0.5;
const squashed: Check = (r) => !!r.fx?.multiband?.on && r.fx.multiband.depth >= 0.4;
const warmer: Check = (r) => !!r.fx?.eq && r.fx.eq.lowGain > 1 && !!r.fx.drive?.on;
const heavier: Check = (r) => (r.fx?.eq?.lowGain ?? 0) >= 2;
const thinner: Check = (r) => (r.fx?.eq?.lowCut ?? 20) >= 150;
const noReverb: Check = (r) => r.reverb === 0;
const noDrive: Check = (r) => !r.fx?.drive?.on;

const CASES: [string, Check[]][] = [
  ['wide shimmering reverb', [reverbUp, delayOn, brighter]],
  ['crunchy lo-fi', [driven, lofi]],
  ['tight punchy drums', [punchy, tight, compOn]],
  ['dark pumping pad', [darker, pumping]],
  ['huge reverb wash', [reverbUp]],
  ['lofi vinyl', [lofi, warmer]],
  ['telephone voice', [lofi, thinner]],
  ['old radio', [lofi, thinner]],
  ['warm analog tape', [warmer]],
  ['distorted and gritty', [driven]],
  ['bitcrushed 8-bit', [driven, lofi]],
  ['sidechain pump', [pumping]],
  ['sidechained to the kick', [pumping]],
  ['ducking pad', [pumping]],
  ['OTT', [squashed]],
  ['squashed and loud', [squashed]],
  ['in your face', [squashed, punchy]],
  ['bright and airy', [brighter]],
  ['crisp sparkle', [brighter]],
  ['muffled underwater', [darker]],
  ['filtered dark', [darker]],
  ['dub delay', [delayOn]],
  ['ping pong echoes', [delayOn]],
  ['punchy kick', [punchy]],
  ['snappy snare', [punchy]],
  ['knocking 808', [punchy, heavier]],
  ['boomy sub', [heavier]],
  ['thin and small', [thinner]],
  ['fat thick bass', [heavier, squashed]],
  ['glued drums', [compOn]],
  ['dry and tight', [noReverb, tight]],
  ['clean no distortion', [noDrive]],
  ['no reverb', [noReverb]],
  ['ethereal dreamy pad', [reverbUp, brighter]],
  ['dirty filthy dubstep growl', [driven]],
  ['spacey atmospheric lead', [reverbUp]],
  ['very punchy', [punchy]],
  ['aggressive', [squashed, driven]],
  ['reverbb', [reverbUp]],
  ['punchey drums', [punchy]],
  ['distortd', [driven]],
  ['shimmring', [reverbUp, brighter]],
  ['pumpin', [pumping]],
  ['vintage warm', [warmer]],
  ['gated tight', [tight]],
  ['deep dark moody', [darker, heavier]],
];

describe('Describe an effect: words into an effect chain', () => {
  it(`reads ${CASES.length} phrases into the right effects`, () => {
    const failed: string[] = [];
    for (const [text, checks] of CASES) {
      const plan = planForPart(text, dry);
      const r = { fx: plan.fx, reverb: plan.reverb };
      checks.forEach((c, i) => {
        if (!c(r)) failed.push(`${text} (check ${i + 1}): ${JSON.stringify(plan.reading.traits)} → ${plan.lines.join('; ')}`);
      });
      expect(plan.lines.length, text).toBeGreaterThan(0);
    }
    expect(failed).toEqual([]);
    expect(CASES.length).toBeGreaterThanOrEqual(40);
  });

  it('says what it understood and what it did not', () => {
    const r = readFx('wide shimmering flurble reverb');
    expect(r.understood).toEqual(['wide', 'shimmering', 'reverb']);
    expect(r.unknown).toEqual(['flurble']);
    expect(readFx('punchey').understood[0]).toBe('punchey (punchy)');
  });

  it('reads how much: "a bit", "very", "no", "less"', () => {
    const bit = readFx('a bit of reverb').traits.space!;
    const some = readFx('reverb').traits.space!;
    const very = readFx('very big reverb').traits.space!;
    expect(bit).toBeLessThan(some);
    expect(very).toBeGreaterThanOrEqual(some);
    expect(readFx('no reverb').traits.space).toBe(-1);
    expect(readFx('less drive').traits.crush).toBeLessThan(0);
    // Taking away wins over a word that adds it.
    expect(readFx('wide but no reverb').traits.space).toBeLessThan(0);
  });

  it('finds the part or the master in the words', () => {
    expect(readFx('tight punchy drums').target).toEqual({ kind: 'part', parts: ['rhythm2', 'rhythm1'] });
    expect(readFx('dark pumping pad').target).toEqual({ kind: 'part', parts: ['pad'] });
    expect(readFx('warm tape on the bass').target).toEqual({ kind: 'part', parts: ['bass'] });
    expect(readFx('glue the whole mix').target).toEqual({ kind: 'master' });
    expect(readFx('bright master').target).toEqual({ kind: 'master' });
    expect(readFx('crunchy').target).toBeNull();
  });

  it('keeps what the words do not touch, and the part’s One Knob settings', () => {
    const before = { fx: { comp: { on: true, threshold: -20, ratio: 8, attack: 1, release: 50, makeup: 6 }, knobs: { air: 0.5 } } as TrackFx, reverb: 0.2 };
    const plan = planForPart('dark pumping', before);
    expect(plan.fx?.comp).toEqual(before.fx.comp);
    expect(plan.fx?.knobs).toEqual({ air: 0.5 });
    expect(plan.fx?.duck?.on).toBe(true);
    expect(plan.reverb).toBe(0.2);
  });

  it('on the master: EQ, glue and multiband, and says what the master leaves out', () => {
    const plan = planForMaster('bright punchy loud with reverb', undefined);
    expect(plan.master.eq?.highGain).toBeGreaterThan(0);
    expect(plan.master.glue?.on).toBe(true);
    expect(plan.master.multiband?.on).toBe(true);
    // Gentler than on a part.
    expect(plan.master.glue!.ratio).toBeLessThanOrEqual(2.5);
    expect(plan.lines.some((l) => l.startsWith('Glue compressor'))).toBe(true);
  });

  it('every chain stays inside the mixer’s ranges (a file round trip keeps it as it is)', () => {
    for (const [text] of CASES) {
      const plan = planForPart(`extremely ${text}`, dry);
      expect(repairTrackFx(plan.fx), text).toEqual(plan.fx);
    }
  });

  it('forgives typing slips by edit distance', () => {
    expect(editDistance('reverb', 'reverb')).toBe(0);
    expect(editDistance('revreb', 'reverb')).toBe(1);
    expect(editDistance('abc', 'xyzabc', 2)).toBe(3);
  });

  it('reads a phrase fast', () => {
    const t = performance.now();
    for (let i = 0; i < 200; i++) planForPart('wide shimmering reverb with a touch of crunchy drive', dry);
    expect((performance.now() - t) / 200).toBeLessThan(5);
  });
});

describe('One Knob effects', () => {
  it('at 0 change nothing, and each knob moves several settings', () => {
    const own: TrackFx = { delay: 0.2 };
    expect(trackMix({ fx: own, reverb: 0.3 })).toEqual({ fx: own, reverb: 0.3 });
    for (const id of ONE_KNOBS) {
      const fx = setKnob(undefined, id, 0.8);
      const m = trackMix({ fx, reverb: 0.1 });
      const changed =
        Object.keys(m.fx ?? {}).filter((k) => k !== 'knobs').length + (m.reverb !== 0.1 ? 1 : 0) + (m.fx?.eq ? (Object.values(m.fx.eq).length > 0 ? 1 : 0) : 0);
      expect(changed, id).toBeGreaterThanOrEqual(1);
    }
    // Punch: the transient shaper and a compressor together.
    const punch = trackMix({ fx: setKnob(undefined, 'punch', 1), reverb: 0 }).fx!;
    expect(punch.transient?.attack).toBeGreaterThan(0.5);
    expect(punch.comp?.on).toBe(true);
    // Space: reverb and delay.
    const space = trackMix({ fx: setKnob(undefined, 'space', 1), reverb: 0.1 });
    expect(space.reverb).toBeGreaterThan(0.5);
    expect(space.fx?.delay).toBeGreaterThan(0);
  });

  it('are a layer: the part’s own settings stay as set, and the knobs add on top', () => {
    const own: TrackFx = {
      eq: { on: true, lowCut: 20, highCut: 20000, lowGain: 0, lowFreq: 100, midGain: 0, midFreq: 1000, midQ: 1, highGain: 2, highFreq: 8000 },
    };
    const fx = setKnob(own, 'air', 1)!;
    expect(fx.eq).toEqual(own.eq);
    expect(fx.knobs).toEqual({ air: 1 });
    const played = trackMix({ fx, reverb: 0 }).fx!;
    expect(played.eq!.highGain).toBeCloseTo(8);
    // The user's shelf keeps its frequency.
    expect(played.eq!.highFreq).toBe(8000);
    // Turning it back to 0 takes the knob away entirely.
    expect(setKnob(fx, 'air', 0)).toEqual(own);
    expect(setKnob(setKnob(undefined, 'air', 0.5), 'air', 0)).toBeUndefined();
  });

  it('a bigger knob does more, and knobs that share a setting add up', () => {
    const at = (v: number) => trackMix({ fx: setKnob(undefined, 'crush', v), reverb: 0 }).fx!.drive!.amount;
    expect(at(0.2)).toBeLessThan(at(0.6));
    expect(at(0.6)).toBeLessThan(at(1));
    const both = trackMix({ fx: setKnob(setKnob(undefined, 'crush', 0.5), 'warmth', 0.5), reverb: 0 }).fx!.drive!.amount;
    expect(both).toBeGreaterThan(at(0.5));
  });

  it('are kept in project files (repaired like the other effects)', () => {
    const fx = setKnob(setKnob(undefined, 'pump', 0.75), 'lofi', 0.3);
    expect(repairTrackFx(JSON.parse(JSON.stringify(fx)))).toEqual(fx);
    expect(repairTrackFx({ knobs: { pump: 7, lofi: -1, nope: 0.5 } })).toEqual({ knobs: { pump: 1 } });
  });

  it('traits opposite each other fold together (less air is darker)', () => {
    const a = withTraits(undefined, 0, { air: -1 }).fx!;
    expect(a.eq!.highGain).toBeLessThan(0);
  });
});
