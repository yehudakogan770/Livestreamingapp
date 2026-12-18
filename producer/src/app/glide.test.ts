// 808 glide (app/glide.ts): slides worked out into chains, played with bends
// in a section, the song and sound files, and plain notes for the keyboard.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note, Style, Track } from '../model';
import { bendsOf, glideChains, glideMs, glideTimed, keyboardGlides, plainGlides, plainTimed, MAX_GLIDE_MS, MIN_GLIDE_MS } from './glide';
import { readProject, repairStyle, writeProject } from '../formats/project';
import { Transport } from '../play/transport';
import type { NoteExtra, SoundEngine } from '../audio/types';
import { keyboardFileNotes, playNotes, sectionNotes, styBytes } from './files';
import { songNotes } from './song';
import { readSty } from '../formats/sty';

const n = (id: string, pitch: number, start: number, length: number, extra: Partial<Note> = {}): Note => ({
  id,
  pitch,
  start,
  length,
  velocity: 100,
  ...extra,
});

describe('glide chains', () => {
  it('leaves notes alone when nothing glides', () => {
    const notes = [n('a', 36, 0, 240), n('b', 43, 240, 240)];
    expect(glideChains(notes, undefined)).toEqual(notes);
    expect(glideChains(notes, { on: false, time: 80 })).toEqual(notes);
  });

  it("joins overlapping notes into one slide when the part's glide is on", () => {
    const out = glideChains([n('a', 36, 0, 300), n('b', 43, 240, 300), n('c', 41, 480, 240), n('d', 36, 960, 240)], { on: true, time: 80 });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'a', pitch: 36, start: 0, length: 720 });
    expect(out[0]!.steps).toEqual([
      { start: 240, pitch: 43, ms: 80 },
      { start: 480, pitch: 41, ms: 80 },
    ]);
    // Not overlapping: struck again.
    expect(out[1]).toMatchObject({ id: 'd', start: 960 });
    expect(out[1]!.steps).toBeUndefined();
  });

  it('plays one note at a time with glide on (the lowest of notes starting together)', () => {
    const out = glideChains([n('hi', 48, 0, 240), n('lo', 36, 0, 240), n('x', 40, 480, 240)], { on: true, time: 80 });
    expect(out.map((x) => x.id)).toEqual(['lo', 'x']);
  });

  it("slides a note with its own slide into the next note, even with a gap and the part's glide off", () => {
    const out = glideChains([n('a', 36, 0, 120, { slide: 200 }), n('b', 31, 480, 240), n('c', 36, 960, 120)], undefined);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'a', length: 720, steps: [{ start: 480, pitch: 31, ms: 200 }] });
    expect(out[1]!.id).toBe('c');
  });

  it('keeps slide times in range', () => {
    expect(glideMs(0)).toBe(MIN_GLIDE_MS);
    expect(glideMs(1e9)).toBe(MAX_GLIDE_MS);
    expect(glideMs(NaN)).toBeGreaterThan(0);
  });

  it('turns steps into bends no longer than the time to the next step', () => {
    expect(
      bendsOf(
        36,
        [
          { at: 1, pitch: 43, ms: 500 },
          { at: 1.2, pitch: null, ms: 50 },
          { at: 1.3, pitch: 31, ms: 50 },
        ],
        1.32,
      ),
    ).toEqual([
      { at: 1, semis: 7, time: expect.closeTo(0.2, 6) },
      { at: 1.3, semis: -5, time: expect.closeTo(0.02, 6) },
    ]);
  });

  it('works out each part on its own in timed notes', () => {
    const style = { tracks: [{ id: 'b', part: 'bass', glide: { on: true, time: 60 } } as Track, { id: 'p', part: 'pad' } as Track] };
    const notes = [
      { track: 'b', pitch: 36, start: 0, length: 300, velocity: 100 },
      { track: 'p', pitch: 60, start: 0, length: 960, velocity: 90 },
      { track: 'b', pitch: 38, start: 240, length: 240, velocity: 100 },
      { track: 'p', pitch: 64, start: 240, length: 960, velocity: 90 },
    ];
    const out = glideTimed(style, notes);
    expect(out.filter((x) => x.track === 'p')).toHaveLength(2);
    expect(out.filter((x) => x.track === 'b')).toEqual([expect.objectContaining({ length: 480, steps: [{ start: 240, pitch: 38, ms: 60 }] })]);
  });
});

describe('glide on the keyboard', () => {
  it('becomes plain notes, one at a time, each held to the next', () => {
    const out = plainGlides([n('a', 36, 0, 300), n('b', 43, 240, 300), n('c', 40, 900, 60, { slide: 100 }), n('d', 38, 1200, 120)], { on: true, time: 80 });
    expect(out.map((x) => [x.pitch, x.start, x.length])).toEqual([
      [36, 0, 240],
      [43, 240, 300],
      [40, 900, 300],
      [38, 1200, 120],
    ]);
    expect(out.some((x) => 'slide' in x)).toBe(false);
  });

  it('leaves a part that does not glide as it is', () => {
    const notes = [n('a', 36, 0, 300), n('b', 43, 240, 300)];
    expect(plainGlides(notes, undefined)).toBe(notes);
  });
});

function bassStyle(glide?: Track['glide'], slide?: number): Style {
  return {
    v: 1,
    id: 's1',
    name: 'Glide',
    tempo: 120,
    beatsPerBar: 4,
    beatUnit: 4,
    source: { root: 0, type: 'maj7' },
    tracks: [
      {
        id: 'b',
        part: 'bass',
        name: 'Bass',
        voice: 's-edm-808',
        follow: 'fixed',
        volume: 1,
        pan: 0,
        reverb: 0,
        mute: false,
        solo: false,
        ...(glide ? { glide } : {}),
      },
    ],
    sections: {
      mainA: {
        bars: 1,
        notes: { b: [n('b1', 36, 0, 600, slide ? { slide } : {}), n('b2', 43, 480, 480), n('b3', 36, 1440, 240)] },
      },
    },
    keyboard: 'psr-sx720',
    notes: '',
    created: 0,
    updated: 0,
  };
}

describe('glide in files', () => {
  it('keeps the part glide and note slides through the project file, and repairs bad ones', () => {
    const s = bassStyle({ on: true, time: 120 }, 250);
    const r = readProject(writeProject(s))!;
    expect(r.tracks[0]!.glide).toEqual({ on: true, time: 120 });
    expect(r.sections.mainA!.notes[r.tracks[0]!.id]![0]!.slide).toBe(250);
    const raw = JSON.parse(JSON.stringify(s)) as { tracks: Record<string, unknown>[]; sections: { mainA: { notes: { b: Record<string, unknown>[] } } } };
    raw.tracks[0]!.glide = { on: 'yes', time: -4 };
    raw.sections.mainA.notes.b[0]!.slide = 'fast';
    const bad = repairStyle(raw)!;
    expect(bad.tracks[0]!.glide).toEqual({ on: false, time: MIN_GLIDE_MS });
    expect(bad.sections.mainA!.notes[bad.tracks[0]!.id]![0]!.slide).toBeUndefined();
  });

  it('writes the keyboard style with plain notes and says so', () => {
    const s = bassStyle({ on: true, time: 80 });
    expect(keyboardFileNotes(s)).toEqual(['Glides play as plain notes, each held to the next.']);
    expect(keyboardFileNotes(bassStyle())).toEqual([]);
    const plain = keyboardGlides(s).sections.mainA!.notes.b!;
    expect(plain.map((x) => [x.pitch, x.start, x.length])).toEqual([
      [36, 0, 480],
      [43, 480, 480],
      [36, 1440, 240],
    ]);
    const back = readSty(styBytes(s), { voiceFor: () => 's-edm-808' });
    const bass = back.style.tracks.find((t) => t.part === 'bass')!;
    const notes = back.style.sections.mainA!.notes[bass.id]!;
    // No note of the bass overlaps the next.
    const sorted = [...notes].sort((a, b) => a.start - b.start);
    sorted.slice(1).forEach((x, i) => expect(sorted[i]!.start + sorted[i]!.length).toBeLessThanOrEqual(x.start));
  });

  it('carries a slide into sound files and the song', () => {
    const s = bassStyle(undefined, 150);
    expect(sectionNotes(s, ['mainA']).notes[0]!.slide).toBe(150);
    s.song = [{ id: 'p', section: 'mainA', bars: 1, chords: ['C'] }];
    expect(songNotes(s)[0]!.slide).toBe(150);
    expect(plainTimed(s, songNotes(s)).some((x) => 'slide' in x)).toBe(false);
  });

  it('plays a chain as one note with bends in a sound file', () => {
    const s = bassStyle({ on: true, time: 100 });
    const calls: { pitch: number; when: number; dur: number; extra?: NoteExtra }[] = [];
    const engine = {
      play: (_t: string, _v: string, pitch: number, _vel: number, when: number, dur: number, _tone: unknown, extra?: NoteExtra) =>
        calls.push({ pitch, when, dur, extra }),
      noteOn: (_t: string, _v: string, pitch: number, _vel: number, when: number, _tone: unknown, extra?: NoteExtra) => {
        const c = { pitch, when, dur: 0, extra };
        calls.push(c);
        return { stop: (at: number) => (c.dur = at - when) };
      },
      mix() {},
    } as unknown as SoundEngine;
    playNotes(engine, s, glideTimed(s, sectionNotes(s, ['mainA']).notes), 0.05);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.pitch).toBe(36);
    expect(calls[0]!.dur).toBeCloseTo(1); // 960 ticks at 120 bpm
    expect(calls[0]!.extra?.bends).toEqual([{ at: expect.closeTo(0.55, 6), semis: 7, time: expect.closeTo(0.1, 6) }]);
    expect(calls[1]!.extra).toBeUndefined();
  });
});

describe('glide while playing', () => {
  afterEach(() => vi.useRealTimers());

  function rig(style: Style) {
    vi.useFakeTimers();
    const t = new Transport();
    const played: { pitch: number; when: number; extra?: NoteExtra; stop?: number }[] = [];
    const engine = {
      noteOn: (_track: string, _voice: string, pitch: number, _velocity: number, when: number, _tone: unknown, extra?: NoteExtra) => {
        const p: (typeof played)[number] = { pitch, when, extra };
        played.push(p);
        return { stop: (at: number) => (p.stop ??= at) };
      },
      play() {},
      mix() {},
      silence() {},
      preload() {},
      ready: async () => {},
    } as unknown as SoundEngine;
    const ctx = { currentTime: 1, state: 'running', resume: async () => {} };
    t.ctx = ctx as unknown as AudioContext;
    t.engine = engine;
    t.setStyle(style);
    const run = (to: number) => {
      while (ctx.currentTime < to) {
        ctx.currentTime += 0.025;
        vi.advanceTimersByTime(25);
      }
    };
    return { t, played, run };
  }

  it('plays a slide as one note bending to the next in a section', async () => {
    const { t, played, run } = rig(bassStyle({ on: true, time: 100 }));
    await t.play('mainA');
    run(2.9);
    t.stop();
    expect(played.map((p) => p.pitch)).toEqual([36, 36]);
    const first = played[0]!;
    expect(first.extra?.bends).toHaveLength(1);
    expect(first.extra!.bends![0]!.semis).toBe(7);
    expect(first.extra!.bends![0]!.at - first.when).toBeCloseTo(0.5);
    expect(first.stop! - first.when).toBeCloseTo(1);
  });

  it('plays slides in the song, fitted to its chords', async () => {
    const s = bassStyle(undefined, 80);
    s.tracks[0]!.follow = 'bass';
    s.song = [{ id: 'p', section: 'mainA', bars: 1, chords: ['D'] }];
    const { t, played, run } = rig(s);
    await t.playSong();
    run(3.5);
    t.stop();
    // Over D the bass moves up a tone; the slide still goes up a fifth.
    expect(played[0]!.pitch).toBe(38);
    expect(played[0]!.extra?.bends?.[0]).toMatchObject({ semis: 7, time: expect.closeTo(0.08, 6) });
  });
});
