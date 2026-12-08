#!/usr/bin/env python3
"""Lumora Producer's sampled sounds: renders every General MIDI instrument, a set
of variations and every drum kit of the MuseScore General soundfont
(S. Christian Collins, MIT license; parts public domain / CC0) into lossless
masters for the keyboard and high-quality MP3 files for the app.

    apt-get install -y musescore-general-soundfont-lossless fluidsynth ffmpeg python3-numpy
    python3 producer/tools/make-samples.py                    # everything
    python3 producer/tools/make-samples.py grand kit-standard # some (the "s-" prefix is optional)

Output
------
docs/producer-samples/              the app's playback files (served at lumoraproduction.com/producer-samples/,
                                    loaded by producer/src/audio/sampler.ts, kept on the device on first use)
    manifest.json                   every sound (format below)
    LICENSE.txt                     the soundfont's license notice
    <sound-id>/<root>-<vel>.mp3     MP3, LAME VBR V1 (~190-250 kbps stereo), 44.1 kHz
docs/producer-hq/                   lossless masters, for exporting sounds to a Yamaha keyboard
    manifest.json, LICENSE.txt      the same manifest
    <sound-id>/<root>-<vel>.flac    FLAC, 16-bit (TPDF dither), 44.1 kHz, stereo where the source is stereo

Both are made from the same master audio: the MP3 is encoded from the FLAC's samples.

Manifest format (format 1; other packs, such as an EDM pack, use the same)
--------------------------------------------------------------------------
{
  "format": 1,
  "version": "<12 hex>",          changes whenever any file changes (the app's cache name)
  "sampleRate": 44100,            of every file (frames below are at this rate)
  "sounds": [{
    "id": "s-grand",
    "kind": "decay" | "sustain" | "drums",
    "zones": [{                   a sample and the keys it plays
      "root": 60,                 the key the sample sounds at (playback rate 2^((key-root)/12))
      "lo": 59, "hi": 61,         the keys it plays (inclusive); drum kits: lo = hi = the key
      "layers": [{                velocity layers, softest first
        "vel": 80,                velocity it was recorded at
        "vlo": 61, "vhi": 99,     the velocities it plays (inclusive, 1-127)
        "file": "s-grand/60-80.mp3",        relative to producer-samples/ (may be another sound's folder)
        "master": "s-grand/60-80.flac",     relative to producer-hq/
        "frames": 264600,         length of the master
        "ch": 1 | 2,              channels
        "loop": [start, end]      sustained sounds only: loop frames, end exclusive (a keyboard's
                                  smpl chunk takes end - 1); the audio after `end` repeats the
                                  audio after `start`, so the loop is seamless
      }]
    }],
    "bytes": 123, "masterBytes": 456, "hash": "<16 hex>"
  }]
}

How each sound is made
----------------------
- One MIDI file per sound plays every zone (every 2-4 semitones over the instrument's real range) at
  each velocity layer, one after the other; fluidsynth renders it at 44.1 kHz with no reverb or chorus
  (the app adds its own) and the notes are cut apart.
- Silence before the note is cut (the file starts 1 ms before the sound). Decaying sounds end where they
  fall to -60 dB (or at the sound's longest length, faded). Sustained sounds get a loop over the steady
  part: both ends on rising zero crossings, the end moved to where the waveform best matches the start,
  and a crossfade baked into the end of the loop so it ends exactly where its start began.
- Loudness is evened out per sound and velocity layer (a weighted RMS, as the ear hears it); the zones
  of an instrument keep half of their natural balance. Drum kits keep their own balance (one gain for
  every kit). Peaks stay under -1 dBFS.
- A soft layer that sounds the same as the loud one (the soundfont has one sample for both) is not kept;
  stereo that is really mono is saved as mono; a drum sound that is the same in several kits is stored once.
- Keys 84-100 of the kits are Lumora's effects keys (producer/src/audio/drums.ts): the ones with a
  fitting sound in the soundfont are made from it (reverse cymbal, concert bass drum, synth drum, the
  kit's own scratch, snap, snare and clap, the 808 tom an octave down); the others stay silent.
"""

import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'docs', 'producer-samples')
HQ = os.path.join(ROOT, 'docs', 'producer-hq')
SF2 = os.environ.get('LUMORA_SF2', '/usr/share/sounds/sf2/MuseScore_General_Full.sf2')
LICENSE_SRC = '/usr/share/doc/musescore-general-soundfont-lossless/copyright'
SR = 44100

# ---- What to render ------------------------------------------------------------
#
# Tiers: the most used sounds get more velocity layers; rarely used ones a zone every 4 semitones.
T3 = dict(layers=(40, 80, 118), step=3)
T2 = dict(layers=(60, 115), step=3)
T1 = dict(layers=(100,), step=3)
T0 = dict(layers=(100,), step=4)


def mel(id, program, lo, hi, kind, tier, cap=5.0, bank=0, loop_at=1.0, loop_len=1.6):
    """A melodic sound: kind 'decay' (the whole decay, up to `cap` seconds) or 'sustain' (a loop)."""
    return dict(id=id, program=program, bank=bank, lo=lo, hi=hi, kind=kind, layers=tier['layers'], step=tier['step'],
                cap=cap, loop_at=loop_at, loop_len=loop_len, drums=False)


def kit(id, program, cap=4.0):
    return dict(id=id, program=program, bank=128, lo=25, hi=83, kind='drums', layers=(60, 120), step=1, cap=cap,
                loop_at=0, loop_len=0, drums=True)


LUSH = dict(loop_at=1.2, loop_len=2.2)
SLOW = dict(loop_at=1.8, loop_len=2.2)

SOUNDS = [
    # Piano
    mel('s-grand', 0, 21, 108, 'decay', T3, cap=7.5),
    mel('s-bright', 1, 21, 108, 'decay', T2, cap=6),
    mel('s-grand-mellow', 0, 21, 108, 'decay', T1, cap=6, bank=8),
    mel('s-electric-grand', 2, 28, 103, 'decay', T2, cap=5),
    mel('s-honky-tonk', 3, 28, 103, 'decay', T1, cap=5),
    # Keys
    mel('s-ep-tine', 4, 28, 103, 'decay', T3, cap=6),
    mel('s-ep-fm', 5, 28, 103, 'decay', T3, cap=5),
    mel('s-ep-tine-detuned', 4, 28, 103, 'decay', T1, cap=5, bank=8),
    mel('s-ep-fm-detuned', 5, 28, 103, 'decay', T1, cap=5, bank=8),
    mel('s-harpsichord', 6, 29, 89, 'decay', T1, cap=4),
    mel('s-harpsichord-coupled', 6, 29, 89, 'decay', T0, cap=4, bank=8),
    mel('s-clav', 7, 29, 89, 'decay', T2, cap=3),
    # Mallets and bells
    mel('s-celesta', 8, 60, 108, 'decay', T0, cap=3),
    mel('s-glockenspiel', 9, 79, 108, 'decay', T0, cap=3),
    mel('s-music-box', 10, 60, 96, 'decay', T0, cap=3),
    mel('s-vibraphone', 11, 53, 89, 'decay', T1, cap=5),
    mel('s-marimba', 12, 45, 96, 'decay', T1, cap=2.5),
    mel('s-xylophone', 13, 65, 108, 'decay', T0, cap=2),
    mel('s-tubular-bells', 14, 60, 77, 'decay', T1, cap=6),
    mel('s-church-bell', 14, 48, 72, 'decay', T0, cap=6, bank=8),
    mel('s-dulcimer', 15, 48, 84, 'decay', T0, cap=4),
    mel('s-tinkle-bell', 112, 72, 108, 'decay', T0, cap=3),
    # Organ
    mel('s-organ-drawbar', 16, 36, 96, 'sustain', T1),
    mel('s-organ-perc', 17, 36, 96, 'sustain', T1),
    mel('s-organ-rock', 18, 36, 96, 'sustain', T1),
    mel('s-organ-church', 19, 24, 96, 'sustain', T1, **LUSH),
    mel('s-organ-reed', 20, 36, 96, 'sustain', T0),
    mel('s-organ-detuned1', 16, 36, 96, 'sustain', T0, bank=8),
    mel('s-organ-detuned2', 17, 36, 96, 'sustain', T0, bank=8),
    mel('s-organ-church2', 19, 24, 96, 'sustain', T0, bank=8, **LUSH),
    # Accordion and harmonica
    mel('s-accordion', 21, 53, 89, 'sustain', T1),
    mel('s-accordion-it', 21, 53, 89, 'sustain', T0, bank=8),
    mel('s-harmonica', 22, 60, 96, 'sustain', T1),
    mel('s-bandoneon', 23, 53, 89, 'sustain', T0),
    # Guitar
    mel('s-guitar-nylon', 24, 40, 84, 'decay', T3, cap=5),
    mel('s-guitar-steel', 25, 40, 84, 'decay', T3, cap=5),
    mel('s-guitar-12', 25, 40, 84, 'decay', T1, cap=5, bank=8),
    mel('s-mandolin', 25, 55, 91, 'decay', T0, cap=3, bank=16),
    mel('s-ukulele', 24, 60, 84, 'decay', T0, cap=3, bank=8),
    mel('s-guitar-jazz', 26, 40, 84, 'decay', T2, cap=4),
    mel('s-guitar-hawaiian', 26, 40, 84, 'decay', T0, cap=4, bank=8),
    mel('s-guitar-clean', 27, 40, 86, 'decay', T3, cap=5),
    mel('s-guitar-muted', 28, 40, 76, 'decay', T2, cap=1.5),
    mel('s-guitar-funk', 28, 40, 76, 'decay', T1, cap=1.5, bank=8),
    mel('s-guitar-overdrive', 29, 40, 86, 'decay', T2, cap=4),
    mel('s-guitar-distortion', 30, 40, 86, 'decay', T2, cap=4),
    mel('s-guitar-harmonics', 31, 52, 88, 'decay', T0, cap=3),
    # Bass
    mel('s-bass-acoustic', 32, 28, 67, 'decay', T2, cap=4),
    mel('s-bass-finger', 33, 28, 67, 'decay', T3, cap=4),
    mel('s-bass-pick', 34, 28, 67, 'decay', T3, cap=4),
    mel('s-bass-fretless', 35, 28, 67, 'decay', T2, cap=4),
    mel('s-bass-slap', 36, 28, 67, 'decay', T2, cap=3),
    mel('s-bass-pop', 37, 28, 67, 'decay', T1, cap=3),
    mel('s-bass-synth1', 38, 24, 72, 'decay', T2, cap=3),
    mel('s-bass-synth2', 39, 24, 72, 'decay', T2, cap=3),
    mel('s-bass-synth3', 38, 24, 72, 'decay', T1, cap=3, bank=8),
    mel('s-bass-synth4', 39, 24, 72, 'decay', T1, cap=3, bank=8),
    # Strings and orchestra
    mel('s-violin', 40, 55, 100, 'sustain', T2),
    mel('s-violin-slow', 40, 55, 100, 'sustain', T0, bank=8, **SLOW),
    mel('s-viola', 41, 48, 91, 'sustain', T1),
    mel('s-cello', 42, 36, 76, 'sustain', T2),
    mel('s-contrabass', 43, 28, 60, 'sustain', T1),
    mel('s-strings-tremolo', 44, 28, 96, 'sustain', T1, **LUSH),
    mel('s-strings-pizz', 45, 28, 96, 'decay', T1, cap=2),
    mel('s-harp', 46, 24, 103, 'decay', T1, cap=5),
    mel('s-timpani', 47, 36, 60, 'decay', T1, cap=4),
    mel('s-strings', 48, 28, 96, 'sustain', T2, **LUSH),
    mel('s-strings-slow', 49, 28, 96, 'sustain', T2, **SLOW),
    mel('s-synth-strings1', 50, 28, 96, 'sustain', T1, **LUSH),
    mel('s-synth-strings2', 51, 28, 96, 'sustain', T1, **LUSH),
    mel('s-synth-strings3', 50, 28, 96, 'sustain', T0, bank=8, **LUSH),
    mel('s-orchestra-pad', 48, 28, 96, 'sustain', T0, bank=8, **SLOW),
    mel('s-orchestra-hit', 55, 48, 84, 'decay', T1, cap=2),
    mel('s-fiddle', 110, 55, 96, 'sustain', T0),
    # Voices
    mel('s-choir-aah', 52, 48, 84, 'sustain', T2, **LUSH),
    mel('s-voice-ooh', 53, 48, 84, 'sustain', T2, **LUSH),
    mel('s-synth-voice', 54, 48, 84, 'sustain', T1, **LUSH),
    # Brass
    mel('s-trumpet', 56, 52, 84, 'sustain', T2),
    mel('s-trombone', 57, 40, 72, 'sustain', T2),
    mel('s-tuba', 58, 28, 60, 'sustain', T1),
    mel('s-trumpet-muted', 59, 55, 82, 'sustain', T1),
    mel('s-horn', 60, 41, 77, 'sustain', T2),
    mel('s-brass', 61, 36, 84, 'sustain', T2),
    mel('s-brass2', 61, 36, 84, 'sustain', T1, bank=8),
    mel('s-synth-brass1', 62, 36, 84, 'sustain', T2),
    mel('s-synth-brass2', 63, 36, 84, 'sustain', T2),
    mel('s-synth-brass3', 62, 36, 84, 'sustain', T1, bank=8),
    mel('s-synth-brass4', 63, 36, 84, 'sustain', T1, bank=8),
    # Woodwind
    mel('s-sax-soprano', 64, 56, 87, 'sustain', T1),
    mel('s-sax-alto', 65, 49, 81, 'sustain', T2),
    mel('s-sax-tenor', 66, 44, 76, 'sustain', T2),
    mel('s-sax-baritone', 67, 36, 69, 'sustain', T1),
    mel('s-oboe', 68, 58, 91, 'sustain', T1),
    mel('s-english-horn', 69, 52, 81, 'sustain', T0),
    mel('s-bassoon', 70, 34, 72, 'sustain', T0),
    mel('s-clarinet', 71, 50, 91, 'sustain', T1),
    mel('s-piccolo', 72, 74, 108, 'sustain', T0),
    mel('s-flute', 73, 60, 96, 'sustain', T1),
    mel('s-recorder', 74, 60, 96, 'sustain', T0),
    mel('s-pan-flute', 75, 60, 96, 'sustain', T1),
    mel('s-bottle', 76, 60, 96, 'sustain', T0),
    mel('s-whistle', 78, 60, 96, 'sustain', T0),
    mel('s-ocarina', 79, 60, 96, 'sustain', T0),
    # Synth lead
    mel('s-lead-square', 80, 36, 96, 'sustain', T1),
    mel('s-lead-saw', 81, 36, 96, 'sustain', T1),
    mel('s-lead-detuned-saw', 81, 36, 96, 'sustain', T1, bank=20),
    mel('s-lead-calliope', 82, 48, 96, 'sustain', T0),
    mel('s-lead-chiff', 83, 48, 96, 'sustain', T0),
    mel('s-lead-charang', 84, 40, 88, 'sustain', T0),
    mel('s-lead-vox', 85, 48, 88, 'sustain', T0),
    mel('s-lead-fifths', 86, 36, 88, 'sustain', T0),
    mel('s-lead-bass', 87, 28, 84, 'sustain', T1),
    mel('s-sine', 80, 36, 96, 'sustain', T0, bank=8),
    # Pad
    mel('s-pad-fantasia', 88, 36, 96, 'sustain', T0, **SLOW),
    mel('s-pad-warm', 89, 36, 96, 'sustain', T1, **SLOW),
    mel('s-pad-poly', 90, 36, 96, 'sustain', T1, **LUSH),
    mel('s-pad-space', 91, 36, 96, 'sustain', T0, **SLOW),
    mel('s-pad-bowed', 92, 36, 96, 'sustain', T0, **SLOW),
    mel('s-pad-metal', 93, 36, 96, 'sustain', T0, **SLOW),
    mel('s-pad-halo', 94, 36, 96, 'sustain', T1, **SLOW),
    mel('s-pad-sweep', 95, 36, 96, 'sustain', T1, **SLOW),
    mel('s-fx-rain', 96, 36, 96, 'decay', T0, cap=4),
    mel('s-fx-soundtrack', 97, 36, 96, 'sustain', T0, **SLOW),
    mel('s-fx-crystal', 98, 48, 96, 'decay', T0, cap=4),
    mel('s-fx-atmosphere', 99, 36, 96, 'decay', T0, cap=5),
    mel('s-fx-brightness', 100, 36, 96, 'sustain', T0, **SLOW),
    mel('s-fx-goblins', 101, 36, 96, 'sustain', T0, **SLOW),
    mel('s-fx-echoes', 102, 36, 96, 'decay', T0, cap=5),
    mel('s-fx-scifi', 103, 36, 96, 'decay', T0, cap=5),
    # World
    mel('s-sitar', 104, 48, 84, 'decay', T1, cap=4),
    mel('s-banjo', 105, 48, 84, 'decay', T1, cap=3),
    mel('s-shamisen', 106, 50, 84, 'decay', T0, cap=3),
    mel('s-koto', 107, 55, 91, 'decay', T0, cap=4),
    mel('s-koto-taisho', 107, 55, 91, 'decay', T0, cap=4, bank=8),
    mel('s-kalimba', 108, 60, 96, 'decay', T0, cap=3),
    mel('s-bagpipe', 109, 55, 84, 'sustain', T0),
    mel('s-shanai', 111, 60, 91, 'sustain', T0),
    mel('s-shakuhachi', 77, 55, 84, 'sustain', T0),
    # Percussion
    mel('s-steel-drums', 114, 52, 88, 'decay', T1, cap=3),
    mel('s-agogo', 113, 60, 84, 'decay', T0, cap=1.5),
    mel('s-woodblock', 115, 60, 84, 'decay', T0, cap=1),
    mel('s-castanets', 115, 60, 72, 'decay', T0, cap=1, bank=8),
    mel('s-taiko', 116, 36, 60, 'decay', T0, cap=3),
    mel('s-concert-bass-drum', 116, 36, 48, 'decay', T0, cap=4, bank=8),
    mel('s-melodic-tom', 117, 36, 72, 'decay', T0, cap=2),
    mel('s-synth-drum', 118, 36, 72, 'decay', T0, cap=2),
    mel('s-808-tom', 118, 36, 72, 'decay', T0, cap=2, bank=8),
    # Sound effects
    mel('s-reverse-cymbal', 119, 48, 72, 'decay', dict(layers=(100,), step=12), cap=5),
    mel('s-fret-noise', 120, 48, 72, 'decay', dict(layers=(100,), step=12), cap=1.5),
    mel('s-breath', 121, 60, 72, 'decay', dict(layers=(100,), step=12), cap=2),
    mel('s-seashore', 122, 60, 60, 'decay', dict(layers=(100,), step=12), cap=6),
    mel('s-bird', 123, 72, 72, 'decay', dict(layers=(100,), step=12), cap=3),
    mel('s-telephone', 124, 72, 72, 'decay', dict(layers=(100,), step=12), cap=3),
    mel('s-helicopter', 125, 60, 60, 'decay', dict(layers=(100,), step=12), cap=5),
    mel('s-applause', 126, 60, 60, 'decay', dict(layers=(100,), step=12), cap=5),
    mel('s-gunshot', 127, 60, 60, 'decay', dict(layers=(100,), step=12), cap=2),
    # Drum kits (General MIDI / XG kit numbers)
    kit('s-kit-standard', 0),
    kit('s-kit-standard1', 1),
    kit('s-kit-standard2', 2),
    kit('s-kit-standard3', 3),
    kit('s-kit-standard4', 4),
    kit('s-kit-standard5', 5),
    kit('s-kit-standard6', 6),
    kit('s-kit-standard7', 7),
    kit('s-kit-room', 8),
    kit('s-kit-room1', 9),
    kit('s-kit-room2', 10),
    kit('s-kit-room3', 11),
    kit('s-kit-room4', 12),
    kit('s-kit-room5', 13),
    kit('s-kit-room6', 14),
    kit('s-kit-room7', 15),
    kit('s-kit-power', 16),
    kit('s-kit-power1', 17),
    kit('s-kit-power2', 18),
    kit('s-kit-power3', 19),
    kit('s-kit-electronic', 24, cap=6),
    kit('s-kit-808', 25, cap=6),
    kit('s-kit-jazz', 32),
    kit('s-kit-jazz1', 33),
    kit('s-kit-jazz2', 34),
    kit('s-kit-jazz3', 35),
    kit('s-kit-jazz4', 36),
    kit('s-kit-brush', 40),
    kit('s-kit-brush1', 41),
    kit('s-kit-brush2', 42),
    kit('s-kit-orchestra', 48),
    kit('s-kit-marching-snare', 56),
    kit('s-kit-marching-bass-old', 57),
    kit('s-kit-marching-cymbals', 58),
    kit('s-kit-marching-bass', 59),
    kit('s-kit-marching-tenor-old', 95),
    kit('s-kit-marching-tenor', 96),
]

# Lumora's effects keys on the kits (see producer/src/audio/drums.ts): made from a sound of the
# soundfont, or from another key of the kit itself.
#   key: ('sound', sound id, its key, semitones to tune)  or  ('key', [keys of the kit, first that exists])
KIT_FX = {
    84: ('sound', 's-reverse-cymbal', 72, 0),  # Riser: a reverse cymbal, higher
    86: ('sound', 's-concert-bass-drum', 36, 0),  # Impact: concert bass drum
    87: ('sound', 's-reverse-cymbal', 60, 0),  # Reverse cymbal
    88: ('sound', 's-synth-drum', 72, 0),  # Laser: synth drum, high
    89: ('key', [29, 30]),  # Scratch
    94: ('key', [26, 39]),  # Snap (else the clap)
    95: ('key', [38, 40]),  # Build-up snare
    96: ('sound', 's-808-tom', 36, -12),  # Sub drop: the 808 tom, an octave down
    97: ('sound', 's-reverse-cymbal', 72, 4),  # Short riser
    100: ('key', [39]),  # Big clap
}

# Rendering
GAP = 1.5
LEAD = 0.5

# Loudness: weighted RMS target, the peak ceiling (-1 dBFS), and the drum kits' one gain.
TARGET = 10 ** (-20 / 20)
CEILING = 10 ** (-1 / 20)
DRUM_GAIN = 2.4


def zones(s):
    if s['drums']:
        return list(range(s['lo'], s['hi'] + 1))
    keys = list(range(s['lo'], s['hi'] + 1, s['step']))
    if keys[-1] != s['hi']:
        keys.append(s['hi'])
    return keys


def hold_for(s):
    if s['kind'] == 'sustain':
        return max(3.0, s['loop_at'] + s['loop_len'] + 0.9)
    if s['drums']:
        return s['cap'] - 0.5
    return s['cap']


def slot_for(s):
    return hold_for(s) + GAP


# ---- MIDI --------------------------------------------------------------------


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.append(0x80 | (n & 0x7F))
        n >>= 7
    return bytes(reversed(out))


def midi_file(s, notes):
    """A format-0 MIDI file at 1 ms per tick: set up the channel, then every (start, key, vel, hold)."""
    ch = 9 if s['drums'] else 0
    ev = []
    if not s['drums']:
        ev.append((0, 0, bytes([0xB0 | ch, 0, s['bank']])))
        ev.append((0, 1, bytes([0xB0 | ch, 32, 0])))
    ev.append((0, 2, bytes([0xC0 | ch, s['program']])))
    for i, (cc, v) in enumerate(((10, 64), (7, 100), (11, 127), (91, 0), (93, 0))):
        ev.append((0, 3 + i, bytes([0xB0 | ch, cc, v])))
    end = 0
    for start, key, vel, hold in notes:
        on = int(round(start * 1000))
        off = int(round((start + hold) * 1000))
        ev.append((on, 10, bytes([0x90 | ch, key, vel])))
        ev.append((off, 9, bytes([0x80 | ch, key, 0])))
        end = max(end, off)
    ev.append((end + int(GAP * 1000), 0, bytes([0xB0 | ch, 121, 0])))
    ev.sort(key=lambda e: (e[0], e[1]))
    trk = b'\x00\xff\x51\x03' + (1000000).to_bytes(3, 'big')
    last = 0
    for t, _, data in ev:
        trk += vlq(t - last) + data
        last = t
    trk += vlq(0) + b'\xff\x2f\x00'
    return b'MThd' + struct.pack('>IHHH', 6, 0, 1, 1000) + b'MTrk' + struct.pack('>I', len(trk)) + trk


def render(s, notes, work):
    mid = os.path.join(work, f"{s['id']}.mid")
    raw = os.path.join(work, f"{s['id']}.raw")
    with open(mid, 'wb') as f:
        f.write(midi_file(s, notes))
    subprocess.run(
        ['fluidsynth', '-ni', '-q', '-F', raw, '-T', 'raw', '-O', 'float', '-E', 'little', '-r', str(SR), '-g', '0.5',
         '-R', '0', '-C', '0', '-o', 'synth.polyphony=128', SF2, mid],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    x = np.fromfile(raw, dtype='<f4').reshape(-1, 2).astype(np.float64)
    os.remove(raw)
    return x


# ---- Analysis ------------------------------------------------------------------


def envelope(m, block=441):
    """Peak level per 10 ms block."""
    n = len(m) // block
    if n == 0:
        return np.array([np.abs(m).max() if len(m) else 0.0])
    return np.abs(m[: n * block]).reshape(n, block).max(axis=1)


def weighted_rms(m):
    """RMS as the ear hears it (roughly K-weighting: little low bass, a lift above 1.7 kHz), from the spectrum."""
    if len(m) < 64:
        return 0.0
    spec = np.fft.rfft(m * np.hanning(len(m)))
    f = np.fft.rfftfreq(len(m), 1 / SR)
    hp = f ** 4 / (f ** 4 + 60.0 ** 4)
    shelf = 1 + (10 ** (4 / 20) - 1) * f ** 2 / (f ** 2 + 1700.0 ** 2)
    w = hp * shelf ** 2
    # A Hann window keeps 3/8 of the power.
    return float(np.sqrt(2 * np.sum(np.abs(spec) ** 2 * w) / (len(m) ** 2 * 0.375)))


def rising_zeros(m, a, b):
    """Frames in [a, b) where the waveform crosses zero going up."""
    a, b = max(1, a), min(len(m), b)
    seg = m[a - 1: b]
    return np.nonzero((seg[:-1] < 0) & (seg[1:] >= 0))[0] + a


def best_loop(m, ls_t, le_t):
    """Loop start on a rising zero crossing; loop end on the rising zero crossing (within 30 ms of
    the aim) where the waveform around it best matches the waveform around the start."""
    near = rising_zeros(m, ls_t - int(0.01 * SR), ls_t + int(0.01 * SR))
    ls = int(near[np.argmin(np.abs(near - ls_t))]) if len(near) else ls_t
    w = int(0.012 * SR)
    ref = m[ls - w: ls + w]
    refn = np.linalg.norm(ref) + 1e-12
    cands = rising_zeros(m, le_t - int(0.03 * SR), le_t + int(0.03 * SR))
    if len(cands) == 0:
        cands = np.arange(le_t - int(0.03 * SR), le_t + int(0.03 * SR))
    best, best_le = -2.0, le_t
    for c in cands:
        seg = m[c - w: c + w]
        if len(seg) != len(ref):
            continue
        r = float(np.dot(ref, seg) / (refn * (np.linalg.norm(seg) + 1e-12)))
        if r > best:
            best, best_le = r, int(c)
    return ls, best_le, best


def cap_for(s, key):
    """Higher notes die away sooner: the longest length shrinks to half over the range."""
    if s['drums'] or s['hi'] == s['lo']:
        return s['cap']
    return s['cap'] * (1 - 0.5 * (key - s['lo']) / (s['hi'] - s['lo']))


def note_from(x, start, s, key):
    """Cut one note out of the render: trimmed, with its loop (sustained sounds) or faded end."""
    a = int(start * SR)
    b = int((start + slot_for(s) - 0.05) * SR)
    seg = x[a:b]
    peak = np.abs(seg).max()
    if peak < 1e-4:
        return None
    onset = int(np.argmax(np.abs(seg).max(axis=1) > peak * 0.003))
    first = max(0, onset - int(0.001 * SR))
    seg = seg[first:]
    mono = seg.mean(axis=1)
    loop = None
    if s['kind'] == 'sustain':
        env = envelope(mono)
        # The steady part: after the attack has settled.
        smooth = np.convolve(env, np.ones(5) / 5, mode='same')
        top = smooth[: int(3.0 * 100)].max()
        attack = int(np.argmax(smooth > top * 0.9)) / 100
        ls_t = max(s['loop_at'], attack + 0.35)
        le_t = min(hold_for(s) - 0.4, ls_t + s['loop_len'])
        ls, le, corr = best_loop(mono, int(ls_t * SR), int(le_t * SR))
        lvl_a = np.sqrt(np.mean(mono[ls: ls + int(0.3 * SR)] ** 2))
        lvl_b = np.sqrt(np.mean(mono[le - int(0.3 * SR): le] ** 2))
        if lvl_a > 0 and lvl_b / lvl_a > 10 ** (-9 / 20) and le - ls > 0.5 * SR:
            # Bake a crossfade into the end of the loop: it ends exactly where its start began
            # (equal-power when the two ends are not alike, as in ensembles).
            xf = min(int(0.15 * SR), (le - ls) // 3)
            wgt = np.linspace(0, 1, xf)[:, None]
            fade_out, fade_in = (1 - wgt, wgt) if corr >= 0.5 else (np.sqrt(1 - wgt), np.sqrt(wgt))
            seg = seg.copy()
            seg[le - xf: le] = seg[le - xf: le] * fade_out + seg[ls - xf: ls] * fade_in
            seg = np.concatenate([seg[:le], seg[ls: ls + int(0.1 * SR)]])
            loop = (ls, le)
        else:
            # It dies away after all: keep it as a decaying sound.
            seg = seg[: int(hold_for(s) * SR)]
    if loop is None:
        env = envelope(seg.mean(axis=1))
        above = np.nonzero(env > peak * 0.001)[0]
        end = min(len(seg), (int(above[-1]) + 2) * 441 if len(above) else len(seg), int(cap_for(s, key) * SR))
        seg = seg[:end].copy()
        fade = min(int(0.3 * SR), max(64, end // 10))
        seg[-fade:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
    return dict(audio=seg, loop=loop)


def loudness_window(n, s):
    a = n['audio'].mean(axis=1)
    if n['loop']:
        return a[n['loop'][0]: n['loop'][1]]
    return a[: int((0.3 if s['drums'] else 0.5) * SR)]


def is_mono(a):
    mid = (a[:, 0] + a[:, 1]) / 2
    side = (a[:, 0] - a[:, 1]) / 2
    return np.sum(side ** 2) < 0.003 * np.sum(mid ** 2)


def lowpass(m, hz=1500):
    spec = np.fft.rfft(m)
    spec[np.fft.rfftfreq(len(m), 1 / SR) > hz] = 0
    return np.fft.irfft(spec, len(m))


def same_sound(soft, loud):
    """The soft layer is the loud one, quieter and darker (the soundfont has one sample for both, and
    the synthesizer only filters it): alike below 1.5 kHz. The app darkens soft notes by itself."""
    a = soft['audio'].mean(axis=1)[: int(0.8 * SR)]
    b = loud['audio'].mean(axis=1)[: int(0.8 * SR)]
    n = min(len(a), len(b))
    if n < 1000:
        return True
    a, b = lowpass(a[:n]), lowpass(b[:n])
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12)) > 0.99


def to_pcm16(audio, seed):
    """16-bit samples with TPDF dither (the same audio always gives the same samples)."""
    data = audio.mean(axis=1, keepdims=True) if is_mono(audio) else audio
    rnd = np.random.default_rng(seed)
    d = rnd.random(data.shape) - rnd.random(data.shape)
    return np.clip(np.round(data * 32767 + d), -32768, 32767).astype('<i2')


def encode(pcm, mp3, flac):
    ch = pcm.shape[1]
    raw = pcm.tobytes()
    common = ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', str(ch), '-i', '-', '-map_metadata', '-1',
              '-fflags', '+bitexact', '-flags:a', '+bitexact']
    subprocess.run(common + ['-c:a', 'flac', '-compression_level', '8', flac], input=raw, check=True)
    subprocess.run(common + ['-c:a', 'libmp3lame', '-q:a', '1', mp3], input=raw, check=True)


# ---- One sound -----------------------------------------------------------------


def ranges(values, lo, hi):
    """Split lo..hi between sorted `values` at the midpoints: [(lo_i, hi_i)]."""
    out = []
    for i, v in enumerate(values):
        a = lo if i == 0 else (values[i - 1] + v) // 2 + 1
        b = hi if i == len(values) - 1 else (v + values[i + 1]) // 2
        out.append((a, b))
    return out


def make(s):
    work = tempfile.mkdtemp(prefix='lumora-samples-')
    try:
        keys = zones(s)
        notes = []
        t = LEAD
        for k in keys:
            for v in s['layers']:
                notes.append((t, k, v, hold_for(s)))
                t += slot_for(s)
        x = render(s, notes, work)
        made = {}
        for start, k, v, _ in notes:
            n = note_from(x, start, s, k)
            if n is not None:
                made[(k, v)] = n
        loud_v = s['layers'][-1]
        for k in keys:
            for v in s['layers'][:-1]:
                if (k, v) in made and (k, loud_v) in made and same_sound(made[(k, v)], made[(k, loud_v)]):
                    del made[(k, v)]
        # Loudness: one gain per layer, keeping half of each zone's own balance (drum kits: one gain).
        for v in s['layers']:
            group = [(k, n) for (k, vv), n in made.items() if vv == v]
            if not group:
                continue
            levels = {k: weighted_rms(loudness_window(n, s)) for k, n in group}
            med = float(np.median([l for l in levels.values() if l > 0] or [TARGET]))
            for k, n in group:
                lvl = levels[k] if levels[k] > 0 else med
                g = DRUM_GAIN if s['drums'] else (TARGET / med) * (med / lvl) ** 0.5
                n['audio'] = n['audio'] * min(g, CEILING / np.abs(n['audio']).max())
        for base in (OUT, HQ):
            shutil.rmtree(os.path.join(base, s['id']), ignore_errors=True)
            os.makedirs(os.path.join(base, s['id']))
        out = []
        for k in keys:
            vels = [v for v in s['layers'] if (k, v) in made]
            layers = []
            for v, (vlo, vhi) in zip(vels, ranges(vels, 1, 127)):
                n = made[(k, v)]
                pcm = to_pcm16(n['audio'], k * 1000 + v)
                name = f'{k}-{v}'
                encode(pcm, os.path.join(OUT, s['id'], name + '.mp3'), os.path.join(HQ, s['id'], name + '.flac'))
                layer = dict(vel=v, vlo=vlo, vhi=vhi, file=f"{s['id']}/{name}.mp3", master=f"{s['id']}/{name}.flac",
                             frames=len(pcm), ch=pcm.shape[1])
                if n['loop']:
                    layer['loop'] = [int(n['loop'][0]), int(n['loop'][1])]
                layer['pcm'] = hashlib.sha256(pcm.tobytes()).hexdigest()
                layers.append(layer)
            if layers:
                out.append(dict(root=k, lo=k, hi=k, layers=layers))
        if not s['drums']:
            for z, (lo, hi) in zip(out, ranges([z['root'] for z in out], 0, 127)):
                z['lo'], z['hi'] = lo, hi
        return dict(id=s['id'], kind=s['kind'], zones=out)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def kit_fx(entry, by_id):
    """Add Lumora's effects keys (84-100) to a kit."""
    own = {z['root']: z for z in entry['zones']}
    for key, how in sorted(KIT_FX.items()):
        if how[0] == 'key':
            src = next((own[k] for k in how[1] if k in own), None)
            if src:
                entry['zones'].append(dict(root=src['root'], lo=key, hi=key, layers=[dict(l) for l in src['layers']]))
        else:
            other = by_id.get(how[1])
            if not other:
                continue
            src = next((z for z in other['zones'] if z['root'] == how[2]), None) or min(other['zones'], key=lambda z: abs(z['root'] - how[2]))
            if other['kind'] == 'drums':
                root = key - how[3]
            else:
                # A melodic sound: the key plays the sample at the pitch it was recorded at, tuned.
                root = key - how[3] - (how[2] - src['root'])
            layers = [dict(l, vlo=a, vhi=b) for l, (a, b) in zip(src['layers'], ranges([l['vel'] for l in src['layers']], 1, 127))]
            entry['zones'].append(dict(root=root, lo=key, hi=key, layers=layers))


def folder_bytes(base, sound_id):
    folder = os.path.join(base, sound_id)
    return sum(os.path.getsize(os.path.join(folder, f)) for f in os.listdir(folder))


def main():
    want = set(a if a.startswith('s-') else f's-{a}' for a in sys.argv[1:])
    todo = [s for s in SOUNDS if not want or s['id'] in want]
    if want - {s['id'] for s in todo}:
        sys.exit(f'unknown sound: {", ".join(sorted(want - {s["id"] for s in todo}))}')
    for base in (OUT, HQ):
        os.makedirs(base, exist_ok=True)
    manifest_path = os.path.join(OUT, 'manifest.json')
    old = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as f:
            old = {e['id']: e for e in json.load(f).get('sounds', [])}
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        for entry in pool.map(make, todo):
            old[entry['id']] = entry
            files = sum(len(z['layers']) for z in entry['zones'])
            print(f"{entry['id']:28s} {len(entry['zones']):3d} zones {files:4d} files", flush=True)
    sounds = [old[s['id']] for s in SOUNDS if s['id'] in old]
    by_id = {e['id']: e for e in sounds}
    # Drum sounds that are the same in several kits: kept once, in the first kit.
    seen = {}
    for e in sounds:
        if e['kind'] != 'drums':
            continue
        e['zones'] = [z for z in e['zones'] if z['lo'] < 84]
        for z in e['zones']:
            for l in z['layers']:
                h = l.get('pcm')
                if h is None:
                    continue
                if h in seen and seen[h]['file'] != l['file']:
                    for base, field in ((OUT, 'file'), (HQ, 'master')):
                        p = os.path.join(base, l[field])
                        if os.path.exists(p):
                            os.remove(p)
                    l['file'], l['master'] = seen[h]['file'], seen[h]['master']
                else:
                    seen.setdefault(h, l)
    for e in sounds:
        if e['kind'] == 'drums':
            kit_fx(e, by_id)
    for e in sounds:
        h = hashlib.sha256()
        for z in e['zones']:
            for l in z['layers']:
                h.update(json.dumps(l, sort_keys=True).encode())
        e['hash'] = h.hexdigest()[:16]
        e['bytes'] = folder_bytes(OUT, e['id'])
        e['masterBytes'] = folder_bytes(HQ, e['id'])
    version = hashlib.sha256(''.join(e['hash'] for e in sounds).encode()).hexdigest()[:12]
    manifest = dict(format=1, version=version, sampleRate=SR, source='MuseScore General soundfont (MIT), see LICENSE.txt', sounds=sounds)
    for base in (OUT, HQ):
        with open(os.path.join(base, 'manifest.json'), 'w') as f:
            json.dump(manifest, f, separators=(',', ':'))
        shutil.copyfile(LICENSE_SRC, os.path.join(base, 'LICENSE.txt'))
    app = sum(e['bytes'] for e in sounds)
    hq = sum(e['masterBytes'] for e in sounds)
    print(f'{len(sounds)} sounds; app files {app / 1e6:.1f} MB, masters {hq / 1e6:.1f} MB; version {version}')


if __name__ == '__main__':
    main()
