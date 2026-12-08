import { describe, expect, it } from 'vitest';
import { readProject, repairStyle, writeProject } from './project';
import { DEFAULT_SPLIT, liveSetupOf } from '../model';

const base = { name: 'Test', tracks: [], sections: { mainA: { bars: 2, notes: {} } } };

describe('Play live setup in a style', () => {
  it('a style from before has none, and Live starts from the defaults', () => {
    const s = repairStyle(base)!;
    expect(s.live).toBeUndefined();
    const l = liveSetupOf(s);
    expect(l.panel.split).toBe(DEFAULT_SPLIT);
    expect(l.panel.right1.on).toBe(true);
    expect(l.panel.fingering).toBe('fingered');
    expect(l.ots).toHaveLength(4);
    expect(l.registrations).toHaveLength(8);
  });

  it('keeps a valid setup through a project file', () => {
    const s = repairStyle(base)!;
    const live = {
      panel: {
        right1: { on: true, voice: 's-pro-sax-tenor', volume: 0.7, octave: 1 },
        right2: { on: true, voice: 's-pro-strings', volume: 0.4, octave: -1 },
        left: { on: true, voice: 's-pad-warm', volume: 0.5, octave: 0 },
        split: 59,
        fullKeyboard: false,
        fingering: 'single-finger' as const,
        otsLink: true,
      },
      ots: [null, { right1: { on: true, voice: 's-pro-trumpet', volume: 0.9, octave: 0 }, right2: { on: false, voice: 's-pro-strings', volume: 0.5, octave: 0 }, left: { on: false, voice: 's-pro-strings', volume: 0.5, octave: 0 } }, null, null],
      registrations: [null, null, null, null, null, null, null, null],
    };
    const back = readProject(writeProject({ ...s, live }))!;
    expect(back.live?.panel).toEqual(live.panel);
    expect(back.live?.ots[1]?.right1.voice).toBe('s-pro-trumpet');
    expect(back.live?.ots[0]).toBeNull();
  });

  it('repairs a damaged setup: values clamped, unknown sounds and types replaced, slots fixed at 4 and 8', () => {
    const s = repairStyle({
      ...base,
      live: {
        panel: {
          right1: { on: 'yes', voice: 'no-such-sound', volume: 5, octave: 9 },
          right2: 'broken',
          split: 200,
          fingering: 'two-thumbs',
          otsLink: 1,
        },
        ots: [{ right1: {} }, 7, null, null, { right1: {} }, { right1: {} }],
        registrations: [{ panel: {}, tempo: 9999, section: 'nowhere' }],
      },
    })!;
    const p = s.live!.panel;
    expect(p.right1.on).toBe(true);
    expect(p.right1.voice).toBe('s-pro-grand');
    expect(p.right1.volume).toBe(1);
    expect(p.right1.octave).toBe(2);
    expect(p.right2.voice).toBe('s-pro-strings');
    expect(p.split).toBe(84);
    expect(p.fingering).toBe('fingered');
    expect(p.otsLink).toBe(false);
    expect(s.live!.ots).toHaveLength(4);
    expect(s.live!.ots[0]?.right1.voice).toBe('s-pro-grand');
    expect(s.live!.ots[1]).toBeNull();
    expect(s.live!.registrations).toHaveLength(8);
    expect(s.live!.registrations[0]?.tempo).toBe(400);
    expect(s.live!.registrations[0]?.section).toBe('mainA');
  });

  it('a live setup that is not an object is left out', () => {
    expect(repairStyle({ ...base, live: 'x' })!.live).toBeUndefined();
  });
});
