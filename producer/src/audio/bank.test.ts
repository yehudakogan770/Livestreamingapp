import { describe, expect, it } from 'vitest';
import { DRUM_NOTE_NAMES, SOUNDS, migrateVoice, soundDef } from './bank';
import { FakeContext, asContext } from './fakeAudio';
import { RETIRED, SAMPLED } from './sampled';
import type { SoundCategory } from './types';
import { impulseBuffer } from './voice';

const CATEGORIES: SoundCategory[] = [
  'Drum kits',
  'Piano',
  'Keys',
  'Organ',
  'Accordion & harmonica',
  'Guitar',
  'Bass',
  'Strings',
  'Vocal',
  'Brass',
  'Synth brass',
  'Woodwind',
  'Synth lead',
  'Pad',
  'Bells',
  'World',
  'Percussion',
  'FX',
];

/** The sounds of the first version, made by synthesis. */
const OLD_IDS =
  'kit-edm kit-trap kit-house kit-bigroom kit-808 kit-acoustic bass-sub bass-reese bass-dark bass-bend bass-drop bass-808 bass-synth bass-wobble bass-finger lead-supersaw lead-square lead-saw lead-bigroom lead-chip pluck-synth pluck-future pluck-bell pluck-string brass-saw brass-poly brass-stab pad-soft pad-warm pad-supersaw pad-glass pad-dark keys-ep keys-ep-bright keys-piano-synth keys-piano-house keys-clav piano-grand piano-bright piano-honky organ-drawbar organ-jazz organ-rock organ-church organ-house guitar-nylon guitar-steel guitar-muted guitar-clean guitar-drive strings-ensemble strings-slow strings-synth strings-pizz brass-section brass-trumpet brass-trombone brass-horn vocal-aah vocal-ooh vocal-nah vocal-chop vocal-synth bells-tubular bells-glock bells-musicbox bells-vibes bells-fm fx-riser fx-downlifter fx-impact fx-laser fx-siren fx-airhorn'.split(
    ' ',
  );

describe('sound bank', () => {
  it('has every General MIDI instrument and many kits, with unique ids and names', () => {
    expect(SOUNDS.length).toBeGreaterThanOrEqual(150);
    expect(new Set(SOUNDS.map((s) => s.id)).size).toBe(SOUNDS.length);
    expect(new Set(SOUNDS.map((s) => s.name)).size).toBe(SOUNDS.length);
    for (const s of SOUNDS) expect(soundDef(s.id)).toBeDefined();
    const programs = new Set(SOUNDS.filter((s) => !s.drums).map((s) => s.match.program));
    for (let p = 0; p < 128; p++) expect(programs.has(p), `program ${p}`).toBe(true);
    const kits = SOUNDS.filter((s) => s.drums).map((s) => s.match.program);
    for (const p of [0, 8, 16, 24, 25, 32, 40, 48]) expect(kits).toContain(p);
  });

  it('offers recorded sounds (kinds in a fixed order), then the synth presets', () => {
    const recorded = SOUNDS.filter((s) => s.id.startsWith('s-'));
    const synth = SOUNDS.filter((s) => s.id.startsWith('y-'));
    const mega = SOUNDS.filter((s) => s.id.startsWith('mg-'));
    expect(recorded.length + synth.length + mega.length).toBe(SOUNDS.length);
    // The Mega guitars come last.
    expect(SOUNDS.slice(-mega.length)).toEqual(mega);
    expect(SOUNDS.slice(0, recorded.length)).toEqual(recorded);
    const order = [...new Set(recorded.map((s) => s.category))];
    expect(order).toEqual(CATEGORIES);
    // A synth preset needs only its recorded layers; a recorded sound itself.
    for (const s of synth) expect(soundDef(s.id)!.samples.every((x) => x.startsWith('s-'))).toBe(true);
    for (const s of recorded) expect(soundDef(s.id)!.samples).toEqual([s.id]);
  });

  it('has the sounds the owner asked for', () => {
    const names = ['Standard Kit', 'Room Kit', 'Power Kit', 'Electronic Kit', 'TR-808 Kit', 'Jazz Kit', 'Brush Kit', 'Orchestra Kit'];
    names.push('Grand Piano', 'Bright Piano', 'Electric Piano', 'FM Electric Piano', 'Harpsichord', 'Clavinet', 'Drawbar Organ', 'Rock Organ', 'Pipe Organ');
    names.push('Accordion', 'Harmonica', 'Nylon Guitar', 'Steel Guitar', 'Jazz Guitar', 'Clean Electric Guitar', 'Muted Guitar', 'Overdrive Guitar');
    names.push('Distortion Guitar', 'Acoustic Bass', 'Finger Bass', 'Pick Bass', 'Fretless Bass', 'Slap Bass', 'Synth Bass', 'Synth Bass 2');
    names.push('Violin', 'Cello', 'Strings Ensemble', 'Slow Strings', 'Pizzicato Strings', 'Harp', 'Timpani', 'Choir Aah', 'Choir Ooh');
    names.push('Trumpet', 'Trombone', 'French Horn', 'Brass Section', 'Synth Brass', 'Alto Sax', 'Tenor Sax', 'Oboe', 'Clarinet', 'Flute');
    names.push('Pan Flute', 'Marimba', 'Vibraphone', 'Xylophone', 'Glockenspiel', 'Tubular Bells', 'Steel Drums', 'Sitar', 'Orchestra Hit');
    names.push('Warm Pad', 'Saw Lead', 'Square Lead');
    for (const n of names)
      expect(
        SOUNDS.find((s) => s.name === n),
        n,
      ).toBeDefined();
  });

  it('matches each sound to a keyboard voice', () => {
    for (const s of SOUNDS) {
      expect(s.match.program).toBeGreaterThanOrEqual(0);
      expect(s.match.program).toBeLessThanOrEqual(127);
      // Mega Voices are in the keyboard's Mega bank (MSB 8).
      expect(s.match.msb).toBe(s.drums ? 127 : s.id.startsWith('mg-') ? 8 : 0);
      expect(s.match.lsb).toBe(0);
      expect(s.drums).toBe(s.category === 'Drum kits');
      expect(s.tags.length).toBeGreaterThan(0);
    }
  });

  it('gives every sound of the first version a recorded sound in its place', () => {
    for (const id of OLD_IDS) {
      expect(RETIRED[id], id).toBeDefined();
      const to = migrateVoice(id);
      expect(soundDef(to)?.id, id).toBe(to);
      expect(soundDef(id)?.id).toBe(to);
      // A drum kit stays a drum kit.
      expect(soundDef(to)!.drums, id).toBe(id.startsWith('kit-'));
    }
    expect(migrateVoice('s-grand')).toBe('s-grand');
    expect(migrateVoice('unknown')).toBe('unknown');
    for (const to of Object.values(RETIRED))
      expect(
        SAMPLED.some((s) => s.id === to),
        to,
      ).toBe(true);
  });

  it('puts the right effect on the right sounds', () => {
    for (const s of SAMPLED) {
      if (s.drums) expect(s.fx).toBe('room');
      else expect(s.fx === undefined || s.fx === 'chorus').toBe(true);
      expect(s.release).toBeGreaterThanOrEqual(0);
      expect(s.level).toBeGreaterThan(0);
    }
    expect(soundDef('s-ep-tine')?.fx).toBe('chorus');
  });

  it('names the General MIDI drum keys and the extras', () => {
    for (let k = 35; k <= 83; k++) expect(DRUM_NOTE_NAMES[k], `key ${k}`).toBeDefined();
    for (let k = 84; k <= 100; k++) expect(DRUM_NOTE_NAMES[k], `key ${k}`).toBeDefined();
  });
});

describe('reverb impulse', () => {
  it('is stereo and dies away', () => {
    const ctx = asContext(new FakeContext(48000));
    const b = impulseBuffer(ctx);
    expect(b.numberOfChannels).toBe(2);
    expect(b.duration).toBeGreaterThan(2.2);
    const d = b.getChannelData(0);
    const start = Math.max(...Array.from(d.subarray(1000, 3000), Math.abs));
    const end = Math.max(...Array.from(d.subarray(d.length - 2000), Math.abs));
    expect(end).toBeLessThan(start * 0.01);
  });
});
