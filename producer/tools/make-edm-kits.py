#!/usr/bin/env python3
"""Lumora Producer's EDM drum kits: 22 genre kits (Big Room, Progressive House, Future House, Deep House,
Tech House, Techno, Melodic Techno, Trance, Dubstep, Riddim, Drum & Bass, Future Bass, Trap, Hardstyle,
Electro House, Bass House, Moombahton, UK Garage, Afro House, Lo-fi, Analog 808, Analog 909) and new
versions of the EDM, Trap and Standard kits, as sampled sounds in the format of the General MIDI bank
(producer/tools/make-samples.py, format 1).

    pip install numpy scipy numba soundfile          (ffmpeg with libmp3lame must be on the PATH)
    python3 producer/tools/make-edm-kits.py                  # everything
    python3 producer/tools/make-edm-kits.py bigroom techno   # some kits (the "s-kit-" prefix is optional)
    python3 producer/tools/make-edm-kits.py --measure        # compare kicks, snares, claps and hats with the old kits

How the drums are made
----------------------
Each drum is designed the way a sound designer builds one, in layers, at 176.4 kHz (4x oversampling, the
DSP of make-edm.py), then glued and leveled:
- Kick: a sub layer (sine sweeping down to 45-60 Hz), a punch layer (the same sweep saturated and
  focused around 100-120 Hz), a click (a 3-5 kHz tick and a noise burst); transient shaping, soft
  clipping, glue compression and EQ (mud cut around 300 Hz). Styles: clean, punchy, distorted
  (hardstyle), long tuned 808, 909-style (noisy attack), lo-fi.
- Snare: a body of two to three drum modes (180-250 Hz, with a pitch drop), a crack (1-2 kHz noise burst),
  sizzle (5-8 kHz snare-wire noise) and a layer of a real studio snare at the matching strength
  (Versilian Community Sample Library, CC0, recorded at several strengths), saturation, compression and a
  short room or plate.
- Clap: three to five designed bursts layered with real group claps (CC0), plate or room.
- Hi-hats: a metallic oscillator bank (six square waves at inharmonic ratios) with noise, and for some
  kits a layer of a real hi-hat (CC0); closed, pedal and open.
- Toms: tuned membranes (sweeping sines with noise), or real toms (CC0) tuned across the six keys.
- Cymbals and percussion: real recordings (CC0: VCSL and the Stargate sample pack, see
  EDM-KITS-CREDITS.md), shared by the kits; designed electronic cymbals for the electronic kits.
- Kick, snare, clap and hi-hats have three velocity layers (40, 85, 120): soft hits are softer and
  darker, not just quieter.
Every kit covers the whole General MIDI drum map (keys 25-83), so a style saved for the keyboard plays the
right drum on every key, plus Lumora's effects keys 84-100 (the EDM pack's files, shared).

Output
------
docs/producer-samples/<folder>/<key>-<vel>.mp3   the app's files, LAME VBR V3, 44.1 kHz (committed)
docs/producer-samples/edm-kits-manifest.json     the kits (format 1); kit ids s-kit-<name>; the new EDM,
                                                 Trap and Standard kits keep their ids (the app takes the
                                                 last pack's version of a sound)
docs/producer-samples/EDM-KITS-CREDITS.md        the recorded sources, their license and URLs
producer/tools/out/hq/...                        lossless masters (not committed)
producer/tools/out/lumora-edm-kits-for-keyboard.zip   for Yamaha Expansion Manager (smpl/inst chunks)
"""

import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('make_edm', os.path.join(HERE, 'make-edm.py'))
E = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(E)

ROOT = E.ROOT
OUT = E.OUT
HQ = E.HQ
SR, FS = E.SR, E.FS
KEYBOARD_ZIP = os.path.join(ROOT, 'producer', 'tools', 'out', 'lumora-edm-kits-for-keyboard.zip')
CREDITS = os.path.join(HERE, 'EDM-KITS-CREDITS.md')
CACHE = os.environ.get('LUMORA_KITS_CACHE', os.path.join(os.path.expanduser('~'), '.cache', 'lumora-kit-sources'))
MANIFEST = 'edm-kits-manifest.json'
SHARED = 'kits-shared'
CEILING = E.CEILING

hp, lp, bp, peq, shelf, sat, compress, reverb, pan, width, fit, mix = E.hp, E.lp, E.bp, E.peq, E.shelf, E.sat, E.compress, E.reverb, E.pan, E.width, E.fit, E.mix
tvec, phase_of, down, ir, trim_onset, trim_tail = E.tvec, E.phase_of, E.down, E.ir, E.trim_onset, E.trim_tail

# ---- Recorded sources (CC0) -----------------------------------------------------------------------

VCSL = ('sgossner/VCSL', 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e')
STARGATE = E.STARGATE
SN = 'Membranophones/Struck Membranophones/'
ID = 'Idiophones/Struck Idiophones/'

SOURCES = {
    # Real studio snares (two drums, snares on), soft to hard
    'snA1': (VCSL, SN + 'Snare Drum, Modern 1/Snare2_HitSN_v3_rr1_Mid.wav'),
    'snA2': (VCSL, SN + 'Snare Drum, Modern 1/Snare2_HitSN_v6_rr1_Mid.wav'),
    'snA3': (VCSL, SN + 'Snare Drum, Modern 1/Snare2_HitSN_v9_rr1_Mid.wav'),
    'snB1': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_HitSN_v2_rr1_Mid.wav'),
    'snB2': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_HitSN_v4_rr1_Mid.wav'),
    'snB3': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_HitSN_v5_rr1_Mid.wav'),
    'rimshot': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_rimshot_v4_rr1_Mid.wav'),
    'xstick': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_Xstick_v2_rr1_Mid.wav'),
    'sticks': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_stick_v3_rr1_Mid.wav'),
    'roll': (VCSL, SN + 'Snare Drum, Modern 3/Snare4_rollSN_v4_rr1_Mid.wav'),
    # Real kick drum, soft to hard
    'bd1': (VCSL, SN + 'Bass Drum 1/BDrumNew_hit_v3_rr1_Sum.wav'),
    'bd2': (VCSL, SN + 'Bass Drum 1/BDrumNew_hit_v5_rr1_Sum.wav'),
    'bd3': (VCSL, SN + 'Bass Drum 1/BDrumNew_hit_v7_rr1_Sum.wav'),
    # Real hi-hat
    'hhC1': (VCSL, ID + 'Hi-Hat Cymbal/HiHat_HitC_v1_rr1_Mid.wav'),
    'hhC2': (VCSL, ID + 'Hi-Hat Cymbal/HiHat_HitC_v3_rr1_Mid.wav'),
    'hhC3': (VCSL, ID + 'Hi-Hat Cymbal/HiHat_HitC_v4_rr1_Mid.wav'),
    'hhP': (VCSL, ID + 'Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav'),
    'hhO': (VCSL, ID + 'Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav'),
    # Real toms
    'tomH': (VCSL, SN + 'Tom 1/Stick/TomH_HitS_v4_rr1_Mid.wav'),
    'tomL': (VCSL, SN + 'Tom 2/Stick/TomL_HitS_v4_rr1_Mid.wav'),
    'tomHrim': (VCSL, SN + 'Tom 1/TomH_rimS_v4_rr1_Mid.wav'),
    'tomLrim': (VCSL, SN + 'Tom 2/TomL_rimS_v4_rr1_Mid.wav'),
    # Real percussion
    'tamb': (VCSL, ID + 'Tambourine 1/Tamb1_Hit_v2_rr1_Mid.wav'),
    'cowbell': (VCSL, ID + 'Cowbells/Cowbell1_Hit_v3_rr1_Mid.wav'),
    'bongoH': (VCSL, SN + 'Bongos/BongoH_Hit1_v3_rr1_Mid.wav'),
    'bongoL': (VCSL, SN + 'Bongos/BongoL_Hit1_v3_rr1_Mid.wav'),
    'congaM': (VCSL, SN + 'Conga/Quinto_HitFM1_v2_rr1_Sum.wav'),
    'congaH': (VCSL, SN + 'Conga/Quinto_HitN_v3_rr1_Sum.wav'),
    'congaL': (VCSL, SN + 'Conga/Tumba_HitN_v3_rr1_Sum.wav'),
    'agogoH': (VCSL, ID + 'Agogo Bells/Agogo_High_v2_rr1_Mid.wav'),
    'agogoL': (VCSL, ID + 'Agogo Bells/Agogo_Low_v2_rr1_Mid.wav'),
    'cabasa': (VCSL, ID + 'Cabasa/Cabasa1_Hit_rr1_Mid.wav'),
    'maracas': (VCSL, ID + 'Shaker, Small/Mid_Shaker_Slap_rr1.wav'),
    'guiroS': (VCSL, ID + 'Guiro/Guiro_Hit_rr1_Mid.wav'),
    'guiroL': (VCSL, ID + 'Guiro/Guiro_Slow_rr2_Mid.wav'),
    'claves': (VCSL, ID + 'Claves/Claves1_Hit_v3_rr1_Mid.wav'),
    'woodH': (VCSL, ID + 'Woodblock/wood_click_f_rr1.wav'),
    'woodL': (VCSL, ID + 'Woodblock/wood_click3_vl2.wav'),
    'triM': (VCSL, ID + 'Triangles/Triangle1_HitM_v1_rr2_Mid.wav'),
    'triO': (VCSL, ID + 'Triangles/Triangle1_Hit_v2_rr1_Mid.wav'),
    'shaker': (VCSL, ID + 'Shaker, Small/Mid_ShakerDouble_Down_rr1.wav'),
    'jingle': (VCSL, ID + 'Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav'),
    'clapA': (VCSL, ID + 'Claps/Clap_rr1.wav'),
    'clapB': (VCSL, ID + 'Claps/Clap_rr2.wav'),
    'clapC': (VCSL, ID + 'Claps/Clap_rr3.wav'),
    'clapD': (VCSL, ID + 'Claps/Clap_rr5.wav'),
    'clapSolo': (VCSL, ID + 'Claps/SoloClap_vl4.wav'),
    'sus1': (VCSL, ID + 'Suspended Cymbal 1/susCymb1_hit_fff1.wav'),
    'crash': (STARGATE, 'stargate-sample-pack/freesound/drums/cymbal/crash/104210__minorr__crash-paiste-pst5-17-left-ff.wav'),
    'ride': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/cymbals/x0xproc1-ride.wav'),
}


def fetch(name):
    """A recorded source as float64 stereo at 44.1 kHz (downloaded once into the cache)."""
    (repo, commit), path = SOURCES[name]
    local = os.path.join(CACHE, commit[:12], path)
    if not os.path.exists(local):
        os.makedirs(os.path.dirname(local), exist_ok=True)
        url = f'https://raw.githubusercontent.com/{repo}/{commit}/{urllib.parse.quote(path)}'
        with urllib.request.urlopen(url, timeout=120) as r, open(local + '.part', 'wb') as f:
            f.write(r.read())
        os.replace(local + '.part', local)
    x, sr = sf.read(local, always_2d=True, dtype='float64')
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    x = x[:, :2]
    if sr != SR:
        g = np.gcd(sr, SR)
        x = signal.resample_poly(x, SR // g, sr // g, axis=0)
    return x - x.mean(axis=0)


def real(name, hp_hz=None, semis=0.0, cap=None):
    x = trim_onset(fetch(name))
    if semis:
        x = E.resample_pitch(x, semis)
    if hp_hz:
        x = hp(x, hp_hz, SR)
    x = x / (np.abs(x).max() + 1e-12)
    return trim_tail(x, -62, fade=0.15 if cap else 0.03, cap=cap)


def noise(n, rng, ch=1):
    return rng.standard_normal(n) if ch == 1 else rng.standard_normal((n, ch))


def norm(x):
    return x / (np.abs(x).max() + 1e-12)


def stereo(x):
    return x if x.ndim == 2 else np.stack([x, x], axis=1)


def env_hold(t, hold, tau):
    return np.where(t < hold, 1.0, np.exp(-(t - hold) / tau))


# ---- Kick ---------------------------------------------------------------------------------------

KICK = dict(end=52.0, sweep=380.0, sweep_t=0.010, sweep2=90.0, body_hold=0.03, body=0.16, sub=0.28, drive=3.0,
            click=0.6, click_f=4000.0, punch=3.0, length=0.7, style='clean', room=0.0, tone=6000.0)


def kick(v, rng, **kw):
    """A layered kick: sub, punch and click, shaped, clipped, glued and EQ'd."""
    p = {**KICK, **kw}
    style = p['style']
    n = int(p['length'] * FS)
    t = tvec(n)
    sweep = p['sweep'] * (0.75 + 0.25 * v)
    f = p['end'] + sweep * np.exp(-t / p['sweep_t']) + p['sweep2'] * np.exp(-t / (p['sweep_t'] * 5))
    if style == '808':
        # A long tuned sine with only a short drop: the 808's boom.
        f = p['end'] * (1 + 1.4 * np.exp(-t / 0.011) + 0.04 * np.exp(-t / 0.2))
    ph = phase_of(f)
    sine = np.sin(ph)
    # Sub: the sine, clean, with the long decay.
    # The sub's tail: long for an 808, tight for the four-on-the-floor kicks (so the bass line has room:
    # about 350-450 ms to -20 dB).
    sub = sine * env_hold(t, p['body_hold'] + 0.02, p['sub'] * (1.0 if style == '808' else 0.5))
    # Punch: the sweep driven into saturation, focused on 100-120 Hz.
    drive = p['drive'] * (0.7 + 0.5 * v)
    body = sine * env_hold(t, p['body_hold'], p['body'] * (1.0 if style == '808' else 0.8))
    punch = np.tanh(drive * body) / np.tanh(drive)
    punch = peq(punch, 110, p['punch'], 1.0)
    punch = lp(punch, p['tone'] * (0.6 + 0.4 * v))
    # Click: a short tick and a noise burst, brighter for harder hits.
    cf = p['click_f']
    tick = np.sin(2 * np.pi * cf * t) * np.exp(-t / 0.0012)
    burst = bp(noise(n, rng), cf * 0.5, min(cf * 3, 16000)) * np.exp(-t / 0.0022)
    click = (0.7 * tick + 0.9 * norm(burst)) * p['click'] * (0.35 + 0.65 * v)
    if style == '909':
        # The 909's noisy attack: a band of noise over the first few milliseconds.
        click += 0.5 * norm(bp(noise(n, rng), 2000, 9000)) * np.exp(-t / 0.006) * (0.4 + 0.6 * v)
    x = 0.75 * sub + 0.7 * punch + click
    # Transient shaping: lift the first few milliseconds.
    x *= 1 + 1.0 * np.exp(-t / 0.006)
    if style == 'distorted':
        # Hardstyle: a hard-clipped, pitched tail ("the kick is the lead").
        tail = np.sin(ph) * env_hold(t, 0.12, 0.18)
        tail = np.tanh(9 * tail) / np.tanh(9)
        tail = bp(tail, 60, 2500)
        x = x + 0.9 * tail * (t > 0.015)
        x = np.tanh(1.8 * x) / np.tanh(1.8)
    elif style == 'lofi':
        x = lp(x, 2600)
    # Soft clip for weight (mild: a hot clip would hold the tail up and make the kick boom).
    x = sat(norm(x) * 1.3, 1.0)
    x = hp(x, 24)
    x = peq(x, 300, -3.0, 1.2)
    x = peq(x, max(p['end'], 45), 1.5, 1.0)
    x = down(stereo(norm(x)))
    # Glue: a slow-attack compressor would pull the body down under the click, so the kick is glued by
    # the soft clip above and only the loudest peaks are caught here (fast, gentle).
    x = compress(x, -3, 1.6, 0.0005, 0.25, fs=SR)
    if style == 'lofi':
        x = bitcrush(x, 12, 4)
    if p['room']:
        top = hp(x, 500, SR)
        x = x + p['room'] * (reverb(top, ir('room'), 1.0, SR)[: len(x)] - top)
    return trim_tail(x, -60, fade=0.03)


def bitcrush(x, bits, hold):
    """Lo-fi: fewer bits and a lower sample rate (held samples), smoothed a little."""
    q = 2 ** (bits - 1)
    y = np.round(x * q) / q
    idx = (np.arange(len(y)) // hold) * hold
    y = y[idx]
    return lp(y, 9000, SR)


# ---- Snare ------------------------------------------------------------------------------------------

SNARE = dict(tone=200.0, modes=(1.0, 1.58, 2.3), body=0.07, crack=0.75, crack_f=1500.0, wires=0.12, sizzle=0.8,
             sizzle_f=6500.0, real='B', real_mix=0.45, drive=1.6, room=0.16, space='room', length=0.6, tight=1.0)


def snare(v, rng, **kw):
    """A layered snare: body (drum modes), crack, sizzle and a real snare at the matching strength."""
    p = {**SNARE, **kw}
    n = int(p['length'] * FS)
    t = tvec(n)
    body = np.zeros(n)
    for i, (m, a) in enumerate(zip(p['modes'], (1.0, 0.55, 0.3))):
        f = p['tone'] * m * (1 + 0.35 * np.exp(-t / 0.007))
        body += a * np.sin(phase_of(f)) * np.exp(-t / (p['body'] * (1.0 - 0.25 * i)))
    body = peq(body, 210, 2.0, 1.0)
    crack = bp(noise(n, rng), p['crack_f'] * 0.65, p['crack_f'] * 1.6) * np.exp(-t / 0.018)
    wires = noise(n, rng, 2)
    wires = hp(wires, 3000)
    wires = peq(wires, p['sizzle_f'], 4.0, 0.8)
    wires = lp(wires, 9500 + 5000 * v)
    wenv = (0.7 * np.exp(-t / (p['wires'] * p['tight'])) + 0.3 * np.exp(-t / (p['wires'] * 2.4 * p['tight']))) * np.minimum(1, t / 0.0007)
    wires *= wenv[:, None]
    x = pan(body * (0.8 + 0.25 * v), 0) + pan(norm(crack) * p['crack'] * (0.5 + 0.5 * v), 0) + norm(wires) * p['sizzle'] * 1.25 * (0.5 + 0.4 * v)
    x = down(x)
    if p['real_mix'] > 0:
        layer = {'A': ('snA1', 'snA2', 'snA3'), 'B': ('snB1', 'snB2', 'snB3')}[p['real']]
        r = real(layer[0 if v < 0.3 else 1 if v < 0.8 else 2], hp_hz=150)
        if p['tight'] < 1:
            r = r * np.exp(-np.arange(len(r)) / SR / (0.25 * p['tight']))[:, None]
        x = mix(norm(x), r * p['real_mix'])
    x = sat(norm(x) * p['drive'], 1.0) / np.tanh(p['drive'])
    x = peq(x, 1500, 1.5, 0.9, fs=SR)
    x = shelf(x, 6000, 1.5, fs=SR)
    # Snap: a fast compressor that lets the first 3 ms through and holds the ring about 4-6 dB down.
    x = compress(norm(x), -9, 3, 0.003, 0.06, fs=SR)
    if p['room']:
        x = x + p['room'] * (reverb(x, ir(p['space']), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(max(p['length'], 0.4) * SR * 1.6)), -60, fade=0.05)


# ---- Clap ----------------------------------------------------------------------------------------------

CLAP = dict(bursts=4, spacing=0.0095, decay=0.14, real=('clapA', 'clapB'), real_mix=0.9, synth=0.6, room=0.22, space='plate', bright=1.0)


def clap(v, rng, **kw):
    p = {**CLAP, **kw}
    n = int(0.6 * FS)
    t = tvec(n)
    syn = down(E.synth_clap(n, t, rng, bursts=p['bursts'], spacing=p['spacing'], decay=p['decay']))
    parts = [norm(syn) * p['synth'] * (0.6 + 0.4 * v)]
    for i, name in enumerate(p['real']):
        c = hp(real(name), 350, SR)
        if i:
            c = np.concatenate([np.zeros((int(0.004 * i * SR), 2)), width(c, 1.3)])
        parts.append(norm(c) * p['real_mix'] * (0.7 if i else 1.0))
    x = mix(*parts)
    x = peq(x, 1200 * p['bright'], 2.5, 0.8, fs=SR)
    if v < 0.5:
        x = lp(x, 6000, SR)
    x = compress(x, -16, 4, 0.001, 0.08, fs=SR)
    if p['room']:
        x = x + p['room'] * (reverb(x, ir(p['space']), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(1.0 * SR)), -60, fade=0.08)


# ---- Hi-hats ---------------------------------------------------------------------------------------------

HAT = dict(scale=1.0, bright=1.0, decay=1.0, real_mix=0.0, noise=0.35)


def hat(v, rng, kind='closed', **kw):
    p = {**HAT, **kw}
    dec = {'closed': 0.022, 'pedal': 0.04, 'open': 0.26}[kind] * p['decay']
    n = int((dec * 7 + 0.03) * FS)
    t = tvec(n)
    m = E.hat_metal(n, rng, p['scale'])
    m = E.svf(m, np.full(n, 10000.0 * p['bright']), 1.3, 'bp')
    m = E.svf(m, np.full(n, 7200.0 * p['bright']), 0.8, 'hp')
    nz = hp(noise(n, rng), 7000 * p['bright'], order=2)
    x = m + p['noise'] * norm(nz) * np.abs(m).max()
    env = np.exp(-t / dec) * np.minimum(1, t / 0.0004)
    if kind == 'pedal':
        env = 0.6 * env + 0.4 * np.exp(-t / 0.008)
    x = x * env
    x = lp(x, 10000 + 8000 * v)
    y = down(pan(x, 0.1))
    if p['real_mix'] > 0:
        name = {'closed': ('hhC1', 'hhC2', 'hhC3')[0 if v < 0.3 else 1 if v < 0.8 else 2], 'pedal': 'hhP', 'open': 'hhO'}[kind]
        r = hp(real(name, cap=2.5 if kind == 'open' else None), 2500, SR)
        if kind == 'open' and p['decay'] < 1:
            r = r * np.exp(-np.arange(len(r)) / SR / (0.6 * p['decay']))[:, None]
        y = mix(norm(y) * (1 - p['real_mix'] * 0.5), r * p['real_mix'])
    y = compress(y, -12, 3, 0.0005, 0.03, fs=SR)
    return trim_tail(y, -60, fade=0.01 if kind != 'open' else 0.05)


# ---- Rim, toms, cymbals, electronic percussion ---------------------------------------------------------------

def rim(v, rng, style='real'):
    if style == '808':
        x = real_rim808()
    elif style == 'click':
        n = int(0.08 * FS)
        t = tvec(n)
        y = np.sin(2 * np.pi * 1700 * t) * np.exp(-t / 0.006) + 0.6 * bp(noise(n, rng), 2500, 9000) * np.exp(-t / 0.002)
        x = down(stereo(y))
    else:
        x = real('xstick', hp_hz=120)
    return trim_tail(x, -60, fade=0.01)


def real_rim808():
    """An analog-style rimshot (own synthesis): two short resonant tones, high-passed and clipped."""
    n = int(0.06 * FS)
    t = tvec(n)
    y = np.sin(2 * np.pi * 1750 * t) * np.exp(-t / 0.0045) + 0.7 * np.sin(2 * np.pi * 480 * t) * np.exp(-t / 0.004)
    y = hp(np.tanh(2.5 * y), 300)
    return down(stereo(norm(y)))


def tom(v, rng, freq, decay=0.35, style='synth'):
    if style == 'real':
        src, base = ('tomH', 196.0) if freq >= 140 else ('tomL', 120.0)
        return real(src, hp_hz=40, semis=12 * np.log2(freq / base))
    n = int((decay * 5) * FS)
    t = tvec(n)
    f = freq * (1 + 0.6 * np.exp(-t / 0.04))
    y = np.sin(phase_of(f)) * np.exp(-t / decay)
    y += 0.25 * np.sin(phase_of(f * 1.5)) * np.exp(-t / (decay * 0.5))
    y += 0.3 * norm(bp(noise(n, rng), 800, 5000)) * np.exp(-t / 0.01)
    y = sat(y * 1.5, 1.0) / 1.5
    x = down(stereo(y))
    x = x + 0.1 * (reverb(x, ir('room'), 1.0, SR)[: len(x)] - x)
    return trim_tail(x, -60, fade=0.05)


def e_cymbal(v, rng, kind='crash'):
    """An electronic cymbal: the metallic bank with filtered noise and a long tail."""
    dec = {'crash': 1.2, 'ride': 0.9, 'china': 0.9, 'splash': 0.45, 'bell': 0.7}[kind]
    n = int(dec * 4 * FS)
    t = tvec(n)
    m = E.hat_metal(n, rng, 0.82 if kind != 'bell' else 1.4)
    nz = noise(n, rng)
    if kind == 'bell':
        y = E.svf(m, np.full(n, 3500.0), 2.0, 'bp') * np.exp(-t / dec)
    else:
        y = E.svf(m, np.full(n, 7000.0), 0.9, 'hp') * 0.6 + hp(nz, 5000 if kind != 'china' else 2500) * 0.4 * np.max(np.abs(m))
        y *= np.exp(-t / dec) * np.minimum(1, t / 0.001)
    if kind == 'china':
        y = np.tanh(3 * y / (np.abs(y).max() + 1e-9))
    x = down(pan(y, 0.15))
    x = x + 0.25 * (reverb(x, ir('plate'), 1.0, SR)[: len(x)] - x)
    return trim_tail(x, -58, fade=0.3)


def cowbell808(v, rng):
    n = int(0.5 * FS)
    t = tvec(n)
    y = E.pulse(np.full(n, 540.0), 0.5) + E.pulse(np.full(n, 800.0), 0.5)
    y = bp(y, 400, 4000) * (0.7 * np.exp(-t / 0.012) + 0.3 * np.exp(-t / 0.12))
    return trim_tail(down(stereo(y)), -60, fade=0.03)


def blip(freq, dur=0.05, sweep=0.0):
    def f(v, rng):
        n = int(dur * 3 * FS)
        t = tvec(n)
        ff = freq * (1 + sweep * np.exp(-t / 0.01))
        y = np.sin(phase_of(ff)) * np.exp(-t / dur)
        return trim_tail(down(stereo(y)), -60, fade=0.01)
    return f


def whistle(long):
    def f(v, rng):
        d = 0.5 if long else 0.12
        n = int((d + 0.08) * FS)
        t = tvec(n)
        ff = 2350 * (1 + 0.012 * np.sin(2 * np.pi * 28 * t))
        y = np.sin(phase_of(ff)) * np.minimum(1, t / 0.01) * np.where(t < d, 1.0, np.exp(-(t - d) / 0.02))
        y += 0.05 * bp(noise(n, rng), 2000, 3000) * np.minimum(1, t / 0.01) * (t < d)
        return trim_tail(down(stereo(y)), -60, fade=0.02)
    return f


def cuica(open_):
    def f(v, rng):
        d = 0.32 if open_ else 0.12
        n = int((d + 0.1) * FS)
        t = tvec(n)
        ff = (480 if open_ else 330) * (1 + (0.35 if open_ else -0.15) * np.minimum(1, t / d))
        y = np.sin(phase_of(ff)) * np.minimum(1, t / 0.008) * np.exp(-t / (d * 0.6))
        y += 0.3 * np.sin(phase_of(ff * 2)) * np.exp(-t / (d * 0.4))
        return trim_tail(down(stereo(y)), -60, fade=0.02)
    return f


def vibraslap(v, rng):
    n = int(1.0 * FS)
    t = tvec(n)
    hits = np.zeros(n)
    for i in range(22):
        at = int((0.012 + i * 0.03 * (1 + 0.02 * i)) * FS)
        if at < n:
            hits[at] = 0.9 ** i
    y = signal.lfilter([1], [1, -0.999], hits)
    y = bp(noise(n, rng) * np.convolve(hits, np.exp(-np.arange(int(0.004 * FS)) / (0.001 * FS)))[:n], 2500, 9000)
    y += 0.4 * bp(np.sign(np.sin(2 * np.pi * 900 * t)), 600, 3000) * np.exp(-t / 0.25) * 0.3
    return trim_tail(down(stereo(y)), -60, fade=0.05)


def scratch(direction):
    def f(v, rng):
        n = int(0.18 * FS)
        t = tvec(n)
        sp = np.sin(np.pi * t / t[-1]) ** 0.7
        ff = (300 + 1400 * (sp if direction > 0 else sp[::-1]))
        y = bp(E.saw(ff), 300, 5000) * np.sin(np.pi * t / t[-1])
        y += 0.2 * bp(noise(n, rng), 1000, 6000) * np.sin(np.pi * t / t[-1])
        return trim_tail(down(stereo(y)), -60, fade=0.01)
    return f


def metronome(bell):
    def f(v, rng):
        n = int(0.08 * FS)
        t = tvec(n)
        fr = 2000 if bell else 1000
        y = np.sin(2 * np.pi * fr * t) * np.exp(-t / (0.02 if bell else 0.008))
        return trim_tail(down(stereo(y)), -60, fade=0.005)
    return f


def recorded(name, hp_hz=None, semis=0.0, cap=None):
    return lambda v, rng: real(name, hp_hz=hp_hz, semis=semis, cap=cap)


# ---- The shared keys -----------------------------------------------------------------------------------------
# key -> (builder, layers, level in dB relative to the kick, folder suffix). One set of real percussion for
# every kit, and two cymbal sets (real, electronic).

ONE = (120,)
THREE = (40, 85, 120)
TWO = (70, 120)

PERC = {
    25: (recorded('roll', hp_hz=150), ONE, -6),
    27: (blip(2600, 0.03, 0.6), ONE, -12),
    28: (recorded('clapSolo', hp_hz=300), ONE, -6),
    29: (scratch(1), ONE, -9),
    30: (scratch(-1), ONE, -9),
    31: (recorded('sticks', hp_hz=300), ONE, -9),
    32: (blip(3500, 0.012), ONE, -13),
    33: (metronome(False), ONE, -12),
    34: (metronome(True), ONE, -12),
    54: (recorded('tamb', hp_hz=300), ONE, -10),
    58: (vibraslap, ONE, -11),
    60: (recorded('bongoH', hp_hz=150), ONE, -8),
    61: (recorded('bongoL', hp_hz=100), ONE, -8),
    62: (recorded('congaM', hp_hz=100), ONE, -8),
    63: (recorded('congaH', hp_hz=100), ONE, -8),
    64: (recorded('congaL', hp_hz=60), ONE, -8),
    65: (recorded('tomHrim', hp_hz=150, semis=3), ONE, -9),
    66: (recorded('tomLrim', hp_hz=100, semis=2), ONE, -9),
    67: (recorded('agogoH', hp_hz=300), ONE, -11),
    68: (recorded('agogoL', hp_hz=250), ONE, -11),
    69: (recorded('cabasa', hp_hz=1000), ONE, -12),
    70: (recorded('maracas', hp_hz=1000), ONE, -12),
    71: (whistle(False), ONE, -13),
    72: (whistle(True), ONE, -13),
    73: (recorded('guiroS', hp_hz=500), ONE, -11),
    74: (recorded('guiroL', hp_hz=500), ONE, -11),
    75: (recorded('claves', hp_hz=400), ONE, -10),
    76: (recorded('woodH', hp_hz=400), ONE, -10),
    77: (recorded('woodL', hp_hz=300, semis=-3), ONE, -10),
    78: (cuica(False), ONE, -12),
    79: (cuica(True), ONE, -12),
    80: (recorded('triM', hp_hz=1500), ONE, -14),
    81: (recorded('triO', hp_hz=1500, cap=3), ONE, -14),
    82: (recorded('shaker', hp_hz=800), ONE, -12),
    83: (recorded('jingle', hp_hz=800), ONE, -13),
}

CYMBALS_REAL = {
    49: (recorded('crash', hp_hz=200, cap=4.5), ONE, -4),
    52: (lambda v, rng: np.tanh(2.5 * real('sus1', hp_hz=300, semis=-2, cap=3.5)), ONE, -7),
    53: (recorded('ride', hp_hz=400, semis=4, cap=2.5), ONE, -9),
    55: (recorded('sus1', hp_hz=400, semis=5, cap=1.6), ONE, -7),
    57: (recorded('sus1', hp_hz=200, cap=4.5), ONE, -4),
    51: (recorded('ride', hp_hz=200, cap=3.0), ONE, -8),
    59: (recorded('ride', hp_hz=200, semis=-2, cap=3.0), ONE, -8),
}

CYMBALS_ELECTRONIC = {
    49: (lambda v, rng: e_cymbal(v, rng, 'crash'), ONE, -5),
    52: (lambda v, rng: e_cymbal(v, rng, 'china'), ONE, -8),
    53: (lambda v, rng: e_cymbal(v, rng, 'bell'), ONE, -10),
    55: (lambda v, rng: e_cymbal(v, rng, 'splash'), ONE, -8),
    57: (recorded('crash', hp_hz=300, semis=1, cap=4.5), ONE, -5),
    51: (lambda v, rng: e_cymbal(v, rng, 'ride'), ONE, -10),
    59: (recorded('ride', hp_hz=200, cap=3.0), ONE, -9),
}

# Cowbell: real, or the analog two-oscillator one.
COWBELL_REAL = {56: (recorded('cowbell', hp_hz=300), ONE, -10)}
COWBELL_808 = {56: (cowbell808, ONE, -10)}

# Lumora's effects keys: the EDM pack's files (s-kit-edm), not made again.
FX_KEYS = list(range(84, 101))
FX_FOLDER = 's-kit-edm'


# ---- The kits ---------------------------------------------------------------------------------------------------

def kit(name, program, tags, kick1, kick2, snare_, snare2, clap_, hats, toms, rim_='real', cymbals='real', cowbell='real', kick_level=0.0):
    """A kit's own keys (35-50 and the hats) from its designs; everything else is shared."""
    keys = {
        36: (lambda v, rng, k=kick1: kick(v, rng, **k), THREE, 0 + kick_level),
        35: (lambda v, rng, k=kick2: kick(v, rng, **k), THREE, -1 + kick_level),
        37: (lambda v, rng, s=rim_: rim(v, rng, s), TWO, -8),
        38: (lambda v, rng, s=snare_: snare(v, rng, **s), THREE, 0),
        39: (lambda v, rng, c=clap_: clap(v, rng, **c), THREE, -1),
        40: (lambda v, rng, s=snare2: snare(v, rng, **s), TWO, -1),
        42: (lambda v, rng, h=hats: hat(v, rng, 'closed', **h), THREE, -10),
        44: (lambda v, rng, h=hats: hat(v, rng, 'pedal', **h), TWO, -11),
        46: (lambda v, rng, h=hats: hat(v, rng, 'open', **h), TWO, -9),
    }
    style = toms.get('style', 'synth')
    base = toms.get('base', 90.0)
    for i, k in enumerate((41, 43, 45, 47, 48, 50)):
        keys[k] = (lambda v, rng, f=base * 2 ** (i * 3.5 / 12), d=toms.get('decay', 0.3): tom(v, rng, f, d, style), ONE, -4)
    return dict(name=name, program=program, tags=tags, own=keys, cymbals=cymbals, cowbell=cowbell)


K = KICK
S = SNARE
KITS = {
    's-kit-bigroom': kit('Big Room Kit', 24, ['big room', 'festival', 'edm', 'house'],
                         dict(end=50, sweep=430, sweep_t=0.009, body=0.15, sub=0.26, drive=4.5, click=0.8, room=0.12),
                         dict(end=46, sweep=300, body=0.2, sub=0.35, drive=3.0, click=0.5),
                         dict(tone=205, real='B', real_mix=0.5, room=0.22, space='plate', crack=0.8),
                         dict(tone=230, real='A', real_mix=0.6, room=0.3, space='hall', length=0.7),
                         dict(bursts=5, decay=0.18, real=('clapA', 'clapC', 'clapD'), room=0.3, space='plate'),
                         dict(scale=1.0, bright=1.05, decay=1.0), dict(base=95, decay=0.32)),
    's-kit-prog-house': kit('Progressive House Kit', 24, ['progressive house', 'house', 'edm'],
                            dict(end=52, sweep=330, body=0.14, sub=0.24, drive=3.0, click=0.6),
                            dict(end=48, sweep=280, body=0.18, sub=0.3, drive=2.5, click=0.4),
                            dict(tone=210, real='A', real_mix=0.5, room=0.2, space='plate'),
                            dict(tone=190, real='B', real_mix=0.3, room=0.25, space='room', crack=0.4),
                            dict(bursts=4, decay=0.15, real=('clapB', 'clapA'), room=0.26),
                            dict(scale=1.05, bright=1.1, decay=0.9, real_mix=0.25), dict(base=100, decay=0.3)),
    's-kit-future-house': kit('Future House Kit', 24, ['future house', 'house', 'edm', 'bass house'],
                              dict(end=55, sweep=420, sweep_t=0.007, body=0.11, sub=0.2, drive=4.0, click=0.9, click_f=4500),
                              dict(end=50, sweep=350, body=0.13, sub=0.22, drive=3.5, click=0.7),
                              dict(tone=230, real='B', real_mix=0.4, room=0.12, crack=0.9, sizzle=0.9, tight=0.8),
                              dict(tone=250, real='A', real_mix=0.35, room=0.1, tight=0.7),
                              dict(bursts=3, spacing=0.007, decay=0.1, real=('clapC',), room=0.15, space='room'),
                              dict(scale=1.12, bright=1.15, decay=0.8), dict(base=110, decay=0.22)),
    's-kit-deep-house': kit('Deep House Kit', 24, ['deep house', 'house', 'soulful'],
                            dict(end=50, sweep=250, sweep_t=0.014, body=0.2, sub=0.3, drive=2.0, click=0.35, tone=3500),
                            dict(end=47, sweep=200, body=0.22, sub=0.32, drive=1.6, click=0.25, tone=3000),
                            dict(tone=185, real='A', real_mix=0.6, room=0.2, sizzle=0.6, crack=0.5),
                            dict(tone=175, real='A', real_mix=0.4, room=0.18, length=0.45, tight=0.7),
                            dict(bursts=4, decay=0.16, real=('clapD', 'clapB'), real_mix=1.0, synth=0.35, room=0.25),
                            dict(scale=0.95, bright=0.9, decay=1.1, real_mix=0.5), dict(base=85, decay=0.35), rim_='real'),
    's-kit-tech-house': kit('Tech House Kit', 24, ['tech house', 'house', 'minimal'],
                            dict(end=50, sweep=300, sweep_t=0.008, body=0.12, sub=0.22, drive=3.5, click=0.7, punch=4.0),
                            dict(end=47, sweep=260, body=0.16, sub=0.28, drive=4.0, click=0.5),
                            dict(tone=215, real='B', real_mix=0.35, room=0.14, crack=0.7, tight=0.8),
                            dict(tone=240, real_mix=0.0, room=0.1, length=0.35, tight=0.6, sizzle=0.5),
                            dict(bursts=4, decay=0.12, real=('clapC', 'clapD'), room=0.18, space='room'),
                            dict(scale=1.08, bright=1.1, decay=0.85, real_mix=0.35), dict(base=100, decay=0.25), rim_='click', cowbell='808'),
    's-kit-techno': kit('Techno Kit', 24, ['techno', 'warehouse', 'industrial'],
                        dict(end=48, sweep=280, sweep_t=0.009, body=0.18, sub=0.34, drive=5.0, click=0.55, punch=4.5, room=0.18),
                        dict(end=45, sweep=200, sweep_t=0.012, body=0.24, sub=0.4, drive=6.0, click=0.4, style='909'),
                        dict(tone=190, real='B', real_mix=0.25, drive=2.6, room=0.25, space='plate', crack=0.9),
                        dict(tone=230, real_mix=0.0, drive=3.0, room=0.3, space='room', length=0.4, tight=0.7),
                        dict(bursts=4, decay=0.17, real=('clapA',), real_mix=0.7, synth=0.9, room=0.3, space='plate'),
                        dict(scale=1.0, bright=1.0, decay=1.05), dict(base=80, decay=0.38), rim_='808', cymbals='electronic', cowbell='808'),
    's-kit-melodic-techno': kit('Melodic Techno Kit', 24, ['melodic techno', 'techno', 'progressive'],
                                dict(end=49, sweep=260, sweep_t=0.011, body=0.2, sub=0.32, drive=3.0, click=0.45, room=0.15),
                                dict(end=46, sweep=200, body=0.22, sub=0.36, drive=2.4, click=0.35),
                                dict(tone=195, real='A', real_mix=0.4, room=0.32, space='hall', crack=0.5),
                                dict(tone=180, real='B', real_mix=0.3, room=0.35, space='plate', length=0.5),
                                dict(bursts=4, decay=0.15, real=('clapB',), real_mix=0.8, room=0.35, space='hall'),
                                dict(scale=0.98, bright=0.95, decay=1.0, real_mix=0.2), dict(base=85, decay=0.36), rim_='real', cymbals='electronic'),
    's-kit-trance': kit('Trance Kit', 24, ['trance', 'uplifting', 'psy'],
                        dict(end=50, sweep=400, sweep_t=0.008, body=0.12, sub=0.22, drive=4.0, click=0.85, click_f=4200),
                        dict(end=48, sweep=320, body=0.14, sub=0.24, drive=3.5, click=0.6),
                        dict(tone=215, real='B', real_mix=0.45, room=0.24, space='plate', crack=0.8),
                        dict(tone=240, real='A', real_mix=0.35, room=0.28, space='hall', length=0.5),
                        dict(bursts=4, decay=0.16, real=('clapA', 'clapB'), room=0.3, space='plate'),
                        dict(scale=1.1, bright=1.15, decay=0.9), dict(base=105, decay=0.28), cymbals='electronic'),
    's-kit-dubstep': kit('Dubstep Kit', 24, ['dubstep', 'bass music', 'edm'],
                         dict(end=50, sweep=380, sweep_t=0.009, body=0.18, sub=0.3, drive=4.5, click=0.75, punch=4.0),
                         dict(end=46, sweep=300, body=0.22, sub=0.4, drive=5.0, click=0.6),
                         dict(tone=180, modes=(1.0, 1.5, 2.2), real='B', real_mix=0.6, drive=2.4, room=0.3, space='plate', crack=1.0, sizzle=1.0, length=0.8),
                         dict(tone=210, real='A', real_mix=0.6, drive=2.0, room=0.35, space='hall', length=0.8),
                         dict(bursts=5, decay=0.2, real=('clapA', 'clapC', 'clapD'), room=0.3, space='plate'),
                         dict(scale=1.0, bright=1.05, decay=1.0, real_mix=0.3), dict(base=85, decay=0.36)),
    's-kit-riddim': kit('Riddim Kit', 24, ['riddim', 'dubstep', 'bass music'],
                        dict(end=52, sweep=450, sweep_t=0.007, body=0.12, sub=0.22, drive=6.0, click=0.9, punch=5.0),
                        dict(end=48, sweep=380, body=0.14, sub=0.26, drive=6.0, click=0.8, style='distorted'),
                        dict(tone=200, real='B', real_mix=0.45, drive=3.0, room=0.15, crack=1.1, sizzle=1.0, tight=0.8),
                        dict(tone=230, real_mix=0.2, drive=3.5, room=0.12, tight=0.6),
                        dict(bursts=3, spacing=0.007, decay=0.11, real=('clapC', 'clapD'), room=0.15, space='room'),
                        dict(scale=1.1, bright=1.1, decay=0.8), dict(base=90, decay=0.28), cymbals='electronic'),
    's-kit-dnb': kit('Drum & Bass Kit', 24, ['drum & bass', 'dnb', 'jungle', 'liquid'],
                     dict(end=55, sweep=350, sweep_t=0.007, body=0.1, sub=0.17, drive=3.0, click=0.85, click_f=4800, length=0.5),
                     dict(end=52, sweep=280, body=0.12, sub=0.2, drive=2.6, click=0.6, length=0.5),
                     dict(tone=240, modes=(1.0, 1.62, 2.4), real='B', real_mix=0.65, drive=2.2, room=0.2, space='room', crack=1.0, sizzle=1.0, tight=0.8),
                     dict(tone=260, real='A', real_mix=0.7, drive=1.8, room=0.22, length=0.45, tight=0.7),
                     dict(bursts=3, spacing=0.008, decay=0.12, real=('clapC',), room=0.2, space='room'),
                     dict(scale=1.05, bright=1.15, decay=0.75, real_mix=0.55), dict(base=120, decay=0.22, style='real'), cymbals='real'),
    's-kit-future-bass': kit('Future Bass Kit', 24, ['future bass', 'edm', 'pop'],
                             dict(end=52, sweep=340, sweep_t=0.009, body=0.15, sub=0.3, drive=3.0, click=0.6, room=0.1),
                             dict(end=48, sweep=280, body=0.18, sub=0.34, drive=2.5, click=0.45),
                             dict(tone=220, real='A', real_mix=0.5, room=0.3, space='plate', crack=0.8),
                             dict(tone=250, real='B', real_mix=0.45, room=0.35, space='hall', length=0.7),
                             dict(bursts=5, decay=0.2, real=('clapA', 'clapB', 'clapC'), room=0.35, space='hall'),
                             dict(scale=1.15, bright=1.2, decay=0.85), dict(base=100, decay=0.3), cymbals='electronic'),
    's-kit-trap-modern': kit('Modern Trap Kit', 25, ['trap', '808', 'hip hop', 'drill'],
                             dict(end=44, style='808', body=0.6, sub=1.2, drive=2.6, click=0.7, length=2.4, body_hold=0.04),
                             dict(end=58, sweep=300, sweep_t=0.007, body=0.1, sub=0.16, drive=3.5, click=0.8),
                             dict(tone=240, real='B', real_mix=0.5, drive=2.4, room=0.12, space='plate', crack=1.0, sizzle=1.0, tight=0.75),
                             dict(tone=260, real='A', real_mix=0.4, drive=2.0, room=0.1, length=0.4, tight=0.6),
                             dict(bursts=3, spacing=0.007, decay=0.09, real=('clapC', 'clapD'), room=0.12, space='room'),
                             dict(scale=1.18, bright=1.12, decay=0.9), dict(base=95, decay=0.4), rim_='808', cymbals='electronic', cowbell='808'),
    's-kit-hardstyle': kit('Hardstyle Kit', 24, ['hardstyle', 'hard dance', 'rawstyle'],
                           dict(end=50, sweep=500, sweep_t=0.008, body=0.15, sub=0.22, drive=7.0, click=0.9, style='distorted', length=0.55),
                           dict(end=48, sweep=420, body=0.16, sub=0.3, drive=8.0, click=0.8, style='distorted', length=0.7),
                           dict(tone=210, real='B', real_mix=0.4, drive=3.0, room=0.25, space='plate', crack=1.1, sizzle=1.0),
                           dict(tone=250, real_mix=0.2, drive=3.5, room=0.3, space='hall'),
                           dict(bursts=5, decay=0.17, real=('clapA', 'clapC', 'clapD'), room=0.3, space='plate'),
                           dict(scale=1.05, bright=1.1, decay=0.9), dict(base=95, decay=0.3), cymbals='electronic'),
    's-kit-electro-house': kit('Electro House Kit', 24, ['electro house', 'electro', 'edm'],
                               dict(end=54, sweep=420, sweep_t=0.007, body=0.12, sub=0.2, drive=5.0, click=0.9, click_f=4600),
                               dict(end=50, sweep=350, body=0.14, sub=0.24, drive=5.5, click=0.7),
                               dict(tone=225, real='B', real_mix=0.4, drive=2.6, room=0.2, space='plate', crack=1.0, sizzle=1.1),
                               dict(tone=255, real_mix=0.25, drive=3.0, room=0.18, length=0.4, tight=0.7),
                               dict(bursts=4, decay=0.14, real=('clapC', 'clapA'), room=0.24, space='plate'),
                               dict(scale=1.12, bright=1.15, decay=0.85), dict(base=105, decay=0.26), cymbals='electronic'),
    's-kit-bass-house': kit('Bass House Kit', 24, ['bass house', 'house', 'ukg', 'edm'],
                            dict(end=52, sweep=360, sweep_t=0.008, body=0.12, sub=0.2, drive=4.5, click=0.75, punch=4.0),
                            dict(end=48, sweep=300, body=0.16, sub=0.26, drive=4.0, click=0.55),
                            dict(tone=220, real='B', real_mix=0.4, drive=2.2, room=0.12, crack=0.9, tight=0.75),
                            dict(tone=245, real='A', real_mix=0.3, room=0.1, length=0.35, tight=0.6),
                            dict(bursts=3, spacing=0.008, decay=0.11, real=('clapC', 'clapD'), room=0.14, space='room'),
                            dict(scale=1.1, bright=1.12, decay=0.8, real_mix=0.3), dict(base=100, decay=0.24), rim_='click', cowbell='808'),
    's-kit-moombahton': kit('Moombahton Kit', 24, ['moombahton', 'reggaeton', 'latin', 'dembow'],
                            dict(end=53, sweep=320, sweep_t=0.009, body=0.15, sub=0.26, drive=3.5, click=0.7),
                            dict(end=49, sweep=260, body=0.18, sub=0.3, drive=3.0, click=0.5),
                            dict(tone=235, real='A', real_mix=0.55, room=0.15, crack=0.9, tight=0.8),
                            dict(tone=270, real='B', real_mix=0.4, room=0.12, length=0.35, tight=0.6),
                            dict(bursts=3, spacing=0.008, decay=0.12, real=('clapD', 'clapB'), room=0.16, space='room'),
                            dict(scale=1.05, bright=1.05, decay=0.9, real_mix=0.4), dict(base=110, decay=0.28, style='real'), rim_='real'),
    's-kit-garage': kit('UK Garage Kit', 24, ['uk garage', 'ukg', '2-step', 'speed garage'],
                        dict(end=54, sweep=300, sweep_t=0.008, body=0.11, sub=0.2, drive=3.0, click=0.6, length=0.5),
                        dict(end=50, sweep=260, body=0.13, sub=0.24, drive=2.6, click=0.5, length=0.5),
                        dict(tone=230, real='A', real_mix=0.55, room=0.14, crack=0.8, tight=0.75),
                        dict(tone=260, real='B', real_mix=0.45, room=0.12, length=0.35, tight=0.6),
                        dict(bursts=3, spacing=0.0075, decay=0.1, real=('clapC',), room=0.15, space='room'),
                        dict(scale=1.12, bright=1.1, decay=0.75, real_mix=0.45), dict(base=110, decay=0.24), rim_='real'),
    's-kit-afro-house': kit('Afro House Kit', 24, ['afro house', 'house', 'tribal', 'organic'],
                            dict(end=50, sweep=260, sweep_t=0.012, body=0.18, sub=0.3, drive=2.4, click=0.45, tone=4000),
                            dict(end=47, sweep=220, body=0.2, sub=0.32, drive=2.0, click=0.35, tone=3500),
                            dict(tone=200, real='A', real_mix=0.65, room=0.22, crack=0.6, sizzle=0.7),
                            dict(tone=185, real='B', real_mix=0.5, room=0.2, length=0.45, tight=0.7),
                            dict(bursts=4, decay=0.15, real=('clapD', 'clapB'), real_mix=1.0, synth=0.4, room=0.25),
                            dict(scale=0.95, bright=0.92, decay=1.0, real_mix=0.6), dict(base=100, decay=0.3, style='real'), rim_='real'),
    's-kit-lofi': kit('Lo-fi Chill Kit', 24, ['lo-fi', 'chill', 'hip hop', 'boom bap'],
                      dict(end=52, sweep=220, sweep_t=0.012, body=0.16, sub=0.22, drive=2.0, click=0.3, style='lofi', tone=3000),
                      dict(end=48, sweep=180, body=0.2, sub=0.26, drive=1.6, click=0.25, style='lofi', tone=2500),
                      dict(tone=190, real='A', real_mix=0.8, drive=1.4, room=0.25, space='room', crack=0.4, sizzle=0.5),
                      dict(tone=175, real='B', real_mix=0.8, drive=1.3, room=0.28, length=0.5),
                      dict(bursts=3, decay=0.12, real=('clapD',), real_mix=1.0, synth=0.3, room=0.2, space='room', bright=0.8),
                      dict(scale=0.9, bright=0.8, decay=1.0, real_mix=0.8), dict(base=95, decay=0.3, style='real'), rim_='real'),
    's-kit-analog-808': kit('Analog 808 Kit', 25, ['808', 'analog', 'drum machine', 'hip hop', 'trap'],
                            dict(end=46, style='808', body=0.5, sub=0.9, drive=1.8, click=0.45, length=1.9, body_hold=0.03),
                            dict(end=41, style='808', body=0.7, sub=1.4, drive=2.2, click=0.4, length=2.8, body_hold=0.04),
                            dict(tone=238, modes=(1.0, 2.08, 0.0), real_mix=0.0, drive=1.3, room=0.08, crack=0.2, sizzle=0.9, wires=0.1, length=0.45),
                            dict(tone=300, modes=(1.0, 2.08, 0.0), real_mix=0.0, drive=1.3, room=0.08, crack=0.2, sizzle=1.0, wires=0.07, length=0.35),
                            dict(bursts=4, spacing=0.01, decay=0.13, real=(), synth=1.0, room=0.14, space='room'),
                            dict(scale=1.0, bright=1.0, decay=1.0, noise=0.2), dict(base=95, decay=0.4), rim_='808', cymbals='electronic', cowbell='808'),
    's-kit-analog-909': kit('Analog 909 Kit', 24, ['909', 'analog', 'drum machine', 'house', 'techno'],
                            dict(end=52, sweep=300, sweep_t=0.01, body=0.14, sub=0.22, drive=3.5, click=0.5, style='909'),
                            dict(end=48, sweep=240, body=0.18, sub=0.3, drive=3.0, click=0.4, style='909'),
                            dict(tone=185, modes=(1.0, 1.5, 0.0), real_mix=0.0, drive=1.8, room=0.1, crack=0.9, sizzle=1.1, wires=0.14, length=0.5),
                            dict(tone=210, modes=(1.0, 1.5, 0.0), real_mix=0.0, drive=2.2, room=0.1, crack=1.0, sizzle=1.2, wires=0.1, length=0.4),
                            dict(bursts=4, spacing=0.011, decay=0.16, real=(), synth=1.0, room=0.18, space='room'),
                            dict(scale=1.25, bright=1.2, decay=0.9, noise=0.6), dict(base=100, decay=0.32), rim_='click', cymbals='electronic'),
    # New versions of the kits of the EDM pack (same ids: styles that use them get the better drums).
    's-kit-edm': kit('EDM Kit', 24, ['edm', 'house', 'big room', 'dance', 'risers', 'fx'],
                     dict(end=50, sweep=400, sweep_t=0.009, body=0.15, sub=0.27, drive=4.0, click=0.75, room=0.1),
                     dict(end=52, sweep=300, sweep_t=0.01, body=0.12, sub=0.2, drive=3.0, click=0.6, style='909'),
                     dict(tone=205, real='B', real_mix=0.5, room=0.2, space='plate', crack=0.8),
                     dict(tone=225, real='A', real_mix=0.5, room=0.22, space='plate'),
                     dict(bursts=4, decay=0.16, real=('clapA', 'clapB'), room=0.26, space='plate'),
                     dict(scale=1.05, bright=1.08, decay=0.95), dict(base=95, decay=0.3)),
    's-kit-trap': kit('Trap Kit', 25, ['trap', '808', 'hip hop', 'risers', 'fx'],
                      dict(end=43, style='808', body=0.55, sub=1.0, drive=2.4, click=0.65, length=2.2, body_hold=0.04),
                      dict(end=39, style='808', body=0.7, sub=1.4, drive=2.8, click=0.6, length=2.8, body_hold=0.04),
                      dict(tone=235, real='B', real_mix=0.5, drive=2.2, room=0.14, space='plate', crack=1.0, sizzle=1.0, tight=0.75),
                      dict(tone=255, real='A', real_mix=0.45, drive=2.0, room=0.12, length=0.4, tight=0.65),
                      dict(bursts=3, spacing=0.007, decay=0.09, real=('clapC', 'clapD'), room=0.12, space='room'),
                      dict(scale=1.18, bright=1.12, decay=0.9), dict(base=95, decay=0.4), rim_='808', cymbals='electronic', cowbell='808'),
    # An acoustic studio kit from real recordings, for the Standard Kit's place.
    's-kit-standard': None,
}


def standard_kit():
    """The Standard Kit, new: real recordings of a studio kit (CC0), lightly processed."""
    def realkick(v, rng):
        x = real(('bd1', 'bd2', 'bd3')[0 if v < 0.3 else 1 if v < 0.8 else 2], hp_hz=30)
        x = peq(x, 60, 3.0, 1.0, fs=SR)
        x = peq(x, 350, -3.0, 1.2, fs=SR)
        x = peq(x, 4000, 3.0, 1.0, fs=SR)
        return trim_tail(compress(x, -12, 3, 0.003, 0.1, fs=SR), -60, fade=0.05, cap=1.2)

    def realsnare(layer):
        def f(v, rng):
            x = real((layer + '1', layer + '2', layer + '3')[0 if v < 0.3 else 1 if v < 0.8 else 2], hp_hz=80)
            x = peq(x, 200, 1.5, 1.0, fs=SR)
            x = compress(x, -14, 3, 0.002, 0.08, fs=SR)
            x = x + 0.14 * (reverb(x, ir('room'), 1.0, SR)[: len(x)] - x)
            return trim_tail(x, -60, fade=0.05, cap=1.0)
        return f

    def realhat(kind):
        def f(v, rng):
            name = {'closed': ('hhC1', 'hhC2', 'hhC3')[0 if v < 0.3 else 1 if v < 0.8 else 2], 'pedal': 'hhP', 'open': 'hhO'}[kind]
            return real(name, hp_hz=300, cap=2.5 if kind == 'open' else None)
        return f

    keys = {
        36: (realkick, THREE, 0),
        35: (lambda v, rng: kick(v, rng, end=55, sweep=200, sweep_t=0.012, body=0.16, sub=0.24, drive=1.8, click=0.5, tone=4500, room=0.1), THREE, -1),
        37: (lambda v, rng: rim(v, rng, 'real'), TWO, -8),
        38: (realsnare('snB'), THREE, 0),
        39: (lambda v, rng: clap(v, rng, bursts=4, decay=0.13, real=('clapA', 'clapB'), synth=0.3, room=0.18, space='room'), THREE, -2),
        40: (realsnare('snA'), THREE, -1),
        42: (realhat('closed'), THREE, -10),
        44: (realhat('pedal'), TWO, -11),
        46: (realhat('open'), TWO, -9),
    }
    for i, k in enumerate((41, 43, 45, 47, 48, 50)):
        keys[k] = (lambda v, rng, f=90 * 2 ** (i * 3.5 / 12): tom(v, rng, f, 0.3, 'real'), ONE, -4)
    return dict(name='Standard Kit', program=0, tags=['acoustic', 'pop', 'rock', 'live'], own=keys, cymbals='real', cowbell='real')


KITS['s-kit-standard'] = standard_kit()

# Folders of the new versions of existing kits (the old files stay for the old pack's manifest).
FOLDER = {'s-kit-edm': 's-kit-edm-v2', 's-kit-trap': 's-kit-trap-v2', 's-kit-standard': 's-kit-standard-v2'}
UPGRADES = set(FOLDER)

KICK_LEVEL = -15.0
LAYER_DB = {40: -6.0, 70: -3.0, 85: -2.5, 120: 0.0}


def shared_keys(k):
    out = dict(PERC)
    out.update(CYMBALS_REAL if k['cymbals'] == 'real' else CYMBALS_ELECTRONIC)
    out.update(COWBELL_REAL if k['cowbell'] == 'real' else COWBELL_808)
    return out


def shared_folder(key, k):
    if key in PERC:
        return SHARED + '/perc'
    if key == 56:
        return SHARED + ('/cowbell' if k['cowbell'] == 'real' else '/cowbell-808')
    return SHARED + ('/cymbals' if k['cymbals'] == 'real' else '/cymbals-e')


# ---- Rendering ---------------------------------------------------------------------------------------------------

def seed_for(*parts):
    return int(hashlib.sha256('|'.join(map(str, parts)).encode()).hexdigest()[:12], 16)


def v_of(layers, vel):
    return 1.0 if len(layers) == 1 else (vel - 40) / 80


def render_job(job):
    folder, sid, key, vel = job
    k = KITS[sid]
    piece = k['own'].get(key) or shared_keys(k)[key]
    rng = np.random.default_rng(seed_for(folder, key, vel))
    x = piece[0](v_of(piece[1], vel), rng)
    x = E.dc_block(stereo(x))
    x = trim_onset(x)
    return dict(folder=folder, sid=sid, key=key, vel=vel, rel=piece[2], audio=np.ascontiguousarray(x, dtype=np.float64))


def level(r):
    """A kit keeps its own balance: every piece is set to its level relative to the kick (as make-edm.py)."""
    target = KICK_LEVEL + r['rel'] + LAYER_DB.get(r['vel'], 0.0)
    lvl = E.loudness(r['audio'], None, window=0)
    a = r['audio'] * (10 ** (target / 20) / max(lvl, 1e-9))
    pk = np.abs(a).max()
    if pk > CEILING:
        over = 20 * np.log10(pk / CEILING)
        lim = min(over, 9.0)
        a = E.limit(a, CEILING * 10 ** ((over - lim) / 20) * 0.995)
        a *= min(1.0, CEILING / np.abs(a).max())
    r['audio'] = a


def write(r):
    pcm = E.to_pcm16(r['audio'], np.random.default_rng(seed_for('dither', r['folder'], r['key'], r['vel'])))
    name = f"{r['key']}-{r['vel']}"
    for base in (OUT, HQ):
        os.makedirs(os.path.join(base, r['folder']), exist_ok=True)
    with open(os.path.join(HQ, r['folder'], name + '.wav'), 'wb') as f:
        f.write(E.wav_bytes(pcm))
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', str(pcm.shape[1]), '-i', '-', '-map_metadata', '-1',
         '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libmp3lame', '-q:a', '4',
         os.path.join(OUT, r['folder'], name + '.mp3')],
        input=pcm.tobytes(), check=True,
    )
    return dict(file=f"{r['folder']}/{name}.mp3", master=f"{r['folder']}/{name}.wav", frames=int(len(pcm)), ch=int(pcm.shape[1]),
                pcm=hashlib.sha256(pcm.tobytes()).hexdigest()[:16])


def jobs_for(ids):
    jobs = set()
    for sid in ids:
        k = KITS[sid]
        for key, piece in k['own'].items():
            for v in piece[1]:
                jobs.add((FOLDER.get(sid, sid), sid, key, v))
        for key, piece in shared_keys(k).items():
            for v in piece[1]:
                jobs.add((shared_folder(key, k), sid, key, v))
    # A shared file is made once (by the first kit that needs it).
    seen = {}
    for j in sorted(jobs):
        seen.setdefault((j[0], j[2], j[3]), j)
    return list(seen.values())


def fx_layers():
    """Lumora's effects keys: the EDM pack's files, from its manifest."""
    with open(os.path.join(OUT, 'edm-manifest.json')) as f:
        m = json.load(f)
    s = next(x for x in m['sounds'] if x['id'] == FX_FOLDER)
    return {z['root']: z for z in s['zones'] if z['root'] in FX_KEYS}


def kit_entry(sid, files, fx):
    k = KITS[sid]
    zones = []
    keys = sorted(set(k['own']) | set(shared_keys(k)))
    for key in keys:
        piece = k['own'].get(key) or shared_keys(k)[key]
        folder = FOLDER.get(sid, sid) if key in k['own'] else shared_folder(key, k)
        layers = []
        for v, (vlo, vhi) in zip(piece[1], E.ranges(list(piece[1]), 1, 127)):
            f = files[(folder, key, v)]
            layers.append(dict(vel=v, vlo=vlo, vhi=vhi, file=f['file'], master=f['master'], frames=f['frames'], ch=f['ch'], pcm=f['pcm']))
        zones.append(dict(root=key, lo=key, hi=key, layers=layers))
    for key in FX_KEYS:
        if key in fx:
            zones.append(json.loads(json.dumps(fx[key])))
    h = hashlib.sha256()
    for z in zones:
        for l in z['layers']:
            h.update(json.dumps(l, sort_keys=True).encode())
    return dict(id=sid, kind='drums', name=k['name'], program=k['program'], zones=zones, hash=h.hexdigest()[:16])


# ---- Measuring (before and after) ----------------------------------------------------------------------------------

def metrics(x):
    """Numbers a mixing engineer looks at: loudness (as the kits are leveled), peak, crest factor, attack
    time (10 % to 90 % of the peak envelope), decay to -20 dB, and the share of energy in the bands that
    make a kick or a snare."""
    m = x.mean(axis=1) if x.ndim == 2 else x
    # Envelope: the analytic signal's magnitude (no dips at a low kick's zero crossings), smoothed 2 ms.
    envl = np.convolve(np.abs(signal.hilbert(m)), np.ones(88) / 88, mode='same')
    pk_i = int(np.argmax(envl))
    pk = envl[pk_i]
    i10 = int(np.argmax(envl > 0.1 * pk))
    i90 = int(np.argmax(envl > 0.9 * pk))
    after = envl[pk_i:]
    d20 = int(np.argmax(after < pk * 0.1)) if np.any(after < pk * 0.1) else len(after)
    first = m[: int(0.1 * SR)]
    crest = 20 * np.log10(np.abs(first).max() / (np.sqrt(np.mean(first ** 2)) + 1e-12) + 1e-12)

    def shares(seg):
        # No fade-in on the window: the transient at the start must count. A short fade-out only.
        w = np.ones(len(seg))
        k = max(1, len(seg) // 10)
        w[-k:] = np.hanning(2 * k)[k:]
        sp = np.abs(np.fft.rfft(seg * w, n=max(len(seg), 8192))) ** 2
        fr = np.fft.rfftfreq(max(len(seg), 8192), 1 / SR)
        return sp, fr, sp.sum() + 1e-20

    spec, f, tot = shares(m[: int(0.5 * SR)])
    s30, f30, t30 = shares(m[: int(0.03 * SR)])

    def band(lo, hi):
        return 10 * np.log10(spec[(f >= lo) & (f < hi)].sum() / tot + 1e-12)

    return dict(loud=20 * np.log10(E.loudness(stereo(x), None, window=0) + 1e-12), peak=20 * np.log10(np.abs(x).max() + 1e-12),
                crest=crest, attack_ms=(i90 - i10) / SR * 1000, decay20_ms=d20 / SR * 1000,
                sub=band(40, 70), punch=band(90, 130), body=band(170, 260), crack=band(1000, 2200), click=band(3000, 5500), sizzle=band(5000, 9000),
                click30=10 * np.log10(s30[(f30 >= 3000) & (f30 < 5500)].sum() / t30 + 1e-12))


def read_wav(path):
    x, sr = sf.read(path, always_2d=True, dtype='float64')
    return x


def measure():
    """Old kits (masters of the GM, EDM and Pro packs) against the new ones, key by key."""
    rows = []
    old = {'s-kit-standard': 's-kit-standard', 's-pro-kit': 's-pro-kit', 's-kit-electronic': 's-kit-electronic', 's-kit-edm (old)': 's-kit-edm',
           's-kit-trap (old)': 's-kit-trap', 's-kit-808 (GM)': 's-kit-808'}
    for label, folder in old.items():
        d = os.path.join(HQ, folder)
        if not os.path.isdir(d):
            continue
        for key in (36, 38, 39, 42):
            cands = sorted([f for f in os.listdir(d) if f.startswith(f'{key}-')], key=lambda f: int(f.split('-')[1][:-4]))
            if cands:
                rows.append((label, key, metrics(read_wav(os.path.join(d, cands[-1])))))
    man = os.path.join(HQ, MANIFEST)
    if os.path.exists(man):
        with open(man) as f:
            m = json.load(f)
        for s in m['sounds']:
            for z in s['zones']:
                if z['root'] in (36, 38, 39, 42):
                    rows.append((s['id'] + (' (new)' if s['id'] in UPGRADES else ''), z['root'], metrics(read_wav(os.path.join(HQ, z['layers'][-1]['master'])))))
    names = {36: 'kick', 38: 'snare', 39: 'clap', 42: 'hat'}
    cols = ['loud', 'peak', 'crest', 'attack_ms', 'decay20_ms', 'sub', 'punch', 'body', 'crack', 'click', 'sizzle', 'click30']
    print(f"{'kit':28s} {'piece':6s} " + ' '.join(f'{c:>9s}' for c in cols))
    out = []
    for label, key, mt in sorted(rows, key=lambda r: (r[1], r[0])):
        print(f'{label:28s} {names[key]:6s} ' + ' '.join(f'{mt[c]:9.1f}' for c in cols))
        out.append(dict(kit=label, piece=names[key], **{c: round(mt[c], 2) for c in cols}))
    return out


# ---- Keyboard pack ------------------------------------------------------------------------------------------------

README = """Lumora Producer EDM drum kits for the keyboard
==============================================

One folder per kit: 44.1 kHz 16-bit WAV files, one per key and velocity layer, named
<MIDI note>-<note>-v<velocity>.wav (middle C, MIDI note 60, is C3 as on Yamaha keyboards). Each file
carries its key and velocity range in an `inst` chunk and its root in a `smpl` chunk; the ranges are
also listed below. The keys follow the General MIDI drum map (35/36 kick, 38/40 snare, 39 clap,
42/44/46 hi-hats, 41-50 toms, 49/57 crash, 51/59 ride and the percussion up to 83), so styles play
the right drum on every key. Keys 84-100 are Lumora's effects keys (riser, impact, ...).

Free to use for anything: Lumora's own designs and public-domain (CC0) recordings, see
EDM-KITS-CREDITS.md.

"""


def keyboard_zip(entries):
    text = [README]
    os.makedirs(os.path.dirname(KEYBOARD_ZIP), exist_ok=True)
    with zipfile.ZipFile(KEYBOARD_ZIP + '.part', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(CREDITS, 'EDM-KITS-CREDITS.md')
        for e in entries:
            folder = e['name'].replace('/', '-').replace('&', 'and')
            text.append(f"\n{folder}  ({e['id']})\n")
            for zone in e['zones']:
                for l in zone['layers']:
                    pcm = E.master_pcm(os.path.join(HQ, l['master']))
                    key = zone['lo']
                    name = f"{key:03d}-{E.note_name(key)}-v{l['vel']:03d}.wav"
                    z.writestr(f'{folder}/{name}', E.wav_bytes(pcm, zone['root'], zone['lo'], zone['hi'], l['vlo'], l['vhi']))
                    text.append(f"  {name}  key {E.note_name(key)}  velocity {l['vlo']}-{l['vhi']}\n")
        z.writestr('README.txt', ''.join(text))
    os.replace(KEYBOARD_ZIP + '.part', KEYBOARD_ZIP)


def main():
    args = sys.argv[1:]
    if args == ['--measure']:
        out = measure()
        if os.environ.get('KITS_REPORT'):
            with open(os.environ['KITS_REPORT'], 'w') as f:
                json.dump(out, f, indent=1)
        return
    ids = list(KITS)
    want = set()
    for a in args:
        hit = [c for c in (a, f's-kit-{a}') if c in ids]
        if not hit:
            sys.exit(f'unknown kit: {a} (kits: {", ".join(ids)})')
        want.add(hit[0])
    todo = [i for i in ids if not want or i in want]
    for d in (CACHE, OUT, HQ):
        os.makedirs(d, exist_ok=True)
    for name in SOURCES:
        fetch(name)
    jobs = jobs_for(todo)
    with ProcessPoolExecutor(max_workers=int(os.environ.get('KITS_WORKERS', min(3, os.cpu_count() or 2)))) as pool:
        results = list(pool.map(render_job, jobs, chunksize=1))
    folders = {r['folder'] for r in results}
    for fo in folders:
        if not fo.startswith(SHARED) or not want:
            for base in (OUT, HQ):
                shutil.rmtree(os.path.join(base, fo), ignore_errors=True)
    files = {}
    for r in results:
        level(r)
        files[(r['folder'], r['key'], r['vel'])] = write(r)
    path = os.path.join(OUT, MANIFEST)
    old = {}
    if os.path.exists(path) and want:
        with open(path) as f:
            man = json.load(f)
        old = {e['id']: e for e in man['sounds']}
        for e in man['sounds']:
            for z in e['zones']:
                for l in z['layers']:
                    fo, name = l['file'].rsplit('/', 1)
                    files.setdefault((fo, z['root'], l['vel']), l)
    fx = fx_layers()
    for sid in todo:
        old[sid] = kit_entry(sid, files, fx)
    entries = [old[i] for i in ids if i in old]
    # Bytes: every file once (kits share files).
    used = {l['file'] for e in entries for z in e['zones'] for l in z['layers'] if not l['file'].startswith(FX_FOLDER + '/')}
    app_bytes = sum(os.path.getsize(os.path.join(OUT, u)) for u in used)
    version = hashlib.sha256(''.join(e['hash'] for e in entries).encode()).hexdigest()[:12]
    man = dict(format=1, version=version, sampleRate=SR, bytes=app_bytes,
               source='Lumora EDM drum kits: Lumora designs and public-domain (CC0) recordings, see EDM-KITS-CREDITS.md', sounds=entries)
    for d in (OUT, HQ):
        with open(os.path.join(d, MANIFEST), 'w') as f:
            json.dump(man, f, separators=(',', ':'))
        shutil.copyfile(CREDITS, os.path.join(d, 'EDM-KITS-CREDITS.md'))
    keyboard_zip(entries)
    for e in entries:
        print(f"{e['id']:24s} {e['name']:24s} {len(e['zones'])} keys")
    print(f'{len(entries)} kits; app files {app_bytes / 1e6:.1f} MB (new files only), keyboard pack {os.path.getsize(KEYBOARD_ZIP) / 1e6:.1f} MB; version {version}')


if __name__ == '__main__':
    main()
