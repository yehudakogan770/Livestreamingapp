import { describe, expect, it } from 'vitest';
import type { Style } from '../model';
import { PART_NAMES } from '../model';
import { blankStyle } from './files';
import { partStarts, songOf } from './song';
import { resampleName, resampleStyle, sectionBar, trimDrawn } from './resample';

function mixed(): Style {
  const style = blankStyle('Resample');
  style.tracks = style.tracks.map((t, i) => ({ ...t, reverb: 0.4, mute: i === 2, fx: { delay: 0.3 } }));
  style.mixer = { master: { glue: { on: true, threshold: -12, ratio: 2, attack: 10, release: 100, makeup: 0 } as never } };
  style.audioTracks = [
    { id: 'a1', name: 'Vocal', clips: [], volume: 1, pan: 0, mute: false, solo: false } as unknown as NonNullable<Style['audioTracks']>[number],
  ];
  const first = Object.keys(style.sections)[0] as keyof Style['sections'];
  style.sections[first] = { ...style.sections[first]!, automation: { x: { volume: [] } as never } };
  return style;
}

describe('resample', () => {
  it('keeps everything as heard when the effects are baked in', () => {
    const style = mixed();
    const out = resampleStyle(style, { what: { kind: 'mix' }, fx: 'baked' });
    expect(out.mixer).toEqual(style.mixer);
    expect(out.audioTracks).toEqual(style.audioTracks);
    expect(out.tracks.map((t) => t.mute)).toEqual(style.tracks.map((t) => t.mute));
    expect(out.tracks[0]!.fx).toEqual({ delay: 0.3 });
  });

  it('takes off every effect when dry, and leaves the style untouched', () => {
    const style = mixed();
    const before = JSON.stringify(style);
    const out = resampleStyle(style, { what: { kind: 'mix' }, fx: 'dry' });
    expect(out.mixer).toBeUndefined();
    expect(out.tracks.every((t) => t.fx === undefined && t.reverb === 0)).toBe(true);
    expect(Object.values(out.sections).every((s) => !s || s.automation === undefined)).toBe(true);
    expect(out.audioTracks).toEqual(style.audioTracks);
    expect(JSON.stringify(style)).toBe(before);
  });

  it("plays one part alone, without the song's audio tracks", () => {
    const style = mixed();
    const id = style.tracks[2]!.id;
    const out = resampleStyle(style, { what: { kind: 'part', track: id }, fx: 'baked' });
    expect(out.tracks.filter((t) => !t.mute).map((t) => t.id)).toEqual([id]);
    expect(out.tracks.some((t) => t.solo)).toBe(false);
    expect(out.audioTracks).toBeUndefined();
    const dry = resampleStyle(style, { what: { kind: 'part', track: id }, fx: 'dry' });
    expect(dry.audioTracks).toBeUndefined();
    expect(dry.tracks.find((t) => t.id === id)!.fx).toBeUndefined();
  });

  it('names the new sound by part and range', () => {
    const style = mixed();
    const t = style.tracks[0]!;
    expect(resampleName(style, { what: { kind: 'mix' }, range: { kind: 'song' } })).toBe('Mix, song');
    expect(resampleName(style, { what: { kind: 'part', track: t.id }, range: { kind: 'section', section: 'mainA' } })).toBe(
      `${t.name || PART_NAMES[t.part]}, Main A`,
    );
  });

  it('places a section at the bar the song first plays it', () => {
    const style = mixed();
    const song = songOf(style);
    const starts = partStarts(song);
    song.forEach((p, i) => {
      if (song.findIndex((q) => q.section === p.section) === i) expect(sectionBar(style, p.section)).toBe(starts[i]);
    });
    style.song = song.filter((p) => p.section !== 'mainD');
    expect(sectionBar(style, 'mainD')).toBe(0);
  });

  it('cuts the drawn lead and the silence after the sound', () => {
    const rate = 1000;
    const a = new Float32Array(3000);
    const b = new Float32Array(3000);
    a[50] = 0.5; // the first beat, right after the 0.05 s lead
    b[1000] = -0.2; // the last sound, on the right
    const [l, r] = trimDrawn([a, b], rate);
    expect(l!.length).toBe(1000 - 50 + 50);
    expect(l![0]).toBe(0.5);
    expect(r![950]).toBeCloseTo(-0.2);
    const silent = trimDrawn([new Float32Array(500)], rate);
    expect(silent[0]!.length).toBeGreaterThan(0);
  });
});
