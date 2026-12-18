import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chord, Style } from '../model';
import { PPQ } from '../model';
import { BAR, block, clipStyle } from './clipsTestStyle';
import { applyJam, barText, jamArrangement, jamStartBar, type JamLog } from './jam';
import { songChords, songNotes } from './song';
import { Transport } from '../play/transport';
import { JamRecorder } from '../play/jam';
import type { SoundEngine } from '../audio/types';

const C: Chord = { root: 0, type: 'maj' };
const Am: Chord = { root: 9, type: 'min' };
const F: Chord = { root: 5, type: 'maj' };
const G7: Chord = { root: 7, type: '7' };
/** 120 bpm: a tick lasts 1/960 s, a bar 2 s, a beat 0.5 s. */
const TS = 60 / 120 / PPQ;

const voices = { right1: { name: 'Right 1', volume: 0.8 }, left: { name: 'Left', volume: 0.5 } };

function log(partial: Partial<JamLog>): JamLog {
  return { passes: [], retimes: [], end: 0, startChord: C, chords: [], notes: [], latency: 0, ...partial };
}

describe('a Jam into a song', () => {
  it('turns the sections played into parts, a run of one section into one part', () => {
    const style = clipStyle();
    const r = jamArrangement(
      style,
      log({
        passes: [
          { section: 'introA', at: 10, tickSec: TS },
          { section: 'mainA', at: 12, tickSec: TS },
          { section: 'mainA', at: 16, tickSec: TS },
          // Main B chosen: its fill came in at the bar line (one bar into the pass).
          { section: 'fillA', at: 18, tickSec: TS },
          { section: 'mainB', at: 20, tickSec: TS },
          { section: 'mainB', at: 22, tickSec: TS },
          { section: 'endingA', at: 24, tickSec: TS },
        ],
        end: 28,
      }),
      voices,
    )!;
    expect(r.parts.map((p) => [p.section, p.bars])).toEqual([
      ['introA', 1],
      ['mainA', 3],
      ['fillA', 1],
      ['mainB', 2],
      ['endingA', 2],
    ]);
    expect(r.bars).toBe(9);
    expect(r.parts[0]!.chords[0]).toBe('C');
  });

  it('counts a last bar begun past its first quarter, and gives nothing for less than a bar', () => {
    const style = clipStyle();
    const one = (end: number) => jamArrangement(style, log({ passes: [{ section: 'mainA', at: 0, tickSec: TS }], end }), voices);
    expect(one(2.4)!.bars).toBe(1);
    expect(one(2.6)!.bars).toBe(2);
    expect(one(0.3)).toBeNull();
    expect(jamArrangement(style, log({ end: 5 }), voices)).toBeNull();
  });

  it('writes the chords on the beat nearest where they were played, two in a bar as "F G"', () => {
    const style = clipStyle();
    const r = jamArrangement(
      style,
      log({
        passes: [{ section: 'mainA', at: 0, tickSec: TS }],
        end: 8,
        startChord: Am,
        chords: [
          // A little before the bar line counts for the new bar.
          { chord: F, at: 1.95 },
          { chord: G7, at: 3.02 },
          // Played again: no change.
          { chord: G7, at: 4.1 },
          { chord: C, at: 6.0 },
          { chord: G7, at: 6.5 },
          { chord: F, at: 7.5 },
        ],
      }),
      voices,
    )!;
    expect(r.parts[0]!.chords).toEqual(['Am', 'F G7', '', 'C G7 . F']);
    // The song plays them back where they were played.
    const chords = songChords(r.parts, style.source);
    expect(chords.map((c) => c.root)).toEqual([9, 5, 7, 0]);
  });

  it('keeps the notes played in the part they start in, as played, latency taken off', () => {
    const style = clipStyle();
    const r = jamArrangement(
      style,
      log({
        passes: [
          { section: 'mainA', at: 0, tickSec: TS },
          { section: 'mainB', at: 4, tickSec: TS },
        ],
        end: 6,
        latency: 0.05,
        notes: [
          { channel: 'right1', voice: 's-pro-grand', pitch: 72, velocity: 100, at: 1.05, end: 1.55, exact: false },
          { channel: 'right1', voice: 's-pro-grand', pitch: 74, velocity: 90, at: 4.55, end: 5.05, exact: false },
          // An arpeggiator step is on time already.
          { channel: 'left', voice: 's-pro-strings', pitch: 48, velocity: 80, at: 5, end: 5.25, exact: true },
          // After the end: not kept.
          { channel: 'right1', voice: 's-pro-grand', pitch: 60, velocity: 90, at: 6.5, end: 7, exact: false },
        ],
      }),
      voices,
    )!;
    expect(r.notes).toBe(3);
    expect(r.tracks.map((t) => [t.name, t.voice, t.volume])).toEqual([
      ['Right 1', 's-pro-grand', 0.8],
      ['Left', 's-pro-strings', 0.5],
    ]);
    const [right, left] = r.tracks;
    expect(r.parts[0]!.played![right!.id]!.map((n) => [n.pitch, n.start, n.length])).toEqual([[72, 2 * PPQ, PPQ]]);
    expect(r.parts[1]!.played![right!.id]!.map((n) => [n.pitch, n.start, n.length])).toEqual([[74, PPQ, PPQ]]);
    expect(r.parts[1]!.played![left!.id]!.map((n) => [n.pitch, n.start, n.length])).toEqual([[48, 2 * PPQ, PPQ / 2]]);
    // Kept into the song: the notes play as one more track.
    const s = applyJam(style, r, 'replace');
    expect(s.songTracks!.map((t) => t.name)).toEqual(['Jam 1: Right 1', 'Jam 1: Left']);
    const heard = songNotes(s).filter((n) => n.track === right!.id);
    expect(heard.map((n) => n.start)).toEqual([2 * PPQ, 2 * BAR + PPQ]);
  });

  it('follows a tempo change during a pass and gives the part its tempo', () => {
    const style = clipStyle();
    const r = jamArrangement(
      style,
      log({
        passes: [{ section: 'mainA', at: 0, tickSec: TS }],
        // At 1 s (half a bar) the tempo became 60: the half bar heard so far keeps its place.
        retimes: [{ from: 1, origin: -1, tickSec: TS * 2 }],
        end: 7,
      }),
      voices,
    )!;
    expect(r.parts[0]!.bars).toBe(2);
    expect(r.parts[0]!.tempo).toBe(60);
  });

  it('goes after the song, or in its place, naming the next Jam apart', () => {
    const style: Style = { ...clipStyle(), song: [block('mainA', 2, ['C'], 'old')] };
    const r = jamArrangement(
      style,
      log({
        passes: [{ section: 'mainB', at: 0, tickSec: TS }],
        end: 2,
        notes: [{ channel: 'right1', voice: 's-pro-grand', pitch: 72, velocity: 100, at: 0.5, end: 1, exact: false }],
      }),
      voices,
    )!;
    expect(jamStartBar(style, 'append')).toBe(2);
    const once = applyJam(style, r, 'append');
    expect(once.song!.map((p) => p.section)).toEqual(['mainA', 'mainB']);
    const twice = applyJam(once, { ...r, tracks: r.tracks.map((t) => ({ ...t, id: 'other' })) }, 'append');
    expect(twice.songTracks!.map((t) => t.name)).toEqual(['Jam 1: Right 1', 'Jam 2: Right 1']);
    // In place of the song: Jam tracks nothing plays any more are let go.
    const replaced = applyJam(twice, { ...r, parts: [block('mainA', 1)], tracks: [] }, 'replace');
    expect(replaced.songTracks).toBeUndefined();
  });

  it('writes a bar the way Song mode does', () => {
    expect(barText([C, C, C, C], null)).toBe('C');
    expect(barText([C, C, C, C], C)).toBe('');
    expect(barText([C, C, F, F], C)).toBe('C F');
    expect(barText([C, F, F, F], null)).toBe('C F F F');
    expect(barText([Am, Am, Am, G7], null)).toBe('Am . . G7');
  });
});

describe('the Jam recorder with the transport', () => {
  afterEach(() => vi.useRealTimers());

  it('records sections chosen live, chords and the hands, and ends when the style stops', async () => {
    vi.useFakeTimers();
    const style = clipStyle();
    const t = new Transport();
    const engine = { noteOn: () => ({ stop() {} }), play() {}, mix() {}, silence() {}, preload() {}, ready: async () => {} } as unknown as SoundEngine;
    const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
    t.ctx = ctx as unknown as AudioContext;
    t.engine = engine;
    t.setStyle(style);
    t.loopOne = false;
    const run = (to: number) => {
      while (ctx.currentTime < to) {
        ctx.currentTime += 0.025;
        vi.advanceTimersByTime(25);
      }
    };
    const rec = new JamRecorder({
      playing: () => t.isPlaying(),
      chord: () => t.chord,
      now: () => ctx.currentTime,
      latency: () => 0,
      setTap: (tap) => (t.jam = tap),
      style: () => style,
      voices: () => voices,
    });
    rec.toggle();
    expect(rec.state).toBe('armed');
    t.setChord(Am);
    await t.play('mainA');
    expect(rec.state).toBe('on');
    // Main A plays from 1.06 (two bars: 4 s). Main B chosen during its second bar comes in at the next bar line (it has no fill of its own).
    run(3.1);
    t.setChord(F);
    const h = await t.handNote('right1', 's-pro-grand', 72, 100);
    run(4);
    h.stop(4);
    t.queue('mainB');
    run(9.2);
    t.stop();
    expect(rec.state).toBe('off');
    const r = rec.result!;
    expect(r.parts.map((p) => [p.section, p.bars])).toEqual([
      ['mainA', 2],
      ['mainB', 2],
    ]);
    expect(r.parts[0]!.chords).toEqual(['Am', 'F']);
    expect(r.notes).toBe(1);
    const n = r.parts[0]!.played![r.tracks[0]!.id]![0]!;
    // Pressed about 3.1 s (bar 2, its first beat) and held to 4 s.
    expect(n.pitch).toBe(72);
    expect(n.start).toBeGreaterThanOrEqual(BAR);
    expect(n.start).toBeLessThan(BAR + 80);
    expect(Math.abs(n.length - 0.9 / TS)).toBeLessThan(40);
    rec.discard();
    expect(rec.result).toBeNull();
    expect(t.jam).toBeNull();
  });

  it('waits for the next section when Jam is pressed while the style plays', async () => {
    vi.useFakeTimers();
    const style = clipStyle();
    const t = new Transport();
    const engine = { noteOn: () => ({ stop() {} }), play() {}, mix() {}, silence() {}, preload() {}, ready: async () => {} } as unknown as SoundEngine;
    const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
    t.ctx = ctx as unknown as AudioContext;
    t.engine = engine;
    t.setStyle(style);
    t.loopOne = false;
    const run = (to: number) => {
      while (ctx.currentTime < to) {
        ctx.currentTime += 0.025;
        vi.advanceTimersByTime(25);
      }
    };
    const rec = new JamRecorder({
      playing: () => t.isPlaying(),
      chord: () => t.chord,
      now: () => ctx.currentTime,
      latency: () => 0,
      setTap: (tap) => (t.jam = tap),
      style: () => style,
      voices: () => voices,
    });
    await t.play('mainB');
    run(1.5);
    rec.toggle();
    expect(rec.state).toBe('waiting');
    run(3.2);
    expect(rec.state).toBe('on');
    run(5.2);
    // Jam again: ended where it was (the style goes on).
    rec.toggle();
    expect(rec.result!.parts).toEqual([expect.objectContaining({ section: 'mainB', bars: 1 })]);
    expect(t.isPlaying()).toBe(true);
    t.stop();
  });
});
