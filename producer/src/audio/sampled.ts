// The sounds of the bank: real recorded instruments and drum kits, rendered from
// the MuseScore General soundfont (MIT license) by producer/tools/make-samples.py,
// the EDM pack (make-edm.py) and the Pro pack of multi-sampled recordings
// (make-pro.py, ids "s-pro-…"), into docs/producer-samples (the app's files) and
// producer/tools/out/hq (lossless masters for the keyboard). Each one names the keyboard voice that matches it
// (General MIDI program; drum kits are bank MSB 127), used when saving a style.

import type { SoundCategory, SoundInfo } from './types';

/** A built-in effect on the sound's notes (before the track's channel). */
export type SoundFx = 'chorus' | 'room';

export interface SampledSound extends SoundInfo {
  /** Seconds a note takes to fade after the key is let go. */
  release: number;
  /** Loudness against the others (the engine's gain at full velocity). */
  level: number;
  fx?: SoundFx;
}

/** Fade after the key is let go, by kind of sound. */
const RELEASE: Record<SoundCategory, number> = {
  'Drum kits': 0,
  Piano: 0.4,
  Keys: 0.35,
  Organ: 0.08,
  'Accordion & harmonica': 0.12,
  Guitar: 0.3,
  Bass: 0.15,
  Strings: 0.45,
  Vocal: 0.5,
  Brass: 0.2,
  'Synth brass': 0.2,
  Woodwind: 0.18,
  'Synth lead': 0.15,
  Pad: 1.0,
  Bells: 0.8,
  World: 0.3,
  Percussion: 0.4,
  FX: 0.6,
};

/**
 * Gain by kind of sound. The files are evened out by loudness already; these
 * set the mix of a typical style (measured in a browser: a held note of each
 * kind comes out within a few dB of the others) with headroom for chords.
 */
const LEVEL: Partial<Record<SoundCategory, number>> = {
  'Drum kits': 1.3,
  Guitar: 1.8,
  Bass: 1.8,
  Brass: 1.7,
  Woodwind: 1.9,
  Strings: 1.3,
  Vocal: 1.2,
};

type Extra = { release?: number; level?: number; fx?: SoundFx };

function s(id: string, name: string, category: SoundCategory, program: number, tags: string[], extra: Extra = {}): SampledSound {
  const drums = category === 'Drum kits';
  return {
    id,
    name,
    category,
    drums,
    match: { program, msb: drums ? 127 : 0, lsb: 0 },
    tags,
    release: extra.release ?? RELEASE[category],
    level: extra.level ?? LEVEL[category] ?? 1.4,
    ...(drums ? { fx: 'room' as const } : extra.fx ? { fx: extra.fx } : {}),
  };
}

const kit = (id: string, name: string, program: number, tags: string[]) => s(id, name, 'Drum kits', program, tags);
const EP: Extra = { fx: 'chorus' };

/** Every sound, most used first within each kind. */
export const SAMPLED: SampledSound[] = [
  // Drum kits
  kit('s-kit-standard', 'Standard Kit', 0, ['acoustic', 'pop', 'rock', 'live']),
  kit('s-pro-kit', 'Studio Kit', 0, ['acoustic', 'studio', 'pop', 'rock', 'live', 'real']),
  kit('s-kit-room', 'Room Kit', 8, ['acoustic', 'room', 'roomy', 'live']),
  kit('s-kit-power', 'Power Kit', 16, ['rock', 'big', 'gated', 'big room']),
  kit('s-kit-electronic', 'Electronic Kit', 24, ['electronic', 'edm', 'house', 'dance']),
  kit('s-kit-edm', 'EDM Kit', 24, ['edm', 'house', 'big room', 'dance', 'risers', 'fx']),
  kit('s-kit-trap', 'Trap Kit', 25, ['trap', '808', 'hip hop', 'risers', 'fx']),
  kit('s-kit-808', 'TR-808 Kit', 25, ['808', 'trap', 'hip hop', 'analog']),
  kit('s-kit-jazz', 'Jazz Kit', 32, ['jazz', 'soft', 'swing']),
  kit('s-kit-brush', 'Brush Kit', 40, ['brushes', 'jazz', 'ballad']),
  kit('s-pro-kit-brush', 'Studio Brush Kit', 40, ['brushes', 'jazz', 'ballad', 'real']),
  kit('s-kit-orchestra', 'Orchestra Kit', 48, ['orchestra', 'concert', 'timpani']),
  kit('s-pro-kit-darbuka', 'Darbuka Kit', 0, ['darbuka', 'doumbek', 'middle eastern', 'frame drum', 'tambourine', 'percussion']),
  kit('s-kit-standard1', 'Standard Kit 2', 1, ['acoustic', 'pop', 'variation']),
  kit('s-kit-standard2', 'Standard Kit 3', 2, ['acoustic', 'pop', 'variation']),
  kit('s-kit-standard3', 'Standard Kit 4', 3, ['acoustic', 'pop', 'variation']),
  kit('s-kit-standard5', 'Standard Kit 5', 5, ['acoustic', 'pop', 'variation']),
  kit('s-kit-standard6', 'Standard Kit 6', 6, ['acoustic', 'pop', 'variation']),
  kit('s-kit-room1', 'Room Kit 2', 9, ['room', 'variation']),
  kit('s-kit-room3', 'Room Kit 3', 11, ['room', 'variation']),
  kit('s-kit-room4', 'Room Kit 4', 12, ['room', 'variation']),
  kit('s-kit-room5', 'Room Kit 5', 13, ['room', 'variation']),
  kit('s-kit-room6', 'Room Kit 6', 14, ['room', 'variation']),
  kit('s-kit-power1', 'Power Kit 2', 17, ['rock', 'variation']),
  kit('s-kit-power2', 'Power Kit 3', 18, ['rock', 'variation']),
  kit('s-kit-power3', 'Power Kit 4', 19, ['rock', 'variation']),
  kit('s-kit-jazz1', 'Jazz Kit 2', 33, ['jazz', 'variation']),
  kit('s-kit-jazz2', 'Jazz Kit 3', 34, ['jazz', 'variation']),
  kit('s-kit-jazz3', 'Jazz Kit 4', 35, ['jazz', 'variation']),
  kit('s-kit-brush1', 'Brush Kit 2', 41, ['brushes', 'variation']),
  kit('s-kit-brush2', 'Brush Kit 3', 42, ['brushes', 'variation']),
  kit('s-kit-marching-snare', 'Marching Snares', 56, ['marching', 'drumline', 'snare']),
  kit('s-kit-marching-tenor', 'Marching Tenors', 96, ['marching', 'drumline', 'tenors']),
  kit('s-kit-marching-tenor-old', 'Marching Tenors 2', 95, ['marching', 'drumline', 'tenors']),
  kit('s-kit-marching-bass', 'Marching Bass Drums', 59, ['marching', 'drumline', 'bass drum']),
  kit('s-kit-marching-bass-old', 'Marching Bass Drums 2', 57, ['marching', 'drumline', 'bass drum']),
  kit('s-kit-marching-cymbals', 'Marching Cymbals', 58, ['marching', 'drumline', 'cymbals']),

  // Piano
  s('s-grand', 'Grand Piano', 'Piano', 0, ['piano', 'acoustic', 'concert', 'ballad']),
  s('s-pro-grand', 'Concert Grand', 'Piano', 0, ['piano', 'grand', 'concert', 'acoustic', 'ballad']),
  s('s-bright', 'Bright Piano', 'Piano', 1, ['piano', 'pop', 'bright', 'rock']),
  s('s-grand-mellow', 'Mellow Grand', 'Piano', 0, ['piano', 'soft', 'warm', 'ballad']),
  s('s-electric-grand', 'Electric Grand', 'Piano', 2, ['piano', 'cp-80', '80s', 'stage'], EP),
  s('s-honky-tonk', 'Honky-Tonk Piano', 'Piano', 3, ['piano', 'saloon', 'detuned', 'ragtime']),

  // Keys
  s('s-ep-tine', 'Electric Piano', 'Keys', 4, ['electric piano', 'tine', 'soul', 'r&b'], EP),
  s('s-ep-fm', 'FM Electric Piano', 'Keys', 5, ['electric piano', 'fm', '80s', 'ballad'], EP),
  s('s-ep-tine-detuned', 'Chorus Electric Piano', 'Keys', 4, ['electric piano', 'detuned', 'lush'], EP),
  s('s-ep-fm-detuned', 'Chorus FM Piano', 'Keys', 5, ['electric piano', 'fm', 'detuned'], EP),
  s('s-clav', 'Clavinet', 'Keys', 7, ['clav', 'funk', 'percussive']),
  s('s-harpsichord', 'Harpsichord', 'Keys', 6, ['harpsichord', 'baroque', 'classical']),
  s('s-harpsichord-coupled', 'Coupled Harpsichord', 'Keys', 6, ['harpsichord', 'octave', 'baroque']),

  // Organ
  s('s-organ-drawbar', 'Drawbar Organ', 'Organ', 16, ['organ', 'drawbar', 'gospel', 'soul']),
  s('s-organ-perc', 'Jazz Organ', 'Organ', 17, ['organ', 'percussion', 'jazz', 'click']),
  s('s-organ-rock', 'Rock Organ', 'Organ', 18, ['organ', 'rock', 'rotary']),
  s('s-organ-church', 'Pipe Organ', 'Organ', 19, ['organ', 'pipe', 'church', 'majestic'], { release: 0.5 }),
  s('s-pro-organ-pipe', 'Concert Pipe Organ', 'Organ', 19, ['organ', 'pipe', 'concert', 'real'], { release: 0.6 }),
  s('s-pro-organ-soft', 'Soft Pipe Organ', 'Organ', 19, ['organ', 'pipe', 'soft', 'flute stop', 'real'], { release: 0.6 }),
  s('s-organ-church2', 'Pipe Organ 2', 'Organ', 19, ['organ', 'pipe', 'full'], { release: 0.5 }),
  s('s-organ-reed', 'Reed Organ', 'Organ', 20, ['organ', 'harmonium', 'reed']),
  s('s-organ-detuned1', 'Chorus Organ', 'Organ', 16, ['organ', 'detuned', 'chorus']),
  s('s-organ-detuned2', 'Chorus Jazz Organ', 'Organ', 17, ['organ', 'detuned', 'percussion']),

  // Accordion and harmonica
  s('s-accordion', 'Accordion', 'Accordion & harmonica', 21, ['accordion', 'musette', 'folk']),
  s('s-accordion-it', 'Italian Accordion', 'Accordion & harmonica', 21, ['accordion', 'italian', 'musette']),
  s('s-bandoneon', 'Bandoneon', 'Accordion & harmonica', 23, ['bandoneon', 'tango']),
  s('s-harmonica', 'Harmonica', 'Accordion & harmonica', 22, ['harmonica', 'blues', 'country']),
  s('s-pro-harmonica', 'Chromatic Harmonica', 'Accordion & harmonica', 22, ['harmonica', 'chromatic', 'blues', 'real']),

  // Guitar
  s('s-guitar-nylon', 'Nylon Guitar', 'Guitar', 24, ['guitar', 'nylon', 'classical', 'acoustic']),
  s('s-guitar-steel', 'Steel Guitar', 'Guitar', 25, ['guitar', 'steel', 'acoustic', 'strum']),
  s('s-pro-guitar-archtop', 'Archtop Guitar', 'Guitar', 26, ['guitar', 'archtop', 'acoustic', 'jazz']),
  s('s-guitar-clean', 'Clean Electric Guitar', 'Guitar', 27, ['guitar', 'electric', 'clean']),
  s('s-pro-guitar-clean', 'Studio Clean Guitar', 'Guitar', 27, ['guitar', 'electric', 'clean', 'studio']),
  s('s-guitar-jazz', 'Jazz Guitar', 'Guitar', 26, ['guitar', 'jazz', 'hollow body']),
  s('s-guitar-muted', 'Muted Guitar', 'Guitar', 28, ['guitar', 'muted', 'funk', 'palm mute']),
  s('s-guitar-funk', 'Funk Guitar', 'Guitar', 28, ['guitar', 'funk', 'chicken scratch']),
  s('s-guitar-overdrive', 'Overdrive Guitar', 'Guitar', 29, ['guitar', 'overdrive', 'rock', 'crunch']),
  s('s-guitar-distortion', 'Distortion Guitar', 'Guitar', 30, ['guitar', 'distortion', 'metal', 'lead']),
  s('s-guitar-12', '12-String Guitar', 'Guitar', 25, ['guitar', '12-string', 'acoustic', 'jangle']),
  s('s-guitar-hawaiian', 'Hawaiian Guitar', 'Guitar', 26, ['guitar', 'slide', 'hawaiian']),
  s('s-guitar-harmonics', 'Guitar Harmonics', 'Guitar', 31, ['guitar', 'harmonics', 'chime']),
  s('s-mandolin', 'Mandolin', 'Guitar', 25, ['mandolin', 'folk', 'bluegrass']),
  s('s-ukulele', 'Ukulele', 'Guitar', 24, ['ukulele', 'island', 'happy']),
  s('s-banjo', 'Banjo', 'Guitar', 105, ['banjo', 'bluegrass', 'country']),

  // Bass
  s('s-bass-finger', 'Finger Bass', 'Bass', 33, ['electric bass', 'finger', 'pop', 'funk']),
  s('s-pro-bass-finger', 'Studio Finger Bass', 'Bass', 33, ['electric bass', 'finger', 'jazz bass', 'studio']),
  s('s-bass-pick', 'Pick Bass', 'Bass', 34, ['electric bass', 'pick', 'rock']),
  s('s-bass-acoustic', 'Acoustic Bass', 'Bass', 32, ['upright', 'double bass', 'jazz']),
  s('s-pro-bass-upright', 'Upright Bass', 'Bass', 32, ['upright', 'double bass', 'jazz', 'pizzicato']),
  s('s-bass-fretless', 'Fretless Bass', 'Bass', 35, ['fretless', 'smooth', 'jazz']),
  s('s-bass-slap', 'Slap Bass', 'Bass', 36, ['slap', 'funk', 'popping']),
  s('s-bass-pop', 'Slap Bass 2', 'Bass', 37, ['slap', 'pop', 'funk']),
  s('s-bass-synth1', 'Synth Bass', 'Bass', 38, ['synth bass', 'analog', 'edm']),
  s('s-bass-synth2', 'Synth Bass 2', 'Bass', 39, ['synth bass', 'warm', 'dance']),
  s('s-bass-synth3', 'Synth Bass 3', 'Bass', 38, ['synth bass', 'resonant', 'acid']),
  s('s-bass-synth4', 'Synth Bass 4', 'Bass', 39, ['synth bass', 'rubber', 'dark']),

  // Strings
  s('s-strings', 'Strings Ensemble', 'Strings', 48, ['strings', 'orchestra', 'ensemble', 'lush']),
  s('s-pro-strings', 'Studio Strings', 'Strings', 48, ['strings', 'orchestra', 'ensemble', 'lush', 'real']),
  s('s-strings-slow', 'Slow Strings', 'Strings', 49, ['strings', 'slow', 'cinematic'], { release: 0.8 }),
  s('s-violin', 'Violin', 'Strings', 40, ['violin', 'solo', 'classical']),
  s('s-pro-violin', 'Solo Violin', 'Strings', 40, ['violin', 'solo', 'expressive', 'real']),
  s('s-cello', 'Cello', 'Strings', 42, ['cello', 'solo', 'warm']),
  s('s-pro-cellos', 'Cellos', 'Strings', 42, ['cello', 'section', 'warm', 'real']),
  s('s-viola', 'Viola', 'Strings', 41, ['viola', 'solo']),
  s('s-contrabass', 'Contrabass', 'Strings', 43, ['contrabass', 'bowed', 'low']),
  s('s-strings-pizz', 'Pizzicato Strings', 'Strings', 45, ['pizzicato', 'plucked', 'orchestra']),
  s('s-pro-pizz', 'Studio Pizzicato', 'Strings', 45, ['pizzicato', 'plucked', 'orchestra', 'real']),
  s('s-strings-tremolo', 'Tremolo Strings', 'Strings', 44, ['tremolo', 'tension', 'cinematic']),
  s('s-harp', 'Harp', 'Strings', 46, ['harp', 'glissando', 'orchestra']),
  s('s-pro-harp', 'Concert Harp', 'Strings', 46, ['harp', 'concert', 'orchestra', 'real']),
  s('s-synth-strings1', 'Synth Strings', 'Strings', 50, ['synth strings', 'disco', 'retro']),
  s('s-synth-strings2', 'Synth Strings 2', 'Strings', 51, ['synth strings', 'soft', '80s']),
  s('s-synth-strings3', 'Synth Strings 3', 'Strings', 50, ['synth strings', 'string machine']),
  s('s-orchestra-pad', 'Orchestra Pad', 'Strings', 48, ['orchestra', 'pad', 'cinematic'], { release: 0.9 }),
  s('s-violin-slow', 'Slow Violin', 'Strings', 40, ['violin', 'slow', 'expressive'], { release: 0.7 }),
  s('s-fiddle', 'Fiddle', 'Strings', 110, ['fiddle', 'country', 'folk']),
  s('s-timpani', 'Timpani', 'Strings', 47, ['timpani', 'orchestra', 'drum roll']),
  s('s-orchestra-hit', 'Orchestra Hit', 'Strings', 55, ['orchestra hit', 'stab', 'hit']),

  // Vocal
  s('s-choir-aah', 'Choir Aah', 'Vocal', 52, ['choir', 'aah', 'voices']),
  s('s-voice-ooh', 'Choir Ooh', 'Vocal', 53, ['choir', 'ooh', 'soft']),
  s('s-synth-voice', 'Synth Voice', 'Vocal', 54, ['synth voice', 'vocoder', 'pad']),

  // Brass
  s('s-brass', 'Brass Section', 'Brass', 61, ['brass', 'section', 'horns', 'big band']),
  s('s-pro-brass', 'Studio Brass', 'Brass', 61, ['brass', 'section', 'horns', 'real']),
  s('s-trumpet', 'Trumpet', 'Brass', 56, ['trumpet', 'solo', 'jazz']),
  s('s-pro-trumpet', 'Studio Trumpet', 'Brass', 56, ['trumpet', 'solo', 'real']),
  s('s-trombone', 'Trombone', 'Brass', 57, ['trombone', 'low brass']),
  s('s-pro-trombone', 'Studio Trombone', 'Brass', 57, ['trombone', 'low brass', 'real']),
  s('s-horn', 'French Horn', 'Brass', 60, ['horn', 'mellow', 'orchestra']),
  s('s-pro-horn', 'Studio French Horn', 'Brass', 60, ['horn', 'mellow', 'orchestra', 'real']),
  s('s-tuba', 'Tuba', 'Brass', 58, ['tuba', 'low brass', 'oompah']),
  // The recordings are soft: about 4 dB up to sit with the other brass.
  s('s-pro-tuba', 'Studio Tuba', 'Brass', 58, ['tuba', 'low brass', 'real'], { level: (LEVEL.Brass ?? 1.4) * 1.58 }),
  s('s-trumpet-muted', 'Muted Trumpet', 'Brass', 59, ['trumpet', 'mute', 'jazz']),
  s('s-brass2', 'Brass Section 2', 'Brass', 61, ['brass', 'section', 'bright']),

  // Synth brass
  s('s-synth-brass1', 'Synth Brass', 'Synth brass', 62, ['synth brass', 'stab', '80s']),
  s('s-synth-brass2', 'Synth Brass 2', 'Synth brass', 63, ['synth brass', 'soft', 'analog']),
  s('s-synth-brass3', 'Synth Brass 3', 'Synth brass', 62, ['synth brass', 'bright', 'stab']),
  s('s-synth-brass4', 'Synth Brass 4', 'Synth brass', 63, ['synth brass', 'warm']),

  // Woodwind
  s('s-sax-alto', 'Alto Sax', 'Woodwind', 65, ['sax', 'alto', 'jazz', 'smooth']),
  s('s-pro-sax-alto', 'Studio Alto Sax', 'Woodwind', 65, ['sax', 'alto', 'jazz', 'real']),
  s('s-sax-tenor', 'Tenor Sax', 'Woodwind', 66, ['sax', 'tenor', 'jazz', 'rock']),
  s('s-pro-sax-tenor', 'Studio Tenor Sax', 'Woodwind', 66, ['sax', 'tenor', 'jazz', 'real']),
  s('s-sax-soprano', 'Soprano Sax', 'Woodwind', 64, ['sax', 'soprano', 'smooth']),
  s('s-sax-baritone', 'Baritone Sax', 'Woodwind', 67, ['sax', 'baritone', 'low']),
  s('s-pro-sax-bari', 'Studio Baritone Sax', 'Woodwind', 67, ['sax', 'baritone', 'low', 'real']),
  s('s-flute', 'Flute', 'Woodwind', 73, ['flute', 'classical', 'airy']),
  s('s-pro-flute', 'Studio Flute', 'Woodwind', 73, ['flute', 'classical', 'airy', 'real']),
  s('s-clarinet', 'Clarinet', 'Woodwind', 71, ['clarinet', 'klezmer', 'classical']),
  s('s-pro-clarinet', 'Studio Clarinet', 'Woodwind', 71, ['clarinet', 'klezmer', 'classical', 'real']),
  s('s-oboe', 'Oboe', 'Woodwind', 68, ['oboe', 'classical', 'reed']),
  s('s-pro-oboe', 'Studio Oboe', 'Woodwind', 68, ['oboe', 'classical', 'reed', 'real']),
  s('s-pan-flute', 'Pan Flute', 'Woodwind', 75, ['pan flute', 'andes', 'breathy']),
  s('s-piccolo', 'Piccolo', 'Woodwind', 72, ['piccolo', 'high', 'march']),
  s('s-english-horn', 'English Horn', 'Woodwind', 69, ['english horn', 'reed', 'mellow']),
  s('s-bassoon', 'Bassoon', 'Woodwind', 70, ['bassoon', 'low', 'reed']),
  s('s-recorder', 'Recorder', 'Woodwind', 74, ['recorder', 'early music']),
  s('s-whistle', 'Whistle', 'Woodwind', 78, ['whistle', 'tin whistle', 'celtic']),
  s('s-ocarina', 'Ocarina', 'Woodwind', 79, ['ocarina', 'soft']),
  s('s-bottle', 'Blown Bottle', 'Woodwind', 76, ['bottle', 'breathy']),

  // Synth lead
  s('s-lead-saw', 'Saw Lead', 'Synth lead', 81, ['saw', 'lead', 'edm', 'classic']),
  s('s-lead-square', 'Square Lead', 'Synth lead', 80, ['square', 'lead', 'retro', 'chiptune']),
  s('s-lead-detuned-saw', 'Detuned Saw Lead', 'Synth lead', 81, ['supersaw', 'detuned', 'edm', 'trance']),
  s('s-lead-bass', 'Bass & Lead', 'Synth lead', 87, ['lead', 'bass', 'fat']),
  s('s-lead-fifths', 'Fifths Lead', 'Synth lead', 86, ['fifths', 'power', 'lead']),
  s('s-lead-charang', 'Charang Lead', 'Synth lead', 84, ['charang', 'distorted', 'lead']),
  s('s-lead-calliope', 'Calliope Lead', 'Synth lead', 82, ['calliope', 'whistle', 'lead']),
  s('s-lead-chiff', 'Chiff Lead', 'Synth lead', 83, ['chiff', 'breathy', 'lead']),
  s('s-lead-vox', 'Voice Lead', 'Synth lead', 85, ['voice', 'lead', 'vox']),
  s('s-sine', 'Sine Wave', 'Synth lead', 80, ['sine', 'pure', 'sub']),

  // Pad
  s('s-pad-warm', 'Warm Pad', 'Pad', 89, ['warm', 'analog', 'lush', 'slow']),
  s('s-pad-poly', 'Polysynth Pad', 'Pad', 90, ['polysynth', 'chords', '80s'], { release: 0.6 }),
  s('s-pad-halo', 'Halo Pad', 'Pad', 94, ['halo', 'airy', 'choir-like']),
  s('s-pad-sweep', 'Sweep Pad', 'Pad', 95, ['sweep', 'movement', 'cinematic']),
  s('s-pad-fantasia', 'Fantasia Pad', 'Pad', 88, ['fantasia', 'bell', 'new age']),
  s('s-pad-space', 'Space Voice Pad', 'Pad', 91, ['space', 'voices', 'ambient']),
  s('s-pad-bowed', 'Bowed Glass Pad', 'Pad', 92, ['glass', 'bowed', 'ethereal']),
  s('s-pad-metal', 'Metal Pad', 'Pad', 93, ['metallic', 'bright', 'pad']),
  s('s-fx-soundtrack', 'Soundtrack Pad', 'Pad', 97, ['soundtrack', 'cinematic', 'dark']),
  s('s-fx-atmosphere', 'Atmosphere', 'Pad', 99, ['atmosphere', 'ambient', 'pluck']),
  s('s-fx-brightness', 'Brightness Pad', 'Pad', 100, ['bright', 'shimmer', 'pad']),
  s('s-fx-goblins', 'Goblins Pad', 'Pad', 101, ['dark', 'eerie', 'evolving']),
  s('s-fx-rain', 'Ice Rain', 'Pad', 96, ['rain', 'crystal', 'ambient']),
  s('s-fx-echoes', 'Echo Drops', 'Pad', 102, ['echo', 'drops', 'ambient']),
  s('s-fx-scifi', 'Star Theme', 'Pad', 103, ['sci-fi', 'space', 'bright']),

  // Bells and mallets
  s('s-vibraphone', 'Vibraphone', 'Bells', 11, ['vibraphone', 'jazz', 'mallet']),
  s('s-pro-vibraphone', 'Studio Vibraphone', 'Bells', 11, ['vibraphone', 'jazz', 'mallet', 'real']),
  s('s-marimba', 'Marimba', 'Bells', 12, ['marimba', 'mallet', 'wood'], { release: 0.3 }),
  s('s-pro-marimba', 'Studio Marimba', 'Bells', 12, ['marimba', 'mallet', 'wood', 'real'], { release: 0.3 }),
  s('s-glockenspiel', 'Glockenspiel', 'Bells', 9, ['glockenspiel', 'bright', 'toy']),
  s('s-xylophone', 'Xylophone', 'Bells', 13, ['xylophone', 'mallet', 'bright'], { release: 0.3 }),
  s('s-pro-xylophone', 'Studio Xylophone', 'Bells', 13, ['xylophone', 'mallet', 'bright', 'real'], { release: 0.3 }),
  s('s-tubular-bells', 'Tubular Bells', 'Bells', 14, ['bells', 'chimes', 'tubular']),
  s('s-pro-tubular-bells', 'Concert Tubular Bells', 'Bells', 14, ['bells', 'chimes', 'tubular', 'real']),
  s('s-celesta', 'Celesta', 'Bells', 8, ['celesta', 'sparkle', 'magic']),
  s('s-music-box', 'Music Box', 'Bells', 10, ['music box', 'lullaby', 'tiny']),
  s('s-church-bell', 'Big Bell', 'Bells', 14, ['bell', 'tower', 'big']),
  s('s-tinkle-bell', 'Tinkle Bell', 'Bells', 112, ['bell', 'tinkle', 'small']),
  s('s-fx-crystal', 'Crystal', 'Bells', 98, ['crystal', 'glassy', 'bell']),

  // World
  s('s-steel-drums', 'Steel Drums', 'World', 114, ['steel drums', 'caribbean', 'calypso']),
  s('s-sitar', 'Sitar', 'World', 104, ['sitar', 'indian', 'drone']),
  s('s-koto', 'Koto', 'World', 107, ['koto', 'japanese']),
  s('s-koto-taisho', 'Taisho Koto', 'World', 107, ['koto', 'taishogoto', 'japanese']),
  s('s-shamisen', 'Shamisen', 'World', 106, ['shamisen', 'japanese']),
  s('s-kalimba', 'Kalimba', 'World', 108, ['kalimba', 'thumb piano', 'african']),
  s('s-dulcimer', 'Dulcimer', 'World', 15, ['dulcimer', 'hammered', 'folk']),
  s('s-bagpipe', 'Bagpipe', 'World', 109, ['bagpipe', 'celtic', 'drone']),
  s('s-shanai', 'Shehnai', 'World', 111, ['shehnai', 'indian', 'reed']),
  s('s-shakuhachi', 'Shakuhachi', 'World', 77, ['shakuhachi', 'japanese', 'flute']),

  // Percussion
  s('s-taiko', 'Taiko Drum', 'Percussion', 116, ['taiko', 'japanese', 'big drum']),
  s('s-concert-bass-drum', 'Concert Bass Drum', 'Percussion', 116, ['bass drum', 'concert', 'boom']),
  s('s-melodic-tom', 'Melodic Tom', 'Percussion', 117, ['tom', 'melodic']),
  s('s-808-tom', '808 Tom', 'Percussion', 118, ['808', 'tom', 'analog', 'boom']),
  s('s-synth-drum', 'Synth Drum', 'Percussion', 118, ['synth drum', 'electronic', 'zap']),
  s('s-agogo', 'Agogo', 'Percussion', 113, ['agogo', 'bell', 'latin']),
  s('s-woodblock', 'Woodblock', 'Percussion', 115, ['woodblock', 'click']),
  s('s-castanets', 'Castanets', 'Percussion', 115, ['castanets', 'spanish', 'flamenco']),

  // Sound effects
  s('s-reverse-cymbal', 'Reverse Cymbal', 'FX', 119, ['reverse', 'riser', 'swell', 'cymbal']),
  s('s-seashore', 'Seashore', 'FX', 122, ['sea', 'waves', 'nature']),
  s('s-applause', 'Applause', 'FX', 126, ['applause', 'crowd', 'live']),
  s('s-bird', 'Bird Tweet', 'FX', 123, ['birds', 'nature']),
  s('s-helicopter', 'Helicopter', 'FX', 125, ['helicopter', 'machine']),
  s('s-telephone', 'Telephone', 'FX', 124, ['telephone', 'ring']),
  s('s-breath', 'Breath Noise', 'FX', 121, ['breath', 'noise']),
  s('s-fret-noise', 'Fret Noise', 'FX', 120, ['fret', 'guitar', 'noise']),
  s('s-gunshot', 'Gunshot', 'FX', 127, ['gunshot', 'bang']),

  // EDM pack (make-edm.py)
  s('s-edm-supersaw', 'Supersaw Lead', 'Synth lead', 81, ['supersaw', 'edm', 'trance', 'big room', 'lead']),
  s('s-edm-pluck', 'EDM Pluck', 'Synth lead', 81, ['pluck', 'edm', 'house', 'tropical']),
  s('s-edm-future-stab', 'Future Bass Stab', 'Synth lead', 81, ['future bass', 'stab', 'chords', 'edm']),
  s('s-edm-house-piano', 'House Piano', 'Piano', 1, ['house', 'piano', '90s', 'edm']),
  s('s-edm-synth-keys', 'Synth Keys', 'Keys', 4, ['synth', 'keys', 'edm', 'pop']),
  s('s-edm-dark-bass', 'Dark Bass', 'Bass', 38, ['dark', 'house', 'edm', 'synth bass']),
  s('s-edm-reese', 'Reese Bass', 'Bass', 38, ['reese', 'drum & bass', 'dnb', 'dark']),
  s('s-edm-808', '808 Bass', 'Bass', 38, ['808', 'trap', 'hip hop', 'sub']),
  s('s-edm-808-glide', '808 Glide', 'Bass', 38, ['808', 'glide', 'slide', 'trap']),
  s('s-edm-saw-brass', 'Saw Brass', 'Synth brass', 62, ['saw', 'brass', 'edm', 'stab']),
  s('s-edm-supersaw-pad', 'Supersaw Pad', 'Pad', 90, ['supersaw', 'chords', 'trance', 'edm']),
  s('s-edm-warm-pad', 'EDM Warm Pad', 'Pad', 89, ['warm', 'edm', 'lush']),
  s('s-edm-airy-pad', 'Airy Pad', 'Pad', 94, ['airy', 'breathy', 'ambient', 'edm']),
];

/**
 * Sounds of earlier versions of Lumora Producer (made by synthesis, no longer
 * offered) and the sampled sound that takes each one's place.
 */
export const RETIRED: Record<string, string> = {
  'kit-edm': 's-kit-edm',
  'kit-trap': 's-kit-trap',
  'kit-house': 's-kit-edm',
  'kit-bigroom': 's-kit-edm',
  'kit-808': 's-kit-808',
  'kit-acoustic': 's-kit-standard',
  'bass-sub': 's-sine',
  'bass-reese': 's-edm-reese',
  'bass-dark': 's-edm-dark-bass',
  'bass-bend': 's-edm-808-glide',
  'bass-drop': 's-bass-synth4',
  'bass-808': 's-edm-808',
  'bass-synth': 's-bass-synth1',
  'bass-wobble': 's-bass-synth2',
  'bass-finger': 's-bass-finger',
  'lead-supersaw': 's-edm-supersaw',
  'lead-square': 's-lead-square',
  'lead-saw': 's-lead-saw',
  'lead-bigroom': 's-edm-supersaw',
  'lead-chip': 's-lead-square',
  'pluck-synth': 's-edm-pluck',
  'pluck-future': 's-edm-future-stab',
  'pluck-bell': 's-fx-crystal',
  'pluck-string': 's-harp',
  'brass-saw': 's-edm-saw-brass',
  'brass-poly': 's-synth-brass2',
  'brass-stab': 's-synth-brass3',
  'pad-soft': 's-pad-warm',
  'pad-warm': 's-pad-warm',
  'pad-supersaw': 's-edm-supersaw-pad',
  'pad-glass': 's-pad-halo',
  'pad-dark': 's-pad-sweep',
  'keys-ep': 's-ep-tine',
  'keys-ep-bright': 's-ep-fm',
  'keys-piano-synth': 's-edm-synth-keys',
  'keys-piano-house': 's-edm-house-piano',
  'keys-clav': 's-clav',
  'piano-grand': 's-grand',
  'piano-bright': 's-bright',
  'piano-honky': 's-honky-tonk',
  'organ-drawbar': 's-organ-drawbar',
  'organ-jazz': 's-organ-perc',
  'organ-rock': 's-organ-rock',
  'organ-church': 's-organ-church',
  'organ-house': 's-organ-perc',
  'guitar-nylon': 's-guitar-nylon',
  'guitar-steel': 's-guitar-steel',
  'guitar-muted': 's-guitar-muted',
  'guitar-clean': 's-guitar-clean',
  'guitar-drive': 's-guitar-overdrive',
  'strings-ensemble': 's-strings',
  'strings-slow': 's-strings-slow',
  'strings-synth': 's-synth-strings1',
  'strings-pizz': 's-strings-pizz',
  'brass-section': 's-brass',
  'brass-trumpet': 's-trumpet',
  'brass-trombone': 's-trombone',
  'brass-horn': 's-horn',
  'vocal-aah': 's-choir-aah',
  'vocal-ooh': 's-voice-ooh',
  'vocal-nah': 's-choir-aah',
  'vocal-chop': 's-voice-ooh',
  'vocal-synth': 's-synth-voice',
  'bells-tubular': 's-tubular-bells',
  'bells-glock': 's-glockenspiel',
  'bells-musicbox': 's-music-box',
  'bells-vibes': 's-vibraphone',
  'bells-fm': 's-fx-crystal',
  'fx-riser': 's-reverse-cymbal',
  'fx-downlifter': 's-reverse-cymbal',
  'fx-impact': 's-concert-bass-drum',
  'fx-laser': 's-synth-drum',
  'fx-siren': 's-fx-scifi',
  'fx-airhorn': 's-brass',
};
