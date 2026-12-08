import { describe, expect, it } from 'vitest';
import type { Note, Style, Track } from '../model';
import { noteVelocity } from '../model';
import {
  FINES,
  QUANTIZE_SIZES,
  assemble,
  changeVelocity,
  clearBars,
  copyBars,
  copyChannel,
  dynamics,
  followOf,
  groove,
  grooveTemplate,
  initializeStyle,
  keysUsed,
  ntrNttOf,
  quantizeNotes,
  quantizeTo,
  removeEvents,
  removeKey,
  velocityBoost,
} from './creator';
import { fitNote, rootShift, trackFit } from '../theory/transpose';
import { songNotes } from './song';
import { repairStyle } from '../formats/project';
import { parseCasm, buildCasm, readSty, styleToSty } from '../formats/sty';

const BAR = 1920;
const n = (start: number, pitch = 36, length = 120, velocity = 100): Note => ({ id: `n${start}-${pitch}`, start, pitch, length, velocity });

describe('Style Creator edits', () => {
  it('quantizes only the bars asked for', () => {
    const notes = [n(10), n(BAR + 10)];
    const out = quantizeNotes(notes, 120, 100, BAR, { from: 2, to: 2 });
    expect(out.map((x) => x.start)).toEqual([10, BAR]);
    expect(quantizeNotes(notes, 120, 100).map((x) => x.start)).toEqual([0, BAR]);
  });

  it('changes velocity within 1–127', () => {
    expect(changeVelocity([n(0, 36, 120, 100)], 50)[0]!.velocity).toBe(127);
    expect(changeVelocity([n(0, 36, 120, 100)], -50)[0]!.velocity).toBe(50);
    expect(changeVelocity([n(0, 36, 120, 2)], -100)[0]!.velocity).toBe(1);
  });

  it('copies bars over what was there, never past the end', () => {
    const notes = [n(0), n(480), n(BAR + 240, 38)];
    const out = copyBars(notes, { from: 1, to: 1 }, 2, BAR, 2);
    expect(out.filter((x) => x.start >= BAR).map((x) => x.start)).toEqual([BAR, BAR + 480]);
    expect(out.some((x) => x.pitch === 38)).toBe(false);
    // Copying past the last bar keeps the notes as they are.
    expect(copyBars(notes, { from: 1, to: 1 }, 3, BAR, 2)).toEqual(notes);
    // New ids for the copies.
    expect(new Set(out.map((x) => x.id)).size).toBe(out.length);
  });

  it('clears bars and removes a drum', () => {
    const notes = [n(0), n(BAR), n(BAR + 10, 42)];
    expect(clearBars(notes, { from: 2, to: 2 }, BAR).map((x) => x.start)).toEqual([0]);
    expect(removeKey(notes, 42)).toHaveLength(2);
    expect(keysUsed(notes)).toEqual([36, 42]);
  });

  it('swings every second step and keeps the rest on the grid', () => {
    const notes = [0, 240, 480, 720].map((s) => n(s));
    const out = groove(notes, 240, 50, 0);
    expect(out[0]!.start).toBe(0);
    expect(out[2]!.start).toBe(480);
    expect(out[1]!.start).toBeGreaterThan(240);
    expect(out[3]!.start).toBeGreaterThan(720);
  });

  it('assembles a shorter part by repeating it and a longer one by cutting it', () => {
    const src = [n(0), n(BAR - 60, 36, 240)];
    const twice = assemble(src, BAR, BAR * 2);
    expect(twice.map((x) => x.start)).toEqual([0, BAR - 60, BAR, 2 * BAR - 60]);
    expect(twice.at(-1)!.length).toBe(60);
    const cut = assemble([n(0), n(BAR + 10)], BAR * 2, BAR);
    expect(cut).toHaveLength(1);
  });
});

const track = (id: string, part: Track['part'], follow: Track['follow'], extra: Partial<Track> = {}): Track => ({
  id,
  part,
  name: id,
  voice: `v-${id}`,
  follow,
  volume: 0.8,
  pan: 0,
  reverb: 0.2,
  mute: false,
  solo: false,
  ...extra,
});

function style(extra: Partial<Style> = {}): Style {
  return {
    v: 1,
    id: 's',
    name: 'Test',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [track('r', 'rhythm2', 'fixed'), track('b', 'bass', 'bass')],
    sections: { mainA: { bars: 2, notes: { r: [n(0)], b: [n(0, 36)] } } },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
    ...extra,
  };
}

describe('Channel Edit windows', () => {
  it('quantizes with the keyboard sizes, part way by strength', () => {
    expect(QUANTIZE_SIZES.map((q) => q.label)).toContain('1/16 + 1/8 triplet');
    expect(quantizeTo([n(110)], '16', 100).map((x) => x.start)).toEqual([120]);
    expect(quantizeTo([n(100)], '16', 50).map((x) => x.start)).toEqual([110]);
    // Straight and triplet eighths both land right with 1/8 + 1/8 triplet.
    expect(quantizeTo([n(150), n(250), n(330)], '8+8t', 100).map((x) => x.start)).toEqual([160, 240, 320]);
    // Eighths with swing: the off eighth goes to the last triplet.
    expect(quantizeTo([n(250)], '8sw', 100).map((x) => x.start)).toEqual([320]);
    expect(quantizeTo([n(200)], '16sw', 100).map((x) => x.start)).toEqual([160]);
    // Snapped onto the end of the loop: back to its start.
    expect(quantizeTo([n(BAR - 10)], '4', 100, BAR).map((x) => x.start)).toEqual([0]);
    expect(quantizeTo([n(BAR - 10)], 'nope', 100).map((x) => x.start)).toEqual([BAR - 10]);
  });

  it('grooves: beat converter, swing and push / heavy', () => {
    const eighths = [0, 240, 480, 720].map((s) => n(s));
    expect(grooveTemplate(eighths, { beat: '8', converter: '12', swing: 'Off', fine: 'Off' }, BAR, BAR).map((x) => x.start)).toEqual([0, 320, 480, 800]);
    const swung = grooveTemplate(eighths, { beat: '8', converter: 'Off', swing: 'E', fine: 'Off' }, BAR, BAR);
    expect(swung.map((x) => x.start)).toEqual([0, 320, 480, 800]);
    const light = grooveTemplate(eighths, { beat: '8', converter: 'Off', swing: 'A', fine: 'Off' }, BAR, BAR);
    expect(light[1]!.start).toBeGreaterThan(240);
    expect(light[1]!.start).toBeLessThan(320);
    const quarters = [0, 480, 960, 1440].map((s) => n(s));
    // Push-3: beats 2 and 3 early, beat 1 and 4 in place.
    const push = grooveTemplate(quarters, { beat: '8', converter: 'Off', swing: 'Off', fine: 'Push-3C' }, BAR, BAR).map((x) => x.start);
    expect(push[0]).toBe(0);
    expect(push[1]).toBeLessThan(480);
    expect(push[2]).toBeLessThan(960);
    expect(push[3]).toBe(1440);
    const heavy = grooveTemplate(quarters, { beat: '8', converter: 'Off', swing: 'Off', fine: 'Heavy-2A' }, BAR, BAR).map((x) => x.start);
    expect(heavy[1]).toBeGreaterThan(480);
    expect(heavy[2]).toBe(960);
    expect(FINES).toContain('Heavy-5C');
    // Notes off the steps keep their timing.
    expect(grooveTemplate([n(100)], { beat: '8', converter: '12', swing: 'E', fine: 'Off' }, BAR, BAR)[0]!.start).toBe(100);
    // 12 beat to 16A: triplets become 16ths.
    expect(
      grooveTemplate(
        [0, 160, 320].map((s) => n(s)),
        { beat: '12', converter: '16A', swing: 'Off', fine: 'Off' },
        BAR,
        BAR,
      ).map((x) => x.start),
    ).toEqual([0, 240, 360]);
  });

  it('applies dynamics: accents, expand / compress and boost / cut', () => {
    const notes = [0, 480, 960, 1440].map((s) => n(s, 36, 120, 80));
    const back = dynamics(notes, { accent: 'back', strength: 100, expand: 100, boost: 100 }, BAR);
    expect(back[1]!.velocity).toBeGreaterThan(80);
    expect(back[3]!.velocity).toBeGreaterThan(80);
    expect(back[0]!.velocity).toBeLessThan(80);
    const none = dynamics(notes, { accent: 'off', strength: 100, expand: 100, boost: 100 }, BAR);
    expect(none.map((x) => x.velocity)).toEqual([80, 80, 80, 80]);
    expect(dynamics([n(0, 36, 120, 100)], { accent: 'off', strength: 0, expand: 50, boost: 100 }, BAR)[0]!.velocity).toBe(82);
    expect(dynamics([n(0, 36, 120, 100)], { accent: 'off', strength: 0, expand: 100, boost: 50 }, BAR)[0]!.velocity).toBe(50);
    expect(dynamics([n(0, 36, 120, 100)], { accent: 'off', strength: 0, expand: 200, boost: 200 }, BAR)[0]!.velocity).toBe(127);
    const up = dynamics([n(0, 36, 120, 80), n(240, 36, 120, 80)], { accent: '8up', strength: 100, expand: 100, boost: 100 }, BAR);
    expect(up[1]!.velocity).toBeGreaterThan(up[0]!.velocity);
  });

  it('boosts velocity and removes events', () => {
    expect(velocityBoost([n(0, 36, 120, 100)], 50).map((x) => x.velocity)).toEqual([50]);
    expect(velocityBoost([n(0, 36, 120, 100)], 100, 40).map((x) => x.velocity)).toEqual([127]);
    expect(velocityBoost([n(0, 36, 120, 10)], 0, 0).map((x) => x.velocity)).toEqual([1]);
    const notes = [n(0, 36, 30, 20), n(10, 38, 480, 100)];
    expect(removeEvents(notes, 'all', 0)).toEqual([]);
    expect(removeEvents(notes, 'key', 38).map((x) => x.pitch)).toEqual([36]);
    expect(removeEvents(notes, 'soft', 40).map((x) => x.pitch)).toEqual([38]);
    expect(removeEvents(notes, 'short', 60).map((x) => x.pitch)).toEqual([38]);
  });
});

describe('Style-wide edits', () => {
  it('initializes the style: empty sections, CMaj7, default rules', () => {
    const s = style({
      source: { root: 9, type: 'min7' },
      tracks: [track('r', 'rhythm2', 'chord', { drumLevel: { 36: 40 } }), track('b', 'bass', 'melody', { highKey: 2, rtr: 'stop' })],
    });
    const out = initializeStyle(s);
    expect(out.sections.mainA).toEqual({ bars: 2, notes: { r: [], b: [] } });
    expect(out.source).toEqual({ root: 0, type: 'maj7' });
    expect(out.tracks.map((t) => t.follow)).toEqual(['fixed', 'bass']);
    expect(out.tracks[0]!.drumLevel).toBeUndefined();
    expect(out.tracks[1]!.highKey).toBeUndefined();
    expect(out.tracks[1]!.voice).toBe('v-b');
  });

  it('copies a channel with its sound and rules (assembly)', () => {
    const src = style({
      id: 'other',
      tracks: [track('x', 'phrase1', 'melody', { voice: 'brass', noteHigh: 80, rtr: 'stop' })],
      sections: { mainB: { bars: 1, notes: { x: [n(0, 60)] } } },
    });
    const out = copyChannel(style(), 'mainA', 'b', src, 'mainB', 'x');
    const b = out.tracks.find((t) => t.id === 'b')!;
    expect(b).toMatchObject({ voice: 'brass', follow: 'melody', noteHigh: 80, rtr: 'stop' });
    expect(out.sections.mainA!.notes.b!.map((x) => [x.pitch, x.start])).toEqual([
      [60, 0],
      [60, BAR],
    ]);
    // Missing source: nothing changes.
    const same = style();
    expect(copyChannel(same, 'mainA', 'b', src, 'mainA', 'x')).toBe(same);
  });

  it('names NTR / NTT for every follow and back', () => {
    for (const f of ['fixed', 'bass', 'chord', 'melody'] as const) expect(followOf(ntrNttOf(f))).toBe(f);
    expect(ntrNttOf('bass')).toEqual({ ntr: 'Root Trans', ntt: 'Melody', bass: true });
    expect(followOf({ ntr: 'Root Fixed', ntt: 'Melody', bass: true })).toBe('fixed');
  });
});

describe('SFF settings in playback and files', () => {
  it('High Key decides when a root goes up or down', () => {
    expect(rootShift(0, 5, 5)).toBe(5);
    expect(rootShift(0, 6, 5)).toBe(-6);
    expect(rootShift(0, 7)).toBe(-5);
    expect(rootShift(0, 7, 9)).toBe(7);
    // A melody note over F#: up with the default High Key, down with High Key F.
    expect(fitNote(60, undefined, { root: 6, type: 'maj' }, 'melody')).toBe(66);
    expect(fitNote(60, undefined, { root: 6, type: 'maj' }, 'melody', trackFit({ highKey: 5 }))).toBe(54);
  });

  it('Note Limit keeps notes in range', () => {
    const opts = trackFit({ noteLow: 60, noteHigh: 71 });
    expect(fitNote(60, undefined, { root: 7, type: 'maj' }, 'melody', opts)).toBe(67);
    expect(fitNote(64, undefined, { root: 9, type: 'min' }, 'melody', opts)).toBe(60);
    expect(fitNote(48, undefined, { root: 0, type: 'maj' }, 'chord', opts)).toBe(60);
  });

  it('the Drum Setup level 0 silences a key (other levels are a volume, see audio/drumParams)', () => {
    expect(noteVelocity({}, 36, 100)).toBe(100);
    expect(noteVelocity({ drumLevel: { 36: 127 } }, 36, 100)).toBe(100);
    expect(noteVelocity({ drumLevel: { 36: 64 } }, 36, 100)).toBe(100);
    expect(noteVelocity({ drumLevel: { 36: 0 } }, 36, 100)).toBe(0);
    expect(noteVelocity({ drumLevel: { 36: 0 } }, 38, 100)).toBe(100);
  });

  it('RTR in the song: stop ends a held note at a chord change, to-root starts it on the root', () => {
    const held = (rtr?: Track['rtr']) =>
      style({
        tracks: [track('c', 'chord1', 'chord', rtr ? { rtr } : {})],
        sections: { mainA: { bars: 2, notes: { c: [n(0, 64, BAR * 2)] } } },
        song: [{ id: 'p', section: 'mainA', bars: 2, chords: ['C', 'F'] }],
      });
    const pitches = (s: Style) => songNotes(s).map((x) => [x.pitch, x.start, x.length]);
    // The 3rd of C goes to the 3rd of F.
    expect(pitches(held())).toEqual([
      [64, 0, BAR],
      [69, BAR, BAR],
    ]);
    expect(pitches(held('stop'))).toEqual([[64, 0, BAR]]);
    expect(pitches(held('retriggerToRoot'))).toEqual([
      [64, 0, BAR],
      [65, BAR, BAR],
    ]);
    const levels = style({ tracks: [track('r', 'rhythm2', 'fixed', { drumLevel: { 36: 0 } })], song: [{ id: 'p', section: 'mainA', bars: 1, chords: ['C'] }] });
    expect(songNotes(levels)).toEqual([]);
  });

  it('keeps the new settings through repair, and drops bad ones', () => {
    const s = style({ tracks: [track('b', 'bass', 'bass', { highKey: 4, noteLow: 30, noteHigh: 50, rtr: 'stop', drumLevel: { 36: 90 } })] });
    expect(repairStyle(JSON.parse(JSON.stringify(s)))?.tracks[0]).toMatchObject({ highKey: 4, noteLow: 30, noteHigh: 50, rtr: 'stop', drumLevel: { 36: 90 } });
    const bad = repairStyle({ ...s, tracks: [{ ...s.tracks[0], highKey: 'x', rtr: 'pitchShift', drumLevel: { 200: 5, 36: 'loud' } }] })!.tracks[0]!;
    expect(bad.highKey).toBeUndefined();
    expect(bad.rtr).toBeUndefined();
    expect(bad.drumLevel).toBeUndefined();
    // Old styles have none of them.
    expect(Object.keys(repairStyle(JSON.parse(JSON.stringify(style())))!.tracks[0]!)).not.toContain('highKey');
  });

  it('writes High Key, Note Limit and RTR to the CASM and reads them back', () => {
    const s = style({ tracks: [track('b', 'bass', 'melody', { highKey: 3, noteLow: 36, noteHigh: 60, rtr: 'stop' })] });
    const ctab = parseCasm(buildCasm(s, ['Main A']))[0]!.channels[0]!;
    expect([ctab.highKey, ctab.lowLimit, ctab.highLimit, ctab.rtr]).toEqual([3, 36, 60, 0]);
    const back = readSty(styleToSty(s, () => ({ program: 0, msb: 0, lsb: 0 }))).style.tracks[0]!;
    expect(back).toMatchObject({ highKey: 3, noteLow: 36, noteHigh: 60, rtr: 'stop' });
  });
});
