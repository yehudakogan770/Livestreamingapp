import { describe, expect, it } from 'vitest';
import { otsForSection, recallOts, recallRegistration, storeOts, storeRegistration } from './panel';
import { defaultLivePanel, liveSetupOf, type LiveSetup } from '../model';
import { fadeLevel } from './fade';

const fresh = (): LiveSetup => liveSetupOf({});

describe('One Touch Settings', () => {
  it('stores the hand voices and calls them up again', () => {
    let s = fresh();
    s = { ...s, panel: { ...s.panel, right1: { on: true, voice: 's-pro-sax-tenor', volume: 0.7, octave: -1 }, left: { ...s.panel.left, on: true } } };
    s = storeOts(s, 2);
    expect(s.ots[2]?.right1.voice).toBe('s-pro-sax-tenor');
    // Change the panel, then call OTS 3 back.
    s = { ...s, panel: { ...s.panel, right1: { ...s.panel.right1, voice: 's-pro-grand', octave: 0 }, split: 60 } };
    const r = recallOts(s, 2);
    expect(r.panel.right1).toEqual({ on: true, voice: 's-pro-sax-tenor', volume: 0.7, octave: -1 });
    expect(r.panel.left.on).toBe(true);
    // Only the voices: the split stays.
    expect(r.panel.split).toBe(60);
  });

  it('an empty OTS changes nothing', () => {
    const s = fresh();
    expect(recallOts(s, 0)).toBe(s);
  });

  it('a stored OTS is a copy (changing the panel later leaves it as stored)', () => {
    let s = storeOts(fresh(), 0);
    s = { ...s, panel: { ...s.panel, right1: { ...s.panel.right1, volume: 0.1 } } };
    expect(s.ots[0]?.right1.volume).toBe(0.8);
  });

  it('OTS Link: Main A–D are OTS 1–4', () => {
    expect(otsForSection('mainA')).toBe(0);
    expect(otsForSection('mainD')).toBe(3);
    expect(otsForSection('introA')).toBeNull();
    expect(otsForSection('fillB')).toBeNull();
  });
});

describe('Registration Memory', () => {
  it('keeps the whole panel, the tempo and the Main', () => {
    let s = fresh();
    s = { ...s, panel: { ...s.panel, split: 59, fingering: 'single-finger', otsLink: true, fullKeyboard: false } };
    s = storeRegistration(s, 7, 96, 'mainC');
    s = { ...s, panel: defaultLivePanel() };
    const r = recallRegistration(s, 7)!;
    expect(r.registration.tempo).toBe(96);
    expect(r.registration.section).toBe('mainC');
    expect(r.setup.panel.split).toBe(59);
    expect(r.setup.panel.fingering).toBe('single-finger');
    expect(r.setup.panel.otsLink).toBe(true);
  });
  it('an empty one calls up nothing', () => expect(recallRegistration(fresh(), 3)).toBeNull());
  it('ignores a slot out of range', () => {
    const s = fresh();
    expect(storeRegistration(s, 8, 120, 'mainA')).toBe(s);
    expect(storeOts(s, 4)).toBe(s);
  });
});

describe('Fade In / Fade Out', () => {
  it('fades in from silence to full over five seconds', () => {
    expect(fadeLevel('in', 0, 0)).toBe(0);
    expect(fadeLevel('in', 0, 5)).toBe(1);
    // A fader position: the gain (its square) is halfway at halfway.
    expect(fadeLevel('in', 0, 2.5) ** 2).toBeCloseTo(0.5);
  });
  it('fades out from where it is down to silence', () => {
    expect(fadeLevel('out', 1, 0)).toBe(1);
    expect(fadeLevel('out', 0.8, 5)).toBe(0);
    expect(fadeLevel('out', 1, 10)).toBe(0);
  });
});
