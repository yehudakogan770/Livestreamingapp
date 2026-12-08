#!/usr/bin/env python3
"""Lumora Producer's EDM pack: risers, impacts, DJ effects, EDM drum kits, supersaws, saw brass, plucks,
house piano, synth keys, basses (dark, reese, 808, 808 glide) and pads, as sampled sounds in the same
format as the General MIDI bank (producer/tools/make-samples.py).

    pip install numpy scipy numba soundfile          (ffmpeg with libmp3lame must be on the PATH)
    python3 producer/tools/make-edm.py                # everything
    python3 producer/tools/make-edm.py supersaw kit-edm   # some (the "s-" / "s-edm-" prefix is optional)

Where the sounds come from
--------------------------
- Recorded, public domain (CC0) material, downloaded at pinned commits from GitHub by this script (see
  SOURCES and docs/producer-samples/EDM-CREDITS.md): real hand claps, shakers, cymbals and crashes,
  drum-machine rimshots, toms, cowbell and claves. They are trimmed to the transient, cleaned (DC,
  subsonics), layered with designed parts and leveled; some are used as layers inside the effects
  (the reverse cymbal is a real suspended cymbal played backwards, the riser carries a real cymbal swell).
- Everything else is designed here offline, the way a sound designer would build it in a studio synth,
  at 88.2 kHz (2x oversampling) with 64-bit float math and brought down to 44.1 kHz with a
  linear-phase filter: PolyBLEP oscillators; 7-9 voice supersaws with random phases, stereo spread and
  slow analog drift; a nonlinear 4-pole ladder filter and zero-delay-feedback state-variable filters
  with envelopes; tanh saturation; stereo chorus; feed-forward compression; convolution reverb with a
  dense, frequency-dependent decaying impulse response; additive synthesis (house piano: stretched
  partials, two strings per note, hammer noise).
- Sustained sounds loop perfectly: every oscillator, drift and chorus rate is tuned to a whole number of
  cycles in the loop (the fundamental stays within 0.05 cent of true pitch), so the audio is exactly
  periodic once the envelopes have settled; the loop starts on a rising zero crossing and no crossfade
  is needed (the seam error is checked and printed).

Output (the layout, file names and manifest format of make-samples.py, format 1)
----------------------------------------------------------------------------
docs/producer-samples/<sound-id>/<root>-<vel>.mp3   app playback copies (LAME VBR V1, 44.1 kHz)
docs/producer-samples/edm-manifest.json            the EDM sounds' manifest (merged into manifest.json
                                                   by make-samples.py / the app, same format)
docs/producer-hq/<sound-id>/<root>-<vel>.flac      lossless masters for keyboard export (16-bit TPDF
                                                   dither, 44.1 kHz), the MP3s are encoded from these
docs/producer-hq/edm-manifest.json                 the same manifest
EDM-CREDITS.md in both folders                     every recorded source, its license and URL

Levels: every file peaks at or below -1 dBFS; one-shots start on their first sample of sound (no
silence before the transient). Melodic sounds are leveled with the same ear-weighted RMS as the GM bank.
"""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf
from numba import njit
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'docs', 'producer-samples')
HQ = os.path.join(ROOT, 'docs', 'producer-hq')
CACHE = os.environ.get('LUMORA_EDM_CACHE', os.path.join(os.path.expanduser('~'), '.cache', 'lumora-edm-sources'))
SR = 44100
OS = 4
FS = SR * OS

TARGET = 10 ** (-20 / 20)  # ear-weighted RMS of melodic sounds (as make-samples.py)
CEILING = 10 ** (-1 / 20)  # peak ceiling, -1 dBFS

# ---- Recorded sources (all CC0 1.0 / public domain) -----------------------------------

STARGATE = ('stargatedaw/stargate-sample-pack', 'dbfd6ec52d4ed53b60bdbea5fc6adf295127c027')
VCSL = ('sgossner/VCSL', 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e')

SOURCES = {
    # Real hand claps (a group of people clapping; and single claps), Versilian Community Sample Library
    'clap1': (VCSL, 'Idiophones/Struck Idiophones/Claps/Clap_rr1.wav'),
    'clap2': (VCSL, 'Idiophones/Struck Idiophones/Claps/Clap_rr2.wav'),
    'clap3': (VCSL, 'Idiophones/Struck Idiophones/Claps/Clap_rr3.wav'),
    'clap5': (VCSL, 'Idiophones/Struck Idiophones/Claps/Clap_rr5.wav'),
    'solo-clap': (VCSL, 'Idiophones/Struck Idiophones/Claps/SoloClap_vl4.wav'),
    # Real shakers
    'shaker1': (VCSL, 'Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr1_Mid.wav'),
    'shaker2': (VCSL, 'Idiophones/Struck Idiophones/Shaker, Large/LShaker_Hit_rr2_Mid.wav'),
    # Real cymbals
    'sus-hit': (VCSL, 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_hit_fff1.wav'),
    'sus-swell': (VCSL, 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_cresc_7.5s.wav'),
    'sus-swell-short': (VCSL, 'Idiophones/Struck Idiophones/Suspended Cymbal 1/susCymb1_cresc_1.5s.wav'),
    'crash': (STARGATE, 'freesound/drums/cymbal/crash/104210__minorr__crash-paiste-pst5-17-left-ff.wav'),
    # Real snare (studio recording), used as a layer
    'snare-real': (STARGATE, 'sgossner/VCSL/Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v5_rr1_Mid.wav'),
    # Drum machines (CC0): TR-808 rimshot, Studio Electronics SE-1 rim, Fugue State Audio 808-style kit
    'rim-808': (STARGATE, 'freesound/drums/rimshot/455640__uberproduktion__fd808a-rimshot.wav'),
    'rim-se1': (STARGATE, 'freesound/drums/rimshot/511382__pjhedman__se1-rim.wav'),
    'tom-lo': (STARGATE, 'fugue-state-audio/drums/toms/x0xproc1-lotom.wav'),
    'tom-mid': (STARGATE, 'fugue-state-audio/drums/toms/x0xproc1-midtom.wav'),
    'tom-hi': (STARGATE, 'fugue-state-audio/drums/toms/x0xproc1-hitom.wav'),
    'cowbell': (STARGATE, 'fugue-state-audio/drums/percussion/x0xproc2-cowbell.wav'),
    'claves': (STARGATE, 'fugue-state-audio/drums/percussion/x0xproc2-claves.wav'),
    'ride': (STARGATE, 'fugue-state-audio/drums/cymbals/x0xproc1-ride.wav'),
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


# ---- DSP -------------------------------------------------------------------------------


def hz(key):
    return 440.0 * 2 ** ((key - 69) / 12)


def tvec(n, fs=FS):
    return np.arange(n) / fs


_DOWN = None


def down(x):
    """Oversampled rate -> 44.1 kHz through a linear-phase low-pass that is flat to 19.5 kHz and
    down by more than 100 dB from 22.05 kHz, so nothing folds back."""
    global _DOWN
    if _DOWN is None:
        _DOWN = signal.remez(96 * OS + 1, [0, 19500, 22050, FS / 2], [1, 0], weight=[1, 400], fs=FS)
    return signal.resample_poly(x, 1, OS, axis=0, window=_DOWN * OS)


def up(x):
    return signal.resample_poly(x, OS, 1, axis=0, window=('kaiser', 9.0))


def saw(freq, fs=FS, phase0=0.0):
    """PolyBLEP sawtooth; freq is a number or a per-sample array (Hz)."""
    inc = np.broadcast_to(np.asarray(freq, dtype=np.float64) / fs, np.shape(freq)).copy()
    ph = np.mod(phase0 + np.cumsum(inc) - inc[0], 1.0)
    y = 2.0 * ph - 1.0
    m = ph < inc
    t = ph[m] / inc[m]
    y[m] -= t + t - t * t - 1.0
    m = ph > 1.0 - inc
    t = (ph[m] - 1.0) / inc[m]
    y[m] -= t * t + t + t + 1.0
    return y


def pulse(freq, width=0.5, fs=FS, phase0=0.0):
    """Band-limited pulse as the difference of two PolyBLEP saws."""
    return 0.5 * (saw(freq, fs, phase0) - saw(freq, fs, np.mod(phase0 + width, 1.0)))


def sine(freq, fs=FS, phase0=0.0):
    inc = np.asarray(freq, dtype=np.float64) / fs
    if inc.ndim == 0:
        raise ValueError('pass an array of frequencies')
    return np.sin(2 * np.pi * (phase0 + np.cumsum(inc) - inc[0]))


def phase_of(freq, fs=FS):
    inc = np.asarray(freq, dtype=np.float64) / fs
    return 2 * np.pi * (np.cumsum(inc) - inc[0])


@njit(cache=True)
def _svf(x, fc, q, fs, mode):
    y = np.empty_like(x)
    ic1 = 0.0
    ic2 = 0.0
    k = 1.0 / q
    for n in range(x.shape[0]):
        f = min(fc[n], fs * 0.45)
        g = np.tan(np.pi * f / fs)
        a1 = 1.0 / (1.0 + g * (g + k))
        a2 = g * a1
        a3 = g * a2
        v3 = x[n] - ic2
        v1 = a1 * ic1 + a2 * v3
        v2 = ic2 + a2 * ic1 + a3 * v3
        ic1 = 2.0 * v1 - ic1
        ic2 = 2.0 * v2 - ic2
        if mode == 0:
            y[n] = v2
        elif mode == 1:
            y[n] = v1 * k
        else:
            y[n] = x[n] - k * v1 - v2
    return y


def svf(x, fc, q=0.707, mode='lp', fs=FS):
    """Zero-delay-feedback state-variable filter (Cytomic); fc can vary per sample. Stereo aware."""
    md = {'lp': 0, 'bp': 1, 'hp': 2}[mode]
    if x.ndim == 2:
        return np.stack([svf(x[:, c], fc, q, mode, fs) for c in range(x.shape[1])], axis=1)
    fcv = np.broadcast_to(np.asarray(fc, dtype=np.float64), x.shape).copy()
    return _svf(np.ascontiguousarray(x, dtype=np.float64), fcv, float(q), float(fs), md)


@njit(cache=True)
def _ladder(x, fc, res, fs, drive):
    y = np.empty_like(x)
    s1 = s2 = s3 = s4 = 0.0
    t1 = t2 = t3 = t4 = 0.0
    comp = 1.0 + 0.9 * res
    for n in range(x.shape[0]):
        f = min(fc[n], fs * 0.42)
        g = 1.0 - np.exp(-2.0 * np.pi * f / fs)
        u = np.tanh(drive * x[n] * comp - 4.0 * res * s4)
        s1 += g * (u - t1)
        t1 = np.tanh(s1)
        s2 += g * (t1 - t2)
        t2 = np.tanh(s2)
        s3 += g * (t2 - t3)
        t3 = np.tanh(s3)
        s4 += g * (t3 - t4)
        t4 = np.tanh(s4)
        y[n] = s4 / drive
    return y


def ladder(x, fc, res=0.2, drive=0.6, fs=FS):
    """Nonlinear 4-pole transistor-ladder low-pass (Huovilainen style); fc per sample, res 0..1."""
    if x.ndim == 2:
        return np.stack([ladder(x[:, c], fc, res, drive, fs) for c in range(x.shape[1])], axis=1)
    fcv = np.broadcast_to(np.asarray(fc, dtype=np.float64), x.shape).copy()
    return _ladder(np.ascontiguousarray(x, dtype=np.float64), fcv, float(res), float(fs), float(drive))


def hp(x, fc, fs=FS, order=2):
    sos = signal.butter(order, fc, 'highpass', fs=fs, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def lp(x, fc, fs=FS, order=2):
    sos = signal.butter(order, min(fc, fs * 0.45), 'lowpass', fs=fs, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def bp(x, lo, hi, fs=FS, order=2):
    sos = signal.butter(order, [lo, min(hi, fs * 0.45)], 'bandpass', fs=fs, output='sos')
    return signal.sosfilt(sos, x, axis=0)


def peq(x, f0, gain_db, q=1.0, fs=FS):
    """Peaking EQ (RBJ biquad)."""
    a = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / fs
    al = np.sin(w) / (2 * q)
    b = [1 + al * a, -2 * np.cos(w), 1 - al * a]
    d = [1 + al / a, -2 * np.cos(w), 1 - al / a]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


def shelf(x, f0, gain_db, high=True, fs=FS):
    """RBJ shelving EQ (slope 1)."""
    a = 10 ** (gain_db / 40)
    w = 2 * np.pi * f0 / fs
    al = np.sin(w) / 2 * np.sqrt(2)
    c = np.cos(w)
    sa = 2 * np.sqrt(a) * al
    if high:
        b = [a * ((a + 1) + (a - 1) * c + sa), -2 * a * ((a - 1) + (a + 1) * c), a * ((a + 1) + (a - 1) * c - sa)]
        d = [(a + 1) - (a - 1) * c + sa, 2 * ((a - 1) - (a + 1) * c), (a + 1) - (a - 1) * c - sa]
    else:
        b = [a * ((a + 1) - (a - 1) * c + sa), 2 * a * ((a - 1) - (a + 1) * c), a * ((a + 1) - (a - 1) * c - sa)]
        d = [(a + 1) + (a - 1) * c + sa, -2 * ((a - 1) + (a + 1) * c), (a + 1) + (a - 1) * c - sa]
    return signal.lfilter(np.array(b) / d[0], np.array(d) / d[0], x, axis=0)


def sat(x, drive=1.0, bias=0.0):
    """tanh saturation, level-matched for small signals; bias adds even harmonics (DC removed after)."""
    if drive <= 0:
        return x
    y = (np.tanh(drive * x + bias) - np.tanh(bias)) / drive
    return y


@njit(cache=True)
def _comp(det, thr, ratio, att, rel, knee):
    g = np.empty_like(det)
    env = -120.0
    for n in range(det.shape[0]):
        lvl = 20.0 * np.log10(det[n] + 1e-12)
        c = att if lvl > env else rel
        env = lvl + c * (env - lvl)
        over = env - thr
        if over <= -knee / 2:
            red = 0.0
        elif over >= knee / 2:
            red = over * (1.0 - 1.0 / ratio)
        else:
            red = (1.0 - 1.0 / ratio) * (over + knee / 2) ** 2 / (2 * knee)
        g[n] = 10 ** (-red / 20.0)
    return g


def compress(x, thr_db=-18, ratio=4, attack=0.005, release=0.12, knee=6.0, fs=FS, makeup=True):
    """Feed-forward compressor, stereo linked, peak detector with attack/release smoothing."""
    det = np.abs(x).max(axis=1) if x.ndim == 2 else np.abs(x)
    a = np.exp(-1 / (attack * fs))
    r = np.exp(-1 / (release * fs))
    g = _comp(np.ascontiguousarray(det), float(thr_db), float(ratio), a, r, float(knee))
    y = x * (g[:, None] if x.ndim == 2 else g)
    if makeup:
        y *= (np.abs(x).max() + 1e-12) / (np.abs(y).max() + 1e-12)
    return y


def chorus(x, rate, depth=0.0025, base=0.012, mix=0.35, fs=FS, spread=0.25):
    """Stereo chorus: modulated delays (linear interpolation), the two sides a quarter cycle apart."""
    n = len(x)
    t = tvec(n, fs)
    idx = np.arange(n, dtype=np.float64)
    out = np.empty((n, 2))
    src = x if x.ndim == 2 else np.stack([x, x], axis=1)
    for c in range(2):
        d = (base + depth * np.sin(2 * np.pi * rate * t + c * np.pi * 2 * spread)) * fs
        wet = np.interp(idx - d, idx, src[:, c], left=0.0)
        out[:, c] = src[:, c] + mix * wet
    return out / (1 + mix * 0.5)


def make_ir(seconds, rt60, fs=FS, seed=1, predelay=0.012, bright=9000.0, low_rt=None, early=True, width=1.0):
    """A dense stereo reverb impulse response: decorrelated noise in four bands, each decaying at its
    own rate (highs die first), with sparse early reflections and a pre-delay."""
    rng = np.random.default_rng(seed)
    n = int(seconds * fs)
    t = tvec(n, fs)
    ir = np.zeros((n, 2))
    edges = [(20, 250, low_rt or rt60 * 1.15), (250, 2000, rt60), (2000, 6000, rt60 * 0.7), (6000, bright, rt60 * 0.45)]
    for lo, hi, rt in edges:
        nz = rng.standard_normal((n, 2))
        nz = bp(nz, lo, hi, fs, order=2)
        ir += nz * np.exp(-6.91 * t / rt)[:, None]
    # Fade the tail in over the first 20 ms (the diffuse field builds up)
    ir *= np.minimum(1, t / 0.02)[:, None] ** 1.5
    if early:
        for k in range(14):
            dt = rng.uniform(0.003, 0.05)
            g = rng.uniform(0.2, 0.6) * np.exp(-dt / 0.05)
            i = int(dt * fs)
            ir[i, rng.integers(0, 2)] += g * 8 * rng.choice([-1, 1])
    m = ir.mean(axis=1, keepdims=True)
    s = (ir[:, 0:1] - ir[:, 1:2]) / 2
    ir = np.concatenate([m + width * s, m - width * s], axis=1)
    pd = int(predelay * fs)
    ir = np.concatenate([np.zeros((pd, 2)), ir])
    return ir / np.sqrt(np.sum(ir ** 2) / 2)


def reverb(x, ir, wet=0.25, fs=FS):
    src = x if x.ndim == 2 else np.stack([x, x], axis=1)
    y = np.stack([signal.fftconvolve(src[:, c], ir[:, c]) for c in range(2)], axis=1)
    out = np.zeros((len(y), 2))
    out[: len(src)] += src
    out += wet * y
    return out


def pan(x, p):
    """Equal-power pan of a mono signal, p in -1..1."""
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)], axis=1)


def width(x, w):
    m = (x[:, 0] + x[:, 1]) / 2
    s = (x[:, 0] - x[:, 1]) / 2 * w
    return np.stack([m + s, m - s], axis=1)


def mono_below(x, fc, fs=FS):
    """Bass stays in the middle: below fc the two sides are summed."""
    low = lp(x, fc, fs, order=4)
    lo_m = low.mean(axis=1, keepdims=True)
    return x - low + lo_m


def exp_env(n, tau, fs=FS):
    return np.exp(-tvec(n, fs) / tau)


def ex(t, tau, k=5.0):
    """An exponential fall from 1 that lands exactly on 0 after k time constants (so sustained sounds
    become exactly steady and can loop perfectly)."""
    e = np.exp(-np.minimum(np.maximum(t, 0), k * tau) / tau)
    return (e - np.exp(-k)) / (1 - np.exp(-k))


def adsr(n, a, d, s, fs=FS, curve=3.0):
    """Attack (rounded), exponential decay to the sustain level (reached exactly after 5 time
    constants), held (sustained samples have no release)."""
    t = tvec(n, fs)
    att = np.clip(t / max(a, 1e-6), 0, 1)
    att = 1 - (1 - att) ** curve if a > 0.02 else att
    dec = s + (1 - s) * ex(t - a, max(d, 1e-6))
    return np.where(t < a, att, dec)


def fade_out(x, sec, fs=SR):
    n = min(len(x), int(sec * fs))
    if n > 0:
        x = x.copy()
        x[-n:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, n)))[:, None]
    return x


def fit(x, n):
    """Pad or cut to n frames."""
    if len(x) >= n:
        return x[:n]
    return np.concatenate([x, np.zeros((n - len(x),) + x.shape[1:])])


def mix(*parts):
    n = max(len(p) for p in parts)
    out = np.zeros((n, 2))
    for p in parts:
        q = p if p.ndim == 2 else np.stack([p, p], axis=1)
        out[: len(q)] += q
    return out


def resample_pitch(x, semis):
    """Play a recording higher or lower (like a sampler: speed and pitch together)."""
    r = 2 ** (semis / 12)
    n = int(len(x) / r)
    idx = np.arange(n) * r
    base = np.arange(len(x))
    return np.stack([np.interp(idx, base, x[:, c]) for c in range(2)], axis=1)


def varispeed(x, speed, fs=SR):
    """Read x at a per-output-sample speed (1 = normal); used for tape stops and scratches. Band-limited
    by reading from a 4x upsampled copy."""
    up4 = signal.resample_poly(x, 4, 1, axis=0, window=('kaiser', 9.0))
    pos = np.cumsum(speed) * 4
    pos = np.clip(pos, 0, len(up4) - 2)
    base = np.arange(len(up4))
    return np.stack([np.interp(pos, base, up4[:, c]) for c in range(2)], axis=1)


def trim_onset(x, thresh_db=-50):
    """Start on the first sample of sound (no silence before the transient), a 16-sample fade-in."""
    m = np.abs(x).max(axis=1)
    pk = m.max()
    if pk <= 0:
        return x
    i = int(np.argmax(m > pk * 10 ** (thresh_db / 20)))
    y = x[i:].copy()
    k = min(16, len(y))
    y[:k] *= np.linspace(0, 1, k + 1)[1:, None]
    return y


def trim_tail(x, floor_db=-66, fs=SR, fade=0.05, cap=None):
    """End where the sound has fallen below floor_db (relative to its peak), with a short fade."""
    m = np.abs(x).max(axis=1)
    pk = m.max()
    above = np.nonzero(m > pk * 10 ** (floor_db / 20))[0]
    end = int(above[-1]) + 1 if len(above) else len(x)
    if cap:
        end = min(end, int(cap * fs))
    y = x[:end]
    return fade_out(y, min(fade, len(y) / fs / 4), fs)


def dc_block(x, fs=SR):
    return hp(x, 12, fs, order=2)


# ---- Loop-exact oscillators ---------------------------------------------------------


class Grid:
    """A loop length (in 44.1 kHz frames) and the frequency grid that makes a sound exactly periodic in it.

    All oscillator frequencies are snapped to whole multiples of SR / frames; the loop length is chosen so
    the note's fundamental is (almost exactly) on the grid."""

    def __init__(self, f0, seconds):
        best = None
        for m in range(int(seconds * 0.85 * SR), int(seconds * 1.15 * SR)):
            k = round(f0 * m / SR)
            err = abs(1200 * np.log2(k * SR / m / f0))
            if best is None or err < best[0]:
                best = (err, m)
                if err < 0.01:
                    break
        self.frames = best[1]
        self.cents_err = best[0]
        self.step = SR / self.frames

    def snap(self, f):
        return max(1, round(f / self.step)) * self.step

    def lfo_rate(self, r):
        """An LFO rate with a whole number of cycles in the loop."""
        return max(1, round(r / self.step)) * self.step


def drift(n, grid, rng, cents=3.0, fs=FS):
    """Slow analog pitch drift (a ratio around 1) that is periodic in the loop and averages to zero, so
    a voice ends the loop on the same phase it started it."""
    t = tvec(n, fs)
    d = np.zeros(n)
    for j in (1, 2, 3):
        r = grid.step * j if grid else 0.37 * j
        d += rng.uniform(0.3, 1.0) / j * np.sin(2 * np.pi * r * t + rng.uniform(0, 2 * np.pi))
    d *= cents / max(1e-9, np.abs(d).max())
    ratio = 2 ** (d / 1200)
    if grid:
        # The mean over one loop must be exactly 1, or the phase would not come back round.
        per = grid.frames * OS
        ratio /= ratio[:per].mean() if n >= per else 1.0
    return ratio


def supersaw(f0, n, rng, grid=None, voices=9, detune=35.0, spread=0.85, drift_c=2.5, center=1.0, bend=None):
    """Supersaw: detuned PolyBLEP saws (spacing like the classic JP-8000 curve), random phases, voices
    spread across the stereo field, each drifting slowly. Returns stereo at FS."""
    shape = np.array([-1.0, -0.64, -0.34, -0.12, 0.0, 0.11, 0.32, 0.61, 1.0])
    if voices == 7:
        shape = np.array([-1.0, -0.58, -0.19, 0.0, 0.18, 0.56, 1.0])
    elif voices == 5:
        shape = np.array([-1.0, -0.4, 0.0, 0.42, 1.0])
    elif voices == 3:
        shape = np.array([-1.0, 0.0, 1.0])
    out = np.zeros((n, 2))
    pans = np.linspace(-spread, spread, voices)
    order = rng.permutation(voices)
    for i, s in enumerate(shape):
        cents = s * detune * rng.uniform(0.9, 1.1) if s != 0 else 0.0
        f = f0 * 2 ** (cents / 1200)
        if grid:
            f = grid.snap(f)
        fr = f * drift(n, grid, rng, drift_c if s != 0 else drift_c * 0.4)
        if bend is not None:
            fr = fr * bend
        v = saw(fr, phase0=rng.uniform())
        lvl = center if s == 0 else 0.78 - 0.16 * abs(s)
        p = 0.0 if s == 0 else pans[order[i]]
        out += pan(v * lvl, p)
    return out / np.sqrt(voices)


# ---- Loudness ------------------------------------------------------------------------


def weighted_rms(m):
    """RMS as the ear hears it (as make-samples.py: little low bass, a lift above 1.7 kHz)."""
    if len(m) < 64:
        return 0.0
    spec = np.fft.rfft(m * np.hanning(len(m)))
    f = np.fft.rfftfreq(len(m), 1 / SR)
    hpw = f ** 4 / (f ** 4 + 60.0 ** 4)
    sh = 1 + (10 ** (4 / 20) - 1) * f ** 2 / (f ** 2 + 1700.0 ** 2)
    return float(np.sqrt(2 * np.sum(np.abs(spec) ** 2 * hpw * sh ** 2) / (len(m) ** 2 * 0.375)))


def loudness(x, loop=None, window=0.5):
    """Melodic: over the loop (sustained) or the first half second. One-shots: the loudest 0.3 s."""
    m = x.mean(axis=1)
    if loop:
        return weighted_rms(m[loop[0]: loop[1]])
    if window:
        return weighted_rms(m[: int(window * SR)])
    w = int(0.3 * SR)
    if len(m) <= w:
        return weighted_rms(m)
    hop = w // 3
    return max(weighted_rms(m[i: i + w]) for i in range(0, len(m) - w + 1, hop))


# ---- Melodic sounds --------------------------------------------------------------------
#
# Each design builds one note at 88.2 kHz: build(f0, n, grid, rng, v) -> stereo, v = 0 (soft) .. 1 (loud).


def sustained(key, vel, rng, build, loop_at, loop_sec):
    """A sustained note with an exact loop: (audio at 44.1 kHz, (loop start, loop end))."""
    g = Grid(hz(key), loop_sec)
    f0 = g.snap(hz(key))
    total = loop_at + g.frames / SR + 0.35
    x = dc_block(down(build(f0, int(total * FS), g, rng, vel)))
    mid = x.mean(axis=1)
    a = int(loop_at * SR)
    z = np.nonzero((mid[a:-1] <= 0) & (mid[a + 1:] > 0))[0]
    ls = a + 1 + int(z[0]) if len(z) else a
    le = ls + g.frames
    keep = min(len(x), le + int(0.12 * SR))
    return x[:keep], (ls, le)


def decaying(key, vel, rng, build, seconds, floor_db=-60):
    x = down(build(hz(key), int(seconds * FS), None, rng, vel))
    return trim_tail(x, floor_db, cap=seconds, fade=0.25), None


def keyfrac(f0, lo=65.0, hi=2093.0):
    """0 at the bottom of the useful range, 1 at the top (for key tracking)."""
    return float(np.clip(np.log2(f0 / lo) / np.log2(hi / lo), 0, 1))


def b_supersaw_lead(f0, n, g, rng, v):
    """Supersaw lead: 9 voices, an octave-up voice for edge, ladder low-pass that opens with velocity."""
    x = supersaw(f0, n, rng, g, voices=9, detune=28 + 12 * v, spread=0.9, drift_c=2.5)
    if v > 0.5:
        octf = g.snap(f0 * 2) if g else f0 * 2
        x += pan(saw(np.full(n, octf), phase0=rng.uniform()), 0) * 0.16
    t = tvec(n)
    cut = (3200 + 9800 * v) * (1 + 0.6 * ex(t, 0.12)) * (0.75 + 0.5 * keyfrac(f0))
    x = ladder(x * 0.55, cut, res=0.12, drive=1.4)
    x = hp(x, max(70.0, f0 * 0.5), order=2)
    x = shelf(x, 3500, 1.5 + 1.5 * v)
    x *= adsr(n, 0.004, 0.15, 0.85)[:, None]
    x = sat(x * 1.3, 1.2) / 1.3
    x = chorus(x, g.lfo_rate(0.55), depth=0.0012, base=0.007, mix=0.18)
    return mono_below(x, 140)


def b_supersaw_pad(f0, n, g, rng, v):
    """Supersaw chords / pad: 7 wide voices, soft attack, filter opening slowly, lush chorus."""
    x = supersaw(f0, n, rng, g, voices=7, detune=32, spread=1.0, drift_c=3.5)
    t = tvec(n)
    cut = 1400 + 4600 * (1 - ex(t, 0.3))
    cut *= 0.8 + 0.5 * keyfrac(f0)
    x = ladder(x * 0.5, cut, res=0.1, drive=1.0)
    x = hp(x, max(60.0, f0 * 0.45))
    x *= adsr(n, 0.22, 0.25, 0.9)[:, None]
    x = chorus(x, g.lfo_rate(0.35), depth=0.003, base=0.014, mix=0.4)
    return mono_below(x, 160)


def b_saw_brass(f0, n, g, rng, v):
    """EDM saw brass: three saws and a pulse an octave down, a brassy filter swell ("bwah") with a
    little pitch scoop at the start; harder playing opens it further."""
    t = tvec(n)
    scoop = 2 ** (-(0.35 * ex(t, 0.035)) / 12)
    x = supersaw(f0, n, rng, g, voices=3, detune=9, spread=0.5, drift_c=2.0, bend=scoop)
    sub = g.snap(f0 / 2) if g else f0 / 2
    x += pan(pulse(sub * scoop, 0.42, phase0=rng.uniform()), 0) * 0.28
    peak = 1800 + 7500 * v
    rise = 1 - ex(t, 0.035 - 0.015 * v)
    env = 0.35 + 0.65 * rise * (0.55 + 0.45 * ex(t - 0.06, 0.18))
    cut = 220 + peak * env * (0.8 + 0.4 * keyfrac(f0))
    x = ladder(x * 0.6, cut, res=0.28, drive=1.6)
    x = peq(x, 1200, 2.0, 0.8)
    x = hp(x, max(60.0, f0 * 0.4))
    x *= adsr(n, 0.008, 0.18, 0.8)[:, None]
    x = sat(x * 1.5, 1.4) / 1.5
    x = chorus(x, g.lfo_rate(0.5), depth=0.0015, base=0.009, mix=0.22)
    return mono_below(x, 150)


def b_pluck(f0, n, g, rng, v):
    """Pluck: five detuned saws and a square, a fast-closing resonant filter, a short decay."""
    t = tvec(n)
    x = supersaw(f0, n, rng, None, voices=5, detune=16, spread=0.7, drift_c=1.0)
    x += pan(pulse(np.full(n, f0), 0.5, phase0=rng.uniform()), 0) * 0.35
    top = (4500 + 8000 * v) * (0.7 + 0.6 * keyfrac(f0))
    cut = 250 + f0 * 1.2 + top * np.exp(-t / (0.09 + 0.06 * v))
    x = ladder(x * 0.6, cut, res=0.3, drive=1.2)
    x = hp(x, max(60.0, f0 * 0.5))
    amp = np.exp(-t / (0.32 * (1.2 - 0.5 * keyfrac(f0))))
    amp *= np.minimum(1, t / 0.0015)
    x *= amp[:, None]
    x = chorus(x, 0.8, depth=0.001, base=0.006, mix=0.2)
    return mono_below(x, 140)


def b_future_stab(f0, n, g, rng, v):
    """Future-bass chord stab: wide 7-voice supersaw that bends up into the note, bright filter
    envelope, a breathy noise attack and a lush chorus."""
    t = tvec(n)
    bend = 2 ** (-(0.6 * np.exp(-t / 0.05)) / 12)
    x = supersaw(f0, n, rng, None, voices=7, detune=48, spread=1.0, drift_c=2.0, bend=bend)
    cut = 1800 + 11000 * np.exp(-t / 0.28)
    x = ladder(x * 0.55, cut, res=0.08, drive=1.3)
    noise = rng.standard_normal((n, 2))
    noise = bp(noise, 2500, 12000) * (np.exp(-t / 0.03) * 0.25)[:, None]
    x = x + noise
    x = hp(x, max(80.0, f0 * 0.5))
    amp = (0.25 + 0.75 * np.exp(-t / 0.22)) * np.exp(-t / 0.9) * np.minimum(1, t / 0.003)
    x *= amp[:, None]
    x = sat(x * 1.2, 1.1) / 1.2
    x = chorus(x, 0.6, depth=0.003, base=0.012, mix=0.4)
    return mono_below(x, 150)


def b_house_piano(f0, n, g, rng, v):
    """House piano (the late-80s/90s rave piano): additive synthesis at 44.1 kHz up-sampled - stretched
    partials, two slightly detuned strings per partial, a bright, boxy spectrum with a quick first decay
    and a slower tail, plus hammer noise."""
    m = n // OS
    t = np.arange(m) / SR
    out = np.zeros((m, 2))
    b_inh = 0.00012 * (f0 / 261.6) ** 0.5
    bright = 2600 + 4200 * v
    t0 = 7.0 * (261.6 / f0) ** 0.55
    nmax = int(min(19000 / f0, 80))
    for k in range(1, nmax + 1):
        fk = k * f0 * np.sqrt(1 + b_inh * k * k)
        if fk > 19000:
            break
        a = (1 / k ** 0.85) / (1 + (fk / bright) ** 2)
        a *= 1 + 1.2 * np.exp(-((np.log2(fk / 1500)) ** 2) / 0.6)  # the M1-style "boxy" formant
        if k == 2:
            a *= 1.35
        tau1 = 0.18 / (1 + fk / 2500)
        tau2 = t0 / (1 + (fk / 1200) ** 1.3)
        env = 0.6 * np.exp(-t / tau1) + 0.4 * np.exp(-t / tau2)
        for s, c in ((-1, 0), (1, 1)):
            det = 2 ** (s * rng.uniform(0.4, 1.1) / 1200)
            ph = rng.uniform(0, 2 * np.pi)
            out[:, c] += a * env * np.sin(2 * np.pi * fk * det * t + ph)
    hammer = rng.standard_normal(m) * np.exp(-t / 0.006)
    hammer = bp(hammer, 400, 2500 + 3000 * v, SR)
    out += pan(hammer * 0.08 * (0.5 + v), 0)
    out *= np.minimum(1, t / 0.0008)[:, None]
    out = width(out, 0.7)
    x = up(out)
    return x[:n]


def b_synth_keys(f0, n, g, rng, v):
    """Synth keys: two detuned pulses and a sine sub, a key-tracked filter envelope, a piano-like
    two-stage decay and chorus."""
    t = tvec(n)
    x = pan(pulse(np.full(n, f0 * 2 ** (-6 / 1200)), 0.36, phase0=rng.uniform()), -0.35)
    x += pan(pulse(np.full(n, f0 * 2 ** (6 / 1200)), 0.5, phase0=rng.uniform()), 0.35)
    x += pan(sine(np.full(n, f0), phase0=rng.uniform()), 0) * 0.45
    cut = 500 + f0 * 1.5 + 6500 * np.exp(-t / 0.22) * (0.7 + 0.5 * keyfrac(f0))
    x = ladder(x * 0.5, cut, res=0.15, drive=1.0)
    x = hp(x, max(60.0, f0 * 0.5))
    k = keyfrac(f0)
    amp = (0.55 * np.exp(-t / 0.35) + 0.45 * np.exp(-t / (2.6 - 1.4 * k))) * np.minimum(1, t / 0.002)
    x *= amp[:, None]
    x = chorus(x, 0.7, depth=0.002, base=0.009, mix=0.35)
    return mono_below(x, 140)


def b_dark_bass(f0, n, g, rng, v):
    """Dark bass: saw with a sine sub and a slightly detuned second saw, low resonant ladder filter
    with a short envelope, saturated, mono."""
    t = tvec(n)
    x = saw(g.snap(f0) * drift(n, g, rng, 1.0), phase0=rng.uniform())
    x += 0.5 * saw(np.full(n, g.snap(f0 * 2 ** (7 / 1200))), phase0=rng.uniform())
    x += 0.8 * sine(np.full(n, f0), phase0=0.0)
    cut = (160 + 2.0 * f0) * (1 + 1.8 * ex(t, 0.09))
    y = ladder(x * 0.45, cut, res=0.35, drive=1.8)
    y = sat(y * 1.6, 1.3) / 1.6
    y = lp(y, 5000)
    y *= adsr(n, 0.004, 0.2, 0.9)
    y = hp(y, 25)
    return np.stack([y, y], axis=1)


def b_reese(f0, n, g, rng, v):
    """Reese bass: detuned saws beating against each other (different detune per side for width),
    a clean sine sub, distortion and a low-pass; the low end stays mono."""
    t = tvec(n)
    sides = []
    for c, (a_c, b_c) in enumerate(((-13.0, 11.0), (-11.0, 14.0))):
        fa = g.snap(f0 * 2 ** (a_c / 1200))
        fb = g.snap(f0 * 2 ** (b_c / 1200))
        if fa == fb:
            fb = fa + g.step
        s = saw(np.full(n, fa), phase0=rng.uniform()) + saw(np.full(n, fb), phase0=rng.uniform())
        s += 0.35 * saw(np.full(n, g.snap(f0 * 2)), phase0=rng.uniform())
        sides.append(s)
    x = np.stack(sides, axis=1)
    cut = 900 + 3 * f0
    x = ladder(x * 0.4, cut, res=0.2, drive=2.0)
    x = sat(x * 2.0, 1.5) / 2.0
    x = lp(x, 4500)
    x = hp(x, 90)
    sub = sine(np.full(n, f0)) * 0.55
    x += np.stack([sub, sub], axis=1)
    x *= adsr(n, 0.005, 0.2, 0.95)[:, None]
    x = hp(x, 25)
    return mono_below(x, 180)


def b_808(f0, n, g, rng, v, glide=None):
    """808 bass: a sine with a quick pitch drop at the start (the punch), saturated for harmonics that
    read on small speakers, a long decay; glide: slides up into the note from 7 semitones below."""
    t = tvec(n)
    pitch = 1 + 1.4 * np.exp(-t / 0.014) + 0.04 * np.exp(-t / 0.2)
    if glide:
        pitch *= 2 ** (-glide * np.exp(-np.maximum(t - 0.03, 0) / 0.055) / 12)
    ph = phase_of(f0 * pitch)
    x = np.sin(ph)
    tail = 1.6 * (55 / max(f0, 30)) ** 0.35
    amp = np.exp(-t / tail) * np.minimum(1, t / 0.0006)
    amp *= 1 + 0.4 * np.exp(-t / 0.05)
    y = x * amp
    y = sat(y * 2.4, 1.0, bias=0.15) / 1.6
    y = lp(y, 3500, order=2)
    y = hp(y, 22, order=2)
    click = rng.standard_normal(n) * np.exp(-t / 0.0012)
    y += lp(click, 3000) * 0.06
    return np.stack([y, y], axis=1)


def b_808_glide(f0, n, g, rng, v):
    return b_808(f0, n, g, rng, v, glide=7)


def b_warm_pad(f0, n, g, rng, v):
    """Warm pad: four detuned saws and a triangle-ish sub layer, low ladder filter with a slow swell,
    slow attack, wide chorus."""
    x = supersaw(f0, n, rng, g, voices=5, detune=14, spread=0.9, drift_c=4.0)
    sub = g.snap(f0 / 2) if f0 > 90 else g.snap(f0)
    tri = lp(pulse(np.full(n, sub), 0.5, phase0=rng.uniform()), sub * 3)
    x += pan(tri, 0) * 0.5
    t = tvec(n)
    cut = (700 + 1300 * (1 - ex(t, 0.35))) * (0.8 + 0.6 * keyfrac(f0))
    x = ladder(x * 0.5, cut, res=0.18, drive=1.0)
    x = hp(x, 45)
    x *= adsr(n, 0.55, 0.25, 0.92)[:, None]
    x = chorus(x, g.lfo_rate(0.3), depth=0.0035, base=0.016, mix=0.45)
    return mono_below(x, 140)


def b_airy_pad(f0, n, g, rng, v):
    """Airy pad: a high, thin supersaw shimmer with an octave sine and a breath of filtered noise
    (the noise is periodic in the loop), slow attack, very wide."""
    x = supersaw(f0, n, rng, g, voices=7, detune=22, spread=1.0, drift_c=3.0)
    x = hp(x, max(250.0, f0 * 1.2), order=2)
    x = ladder(x * 0.5, np.full(n, 6500.0), res=0.05, drive=0.8)
    octv = sine(np.full(n, g.snap(f0 * 2)), phase0=rng.uniform())
    x += pan(octv, 0) * 0.18
    per = g.frames * OS
    noise = rng.standard_normal((per, 2))
    noise = np.tile(noise, (n // per + 2, 1))
    noise = bp(noise, min(f0 * 4, 4000), 14000)[per: per + n]
    x += noise * 0.05
    x *= adsr(n, 0.8, 0.3, 0.9)[:, None]
    x = chorus(x, g.lfo_rate(0.25), depth=0.004, base=0.018, mix=0.5)
    return width(x, 1.25)
