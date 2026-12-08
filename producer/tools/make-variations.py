#!/usr/bin/env python3
"""Lumora Producer's Variations pack: arranger-keyboard style variations and layers (Bright Grand,
Grand & Strings, Sax Section, Rotary organs, Musette accordion, Orchestra Tutti, more drum kits ...)
made from Lumora's own sound packs, in the same format (producer/tools/make-samples.py, format 1).

    pip install numpy scipy numba soundfile soxr             (ffmpeg with libmp3lame must be on the PATH)
    python3 producer/tools/make-variations.py                # everything
    python3 producer/tools/make-variations.py grand-bright   # some (the "s-var-" prefix is optional)

Where the sounds come from
--------------------------
Nothing new is recorded or downloaded: every voice is made from the lossless masters of the packs that
are already there (producer/tools/out/hq, made by make-samples.py, make-edm.py and make-pro.py), so the
sources and licenses are theirs (see VAR-CREDITS.md: MuseScore General (MIT), the Pro pack's CC0
recordings, the Salamander Grand Piano (CC BY 3.0, credited), Lumora's own EDM synths).

How each voice is made
----------------------
- A note of a source is its nearest sample (the zone for the key, the layer for the velocity), its loop
  played out to the length needed, and pitched to the key with the high-quality resampler (soxr VHQ), the
  way the app plays it. Layers start together on their attacks.
- Effects are plain signal processing written here: equalizers (RBJ biquads), a compressor, chorus,
  vibrato, a rotary speaker (horn and drum turning at their own speeds, amplitude and Doppler), a soft
  overdrive, reed detuning, breath noise. Modulation rates are whole cycles over the 2-second loop.
- Sustained voices loop as make-pro.py's do (zero crossings, the best-matching end, level evened out,
  a crossfade baked in, the dither repeated over the loop). A layer of a piano (or another decaying
  sound) with a sustained one lets the decaying part fade before the loop, which holds the sustained part.
- Level: each voice is matched to the source it is named after (its "ref": the same keys and velocities
  through the same meter, as the app hears it: a stereo file by both sides' power, a mono file by its
  mono sum), zones keeping half of their own balance; peaks at or below -1 dBFS (a look-ahead limiter
  takes up to 3 dB of a plucked attack). In the app, a voice sits in the same kind (category) as its ref.
- Drum kits are new combinations of the pieces of the existing kits: their zones point at the existing
  files (nothing is stored twice in the app), each piece keeping its own (already leveled) level.

Output (format 1, as the other packs)
-------------------------------------
docs/producer-samples/<sound-id>/<root>-<vel>.mp3   the app's files (LAME VBR V3, 44.1 kHz)
docs/producer-samples/var-manifest.json            the sounds
docs/producer-samples/VAR-CREDITS.md               the sources and their licenses
producer/tools/out/hq/<sound-id>/<root>-<vel>.wav  lossless masters (not committed)
producer/tools/out/lumora-variations-for-keyboard-<n>.zip   for Yamaha Expansion Manager (each < 480 MB)
"""

import glob
import hashlib
import importlib.util
import json
import os
import shutil
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from numba import njit
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


mp = _load('make_pro', 'make-pro.py')  # its note shaping, loudness, limiter and file writer
gm = mp.gm

SR = gm.SR
OUT = mp.OUT
HQ = mp.HQ
ZIP_BASE = os.path.join(mp.ROOT, 'producer', 'tools', 'out', 'lumora-variations-for-keyboard')
CREDITS = os.path.join(HERE, 'VAR-CREDITS.md')
MANIFEST = 'var-manifest.json'
LOOP = 2.0  # seconds of every new loop (the modulation rates fit it in whole cycles)

# ---- The sources: the masters of the existing packs ------------------------------------------------

_SRC = {}


def sources():
    if not _SRC:
        for n in ('manifest.json', 'edm-manifest.json', 'pro-manifest.json'):
            with open(os.path.join(HQ, n)) as f:
                for e in json.load(f)['sounds']:
                    _SRC[e['id']] = e
    return _SRC


_PCM = {}


def master(rel):
    if rel not in _PCM:
        pcm = gm.master_pcm(os.path.join(HQ, rel)).astype(np.float64) / 32768
        _PCM[rel] = pcm if pcm.shape[1] == 2 else np.repeat(pcm, 2, axis=1)
    return _PCM[rel]


def pick(sid, key, vel):
    """The zone and layer the app would play for `key` at `vel`."""
    e = sources()[sid]
    zs = e['zones']
    z = next((z for z in zs if z['lo'] <= key <= z['hi']), zs[0] if key < zs[0]['lo'] else zs[-1])
    l = next((l for l in z['layers'] if l['vlo'] <= vel <= l['vhi']), z['layers'][-1])
    return z, l


def note(sid, key, vel=100, secs=4.0, cents=0.0):
    """A source's note at `key` (fractional keys and cents detune it), `secs` long, starting on its attack."""
    z, l = pick(sid, int(round(key)), vel)
    x = master(l['master'])
    semis = key - z['root'] + cents / 100
    need = int(secs * SR * 2 ** (semis / 12)) + 2048
    if l.get('loop'):
        a, b = l['loop']
        body = x[:b]
        reps = max(0, int(np.ceil((need - len(body)) / (b - a))) + 1)
        x = np.concatenate([body] + [x[a:b]] * reps)
    if len(x) < need:
        x = np.concatenate([x, np.zeros((need - len(x), 2))])
    x = x[:need]
    if abs(semis) > 1e-9:
        x = mp.resample(x, SR, semis)
    x = mp.start_at_attack(x) if np.abs(x).max() > 0 else x
    n = int(secs * SR)
    return x[:n] if len(x) >= n else np.concatenate([x, np.zeros((n - len(x), 2))])


# ---- Effects ---------------------------------------------------------------------------------------


def _biquad(kind, f, gain_db=0.0, q=0.707):
    """RBJ cookbook biquad as an SOS row."""
    a_ = 10 ** (gain_db / 40)
    w = 2 * np.pi * f / SR
    cw, sw = np.cos(w), np.sin(w)
    alpha = sw / (2 * q)
    if kind == 'peak':
        b = [1 + alpha * a_, -2 * cw, 1 - alpha * a_]
        a = [1 + alpha / a_, -2 * cw, 1 - alpha / a_]
    elif kind in ('low', 'high'):
        sq = 2 * np.sqrt(a_) * alpha
        if kind == 'low':
            b = [a_ * ((a_ + 1) - (a_ - 1) * cw + sq), 2 * a_ * ((a_ - 1) - (a_ + 1) * cw), a_ * ((a_ + 1) - (a_ - 1) * cw - sq)]
            a = [(a_ + 1) + (a_ - 1) * cw + sq, -2 * ((a_ - 1) + (a_ + 1) * cw), (a_ + 1) + (a_ - 1) * cw - sq]
        else:
            b = [a_ * ((a_ + 1) + (a_ - 1) * cw + sq), -2 * a_ * ((a_ - 1) + (a_ + 1) * cw), a_ * ((a_ + 1) + (a_ - 1) * cw - sq)]
            a = [(a_ + 1) - (a_ - 1) * cw + sq, 2 * ((a_ - 1) - (a_ + 1) * cw), (a_ + 1) - (a_ - 1) * cw - sq]
    else:
        raise ValueError(kind)
    return np.array(b + a) / a[0]


def eq(x, *bands):
    """bands: ('peak' | 'low' | 'high', Hz, dB[, Q]) shelves and peaks, ('lp' | 'hp', Hz[, order])."""
    rows = []
    for bd in bands:
        if bd[0] in ('lp', 'hp'):
            rows.append(signal.butter(bd[2] if len(bd) > 2 else 2, bd[1], 'lowpass' if bd[0] == 'lp' else 'highpass', fs=SR, output='sos'))
        else:
            rows.append(_biquad(bd[0], bd[1], bd[2], bd[3] if len(bd) > 3 else 0.707)[None, :])
    return signal.sosfilt(np.vstack(rows), x, axis=0)


@njit(cache=True)
def _follow(lvl, att, rel):
    out = np.empty_like(lvl)
    cur = 0.0
    for n in range(lvl.shape[0]):
        c = att if lvl[n] > cur else rel
        cur = c * cur + (1.0 - c) * lvl[n]
        out[n] = cur
    return out


def compress(x, thresh_db=-18.0, ratio=3.0, attack=0.008, release=0.15):
    """A feed-forward compressor on the stereo peak (attack and release in seconds); no make-up gain
    (the leveling sets the level)."""
    lvl = np.abs(x).max(axis=1)
    env = _follow(lvl, np.exp(-1 / (attack * SR)), np.exp(-1 / (release * SR)))
    db = 20 * np.log10(np.maximum(env, 1e-9))
    over = np.maximum(0.0, db - thresh_db)
    g = 10 ** (-over * (1 - 1 / ratio) / 20)
    return x * g[:, None]


def vdelay(m, d):
    """Mono `m` read `d` samples late (fractional, time-varying)."""
    t = np.arange(len(m)) - d
    return np.interp(t, np.arange(len(m)), m, left=0.0, right=0.0)


def chorus(x, depth_ms=2.5, rate=0.5, mix=0.45, base_ms=9.0):
    """Two-voice stereo chorus (the voices a quarter turn apart)."""
    n = np.arange(len(x)) / SR
    out = x.copy()
    for ch, ph in ((0, 0.0), (1, np.pi / 2)):
        d = (base_ms + depth_ms * np.sin(2 * np.pi * rate * n + ph)) * SR / 1000
        out[:, ch] = x[:, ch] * (1 - mix * 0.5) + vdelay(x[:, 1 - ch], d) * mix
    return out


def vibrato(x, rate=5.5, cents=18.0, onset=0.35, grow=0.6):
    """Pitch vibrato that comes in after `onset` seconds over `grow` seconds (as a player's does)."""
    n = np.arange(len(x)) / SR
    amp = np.clip((n - onset) / grow, 0, 1)
    a = (cents / 1731.234) / (2 * np.pi * rate)  # delay swing (s) for that many cents
    d = (a * (1 + amp * np.sin(2 * np.pi * rate * n)) - a) * SR * amp + 1.0
    return np.stack([vdelay(x[:, 0], d), vdelay(x[:, 1], d)], axis=1)


def rotary(x, horn=6.5, drum=6.0, depth=1.0, split=800.0):
    """A rotary speaker: the treble horn and the bass drum turn at their own speeds; each swings in level
    and pitch (Doppler), heard by two microphones on either side."""
    lo = signal.sosfilt(signal.butter(2, split, 'lowpass', fs=SR, output='sos'), x.mean(axis=1))
    hi = signal.sosfilt(signal.butter(2, split, 'highpass', fs=SR, output='sos'), x.mean(axis=1))
    n = np.arange(len(x)) / SR
    out = np.zeros_like(x)
    for ch, ph in ((0, 0.0), (1, np.pi * 0.6)):
        h = np.sin(2 * np.pi * horn * n + ph)
        dr = np.sin(2 * np.pi * drum * n + ph + 1.0)
        hd = (0.35 + 0.30 * depth * h) * SR / 1000
        dd = (0.30 + 0.12 * depth * dr) * SR / 1000
        out[:, ch] = vdelay(hi, hd) * (1 + 0.35 * depth * h) + vdelay(lo, dd) * (1 + 0.12 * depth * dr)
    return out


def drive(x, amount=2.0):
    """Soft overdrive (tanh), the level kept."""
    pk = np.abs(x).max() + 1e-12
    y = np.tanh(amount * x / pk)
    return y / (np.abs(y).max() + 1e-12) * pk


def fade_in(x, secs):
    n = min(len(x), int(secs * SR))
    x = x.copy()
    x[:n] *= (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n)))[:, None]
    return x


def fade_out_from(x, start, secs):
    """Decaying layer let go of: fades out between `start` and `start + secs` seconds."""
    a, n = int(start * SR), int(secs * SR)
    x = x.copy()
    if a < len(x):
        k = min(n, len(x) - a)
        x[a: a + k] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, n)))[:k, None]
        x[a + n:] = 0
    return x


def decay(x, secs):
    """An extra exponential fall (time to -60 dB): shorter, damped notes."""
    t = np.arange(len(x)) / SR
    return x * (10 ** (-3 * t / secs))[:, None]


def breath(x, level=0.08, lo=900.0, hi=5000.0, seed=1):
    """Breath noise that follows the note's envelope."""
    m = np.abs(x).mean(axis=1)
    env = signal.sosfilt(signal.butter(1, 12, 'lowpass', fs=SR, output='sos'), m)
    rnd = np.random.default_rng(seed)
    noise = rnd.standard_normal((len(x), 2))
    noise = signal.sosfilt(signal.butter(2, [lo, hi], 'bandpass', fs=SR, output='sos'), noise, axis=0)
    noise /= np.sqrt(np.mean(noise ** 2)) + 1e-12
    return x + noise * env[:, None] * level * 3


def width(x, amount=1.3):
    """Stereo width (mid/side)."""
    mid = x.mean(axis=1, keepdims=True)
    side = (x[:, :1] - x[:, 1:]) / 2
    return np.hstack([mid + side * amount, mid - side * amount])


def delayed(x, secs):
    n = int(secs * SR)
    return np.concatenate([np.zeros((n, 2)), x[: len(x) - n]])


def panned(x, pan):
    return mp.pan_mono(x, pan)


def mix(*parts):
    n = max(len(p) for p in parts)
    out = np.zeros((n, 2))
    for p in parts:
        out[: len(p)] += p
    return out


def db(v):
    return 10 ** (v / 20)


# ---- The voices ------------------------------------------------------------------------------------
#
# A voice: id, name, kind ('decay' or 'sustain'), the keys of its zones, its velocity layers, its length
# in seconds, `make(key, vel, secs)` -> stereo audio, `ref` (the source it is leveled against), and for a
# layer that starts with a decaying part, `loop_at` (seconds: where its loop starts).

VOICES = []


def voice(id, name, kind, roots, vels, secs, make, ref, loop_at=None, settle=0.3, xf=0.25, limit=3.0, ref_vel=None):
    VOICES.append(dict(id=f's-var-{id}', name=name, kind=kind, roots=list(roots), vels=list(vels), secs=secs, make=make, ref=ref,
                       loop_at=loop_at, settle=settle, xf=xf, limit=limit, ref_vel=ref_vel, stereo=True))


def kit(id, name, keys, base):
    """A drum kit made of other kits' pieces: keys {key: (kit, key)}; every other key as `base`."""
    VOICES.append(dict(id=f's-var-{id}', name=name, kind='drums', keys=keys, base=base))


def every(lo, hi, step):
    return range(lo, hi + 1, step)


GRAND_ROOTS = list(every(21, 105, 3)) + [108]
PIANO_SECS = 7.0


def grand(k, v, secs):
    return note('s-pro-grand', k, v, secs)


def piano_len(k):
    return float(np.interp(k, [21, 60, 108], [8.0, 6.0, 3.0]))


# -- Pianos
voice('grand-bright', 'Bright Grand', 'decay', GRAND_ROOTS, (54, 110), PIANO_SECS,
      lambda k, v, s: compress(eq(grand(k, v, piano_len(k)), ('hp', 35), ('low', 180, -2.0), ('peak', 2600, 3.0, 0.8), ('high', 6500, 4.0)),
                               -22, 2.0, 0.01, 0.2), 's-pro-grand')
voice('grand-warm', 'Warm Grand', 'decay', GRAND_ROOTS, (54, 110), PIANO_SECS,
      lambda k, v, s: eq(grand(k, v, piano_len(k)), ('peak', 220, 2.0, 0.8), ('high', 4500, -5.0), ('lp', 9000)), 's-pro-grand')
voice('grand-rock', 'Rock Piano', 'decay', GRAND_ROOTS, (64, 116), PIANO_SECS,
      lambda k, v, s: compress(eq(decay(grand(k, v, piano_len(k) * 0.8), 9.0), ('hp', 60), ('peak', 120, 2.0), ('peak', 1800, 3.0, 0.7),
                                  ('high', 5000, 5.0)), -26, 4.0, 0.004, 0.12), 's-pro-grand')
voice('grand-octave', 'Octave Grand', 'decay', GRAND_ROOTS, (54, 110), PIANO_SECS,
      lambda k, v, s: mix(grand(k, v, piano_len(k)), grand(min(k + 12, 108), v, piano_len(k)) * db(-6)), 's-pro-grand')

LAYER_ROOTS = list(every(24, 96, 4)) + [100, 105]


def piano_and(other, gain_db, attack=0.25, other_lo=0, ref='s-pro-grand', piano=grand, piano_db=0.0):
    def make(k, v, s):
        p = fade_out_from(piano(k, v, s), 2.2, 1.6) * db(piano_db)
        if k < other_lo:
            return p
        o = fade_in(other(k, v, s), attack) * db(gain_db)
        return mix(p, o)
    return make


def strings(k, v, s):
    return note('s-pro-strings', k, v, s)


def warm_pad(k, v, s):
    return note('s-edm-warm-pad', k, v, s)


voice('grand-strings', 'Grand & Strings', 'sustain', LAYER_ROOTS, (60, 112), 6.2, piano_and(strings, -5, 0.3), 's-pro-grand', loop_at=4.0)
voice('grand-pad', 'Grand & Pad', 'sustain', LAYER_ROOTS, (60, 112), 6.2, piano_and(warm_pad, -8, 0.4), 's-pro-grand', loop_at=4.0)
voice('grand-choir', 'Grand & Choir', 'sustain', LAYER_ROOTS, (60, 112), 6.2,
      piano_and(lambda k, v, s: note('s-choir-aah', k, v, s), -7, 0.35, other_lo=40), 's-pro-grand', loop_at=4.0)


def tine(k, v, s):
    return note('s-ep-tine', k, v, s)


voice('ep-strings', 'EP & Strings', 'sustain', every(28, 100, 4), (60, 112), 6.2,
      piano_and(strings, -5, 0.3, piano=lambda k, v, s: chorus(tine(k, v, s), 2.0, 0.5, 0.35)), 's-ep-tine', loop_at=4.0)
voice('ep-pad', 'EP & Pad', 'sustain', every(28, 100, 4), (60, 112), 6.2,
      piano_and(warm_pad, -8, 0.4, piano=lambda k, v, s: chorus(note('s-ep-fm', k, v, s), 2.0, 0.5, 0.35)), 's-ep-fm', loop_at=4.0)
voice('vibes-ep', 'Vibes & EP', 'decay', every(36, 96, 4), (60, 112), 5.0,
      lambda k, v, s: mix(chorus(tine(k, v, s), 2.0, 0.5, 0.3), note('s-pro-vibraphone', k, v, s) * db(-3)), 's-ep-tine')
voice('ep-bright', 'Bright Tine EP', 'decay', every(28, 100, 3), (50, 105), 4.5,
      lambda k, v, s: chorus(compress(eq(tine(k, v, s), ('peak', 1200, 2.0), ('high', 4000, 5.0)), -24, 3.0), 2.2, 0.5, 0.4), 's-ep-tine')

# -- Organs
voice('organ-swing', 'Swing Organ Fast', 'sustain', every(36, 96, 4), (100,), 3.2,
      lambda k, v, s: rotary(note('s-organ-perc', k, v, s), 6.5, 6.0, 1.0), 's-organ-perc', settle=0.2)
voice('organ-gospel', 'Gospel Organ Slow', 'sustain', every(36, 96, 4), (100,), 3.2,
      lambda k, v, s: rotary(note('s-organ-drawbar', k, v, s), 1.0, 0.5, 0.8), 's-organ-drawbar', settle=0.2)
voice('organ-rock-rotor', 'Rock Organ Rotor', 'sustain', every(36, 96, 4), (100,), 3.2,
      lambda k, v, s: rotary(eq(drive(note('s-organ-rock', k, v, s), 2.5), ('lp', 7000)), 6.5, 6.0, 1.0), 's-organ-rock', settle=0.2)
voice('organ-theater', 'Theater Organ', 'sustain', every(36, 96, 4), (100,), 3.4,
      lambda k, v, s: vibrato(mix(note('s-organ-drawbar', k, v, s), note('s-pro-organ-soft', k, v, s) * db(-2),
                                  note('s-pro-organ-soft', min(k + 12, 108), v, s) * db(-8)), 7.0, 22.0, 0.0, 0.01), 's-organ-drawbar', settle=0.3)
voice('organ-grand-pipe', 'Grand Pipe Organ', 'sustain', every(36, 96, 3), (100,), 3.6,
      lambda k, v, s: mix(note('s-pro-organ-pipe', k, v, s), note('s-pro-organ-pipe', max(k - 12, 24), v, s) * db(-5),
                          note('s-pro-organ-pipe', min(k + 12, 108), v, s) * db(-9)), 's-pro-organ-pipe', settle=0.5, xf=0.4)

# -- Accordions and harmonica (musette: one reed in tune, one sharp, one flat)


def reeds(sid, cents, gains, k, v, s, pans=(0.0, -0.5, 0.5)):
    return mix(*[panned(note(sid, k, v, s, cents=c), p) * db(g) for c, g, p in zip(cents, gains, pans)])


voice('musette', 'Musette Accordion', 'sustain', every(48, 96, 4), (100,), 3.4,
      lambda k, v, s: reeds('s-accordion', (0, 14, -14), (0, -2, -2), k, v, s), 's-accordion')
voice('accordion-master', 'Master Accordion', 'sustain', every(48, 96, 4), (100,), 3.4,
      lambda k, v, s: mix(reeds('s-accordion', (0, 9), (0, -3), k, v, s, pans=(-0.25, 0.25)), note('s-accordion', k - 12, v, s) * db(-4),
                          note('s-accordion', min(k + 12, 108), v, s) * db(-9)), 's-accordion')
voice('accordion-tango', 'Tango Bandoneon', 'sustain', every(48, 96, 4), (100,), 3.4,
      lambda k, v, s: mix(note('s-bandoneon', k, v, s), note('s-bandoneon', k - 12, v, s) * db(-5)), 's-bandoneon')
voice('harmonica-accordion', 'Harmonica & Accordion', 'sustain', every(48, 96, 4), (100,), 3.4,
      lambda k, v, s: mix(panned(note('s-pro-harmonica', k, v, s), -0.3), panned(note('s-accordion-it', k, v, s, cents=6), 0.3) * db(-3)),
      's-pro-harmonica')

# -- Guitars and basses


def nylon(k, v, s):
    return note('s-guitar-nylon', k, v, s)


voice('nylon-strings', 'Nylon & Strings', 'sustain', every(40, 96, 4), (60, 112), 6.2,
      piano_and(strings, -7, 0.35, piano=nylon), 's-guitar-nylon', loop_at=4.0)
voice('guitar-octave', 'Octave Jazz Guitar', 'decay', every(40, 88, 3), (60, 112), 4.0,
      lambda k, v, s: mix(note('s-pro-guitar-archtop', k, v, s), note('s-pro-guitar-archtop', k + 12, v, s, cents=3) * db(-4)), 's-pro-guitar-archtop')
voice('guitar-chorus', 'Chorus Clean Guitar', 'decay', every(40, 88, 3), (60, 112), 4.0,
      lambda k, v, s: chorus(compress(note('s-pro-guitar-clean', k, v, s), -20, 3.0), 3.0, 0.5, 0.5), 's-pro-guitar-clean')
voice('guitar-12-bright', 'Twelve-String & Steel', 'decay', every(40, 88, 3), (60, 112), 4.0,
      lambda k, v, s: mix(panned(note('s-guitar-12', k, v, s), -0.35), panned(note('s-guitar-steel', k, v, s, cents=5), 0.35) * db(-2)), 's-guitar-steel')
voice('bass-fretless', 'Smooth Fretless', 'decay', every(25, 67, 3), (60, 112), 3.5,
      lambda k, v, s: chorus(eq(fade_in(note('s-pro-bass-finger', k, v, s), 0.025), ('peak', 750, 4.0, 1.4), ('high', 3000, -6.0)), 1.5, 0.5, 0.25),
      's-pro-bass-finger')
voice('bass-punch', 'Punch Finger Bass', 'decay', every(25, 67, 3), (60, 112), 3.0,
      lambda k, v, s: compress(eq(note('s-pro-bass-finger', k, v, s), ('hp', 30), ('peak', 90, 3.0), ('peak', 2200, 3.0, 1.0)), -24, 4.0, 0.003, 0.1),
      's-pro-bass-finger')
voice('bass-upright-finger', 'Upright & Finger Bass', 'decay', every(25, 67, 3), (60, 112), 3.0,
      lambda k, v, s: mix(note('s-pro-bass-upright', k, v, s), note('s-pro-bass-finger', k, v, s) * db(-6)), 's-pro-bass-upright')

# -- Strings, choir and orchestra
voice('strings-octave', 'Octave Strings', 'sustain', every(28, 96, 4), (60, 112), 4.0,
      lambda k, v, s: mix(strings(k, v, s), strings(min(k + 12, 108), v, s) * db(-5)), 's-pro-strings', settle=0.5, xf=0.35)
voice('strings-slow', 'Slow Studio Strings', 'sustain', every(28, 96, 4), (60, 112), 4.2,
      lambda k, v, s: fade_in(strings(k, v, s), 0.7), 's-pro-strings', settle=0.9, xf=0.35)
voice('strings-brass', 'Strings & Brass', 'sustain', every(36, 96, 4), (60, 112), 4.0,
      lambda k, v, s: mix(strings(k, v, s), note('s-pro-brass', k, v, s) * db(-4)) if 40 <= k <= 84 else strings(k, v, s),
      's-pro-strings', settle=0.5, xf=0.35)
voice('strings-choir', 'Choir & Strings', 'sustain', every(36, 96, 4), (60, 112), 4.0,
      lambda k, v, s: mix(strings(k, v, s), note('s-choir-aah', k, v, s) * db(-3)), 's-pro-strings', settle=0.5, xf=0.35)
voice('strings-synth', 'Lush Synth Strings', 'sustain', every(36, 96, 4), (100,), 4.0,
      lambda k, v, s: width(mix(note('s-synth-strings1', k, v, s), strings(k, 100, s) * db(-4)), 1.3), 's-synth-strings1', settle=0.5, xf=0.35)
voice('orchestra-tutti', 'Full Orchestra', 'sustain', every(36, 96, 4), (60, 112), 4.0,
      lambda k, v, s: mix(strings(k, v, s), note('s-pro-horn', k - 12, v, s) * db(-6) if k >= 45 else np.zeros((1, 2)),
                          note('s-pro-brass', k, v, s) * db(-7) if 40 <= k <= 84 else np.zeros((1, 2)),
                          note('s-pro-flute', k + 12, 100, s) * db(-10) if 48 <= k <= 84 else np.zeros((1, 2))),
      's-pro-strings', settle=0.5, xf=0.35)
voice('pizz-harp', 'Pizzicato & Harp', 'decay', every(28, 100, 4), (60, 112), 3.5,
      lambda k, v, s: mix(note('s-pro-pizz', k, v, s), note('s-pro-harp', k, v, s) * db(-4)), 's-pro-pizz')
voice('choir-mixed', 'Mixed Choir', 'sustain', every(48, 84, 4), (100,), 3.8,
      lambda k, v, s: mix(note('s-choir-aah', k, v, s), note('s-voice-ooh', k, v, s, cents=4) * db(-3)), 's-choir-aah', settle=0.4)
voice('choir-pad', 'Choir Pad', 'sustain', every(36, 96, 4), (100,), 4.2,
      lambda k, v, s: fade_in(mix(note('s-choir-aah', k, v, s), warm_pad(k, v, s) * db(-5)), 0.3), 's-choir-aah', settle=0.6, xf=0.35)

# -- Brass and woodwinds


def brass(k, v, s):
    return note('s-pro-brass', k, v, s)


voice('brass-big', 'Big Brass', 'sustain', every(36, 90, 3), (60, 112), 3.2,
      lambda k, v, s: mix(brass(k, v, s), note('s-pro-trombone', k, v, s, cents=-4) * db(-4) if k <= 75 else np.zeros((1, 2)),
                          note('s-pro-horn', k, v, s, cents=4) * db(-6) if k <= 77 else np.zeros((1, 2))), 's-pro-brass', settle=0.2)
voice('brass-mellow', 'Mellow Brass', 'sustain', every(36, 90, 3), (60, 112), 3.2,
      lambda k, v, s: eq(mix(brass(k, 60, s), note('s-pro-horn', k, 60, s) * db(-4) if k <= 77 else np.zeros((1, 2))), ('high', 2500, -6.0)),
      's-pro-brass', settle=0.25, ref_vel=60)
voice('trumpet-section', 'Trumpet Section', 'sustain', every(52, 88, 3), (60, 112), 3.0,
      lambda k, v, s: mix(panned(note('s-pro-trumpet', k, v, s), -0.3), panned(delayed(note('s-pro-trumpet', k, v, s, cents=7), 0.012), 0.3) * db(-1)),
      's-pro-trumpet', settle=0.2)
voice('trumpet-sax', 'Trumpet & Sax', 'sustain', every(49, 88, 3), (60, 112), 3.0,
      lambda k, v, s: mix(panned(note('s-pro-trumpet', k, v, s), -0.25), panned(note('s-pro-sax-alto', k, v, s, cents=3), 0.25) * db(-2)),
      's-pro-trumpet', settle=0.2)
voice('sax-section', 'Sax Section', 'sustain', every(44, 84, 3), (60, 112), 3.0,
      lambda k, v, s: mix(panned(note('s-pro-sax-alto', k, v, s), -0.35), panned(note('s-pro-sax-tenor', k, v, s, cents=-5), 0.35) * db(-1),
                          note('s-pro-sax-bari', k - 12, v, s) * db(-8) if k >= 49 else np.zeros((1, 2))), 's-pro-sax-alto', settle=0.2)
voice('flute-clarinet', 'Flute & Clarinet', 'sustain', every(50, 96, 4), (100,), 3.2,
      lambda k, v, s: mix(panned(note('s-pro-flute', k, v, s), -0.3), panned(note('s-pro-clarinet', k - 12 if k >= 62 else k, v, s), 0.3) * db(-4)),
      's-pro-flute', settle=0.3)
voice('nay', 'Nay Flute', 'sustain', every(55, 91, 3), (100,), 3.4,
      lambda k, v, s: vibrato(breath(eq(note('s-pro-flute', k, v, s), ('hp', 300), ('peak', 1600, 2.0, 1.0), ('high', 6000, -4.0)), 0.10, 1200, 6000),
                              5.0, 28.0, 0.3, 0.5), 's-pro-flute', settle=0.3)

# -- Mallets and plucked world sounds
voice('marimba-vibes', 'Marimba & Vibes', 'decay', every(41, 96, 4), (60, 112), 3.0,
      lambda k, v, s: mix(note('s-pro-marimba', k, v, s), note('s-pro-vibraphone', k, v, s) * db(-5)), 's-pro-marimba')
voice('kanun', 'Kanun', 'decay', every(43, 96, 3), (60, 112), 3.0,
      lambda k, v, s: decay(eq(mix(note('s-pro-harp', k, v, s), panned(note('s-pro-harp', k, v, s, cents=6), -0.4) * db(-3),
                                   panned(delayed(note('s-pro-harp', k, v, s, cents=-6), 0.006), 0.4) * db(-3)),
                               ('hp', 120), ('peak', 2800, 4.0, 1.0), ('high', 6000, 3.0)), 4.0), 's-pro-harp')
voice('koto-harp', 'Koto & Harp', 'decay', every(43, 96, 4), (100,), 3.0,
      lambda k, v, s: mix(note('s-koto', k, v, s), note('s-pro-harp', k, 100, s) * db(-6)), 's-koto')

# -- Pads and synths
voice('pad-dark', 'Dark Warm Pad', 'sustain', every(36, 96, 4), (100,), 4.0,
      lambda k, v, s: eq(warm_pad(k, v, s), ('lp', 2200), ('peak', 200, 2.0)), 's-edm-warm-pad', settle=0.5, xf=0.35)
voice('pad-bright', 'Bright Air Pad', 'sustain', every(36, 96, 4), (100,), 4.0,
      lambda k, v, s: width(eq(mix(note('s-edm-airy-pad', k, v, s), note('s-edm-supersaw-pad', k, v, s) * db(-6)), ('high', 5000, 3.0), ('hp', 120)), 1.2),
      's-edm-airy-pad', settle=0.5, xf=0.35)
voice('pad-strings', 'Strings Pad', 'sustain', every(36, 96, 4), (100,), 4.0,
      lambda k, v, s: mix(warm_pad(k, v, s), strings(k, 100, s) * db(-4)), 's-edm-warm-pad', settle=0.5, xf=0.35)
voice('synth-brass-real', 'Synth & Real Brass', 'sustain', every(36, 90, 3), (60, 112), 3.2,
      lambda k, v, s: mix(note('s-edm-saw-brass', k, v, s), brass(k, v, s) * db(-3)), 's-edm-saw-brass', settle=0.2)

# -- Drum kits (keys: the GM drum map; (kit, key) of the piece that plays there)
PRO = 's-pro-kit'
DAR = 's-pro-kit-darbuka'
kit('kit-pop', 'Pop Kit', {36: (PRO, 36), 35: ('s-kit-power', 36), 38: (PRO, 40), 40: (PRO, 38), 39: ('s-kit-standard', 39),
                           37: (PRO, 37), 42: (PRO, 42), 44: (PRO, 44), 46: (PRO, 46), 49: (PRO, 49), 57: (PRO, 57), 51: (PRO, 51), 53: (PRO, 53)},
    's-kit-standard')
kit('kit-ballad', 'Ballad Kit', {36: ('s-pro-kit-brush', 36), 35: (PRO, 35), 38: (PRO, 37), 40: ('s-pro-kit-brush', 38), 37: (PRO, 37),
                                 42: (PRO, 42), 44: (PRO, 44), 46: (PRO, 46), 49: ('s-pro-kit-brush', 49), 51: (PRO, 51), 53: (PRO, 53),
                                 41: ('s-pro-kit-brush', 41), 43: ('s-pro-kit-brush', 43), 45: ('s-pro-kit-brush', 45), 47: ('s-pro-kit-brush', 47),
                                 48: ('s-pro-kit-brush', 48), 50: ('s-pro-kit-brush', 50), 57: (PRO, 57)}, 's-kit-standard')
kit('kit-latin', 'Latin Kit', {k: (PRO, k) for k in (35, 36, 37, 38, 40, 42, 44, 46, 49, 51, 53, 57, 60, 61, 62, 63, 64, 67, 68, 69, 70, 73, 74, 75, 76, 77, 80, 81)}
    | {65: ('s-kit-standard', 65), 66: ('s-kit-standard', 66), 41: ('s-kit-standard', 65), 43: ('s-kit-standard', 66),
       56: (PRO, 56), 54: (DAR, 54), 58: ('s-kit-standard', 58), 71: ('s-kit-standard', 71), 72: ('s-kit-standard', 72),
       78: ('s-kit-standard', 78), 79: ('s-kit-standard', 79), 39: ('s-kit-standard', 39)}, 's-kit-standard')
kit('kit-party', 'Party Kit', {36: (PRO, 36), 35: (PRO, 35), 38: (PRO, 38), 40: (PRO, 40), 39: ('s-kit-standard', 39), 37: (PRO, 37),
                               42: (PRO, 42), 44: (PRO, 44), 46: (PRO, 46), 49: (PRO, 49), 57: (PRO, 57), 51: (PRO, 51),
                               54: (DAR, 42), 56: (PRO, 56), 60: (DAR, 38), 61: (DAR, 37), 62: (DAR, 40), 63: (DAR, 36), 64: (DAR, 43),
                               65: (DAR, 41), 66: (DAR, 45), 67: (DAR, 49), 68: (DAR, 39)}, 's-kit-standard')


def find(sid):
    return next(v for v in VOICES if v['id'] == sid)


# ---- Making the files ------------------------------------------------------------------------------


def meter_window(sid):
    """Seconds over which a voice and its ref are compared: the attack of a decaying sound, the steady
    part of a sustained one."""
    return (0.0, 0.5) if sources()[sid]['kind'] != 'sustain' else (0.6, 2.0)


def meter(a, w):
    """Loudness as the app hears it (make-pro.py's note): a stereo file by both sides' power, a mono file
    by its mono sum."""
    seg = a[int(w[0] * SR): int(w[1] * SR)]
    if len(seg) < 64:
        seg = a
    chans = [seg[:, 0], seg[:, 1]] if not mp.is_mono(a) else [seg.mean(axis=1)]
    return float(np.sqrt(sum(gm.weighted_rms(c) ** 2 for c in chans)))


def loop_at(x, start, xf):
    """A seamless LOOP-second loop from `start` seconds (as make-pro.py's sustain_loop)."""
    m = x.mean(axis=1)
    ls, le, corr = gm.best_loop(m, int(start * SR), int((start + LOOP) * SR))
    x = x.copy()
    n = int(0.1 * SR)
    a, b = np.sqrt(np.mean(m[ls: ls + n] ** 2)), np.sqrt(np.mean(m[le - n: le] ** 2))
    if a > 0 and b > 0:
        x[ls:le] *= np.linspace(1, float(np.clip(a / b, 0.5, 2.0)), le - ls)[:, None]
    k = min(int(xf * SR), (le - ls) // 3, ls)
    w = np.linspace(0, 1, k)[:, None]
    fo, fi = (1 - w, w) if corr >= 0.5 else (np.sqrt(1 - w), np.sqrt(w))
    x[le - k: le] = x[le - k: le] * fo + x[ls - k: ls] * fi
    return np.concatenate([x[:le], x[ls: ls + int(0.1 * SR)]]), (int(ls), int(le))


def render(job):
    sid, key, vel = job
    v = find(sid)
    x = v['make'](key, vel, v['secs'])
    x = signal.sosfilt(mp._HP, x, axis=0)
    x = mp.start_at_attack(x)
    loop = None
    if v['kind'] == 'sustain':
        if v['loop_at']:
            x, loop = loop_at(x, v['loop_at'], v['xf'])
        else:
            try:
                x, loop = mp.sustain_loop(x, LOOP, v['settle'], v['xf'])
            except ValueError as err:
                raise SystemExit(f'{sid} {key}-{vel}: {err}')
    else:
        x = mp.decay_end(x, v['secs'])
    w = meter_window(v['ref'])
    new = meter(x, w)
    ref = note(v['ref'], key, v['ref_vel'] or vel, 3.0)
    return dict(sid=sid, key=key, root=key, vel=vel, audio=x, loop=loop, lv=new, ref=meter(ref, w))


def level(res, v):
    """Each velocity layer to its ref's loudness at the same keys; zones keep half their own balance."""
    for vel in sorted({r['vel'] for r in res}):
        group = [r for r in res if r['vel'] == vel]
        want = float(np.median([r['ref'] for r in group]))
        med = float(np.median([r['lv'] for r in group]))
        for r in group:
            g = (want / med) * (med / max(r['lv'], 1e-9)) ** 0.5
            mp.apply_gain(r, g, 0.0 if r['loop'] else v['limit'])


def make_sound(v, res):
    level(res, v)
    short = [r for r in res if r.get('short_db', 0) > 1.0]
    if short:
        worst = max(short, key=lambda r: r['short_db'])
        print(f"  {v['id']}: {len(short)} of {len(res)} notes stay more than 1 dB under their level (peak ceiling); "
              f"most {worst['short_db']:.1f} dB ({worst['key']}-{worst['vel']})", flush=True)
    for base in (OUT, HQ):
        shutil.rmtree(os.path.join(base, v['id']), ignore_errors=True)
        os.makedirs(os.path.join(base, v['id']))
    zones = []
    keys = sorted({r['key'] for r in res})
    for k, (lo, hi) in zip(keys, gm.ranges(keys, 0, 127)):
        group = sorted([r for r in res if r['key'] == k], key=lambda r: r['vel'])
        layers = []
        for r, (vlo, vhi) in zip(group, gm.ranges([r['vel'] for r in group], 1, 127)):
            f = mp.write_files(r, v)
            layer = dict(vel=r['vel'], vlo=vlo, vhi=vhi, file=f['file'], master=f['master'], frames=f['frames'], ch=f['ch'])
            if r['loop']:
                layer['loop'] = [r['loop'][0], r['loop'][1]]
            layers.append(layer)
        zones.append(dict(root=k, lo=lo, hi=hi, layers=layers))
    return dict(id=v['id'], kind=v['kind'], zones=zones)


def make_kit(v):
    """A kit's zones point at the pieces' existing files."""
    src = sources()
    base = {z['lo']: z for z in src[v['base']]['zones']}
    keys = sorted(set(base) | set(v['keys']))
    zones = []
    for k in keys:
        if k in v['keys']:
            kid, sk = v['keys'][k]
            z = next(z for z in src[kid]['zones'] if z['lo'] == sk)
            root = k - sk + z['root']  # a piece moved to another key keeps its own pitch
        else:
            z = base[k]
            root = z['root']
        zones.append(dict(root=root, lo=k, hi=k, layers=[{x: l[x] for x in ('vel', 'vlo', 'vhi', 'file', 'master', 'frames', 'ch') if x in l}
                                                       for l in z['layers']]))
    return dict(id=v['id'], kind='drums', zones=zones)


def folder_bytes(base, sid):
    folder = os.path.join(base, sid)
    return sum(os.path.getsize(os.path.join(folder, f)) for f in os.listdir(folder)) if os.path.isdir(folder) else 0


def finish(e):
    h = hashlib.sha256()
    for z in e['zones']:
        for l in z['layers']:
            h.update(json.dumps(l, sort_keys=True).encode())
    e['hash'] = h.hexdigest()[:16]
    e['bytes'] = folder_bytes(OUT, e['id'])
    e['masterBytes'] = folder_bytes(HQ, e['id'])


# ---- The keyboard packs ----------------------------------------------------------------------------

README = """Lumora Producer Variations for the keyboard (part {part} of {parts})
================================================================

Layered and varied voices (Bright Grand, Grand & Strings, Sax Section, rotary organs, Musette
Accordion, Full Orchestra, more drum kits ...), made from Lumora's own sounds.

One folder per sound: 44.1 kHz 16-bit WAV files, named <MIDI note>-<note>-v<velocity>.wav (note names
as on Yamaha keyboards: middle C, MIDI note 60, is C3). Each file carries its root key and loop in a
`smpl` chunk and its key and velocity range in an `inst` chunk; the ranges are also listed below, for
setting them by hand in Yamaha Expansion Manager if it does not take them from the file. Sustained
sounds loop seamlessly between the loop points listed (sample frames; the end is the last frame).

Drum kits: one file per key (the key is its own range). The Party Kit puts the darbuka on C3 (60)
tek, C#3 (61) ka, D3 (62) slap, D#3 (63) doum, E3 (64) muted doum; frame drums on F3 (65), F#3 (66);
finger cymbals on G3 (67); claps on G#3 (68); tambourine on F#2 (54).

Free to use: see VAR-CREDITS.md (the Salamander Grand Piano voices are CC BY 3.0: credit Alexander
Holm; the General MIDI sounds MIT; the rest CC0 or Lumora's own).

"""


def keyboard_zips(sounds, limit=470e6):
    names = {v['id']: v['name'] for v in VOICES}
    for old in glob.glob(ZIP_BASE + '-*.zip'):
        os.remove(old)
    groups, cur, size = [], [], 0
    for e in sounds:
        b = sum(os.path.getsize(os.path.join(HQ, l['master'])) + 200 for z in e['zones'] for l in z['layers'])
        if cur and size + b > limit:
            groups.append(cur)
            cur, size = [], 0
        cur.append((e, b))
        size += b
    if cur:
        groups.append(cur)
    paths = []
    for i, group in enumerate(groups, 1):
        path = f'{ZIP_BASE}-{i}.zip'
        text = [README.format(part=i, parts=len(groups))]
        with zipfile.ZipFile(path + '.part', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            z.write(CREDITS, 'VAR-CREDITS.md')
            for e, b in group:
                folder = names[e['id']].replace('/', '-').replace('&', 'and')
                text.append(f"\n{folder}  ({e['id']}, {b / 1e6:.1f} MB)\n")
                for zone in e['zones']:
                    for l in zone['layers']:
                        pcm = gm.master_pcm(os.path.join(HQ, l['master']))
                        key = zone['lo'] if e['kind'] == 'drums' else zone['root']
                        name = f"{key:03d}-{gm.note_name(key)}-v{l['vel']:03d}.wav"
                        z.writestr(f'{folder}/{name}', gm.wav_bytes(pcm, zone['root'], zone['lo'], zone['hi'], l['vlo'], l['vhi'], l.get('loop')))
                        loop = f"  loop {l['loop'][0]}-{l['loop'][1] - 1}" if l.get('loop') else ''
                        text.append(f"  {name}  root {gm.note_name(zone['root'])}  keys {gm.note_name(zone['lo'])}-{gm.note_name(zone['hi'])}"
                                    f"  velocity {l['vlo']}-{l['vhi']}{loop}\n")
            z.writestr('README.txt', ''.join(text))
        os.replace(path + '.part', path)
        paths.append(path)
    return paths


# ---- Main ------------------------------------------------------------------------------------------


def main():
    ids = [v['id'] for v in VOICES]
    want = set()
    for a in sys.argv[1:]:
        hit = [c for c in (a, f's-var-{a}') if c in ids]
        if not hit:
            sys.exit(f'unknown sound: {a} (sounds: {", ".join(ids)})')
        want.add(hit[0])
    todo = [i for i in ids if not want or i in want]
    jobs = [(sid, k, vel) for sid in todo if find(sid)['kind'] != 'drums' for k in find(sid)['roots'] for vel in find(sid)['vels']]
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        results = list(pool.map(render, jobs, chunksize=2))
    path = os.path.join(OUT, MANIFEST)
    old = {}
    if os.path.exists(path):
        with open(path) as f:
            old = {e['id']: e for e in json.load(f).get('sounds', [])}
    for sid in todo:
        v = find(sid)
        old[sid] = make_kit(v) if v['kind'] == 'drums' else make_sound(v, [r for r in results if r['sid'] == sid])
    sounds = [old[i] for i in ids if i in old]
    for e in sounds:
        finish(e)
        print(f"{e['id']:26s} {len(e['zones']):3d} zones {sum(len(z['layers']) for z in e['zones']):4d} files "
              f"{e['bytes'] / 1e6:6.2f} MB mp3 {e['masterBytes'] / 1e6:7.2f} MB wav", flush=True)
    version = hashlib.sha256(''.join(e['hash'] for e in sounds).encode()).hexdigest()[:12]
    man = dict(format=1, version=version, sampleRate=SR,
               source='Lumora Variations: layers and variations of Lumora\'s own sounds, see VAR-CREDITS.md', sounds=sounds)
    for d in (OUT, HQ):
        with open(os.path.join(d, MANIFEST), 'w') as f:
            json.dump(man, f, separators=(',', ':'))
        shutil.copyfile(CREDITS, os.path.join(d, 'VAR-CREDITS.md'))
    zips = keyboard_zips(sounds)
    print(f'{len(sounds)} sounds; app files {sum(e["bytes"] for e in sounds) / 1e6:.1f} MB, '
          f'masters {sum(e["masterBytes"] for e in sounds) / 1e6:.1f} MB; version {version}')
    for z in zips:
        print(f'  {z}: {os.path.getsize(z) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
