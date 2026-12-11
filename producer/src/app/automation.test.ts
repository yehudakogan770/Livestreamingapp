import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { PPQ } from '../model';
import { blankStyle } from './files';
import {
  automationTimeline,
  drawLine,
  expressionEvents,
  resizeAutomation,
  scheduleAutomation,
  sectionSpans,
  setLane,
  songSpans,
  tidyLane,
  trackParams,
} from './automation';
import { resizeSection } from './sectionLength';
import { createEngine } from '../audio/engine';
import { AUTO_DEFS, eventValueAt, freqOf, type AutoEvent } from '../audio/automation';
import { FakeContext, asContext, type FakeParam } from '../audio/fakeAudio';
import { readProject, writeProject } from '../formats/project';
import { readMidi } from '../formats/midi';
import { sectionsMidi, songMidi } from './files';

const BAR = PPQ * 4;

function styleWith(): Style {
  const s = blankStyle('Auto');
  s.sections = { mainA: { bars: 2, notes: {} }, mainB: { bars: 1, notes: {} } };
  return s;
}

/** The value a fake param is scheduled to have at `t` (its events as automation events). */
function paramAt(p: FakeParam, t: number): number {
  const ev: AutoEvent[] = p.events.map((e) => ({ kind: e.type === 'linear' ? 'lin' : e.type === 'exp' ? 'exp' : 'set', time: e.time, value: e.value }));
  return eventValueAt(ev, t);
}

describe('editing lanes', () => {
  it('tidies points: inside the section, 0–1, sorted, a jump kept, a third point on one tick dropped', () => {
    expect(
      tidyLane(
        [
          { tick: 500, value: 2 },
          { tick: -5, value: 0.5 },
          { tick: 100, value: 0.2 },
          { tick: 100, value: 0.3 },
          { tick: 100, value: 0.4 },
          { tick: 9999, value: 0.1 },
        ],
        1000,
      ),
    ).toEqual([
      { tick: 100, value: 0.2 },
      { tick: 100, value: 0.4 },
      { tick: 500, value: 1 },
    ]);
  });

  it('draws a line over what was there (pencil: a point each grid step)', () => {
    const pts = [
      { tick: 0, value: 0 },
      { tick: 240, value: 1 },
      { tick: 960, value: 0.5 },
    ];
    expect(drawLine(pts, 480, 0.2, 120, 0.8)).toEqual([
      { tick: 0, value: 0 },
      { tick: 120, value: 0.8 },
      { tick: 480, value: 0.2 },
      { tick: 960, value: 0.5 },
    ]);
    const pencil = drawLine([], 0, 0, 480, 1, 120);
    expect(pencil.map((p) => p.tick)).toEqual([0, 120, 240, 360, 480]);
    expect(pencil[2]!.value).toBeCloseTo(0.5);
  });

  it('sets and removes a lane, leaving no empty objects behind', () => {
    let s = setLane(styleWith(), 'mainA', 't1', 'volume', [{ tick: 0, value: 0.5 }]);
    expect(s.sections.mainA!.automation).toEqual({ t1: { volume: [{ tick: 0, value: 0.5 }] } });
    s = setLane(s, 'mainA', 't1', 'volume', []);
    expect(s.sections.mainA!.automation).toBeUndefined();
    expect('automation' in s.sections.mainA!).toBe(false);
  });

  it('repeats lanes when a section gets longer and cuts them when shorter', () => {
    const lanes = {
      t: {
        highpass: [
          { tick: 0, value: 0 },
          { tick: BAR, value: 1 },
        ],
      },
    };
    const longer = resizeAutomation(lanes, 1, 2, BAR)!;
    expect(longer.t!.highpass!.map((p) => [p.tick, p.value])).toEqual([
      [0, 0],
      [BAR, 1],
      [BAR, 0],
      [2 * BAR, 1],
    ]);
    const shorter = resizeAutomation(
      {
        t: {
          highpass: [
            { tick: 0, value: 0 },
            { tick: 2 * BAR, value: 1 },
          ],
        },
      },
      2,
      1,
      BAR,
    )!;
    expect(shorter.t!.highpass).toEqual([
      { tick: 0, value: 0 },
      { tick: BAR, value: 0.5 },
    ]);
    const sec = resizeSection({ bars: 1, notes: {}, automation: lanes }, 2, BAR);
    expect(sec.automation!.t!.highpass).toHaveLength(4);
  });

  it('offers the mix and filter lanes on every part, pitch only on drums', () => {
    const s = styleWith();
    const drum = s.tracks.find((t) => t.part === 'rhythm1')!;
    const bass = s.tracks.find((t) => t.part === 'bass')!;
    expect(trackParams(drum).map((p) => p.param)).toContain('pitch');
    expect(trackParams(bass).map((p) => p.param)).toEqual(['volume', 'pan', 'lowpass', 'highpass', 'resonance', 'reverb']);
  });
});

describe('lanes laid out in time', () => {
  it('joins sections, starting each pass at its own value, neutral where a section has none', () => {
    let s = styleWith();
    const id = s.tracks[0]!.id;
    s = setLane(s, 'mainA', id, 'highpass', [
      { tick: BAR, value: 0, curve: 0.5 },
      { tick: 2 * BAR, value: 0.7 },
    ]);
    const tl = automationTimeline(s, sectionSpans(s, ['mainA', 'mainB', 'mainA']));
    const line = tl.get(id)!.get('highpass')!;
    expect(line.map((p) => [p.tick, p.value])).toEqual([
      [0, 0],
      [BAR, 0],
      [2 * BAR, 0.7],
      [2 * BAR, 0],
      [3 * BAR, 0],
      [3 * BAR, 0],
      [4 * BAR, 0],
      [5 * BAR, 0.7],
    ]);
    expect(line[1]!.curve).toBe(0.5);
    // Tracks and lanes without automation are left out.
    expect(tl.size).toBe(1);
    expect(tl.get(id)!.size).toBe(1);
  });

  it('plays a song part by part, each part looping its section with its lanes', () => {
    let s = styleWith();
    const id = s.tracks[2]!.id;
    s = setLane(s, 'mainB', id, 'volume', [
      { tick: 0, value: 0 },
      { tick: BAR, value: 1 },
    ]);
    const song = [
      { id: 'a', section: 'mainA' as const, bars: 2, chords: [] },
      { id: 'b', section: 'mainB' as const, bars: 3, chords: [] },
    ];
    const spans = songSpans(s, song);
    expect(spans.map((x) => [x.section, x.start / BAR, x.length / BAR])).toEqual([
      ['mainA', 0, 2],
      ['mainB', 2, 1],
      ['mainB', 3, 1],
      ['mainB', 4, 1],
    ]);
    const line = automationTimeline(s, spans).get(id)!.get('volume')!;
    expect(line.filter((p) => p.value === 0).map((p) => p.tick / BAR)).toEqual([2, 3, 4]);
  });

  it('schedules the same sound live (a pass at its time) and in a file drawn in pieces', () => {
    let s = styleWith();
    const id = s.tracks[3]!.id;
    s = setLane(s, 'mainA', id, 'lowpass', [
      { tick: 0, value: 1, curve: -0.4 },
      { tick: 2 * BAR, value: 0.3 },
    ]);
    s = setLane(s, 'mainA', id, 'volume', [
      { tick: 0, value: 0.4 },
      { tick: BAR, value: 1 },
    ]);
    const tl = automationTimeline(s, sectionSpans(s, ['mainA']));
    const sec = 60 / s.tempo / PPQ;
    // Live: the pass starts at 3.2 s on the clock.
    const live = new FakeContext();
    const el = createEngine(asContext(live));
    scheduleAutomation(el, s, tl, (t) => 3.2 + t * sec, 3.2);
    // A file in two pieces, the second starting 1.3 s in (lead 0.05 s).
    const piece = new FakeContext();
    const ep = createEngine(asContext(piece));
    scheduleAutomation(ep, s, tl, (t) => 0.05 - 1.3 + t * sec, 0);
    const ln = el.automation(id)!;
    const pn = ep.automation(id)!;
    for (const x of [1.3, 1.5, 2.2, 3.7, 4.5]) {
      const lf = paramAt(ln.lowpass.frequency as unknown as FakeParam, 3.2 + x - 0.05);
      const pf = paramAt(pn.lowpass.frequency as unknown as FakeParam, x - 1.3);
      expect(pf).toBeCloseTo(lf, 3);
      const lg = paramAt(ln.gain.gain as unknown as FakeParam, 3.2 + x - 0.05);
      expect(paramAt(pn.gain.gain as unknown as FakeParam, x - 1.3)).toBeCloseTo(lg, 6);
    }
    expect(paramAt(ln.lowpass.frequency as unknown as FakeParam, 3.2 + 4 * PPQ * 2 * sec)).toBeCloseTo(freqOf(0.3), 3);
    // Other tracks get no nodes; a track whose lanes went back to neutral when there are none.
    expect(el.automation(s.tracks[0]!.id, false)).toBeUndefined();
    scheduleAutomation(el, s, new Map(), () => 10, 10);
    expect(paramAt(ln.lowpass.frequency as unknown as FakeParam, 11)).toBeCloseTo(AUTO_DEFS.lowpass.toUnits(1));
    expect(paramAt(ln.gain.gain as unknown as FakeParam, 11)).toBe(1);
  });
});

describe('files', () => {
  it('keeps lanes in a project, and opens a project without them unchanged', () => {
    let s = styleWith();
    const id = s.tracks[1]!.id;
    s = setLane(s, 'mainA', id, 'pan', [
      { tick: 0, value: 0, curve: 0.3 },
      { tick: BAR, value: 1 },
    ]);
    const back = readProject(writeProject(s))!;
    expect(back.sections.mainA!.automation).toEqual(s.sections.mainA!.automation);
    const plain = readProject(writeProject(styleWith()))!;
    expect('automation' in plain.sections.mainA!).toBe(false);
    // Damaged lanes are cleaned up, never trusted.
    const bad = JSON.parse(new TextDecoder().decode(writeProject(s)));
    bad.style.sections.mainA.automation[id].pan.push({ tick: 'x' }, null, { tick: 10, value: 7 });
    bad.style.sections.mainA.automation.nobody = { volume: [{ tick: 0, value: 0 }] };
    const fixed = readProject(JSON.stringify(bad))!;
    expect(fixed.sections.mainA!.automation![id]!.pan).toHaveLength(3);
    expect(fixed.sections.mainA!.automation!.nobody).toBeUndefined();
  });

  it('writes the Volume lane as Expression (CC11) in MIDI files, and nothing for a style without lanes', () => {
    let s = styleWith();
    const t = s.tracks.find((x) => x.part === 'bass')!;
    s.sections.mainA!.notes[t.id] = [{ id: 'n', pitch: 40, start: 0, length: 240, velocity: 100 }];
    s = setLane(s, 'mainA', t.id, 'volume', [
      { tick: 0, value: 0 },
      { tick: BAR, value: 1 },
    ]);
    const cc11 = (bytes: Uint8Array) =>
      readMidi(bytes)
        .tracks.flat()
        .filter((e) => e.type === 'controller' && e.controller === 11);
    const ev = expressionEvents(automationTimeline(s, sectionSpans(s, ['mainA'])), t.id, 2, 1);
    expect(ev[0]).toMatchObject({ tick: 0, value: 0 });
    expect(ev.some((e) => e.tick === BAR && e.type === 'controller' && e.value === 127)).toBe(true);
    expect(cc11(sectionsMidi(s, ['mainA'])).length).toBeGreaterThan(10);
    expect(cc11(songMidi(s, [{ id: 'a', section: 'mainA', bars: 2, chords: [] }])).length).toBeGreaterThan(10);
    expect(cc11(sectionsMidi(styleWith(), 'all'))).toHaveLength(0);
  });
});
