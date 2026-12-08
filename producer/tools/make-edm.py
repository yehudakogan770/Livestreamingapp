#!/usr/bin/env python3
"""Lumora Producer's EDM pack: risers, impacts, DJ effects, EDM drum kits, supersaws, saw brass, plucks,
house piano, synth keys, basses (dark, reese, 808, 808 glide) and pads, as sampled sounds in the same
format as the General MIDI bank (producer/tools/make-samples.py).

    pip install numpy scipy numba soundfile          (ffmpeg with libmp3lame must be on the PATH)
    python3 producer/tools/make-edm.py                # everything
    python3 producer/tools/make-edm.py supersaw kit-edm   # some (the "s-" / "s-edm-" prefix is optional)

Where the sounds come from
--------------------------
- Recorded public-domain (CC0) material, downloaded at pinned commits from GitHub by this script (see
  SOURCES and producer/tools/EDM-CREDITS.md): real hand claps, shakers, crash and suspended cymbals, a
  studio snare (as a layer), drum-machine rimshots, toms, cowbell, claves and ride. They are trimmed to
  the transient, cleaned (DC, rumble), layered with designed parts and leveled; some are layers inside
  the effects (the reverse cymbal is a real crash played backwards, the riser carries a real cymbal swell,
  the impact a real crash).
- Everything else is designed here offline, the way a sound designer builds it in a studio synth, at
  176.4 kHz (4x oversampling) in 64-bit float and brought down to 44.1 kHz through a linear-phase filter
  (flat to 19.5 kHz, -120 dB from 22.05 kHz; oscillator aliasing measures -70 to -80 dB): PolyBLEP
  oscillators; 7-9 voice supersaws with random phases, stereo spread and slow analog drift; a nonlinear
  4-pole ladder filter and zero-delay-feedback state-variable filters with envelopes; tanh saturation;
  stereo chorus; compression and look-ahead limiting; convolution reverb with dense, frequency-dependent
  decaying impulse responses; additive synthesis with a soundboard for the house piano; 808-style metal
  oscillators for the hi-hats; layered kicks (click + distorted body + sub) and snares/claps.
- Sustained sounds loop perfectly: every oscillator, drift and chorus rate has a whole number of cycles
  in the loop (the fundamental within 0.05 cent of true pitch) and every envelope lands exactly on its
  sustain level, so the audio is exactly periodic; the loop starts on a rising zero crossing, needs no
  crossfade, and with the dither repeating too the 16-bit loop is bit-exact.
- The "nah" vocal is not included: no free (CC0) recording of one was found, and a synthesized voice did
  not meet the bar.

Output (the layout, names and manifest format of make-samples.py, format 1)
--------------------------------------------------------------------------
docs/producer-samples/<sound-id>/<root>-<vel>.mp3   the app's files, LAME VBR V3, 44.1 kHz (committed)
docs/producer-samples/edm-manifest.json            the EDM sounds (format 1, as manifest.json)
docs/producer-samples/EDM-CREDITS.md               the recorded sources, their license and URLs
producer/tools/out/                                not committed (too big for the repository)
    hq/<sound-id>/<root>-<vel>.wav                 lossless masters, 16-bit (TPDF dither), 44.1 kHz
    hq/edm-manifest.json, hq/EDM-CREDITS.md        the same manifest and credits
    lumora-edm-for-keyboard.zip                    for Yamaha Expansion Manager: WAVs with `smpl` (root,
                                                   loop) and `inst` (key and velocity range) chunks

Levels: melodic sounds are leveled with the same ear-weighted RMS as the GM bank; the kits keep their own
balance around the kick; every file peaks at or below -1 dBFS; one-shots start right on the transient.
"""

import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf
from numba import njit
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'docs', 'producer-samples')
HQ = os.path.join(ROOT, 'producer', 'tools', 'out', 'hq')
KEYBOARD_ZIP = os.path.join(ROOT, 'producer', 'tools', 'out', 'lumora-edm-for-keyboard.zip')
CREDITS = os.path.join(ROOT, 'producer', 'tools', 'EDM-CREDITS.md')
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
    'crash': (STARGATE, 'stargate-sample-pack/freesound/drums/cymbal/crash/104210__minorr__crash-paiste-pst5-17-left-ff.wav'),
    # Real snare (studio recording), used as a layer
    'snare-real': (STARGATE, 'stargate-sample-pack/sgossner/VCSL/Membranophones/Snare Drum, Modern 3/Snare4_HitSN_v5_rr1_Mid.wav'),
    # Drum machines (CC0): TR-808 rimshot, Studio Electronics SE-1 rim, Fugue State Audio 808-style kit
    'rim-808': (STARGATE, 'stargate-sample-pack/freesound/drums/rimshot/455640__uberproduktion__fd808a-rimshot.wav'),
    'rim-se1': (STARGATE, 'stargate-sample-pack/freesound/drums/rimshot/511382__pjhedman__se1-rim.wav'),
    'tom-lo': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/toms/x0xproc1-lotom.wav'),
    'tom-mid': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/toms/x0xproc1-midtom.wav'),
    'tom-hi': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/toms/x0xproc1-hitom.wav'),
    'cowbell': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/percussion/x0xproc2-cowbell.wav'),
    'claves': (STARGATE, 'stargate-sample-pack/fugue-state-audio/drums/percussion/x0xproc2-claves.wav'),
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


@njit
def _svf(x, fc, q, fs, mode):
    y = np.empty_like(x)
    ic1 = 0.0
    ic2 = 0.0
    for n in range(x.shape[0]):
        k = 1.0 / q[n]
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
    qv = np.broadcast_to(np.asarray(q, dtype=np.float64), x.shape).copy()
    return _svf(np.ascontiguousarray(x, dtype=np.float64), fcv, qv, float(fs), md)


@njit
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


@njit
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


@njit
def _release(g, rel):
    out = np.empty_like(g)
    cur = 1.0
    for n in range(g.shape[0]):
        cur = min(g[n], cur * rel + (1.0 - rel))
        out[n] = cur
    return out


def limit(x, ceiling, look=0.0015, release=0.06, fs=SR):
    """Look-ahead peak limiter (as a mastering engineer would put on a drum hit to tame a spiky
    transient): the gain is the lowest needed within +-look, averaged, then recovers smoothly."""
    from scipy.ndimage import minimum_filter1d, uniform_filter1d
    pk = np.abs(x).max(axis=1) if x.ndim == 2 else np.abs(x)
    req = np.minimum(1.0, ceiling / np.maximum(pk, 1e-12))
    L = max(1, int(look * fs))
    g = minimum_filter1d(req, 2 * L + 1, mode='nearest')
    g = uniform_filter1d(g, L + 1, mode='nearest')
    g = np.minimum(g, req)
    g = _release(g, np.exp(-1 / (release * fs)))
    return x * (g[:, None] if x.ndim == 2 else g)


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


def trim_onset(x, thresh_db=-30, floor_db=-54):
    """Start right at the transient: find where the sound first comes within thresh_db of its peak,
    then step back (at most 3 ms) only to where it was still below floor_db. A swell (riser) uses a low
    thresh_db so it starts where it becomes audible. A 16-sample fade-in avoids a click."""
    m = np.abs(x).max(axis=1)
    pk = m.max()
    if pk <= 0:
        return x
    hit = int(np.argmax(m > pk * 10 ** (thresh_db / 20)))
    start = hit
    lim = max(0, hit - int(0.003 * SR))
    quiet = pk * 10 ** (min(floor_db, thresh_db - 6) / 20)
    while start > lim and m[start - 1] > quiet:
        start -= 1
    y = x[start:].copy()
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


def weighted(m):
    """The signal through the same ear weighting, without a window (so a drum's attack counts fully)."""
    n = 1 << int(np.ceil(np.log2(len(m) * 2 + 1)))
    spec = np.fft.rfft(m, n)
    f = np.fft.rfftfreq(n, 1 / SR)
    hpw = f ** 4 / (f ** 4 + 60.0 ** 4)
    sh = 1 + (10 ** (4 / 20) - 1) * f ** 2 / (f ** 2 + 1700.0 ** 2)
    return np.fft.irfft(spec * np.sqrt(hpw) * sh, n)[: len(m)]


def loudness(x, loop=None, window=0.5):
    """Melodic: over the loop (sustained) or the first half second, as make-samples.py. One-shots
    (window=0): the loudest 0.3 s of the ear-weighted signal."""
    m = x.mean(axis=1)
    if loop:
        return weighted_rms(m[loop[0]: loop[1]])
    if window:
        return weighted_rms(m[: int(window * SR)])
    w = int(0.3 * SR)
    e = np.concatenate([[0.0], np.cumsum(weighted(m) ** 2)])
    if len(m) <= w:
        return float(np.sqrt(e[-1] / w))
    return float(np.sqrt((e[w:] - e[:-w]).max() / w))


# ---- Melodic sounds --------------------------------------------------------------------
#
# Each design builds one note at the oversampled rate FS: build(f0, n, grid, rng, v) -> stereo, v = 0 (soft) .. 1 (loud).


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
    x = x[:keep].copy()
    # The audio is periodic to within -90 dB or better; make the part after the loop end an exact copy
    # of the part after the loop start (what a sampler plays when it wraps).
    x[le:] = x[ls: ls + keep - le]
    return x, (ls, le)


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
    cut = (5200 + 7800 * v) * (1 + 0.6 * ex(t, 0.12)) * (0.75 + 0.5 * keyfrac(f0))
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
    """House piano (the late-80s/90s rave piano): additive synthesis at 44.1 kHz (alias-free) - stretched
    partials, two slightly detuned strings per partial, a bright, boxy spectrum with a quick first decay
    and a slower tail, plus hammer noise."""
    m = n // OS
    t = np.arange(m) / SR
    out = np.zeros((m, 2))
    b_inh = 0.00012 * (f0 / 261.6) ** 0.5
    bright = 2600 + 4200 * v
    t0 = 7.0 * (261.6 / f0) ** 0.55
    nmax = int(min(19000 / f0, 260))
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
    # A soundboard: the strings ring through a short, dense, resonant body (a few hundred random modes).
    bt = np.arange(int(0.08 * SR)) / SR
    brng = np.random.default_rng(7)
    body = brng.standard_normal((len(bt), 2)) * np.exp(-bt / 0.014)[:, None]
    body = peq(peq(bp(body, 90, 6000, SR), 230, 6, 1.2, SR), 900, 4, 1.0, SR)
    body /= np.sqrt(np.sum(body ** 2) / 2)
    wet = np.stack([signal.fftconvolve(out[:, c], body[:, c])[:m] for c in range(2)], axis=1)
    out = out + 0.45 * wet * (np.abs(out).max() / (np.abs(wet).max() + 1e-12))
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
    cut = 1500 + 3 * f0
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


# ---- Drums -------------------------------------------------------------------------------
#
# Each piece: fn(v, rng) -> stereo at 44.1 kHz, v = 0 (soft) .. 1 (loud). Designed parts are built at
# the oversampled rate and brought down; recorded parts come in at 44.1 kHz.

_IRS = {}


def ir(name):
    """The reverbs used on drums and effects (made once per process, same every run)."""
    if name not in _IRS:
        spec = {
            'room': dict(seconds=0.6, rt60=0.35, seed=11, predelay=0.004, bright=8000),
            'plate': dict(seconds=1.4, rt60=0.9, seed=12, predelay=0.008, bright=12000, early=False),
            'hall': dict(seconds=3.0, rt60=2.2, seed=13, predelay=0.02, bright=10000),
            'huge': dict(seconds=6.0, rt60=4.5, seed=14, predelay=0.03, bright=9000, width=1.2),
        }[name]
        _IRS[name] = make_ir(fs=SR, **spec)
    return _IRS[name]


def noise(n, rng, ch=1):
    return rng.standard_normal(n) if ch == 1 else rng.standard_normal((n, ch))


def k_bigroom(v, rng):
    """Big-room kick: a fast pitch-swept sine body driven hard for the "tok", a clean sub under it on
    the same phase, a click, and a touch of room on the top end."""
    n = int(0.75 * FS)
    t = tvec(n)
    f = 47 + 420 * np.exp(-t / 0.009) + 95 * np.exp(-t / 0.04)
    ph = phase_of(f)
    hold = np.where(t < 0.035, 1.0, np.exp(-(t - 0.035) / 0.15))
    body = np.sin(ph) * hold
    drive = 3.0 + 4.0 * v
    dist = np.tanh(drive * body) / np.tanh(drive)
    dist = lp(dist, 5500 + 3000 * v)
    sub = np.sin(ph) * np.where(t < 0.05, 1.0, np.exp(-(t - 0.05) / 0.26))
    tok = bp(dist, 250, 3000) * np.exp(-t / 0.03) * (0.25 + 0.3 * v)
    click = bp(noise(n, rng), 1800, 12000) * np.exp(-t / 0.0025) * (0.5 + 0.45 * v)
    tick = np.sin(2 * np.pi * 3200 * t) * np.exp(-t / 0.0018) * (0.15 + 0.3 * v)
    x = 0.65 * dist + 0.55 * sub + tok + click + tick
    x = hp(x, 28)
    x = down(np.stack([x, x], axis=1))
    top = hp(x, 600, SR)
    x = x + 0.12 * (reverb(top, ir('room'), 1.0, SR)[: len(x)] - top)
    return trim_tail(x, -60, fade=0.03)


def k_house(v, rng):
    """Punchy house / EDM kick (909-like): shorter, tighter body, a snappy attack."""
    n = int(0.5 * FS)
    t = tvec(n)
    f = 52 + 260 * np.exp(-t / 0.016) + 60 * np.exp(-t / 0.06)
    body = np.sin(phase_of(f)) * np.where(t < 0.02, 1.0, np.exp(-(t - 0.02) / 0.11))
    body = sat(body * (1.6 + 1.2 * v), 1.0) / (1.6 + 1.2 * v) * 1.4
    click = bp(noise(n, rng), 1200, 8000) * np.exp(-t / 0.003) * (0.3 + 0.3 * v)
    x = hp(body + click, 30)
    x = down(np.stack([x, x], axis=1))
    return trim_tail(x, -60, fade=0.02)


def k_808(v, rng, key=31, tail=1.2):
    """Trap 808 kick: the 808 bass voice tuned low, with a harder click."""
    n = int((tail * 2.2 + 0.3) * FS)
    f0 = hz(key)
    t = tvec(n)
    pitch = 1 + 1.6 * np.exp(-t / 0.012) + 0.05 * np.exp(-t / 0.15)
    y = np.sin(phase_of(f0 * pitch))
    amp = np.exp(-t / tail) * (1 + 0.5 * np.exp(-t / 0.04))
    y = sat(y * amp * (2.0 + 1.0 * v), 1.0, bias=0.12) / 1.5
    y = lp(y, 4000)
    click = bp(noise(n, rng), 1500, 9000) * np.exp(-t / 0.0018) * (0.15 + 0.25 * v)
    y = hp(y + click, 22)
    return trim_tail(down(np.stack([y, y], axis=1)), -58, fade=0.1)


def snare_body(n, t, v, rng, tone=190.0, ndecay=0.11, bright=1.0):
    f1 = tone * (1 + 0.5 * np.exp(-t / 0.008))
    f2 = tone * 1.72 * (1 + 0.3 * np.exp(-t / 0.008))
    body = (np.sin(phase_of(f1)) + 0.5 * np.sin(phase_of(f2))) * np.exp(-t / 0.07)
    nz = noise(n, rng, 2)
    nz = hp(nz, 1100 + 400 * bright)
    nz = peq(nz, 5500 * bright, 4.0, 0.7)
    nz = lp(nz, 9000 + 5000 * v * bright)
    nenv = 0.75 * np.exp(-t / ndecay) + 0.25 * np.exp(-t / (ndecay * 2.2))
    nz *= (nenv * np.minimum(1, t / 0.0006))[:, None]
    click = bp(noise(n, rng), 2000, 12000) * np.exp(-t / 0.0015)
    x = pan(body * (0.75 + 0.25 * v), 0) + nz * (0.55 + 0.3 * v) + pan(click * 0.4 * v, 0)
    return x


def s_edm(v, rng):
    """EDM snare: a pitched two-mode body, a bright snare-wire noise, a click, a layer of a real snare
    for texture, glued with saturation, compression and a short room."""
    n = int(0.6 * FS)
    t = tvec(n)
    x = down(snare_body(n, t, v, rng, tone=195, ndecay=0.1))
    real = hp(trim_onset(fetch('snare-real')), 250, SR)
    x = mix(x, real * (0.35 / (np.abs(real).max() + 1e-9)))
    x = sat(x * 1.6, 1.0) / 1.6
    x = compress(x, -14, 4, 0.002, 0.06, fs=SR)
    x = x + 0.18 * (reverb(x, ir('room'), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(0.6 * SR)), -60, fade=0.05)


def s_trap(v, rng):
    """Trap snare: higher, tighter and crisper, with a short plate."""
    n = int(0.45 * FS)
    t = tvec(n)
    x = down(snare_body(n, t, v, rng, tone=235, ndecay=0.075, bright=1.3))
    x = sat(x * 1.8, 1.0) / 1.8
    x = compress(x, -12, 4, 0.001, 0.05, fs=SR)
    x = x + 0.15 * (reverb(x, ir('plate'), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(0.7 * SR)), -60, fade=0.05)


def s_build(v, rng):
    """Build-up snare: very short and bright, made to be rolled in 16ths and 32nds."""
    n = int(0.3 * FS)
    t = tvec(n)
    x = down(snare_body(n, t, v, rng, tone=225, ndecay=0.045, bright=1.4))
    x = sat(x * 2.0, 1.0) / 2.0
    x = compress(x, -12, 5, 0.001, 0.04, fs=SR)
    return trim_tail(fit(x, int(0.3 * SR)), -60, fade=0.02)


def synth_clap(n, t, rng, bursts=4, spacing=0.0095, decay=0.14):
    env = np.zeros(n)
    for i in range(bursts):
        t0 = i * spacing * (1 + 0.15 * (i % 2))
        last = i == bursts - 1
        e = np.where(t >= t0, np.exp(-(t - t0) / (decay if last else 0.0045)), 0.0)
        env += e * (1.0 if last else 0.8)
    nz = noise(n, rng, 2)
    nz = bp(nz, 900, 2600, order=2) + 0.35 * bp(nz, 3500, 9000, order=1)
    return nz * env[:, None]


def c_edm(v, rng):
    """EDM clap: a real group hand clap layered with a designed four-burst clap and a plate."""
    n = int(0.6 * FS)
    t = tvec(n)
    syn = down(synth_clap(n, t, rng))
    real = trim_onset(fetch('clap1' if v > 0.5 else 'clap2'))
    real = hp(real, 300, SR)
    x = mix(real / np.abs(real).max(), syn / np.abs(syn).max() * (0.5 + 0.2 * v))
    x = compress(x, -16, 4, 0.001, 0.08, fs=SR)
    x = x + 0.22 * (reverb(x, ir('plate'), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(1.0 * SR)), -60, fade=0.08)


def c_trap(v, rng):
    """Trap clap: tighter real clap, three bursts, short and dry."""
    n = int(0.4 * FS)
    t = tvec(n)
    syn = down(synth_clap(n, t, rng, bursts=3, spacing=0.007, decay=0.09))
    real = hp(trim_onset(fetch('clap3' if v > 0.5 else 'clap5')), 400, SR)
    x = mix(real / np.abs(real).max() * 0.9, syn / np.abs(syn).max() * 0.6)
    x = compress(x, -14, 4, 0.001, 0.06, fs=SR)
    x = x + 0.1 * (reverb(x, ir('room'), 1.0, SR)[: len(x)] - x)
    return trim_tail(fit(x, int(0.6 * SR)), -60, fade=0.05)


def c_big(v, rng):
    """Big clap: three real group claps stacked a few milliseconds apart, a designed clap, a long hall."""
    n = int(0.6 * FS)
    t = tvec(n)
    syn = down(synth_clap(n, t, rng, decay=0.2))
    parts = [syn / np.abs(syn).max() * 0.6]
    for name, d, p in (('clap1', 0.0, -0.3), ('clap3', 0.006, 0.35), ('clap5', 0.011, 0.0)):
        c = hp(trim_onset(fetch(name)), 300, SR)
        c = c / np.abs(c).max()
        c = width(c, 1.0) * 0.8
        c = np.concatenate([np.zeros((int(d * SR), 2)), c])
        parts.append(c)
    x = mix(*parts)
    x = compress(x, -18, 4, 0.001, 0.1, fs=SR)
    x = reverb(x, ir('hall'), 0.45, SR)
    return trim_tail(x, -60, fade=0.3, cap=2.6)


def snare_clap(snare, clap):
    def f(v, rng):
        a = snare(v, rng)
        b = clap(v, rng)
        return mix(a / np.abs(a).max(), b / np.abs(b).max() * 0.8)
    return f


def hat_metal(n, rng, scale=1.0):
    """The TR-808 hi-hat oscillator bank: six square waves at inharmonic ratios."""
    freqs = np.array([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]) * scale
    x = np.zeros(n)
    for f in freqs:
        x += pulse(np.full(n, f), 0.5, phase0=rng.uniform())
    return x


def hat(v, rng, kind='closed', scale=1.0, bright=1.0):
    """Hi-hat: the metallic oscillator bank through two band-passes and a high-pass, with noise,
    shaped by the hat's envelope (closed, pedal, open)."""
    dec = {'closed': 0.022, 'pedal': 0.04, 'open': 0.24}[kind] * (1.15 - 0.3 * (scale - 1))
    n = int((dec * 7 + 0.02) * FS)
    t = tvec(n)
    m = hat_metal(n, rng, scale)
    m = svf(m, np.full(n, 10000.0 * bright), 1.3, 'bp')
    m = svf(m, np.full(n, 7200.0 * bright), 0.8, 'hp')
    nz = hp(noise(n, rng), 8000 * bright, order=2)
    x = m + 0.35 * nz
    env = np.exp(-t / dec) * np.minimum(1, t / 0.0004)
    if kind == 'pedal':
        env = 0.6 * env + 0.4 * np.exp(-t / 0.008)
    x = x * env
    x = lp(x, 12000 + 6000 * v)
    x = pan(x, 0.12)
    y = down(x)
    return trim_tail(y, -60, fade=0.01)


def recorded(name, gain=1.0, hp_hz=None, cap=None, semis=0.0):
    def f(v, rng):
        x = trim_onset(fetch(name))
        if semis:
            x = resample_pitch(x, semis)
        if hp_hz:
            x = hp(x, hp_hz, SR)
        x = x / np.abs(x).max() * gain
        return trim_tail(x, -62, fade=0.15 if cap else 0.03, cap=cap)
    return f


# ---- Effects -------------------------------------------------------------------------------


def swell_to_peak(name, length):
    """The part of a recorded cymbal swell that leads up to its peak, ending on the peak."""
    x = trim_onset(fetch(name))
    m = np.convolve(np.abs(x).max(axis=1), np.ones(441) / 441, mode='same')
    pk = int(np.argmax(m))
    seg = x[max(0, pk - int(length * SR)): pk]
    return seg / (np.abs(seg).max() + 1e-12)


def fx_riser(v, rng, seconds=7.5, swell='sus-swell'):
    """Riser: white noise through a band-pass sweeping from 250 Hz to 12 kHz with rising resonance, a
    supersaw climbing three octaves, a real cymbal swell under it, a gate speeding up, widening stereo,
    and a hall tail after the top. It peaks exactly `seconds` after the file starts (7.5 s = 4 bars at
    128 BPM; the short riser 1.875 s = 1 bar), so it can be started on a bar line."""
    n = int(seconds * FS)
    t = tvec(n)
    p = t / seconds
    nz = noise(n, rng, 2)
    cut = 250 * (12000 / 250) ** (p ** 1.5)
    q = 0.8 + 2.5 * p ** 2
    sweep = np.stack([svf(nz[:, c], cut, 1.0, 'bp') + 0.5 * svf(nz[:, c], cut * 1.4, q, 'bp') for c in range(2)], axis=1)
    sweep *= (p ** 1.6)[:, None]
    rate = 2 + 14 * p ** 2
    gate = 0.65 + 0.35 * np.sign(np.sin(2 * np.pi * np.cumsum(rate) / FS))
    gate = lp(gate, 200)
    sweep *= np.where(p > 0.55, gate, 1.0)[:, None]
    f = 110 * 2 ** (3 * p ** 1.4)
    saws = supersaw(1.0, n, rng, None, voices=7, detune=30, bend=f)
    saws = hp(saws, 200)
    saws = svf(saws, f * 6, 0.9, 'lp') * (p ** 2.2)[:, None] * 0.35
    x = down(sweep + saws)
    w = (0.5 + 0.9 * np.linspace(0, 1, len(x)))
    mid, side = (x[:, 0] + x[:, 1]) / 2, (x[:, 0] - x[:, 1]) / 2 * w
    x = np.stack([mid + side, mid - side], axis=1)
    cym = swell_to_peak(swell, seconds * 0.9)
    cym = hp(cym, 350, SR)
    x = mix(x / np.abs(x).max(), np.concatenate([np.zeros((len(x) - len(cym), 2)), cym * 0.5]))
    tail = reverb(x, ir('hall'), 0.35, SR)
    x = mix(x, tail - fit(x, len(tail)))
    fin = np.linspace(0, 1, int(0.05 * SR))[:, None]
    x[: len(fin)] *= fin
    return trim_tail(x, -60, fade=0.4)


def fx_downlifter(v, rng, seconds=4.0):
    """Downlifter: noise through a low-pass falling from 14 kHz to 150 Hz, a falling supersaw, fading
    out into a hall."""
    n = int(seconds * FS)
    t = tvec(n)
    p = t / seconds
    nz = noise(n, rng, 2)
    cut = 14000 * (150 / 14000) ** (p ** 0.8)
    x = np.stack([svf(nz[:, c], cut, 1.6, 'lp') for c in range(2)], axis=1)
    f = 880 * 2 ** (-4 * p ** 0.9)
    saws = supersaw(1.0, n, rng, None, voices=5, detune=25, bend=f)
    saws = svf(saws, np.maximum(f * 5, 200), 0.9, 'lp') * 0.3
    amp = (1 - p) ** 1.3 * np.minimum(1, t / 0.004)
    x = down((x + saws) * amp[:, None])
    x = reverb(x, ir('hall'), 0.4, SR)
    return trim_tail(x, -60, fade=0.4)


def fx_impact(v, rng):
    """Impact: a sub boom falling from 90 to 32 Hz, a distorted kick transient, a noise blast and a real
    crash cymbal, glued and sent into a huge hall (the sub stays dry)."""
    n = int(6.0 * FS)
    t = tvec(n)
    f = 32 + 58 * np.exp(-t / 0.25) + 200 * np.exp(-t / 0.01)
    boom = np.sin(phase_of(f)) * np.exp(-t / 1.1) * np.minimum(1, t / 0.0005) * np.clip((6.0 - t) / 1.0, 0, 1)
    boom = sat(boom * 2.0, 1.0, 0.1) / 1.4
    blast = bp(noise(n, rng, 2), 150, 7000) * (np.exp(-t / 0.25) * np.minimum(1, t / 0.002))[:, None]
    sub = down(np.stack([boom, boom], axis=1))
    top = down(blast)
    top = top / np.abs(top).max()
    kick = k_bigroom(1.0, rng)
    kick = limit(kick / np.abs(kick).max(), 0.35)
    crash = hp(trim_onset(fetch('crash')), 300, SR)
    crash = crash / np.abs(crash).max()
    wet_src = compress(mix(top * 0.7, kick, crash * 1.1), -14, 3, 0.002, 0.25, fs=SR)
    wet = reverb(wet_src, ir('huge'), 0.8, SR)
    x = mix(sub / np.abs(sub).max() * 0.7, wet / np.abs(wet).max())
    x = compress(x, -8, 2.5, 0.004, 0.3, fs=SR)
    return trim_tail(x, -60, fade=0.6, cap=6.5)


def fx_reverse_cymbal(v, rng, seconds=1.875):
    """Reverse cymbal: a real crash cymbal and suspended cymbal with a little hall, played backwards and
    shaped so it swells up and stops dead (1.875 s = one bar at 128 BPM)."""
    a = trim_onset(fetch('crash'))
    b = trim_onset(fetch('sus-hit'))
    x = mix(a / np.abs(a).max(), b / np.abs(b).max() * 0.5)
    x = reverb(x[: int(4 * SR)], ir('hall'), 0.3, SR)
    seg = x[: int(seconds * SR)][::-1].copy()
    seg *= (np.linspace(0, 1, len(seg)) ** 2.2)[:, None]
    seg = hp(seg, 250, SR)
    fade = int(0.003 * SR)
    seg[-fade:] *= np.linspace(1, 0, fade)[:, None]
    return seg


def fx_laser(v, rng):
    """Laser: an FM zap sweeping down from 4 kHz with a ping-pong echo."""
    n = int(0.45 * FS)
    t = tvec(n)
    fc = 180 + 3800 * np.exp(-t / 0.06)
    mod = np.sin(phase_of(fc * 1.5)) * (3.0 * np.exp(-t / 0.08))
    car = np.sin(phase_of(fc) + mod)
    amp = np.exp(-t / 0.12) * np.minimum(1, t / 0.001)
    x = down(pan(car * amp, 0))
    d = int(0.11 * SR)
    out = np.zeros((len(x) + 4 * d, 2))
    out[: len(x)] += x
    for i in range(1, 4):
        side = 0 if i % 2 else 1
        out[i * d: i * d + len(x), side] += x[:, side] * 0.45 ** i * 1.4
    return trim_tail(out, -60, fade=0.05)


def fx_airhorn(v, rng):
    """Air horn: three blasts of detuned saws and pulses, horn-like resonances, overdriven."""
    f0 = 466.16
    blasts = [(0.0, 0.13), (0.19, 0.13), (0.38, 0.8)]
    n = int(1.45 * FS)
    t = tvec(n)
    env = np.zeros(n)
    bend = np.ones(n)
    for s, d in blasts:
        e = np.clip((t - s) / 0.006, 0, 1) * np.clip((s + d - t) / 0.03, 0, 1)
        env = np.maximum(env, e)
    last = blasts[-1]
    bend *= 2 ** (-np.clip((t - last[0] - last[1] + 0.25) / 0.25, 0, 1) * 1.5 / 12)
    x = np.zeros(n)
    for c, w in ((-12, 0.5), (0, 0.3), (9, 0.5), (-7, 0.3)):
        x += saw(f0 * 2 ** (c / 1200) * bend, phase0=rng.uniform())
        x += pulse(f0 * 2 ** (-c / 1200) * bend * 2, w, phase0=rng.uniform()) * 0.35
    x = peq(x, 1000, 9, 2.5)
    x = peq(x, 2600, 7, 3)
    x = bp(x, 350, 6000)
    x = np.tanh(3.0 * x / np.abs(x).max())
    x = lp(x, 7000) * env
    x = down(pan(x, 0))
    x = reverb(x, ir('room'), 0.3, SR)
    return trim_tail(x, -60, fade=0.1)


def fx_siren(v, rng):
    """Rave siren: a square and a saw swooping between 700 and 1500 Hz, with a ping-pong echo."""
    n = int(2.0 * FS)
    t = tvec(n)
    lfo = 0.5 - 0.5 * np.cos(2 * np.pi * 2.0 * t)
    f = 700 * (1500 / 700) ** lfo
    x = pulse(f, 0.5, phase0=0.1) * 0.6 + saw(f * 1.005, phase0=0.3) * 0.4
    x = svf(x, np.full(n, 4500.0), 0.9, 'lp')
    amp = np.minimum(1, t / 0.01) * np.clip((2.0 - t) / 0.05, 0, 1)
    x = down(pan(x * amp, 0))
    d = int(0.1875 * SR)
    out = np.zeros((len(x) + 3 * d, 2))
    out[: len(x)] += x
    for i in range(1, 4):
        out[i * d: i * d + len(x), i % 2] += x[:, i % 2] * 0.4 ** i * 1.4
    return trim_tail(out, -60, fade=0.05)


def fx_snap(v, rng):
    """Finger snap: a very short band of noise around 2-4 kHz with a little body and a small room."""
    n = int(0.25 * FS)
    t = tvec(n)
    nz = bp(noise(n, rng), 1600, 4800, order=2) * np.exp(-t / 0.007)
    body = np.sin(2 * np.pi * 1250 * t) * np.exp(-t / 0.004) * 0.5
    x = down(pan(nz + body, 0))
    x = x + 0.25 * (reverb(x, ir('room'), 1.0, SR)[: len(x)] - x)
    return trim_tail(x, -60, fade=0.03)


def fx_sub_drop(v, rng):
    """Sub drop: a saturated sine falling from 85 to 28 Hz over two and a half seconds."""
    n = int(2.8 * FS)
    t = tvec(n)
    f = 28 + 57 * np.exp(-t / 0.8)
    y = np.sin(phase_of(f)) * np.minimum(1, t / 0.002) * np.exp(-t / 1.6)
    y = sat(y * 1.8, 1.0, 0.1) / 1.3
    y = lp(hp(y, 20), 2000)
    return trim_tail(down(np.stack([y, y], axis=1)), -58, fade=0.3)


def fx_tape_stop(v, rng):
    """Tape stop: a beat of kick, clap, bass and a power chord, slowing to a halt like a stopped deck."""
    beat = 60 / 128
    kick = k_bigroom(1.0, rng)
    clap = c_edm(1.0, rng)
    n = int(1.2 * FS)
    t = tvec(n)
    bass = ladder(saw(np.full(n, hz(36))) * 0.5, np.full(n, 600.0), 0.2, 1.5)
    chord = supersaw(hz(48), n, rng, None, voices=5, detune=20) + supersaw(hz(55), n, rng, None, voices=5, detune=20)
    chord = ladder(chord * 0.4, np.full(n, 3000.0), 0.1, 1.0)
    music = down(pan(bass, 0) + chord * 0.6) * 0.5
    src = mix(music, kick, np.concatenate([np.zeros((int(beat * SR), 2)), clap * 0.7]),
              np.concatenate([np.zeros((int(2 * beat * SR), 2)), kick]))
    m = int(1.1 * SR)
    tt = np.arange(m) / SR
    speed = np.clip(1 - tt / 1.0, 0, 1) ** 1.6
    x = varispeed(src, speed)
    x = hp(fade_out(x[: int(1.05 * SR)], 0.04), 25, SR)
    return trim_onset(x)


def fx_glitch(v, rng):
    """Glitch: a slice of a chord stuttered faster and faster, pitch stepping down, bit-crushed."""
    stab, _ = decaying(60, 1.0, rng, b_future_stab, 0.6)
    noise_hit = hp(noise(int(0.05 * SR), rng, 2), 3000, SR) * 0.2
    src = mix(stab, noise_hit)
    out = []
    lens = [0.0586] * 4 + [0.0293] * 6 + [0.0146] * 8 + [0.0073] * 8
    for i, L in enumerate(lens):
        seg = src[: int(L * SR)]
        seg = resample_pitch(seg, -i * 0.6)[: int(L * SR)]
        seg = fit(seg, int(L * SR)).copy()
        k = min(40, len(seg) // 4)
        seg[-k:] *= np.linspace(1, 0, k)[:, None]
        if i % 3 == 2:
            q = 2 ** 5
            seg = np.round(seg * q) / q
            seg = np.repeat(seg[::4], 4, axis=0)[: len(seg)]
        out.append(seg)
    x = np.concatenate(out)
    x = lp(x, 14000, SR)
    return trim_onset(fade_out(x, 0.01))


# ---- The catalog --------------------------------------------------------------------------

SOFT_LOUD = (50, 115)
ONE = (100,)
DRUM_LAYERS = (60, 120)
FX_LAYER = (120,)


def mel(id, name, build, lo, hi, kind, layers=ONE, loop_at=1.0, loop_sec=1.6, seconds=3.0, step=3):
    return dict(id=id, name=name, build=build, lo=lo, hi=hi, kind=kind, layers=layers, loop_at=loop_at,
                loop_sec=loop_sec, seconds=seconds, step=step)


MELODIC = [
    mel('s-edm-supersaw', 'Supersaw Lead', b_supersaw_lead, 48, 96, 'sustain', SOFT_LOUD, loop_at=0.8, loop_sec=1.5),
    mel('s-edm-supersaw-pad', 'Supersaw Chords', b_supersaw_pad, 36, 84, 'sustain', ONE, loop_at=1.5, loop_sec=2.0),
    mel('s-edm-saw-brass', 'EDM Saw Brass', b_saw_brass, 36, 84, 'sustain', SOFT_LOUD, loop_at=1.2, loop_sec=1.5),
    mel('s-edm-pluck', 'EDM Pluck', b_pluck, 48, 96, 'decay', SOFT_LOUD, seconds=2.0),
    mel('s-edm-future-stab', 'Future Bass Stab', b_future_stab, 48, 84, 'decay', ONE, seconds=2.2),
    mel('s-edm-house-piano', 'House Piano', b_house_piano, 36, 96, 'decay', SOFT_LOUD, seconds=4.0),
    mel('s-edm-synth-keys', 'Synth Keys', b_synth_keys, 36, 96, 'decay', ONE, seconds=3.5),
    mel('s-edm-dark-bass', 'Dark Bass', b_dark_bass, 24, 60, 'sustain', ONE, loop_at=1.05, loop_sec=2.0),
    mel('s-edm-reese', 'Reese Bass', b_reese, 24, 60, 'sustain', ONE, loop_at=1.05, loop_sec=2.2),
    mel('s-edm-808', '808 Bass', b_808, 24, 60, 'decay', ONE, seconds=3.5),
    mel('s-edm-808-glide', '808 Glide', b_808_glide, 24, 60, 'decay', ONE, seconds=3.5),
    mel('s-edm-warm-pad', 'Warm Pad', b_warm_pad, 36, 84, 'sustain', ONE, loop_at=1.85, loop_sec=2.0),
    mel('s-edm-airy-pad', 'Airy Pad', b_airy_pad, 48, 96, 'sustain', ONE, loop_at=2.3, loop_sec=2.0),
]

# Drum kits: key -> (piece, layers, level in dB relative to the kick). The effects keys 84-100 follow
# Lumora's drum map (producer/src/ui/drums.ts); they live in s-kit-edm and the trap kit plays the same files.
SHARED = {
    41: (recorded('tom-lo', hp_hz=30), FX_LAYER, -4),
    43: (recorded('tom-lo', hp_hz=30, semis=2), FX_LAYER, -4),
    45: (recorded('tom-mid', hp_hz=40), FX_LAYER, -4),
    47: (recorded('tom-mid', hp_hz=40, semis=2), FX_LAYER, -4),
    48: (recorded('tom-hi', hp_hz=50), FX_LAYER, -4),
    50: (recorded('tom-hi', hp_hz=50, semis=2), FX_LAYER, -4),
    49: (recorded('crash', hp_hz=200, cap=4.5), FX_LAYER, -3),
    51: (recorded('ride', hp_hz=200, cap=3.0), FX_LAYER, -7),
    56: (recorded('cowbell', hp_hz=150), FX_LAYER, -9),
    57: (recorded('sus-hit', hp_hz=200, cap=4.5), FX_LAYER, -4),
    70: (recorded('shaker1', hp_hz=300), FX_LAYER, -12),
    75: (recorded('claves', hp_hz=200), FX_LAYER, -9),
    82: (recorded('shaker2', hp_hz=300), FX_LAYER, -12),
}

FX = {
    84: (fx_riser, FX_LAYER, -3, 'Riser'),
    85: (fx_downlifter, FX_LAYER, -3, 'Downlifter'),
    86: (fx_impact, FX_LAYER, 0, 'Impact'),
    87: (fx_reverse_cymbal, FX_LAYER, -5, 'Reverse cymbal'),
    88: (fx_laser, FX_LAYER, -7, 'Laser'),
    90: (fx_airhorn, FX_LAYER, -5, 'Air horn'),
    93: (fx_siren, FX_LAYER, -8, 'Siren'),
    94: (fx_snap, FX_LAYER, -6, 'Snap'),
    95: (s_build, FX_LAYER, -2, 'Build-up snare'),
    96: (fx_sub_drop, FX_LAYER, -2, 'Sub drop'),
    97: (lambda v, rng: fx_riser(v, rng, 1.875, 'sus-swell-short'), FX_LAYER, -4, 'Short riser'),
    98: (fx_tape_stop, FX_LAYER, -2, 'Tape stop'),
    99: (fx_glitch, FX_LAYER, -5, 'Glitch'),
    100: (c_big, FX_LAYER, -1, 'Big clap'),
}

KITS = {
    's-kit-edm': dict(name='EDM Kit (real)', fx=True, keys={
        35: (k_house, DRUM_LAYERS, -1),
        36: (k_bigroom, DRUM_LAYERS, 0),
        37: (recorded('rim-808', hp_hz=80), FX_LAYER, -7),
        38: (s_edm, DRUM_LAYERS, 0),
        39: (c_edm, DRUM_LAYERS, -1.5),
        40: (snare_clap(s_edm, c_edm), DRUM_LAYERS, -1),
        42: (lambda v, rng: hat(v, rng, 'closed'), DRUM_LAYERS, -10),
        44: (lambda v, rng: hat(v, rng, 'pedal'), DRUM_LAYERS, -11),
        46: (lambda v, rng: hat(v, rng, 'open'), DRUM_LAYERS, -9),
        **SHARED,
    }),
    's-kit-trap': dict(name='Trap Kit (real)', fx=False, keys={
        35: (lambda v, rng: k_808(v, rng, key=29, tail=1.6), DRUM_LAYERS, 0),
        36: (lambda v, rng: k_808(v, rng, key=31, tail=0.7), DRUM_LAYERS, 0),
        37: (recorded('rim-se1', hp_hz=80), FX_LAYER, -7),
        38: (s_trap, DRUM_LAYERS, 0),
        39: (c_trap, DRUM_LAYERS, -1.5),
        40: (snare_clap(s_trap, c_trap), DRUM_LAYERS, -1),
        42: (lambda v, rng: hat(v, rng, 'closed', 1.18, 1.12), DRUM_LAYERS, -10),
        44: (lambda v, rng: hat(v, rng, 'pedal', 1.18, 1.12), DRUM_LAYERS, -11),
        46: (lambda v, rng: hat(v, rng, 'open', 1.18, 1.12), DRUM_LAYERS, -9),
        **SHARED,
    }),
}
FX_HOME = 's-kit-edm'

# The kick's level (loudest 0.3 s, ear-weighted RMS, dBFS; the GM kits' kicks measure about -17 on this
# meter, EDM kits sit a little hotter); the rest of a kit sits relative to it, much as in the GM kits.
KICK_LEVEL = -15.0
SOFT_DRUM = -7.0  # the soft drum layer sits this far under the loud one (kits keep their own balance)


def all_ids():
    return [s['id'] for s in MELODIC] + list(KITS)


# ---- Rendering jobs ---------------------------------------------------------------------------


def seed_for(*parts):
    return int(hashlib.sha256('|'.join(map(str, parts)).encode()).hexdigest()[:12], 16)


def v_of(layers, vel):
    if len(layers) == 1:
        return 1.0
    return (vel - layers[0]) / (layers[-1] - layers[0])


def mel_keys(s):
    keys = list(range(s['lo'], s['hi'] + 1, s['step']))
    if keys[-1] != s['hi']:
        keys.append(s['hi'])
    return keys


def lift_start(x, floor=0.01, fade_ms=0.5):
    """Swells start on the bar line. The app's sampler skips everything quieter than 0.3 % of the peak,
    so the near-silent first part of a swell is raised to just above that (about -40 dB under the peak,
    still inaudible under the music) instead of being skipped, which would make it arrive late."""
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    pk = np.abs(x).max()
    e = uniform_filter1d(maximum_filter1d(np.abs(x).max(axis=1), int(0.005 * SR)), int(0.005 * SR)) / pk
    g = np.clip(floor / (e + 1e-12), 1.0, 1e5)
    g = uniform_filter1d(np.minimum.accumulate(g), int(0.01 * SR), mode='nearest')
    y = x * g[:, None]
    n = max(1, int(fade_ms * 1e-3 * SR))
    y[:n] *= np.linspace(0, 1, n)[:, None]
    return y * (pk / np.abs(y).max())


def render_job(job):
    """One file's audio (float stereo at 44.1 kHz) and loop."""
    kind, sid, key, vel = job
    rng = np.random.default_rng(seed_for(sid, key, vel))
    if kind == 'mel':
        s = next(m for m in MELODIC if m['id'] == sid)
        v = v_of(s['layers'], vel)
        if s['kind'] == 'sustain':
            x, loop = sustained(key, v, rng, s['build'], s['loop_at'], s['loop_sec'])
        else:
            x, loop = decaying(key, v, rng, s['build'], s['seconds'])
            x = trim_onset(x)
    else:
        piece = (FX[key] if key in FX else KITS[sid]['keys'][key])
        v = v_of(piece[1], vel)
        x = piece[0](v, rng)
        x = dc_block(x)
        if key not in (84, 87, 97):  # the swells start where they become audible (trimmed inside)
            x = trim_onset(x)
        else:
            x = lift_start(x)
        loop = None
    return dict(sid=sid, key=key, vel=vel, audio=np.ascontiguousarray(x, dtype=np.float64), loop=loop)


def jobs_for(ids):
    jobs = []
    for s in MELODIC:
        if s['id'] in ids:
            for k in mel_keys(s):
                for v in s['layers']:
                    jobs.append(('mel', s['id'], k, v))
    for kid, kit in KITS.items():
        if kid in ids:
            for k, piece in kit['keys'].items():
                for v in piece[1]:
                    jobs.append(('drum', kid, k, v))
            if kit['fx']:
                for k, piece in FX.items():
                    jobs.append(('fx', kid, k, piece[1][0]))
    return jobs


# ---- Leveling, files and manifest ----------------------------------------------------------------


def is_mono(a):
    side = (a[:, 0] - a[:, 1]) / 2
    mid = (a[:, 0] + a[:, 1]) / 2
    return np.sum(side ** 2) < 1e-5 * np.sum(mid ** 2)


def level_melodic(results, s):
    """As make-samples.py: one loudness per sound and velocity layer, zones keep half of their own balance."""
    for v in s['layers']:
        group = [r for r in results if r['vel'] == v]
        lv = {r['key']: loudness(r['audio'], r['loop']) for r in group}
        med = float(np.median(list(lv.values())))
        for r in group:
            g = (TARGET / med) * (med / lv[r['key']]) ** 0.5
            r['audio'] = r['audio'] * min(g, CEILING / np.abs(r['audio']).max())


def level_drums(results, kit):
    """A kit keeps its own balance: every piece is set to its level relative to the kick."""
    for r in results:
        k = r['key']
        rel = FX[k][2] if k in FX else kit['keys'][k][2]
        layers = FX[k][1] if k in FX else kit['keys'][k][1]
        target = KICK_LEVEL + rel + (SOFT_DRUM if len(layers) > 1 and r['vel'] == layers[0] else 0)
        lvl = loudness(r['audio'], None, window=0)
        g = 10 ** (target / 20) / max(lvl, 1e-9)
        a = r['audio'] * g
        pk = np.abs(a).max()
        if pk > CEILING:
            # Up to 9 dB of the peak is taken by the limiter (claps are all spikes), the rest by
            # turning the piece down.
            over = 20 * np.log10(pk / CEILING)
            lim = min(over, 9.0)
            a = limit(a, CEILING * 10 ** ((over - lim) / 20) * 0.995)
            a *= min(1.0, CEILING / np.abs(a).max())
            r['limited_db'] = (lim, 20 * np.log10(10 ** (target / 20) / loudness(a, None, window=0)))
        r['audio'] = a


def to_pcm16(x, rng, loop=None):
    """Float -> 16-bit with TPDF dither (mono when the sound has no stereo). With a loop, the dither
    after the loop end repeats the dither after the loop start, so the 16-bit loop is bit-exact too."""
    data = x.mean(axis=1, keepdims=True) if is_mono(x) else x
    d = rng.random(data.shape) - rng.random(data.shape)
    if loop:
        a, b = loop
        d[b:] = d[a: a + len(d) - b]
    return np.clip(np.round(data * 32767 + d), -32768, 32767).astype('<i2')


def wav_bytes(pcm, root=None, lo=None, hi=None, vlo=None, vhi=None, loop=None):
    """A 16-bit WAV file (as make-samples.py); with `root`, also the `smpl` chunk (root key, loop) and
    the `inst` chunk (key and velocity range) that samplers and Yamaha Expansion Manager read."""
    ch = pcm.shape[1]
    data = pcm.tobytes()
    chunks = [b'fmt ' + struct.pack('<IHHIIHH', 16, 1, ch, SR, SR * ch * 2, ch * 2, 16), b'data' + struct.pack('<I', len(data)) + data]
    if len(data) % 2:
        chunks[-1] += b'\x00'
    if root is not None:
        loops = [struct.pack('<IIIIII', 0, 0, loop[0], loop[1] - 1, 0, 0)] if loop else []
        smpl = struct.pack('<IIIIIIIII', 0, 0, round(1e9 / SR), root, 0, 0, 0, len(loops), 0) + b''.join(loops)
        chunks.append(b'smpl' + struct.pack('<I', len(smpl)) + smpl)
        inst = struct.pack('<BbbBBBB', root, 0, 0, lo, hi, vlo, vhi) + b'\x00'
        chunks.append(b'inst' + struct.pack('<I', 7) + inst)
    body = b'WAVE' + b''.join(chunks)
    return b'RIFF' + struct.pack('<I', len(body)) + body


def master_pcm(path):
    with open(path, 'rb') as f:
        b = f.read()
    ch = struct.unpack('<H', b[22:24])[0]
    n = struct.unpack('<I', b[40:44])[0]
    return np.frombuffer(b[44: 44 + n], dtype='<i2').reshape(-1, ch)


def write_files(r, folder):
    """The master WAV and the app's MP3 (encoded from the master's samples, as make-samples.py)."""
    pcm = to_pcm16(r['audio'], np.random.default_rng(seed_for('dither', r['sid'], r['key'], r['vel'])), r['loop'])
    name = f"{r['key']}-{r['vel']}"
    for base in (OUT, HQ):
        os.makedirs(os.path.join(base, folder), exist_ok=True)
    with open(os.path.join(HQ, folder, name + '.wav'), 'wb') as f:
        f.write(wav_bytes(pcm))
    subprocess.run(
        ['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', str(pcm.shape[1]), '-i', '-', '-map_metadata', '-1',
         '-fflags', '+bitexact', '-flags:a', '+bitexact', '-c:a', 'libmp3lame', '-q:a', '3',
         os.path.join(OUT, folder, name + '.mp3')],
        input=pcm.tobytes(), check=True,
    )
    return dict(file=f'{folder}/{name}.mp3', master=f'{folder}/{name}.wav', frames=int(len(pcm)), ch=int(pcm.shape[1]),
                pcm=hashlib.sha256(pcm.tobytes()).hexdigest()[:16])


def ranges(values, lo, hi):
    """Split lo..hi between sorted `values` at the midpoints: [(lo_i, hi_i)] (as make-samples.py)."""
    out = []
    for i, v in enumerate(values):
        a = lo if i == 0 else (values[i - 1] + v) // 2 + 1
        b = hi if i == len(values) - 1 else (v + values[i + 1]) // 2
        out.append((a, b))
    return out


def folder_bytes(base, sid):
    folder = os.path.join(base, sid)
    return sum(os.path.getsize(os.path.join(folder, f)) for f in os.listdir(folder)) if os.path.isdir(folder) else 0


def sound_entry(sid, kind, results, files):
    zones = []
    keys = sorted({r['key'] for r in results})
    kr = [(k, k) for k in keys] if kind == 'drums' else ranges(keys, 0, 127)
    for k, (lo, hi) in zip(keys, kr):
        vels = sorted(r['vel'] for r in results if r['key'] == k)
        layers = []
        for v, (vlo, vhi) in zip(vels, ranges(vels, 1, 127)):
            f = files[(sid, k, v)]
            layer = dict(vel=v, vlo=vlo, vhi=vhi, file=f['file'], master=f['master'], frames=f['frames'], ch=f['ch'])
            loop = next(r['loop'] for r in results if r['key'] == k and r['vel'] == v)
            if loop:
                layer['loop'] = [int(loop[0]), int(loop[1])]
            layer['pcm'] = f['pcm']
            layers.append(layer)
        zones.append(dict(root=k, lo=lo, hi=hi, layers=layers))
    h = hashlib.sha256()
    for z in zones:
        for l in z['layers']:
            h.update(json.dumps(l, sort_keys=True).encode())
    return dict(id=sid, kind=kind, zones=zones, bytes=folder_bytes(OUT, sid), masterBytes=folder_bytes(HQ, sid),
                hash=h.hexdigest()[:16])


NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def note_name(k):
    """As on Yamaha keyboards: middle C (60) is C3."""
    return f'{NOTE_NAMES[k % 12]}{k // 12 - 2}'


README = """Lumora Producer EDM sounds for the keyboard
===========================================

One folder per sound: 44.1 kHz 16-bit WAV files, named <MIDI note>-<note>-v<velocity>.wav
(note names as on Yamaha keyboards: middle C, MIDI note 60, is C3). Each file carries its root
key and loop in a `smpl` chunk and its key and velocity range in an `inst` chunk; the ranges are
also listed below, for setting them by hand in Yamaha Expansion Manager if it does not take them
from the file. Sustained sounds loop seamlessly between the loop points listed (sample frames;
the end is the last frame of the loop; the loops are exact, no crossfade is needed).

Drum kits: one file per key (the key is its own range). Keys 84-100 are Lumora's effects keys:
84 riser (peaks 7.5 s in = 4 bars at 128 BPM), 85 downlifter, 86 impact, 87 reverse cymbal
(1 bar at 128 BPM), 88 laser, 90 air horn, 93 siren, 94 snap, 95 build-up snare, 96 sub drop,
97 short riser (1 bar), 98 tape stop, 99 glitch, 100 big clap.

Free to use for anything: the sounds are Lumora's own designs and public-domain (CC0) recordings,
see EDM-CREDITS.md.

"""


def keyboard_zip(sounds):
    """The keyboard pack (as make-samples.py): WAVs with smpl and inst chunks, and a README of the ranges."""
    names = {**{m['id']: m['name'] for m in MELODIC}, **{k: v['name'] for k, v in KITS.items()}}
    text = [README]
    os.makedirs(os.path.dirname(KEYBOARD_ZIP), exist_ok=True)
    with zipfile.ZipFile(KEYBOARD_ZIP + '.part', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(CREDITS, 'EDM-CREDITS.md')
        for e in sounds:
            folder = names.get(e['id'], e['id']).replace('/', '-')
            text.append(f"\n{folder}  ({e['id']})\n")
            for zone in e['zones']:
                for l in zone['layers']:
                    pcm = master_pcm(os.path.join(HQ, l['master']))
                    key = zone['lo'] if e['kind'] == 'drums' else zone['root']
                    name = f"{key:03d}-{note_name(key)}-v{l['vel']:03d}.wav"
                    z.writestr(f'{folder}/{name}', wav_bytes(pcm, zone['root'], zone['lo'], zone['hi'], l['vlo'], l['vhi'], l.get('loop')))
                    loop = f"  loop {l['loop'][0]}-{l['loop'][1] - 1}" if l.get('loop') else ''
                    text.append(f"  {name}  root {note_name(zone['root'])}  keys {note_name(zone['lo'])}-{note_name(zone['hi'])}"
                                f"  velocity {l['vlo']}-{l['vhi']}{loop}\n")
        z.writestr('README.txt', ''.join(text))
    os.replace(KEYBOARD_ZIP + '.part', KEYBOARD_ZIP)


def main():
    args = sys.argv[1:]
    ids = all_ids()
    want = set()
    for a in args:
        hit = [c for c in (a, f's-{a}', f's-edm-{a}') if c in ids]
        if not hit:
            sys.exit(f'unknown sound: {a} (sounds: {", ".join(ids)})')
        want.add(hit[0])
    todo = [i for i in ids if not want or i in want]
    if 's-kit-trap' in todo and FX_HOME not in todo:
        todo.append(FX_HOME)  # the trap kit plays the EDM kit's effects files
    for d in (CACHE, OUT, HQ):
        os.makedirs(d, exist_ok=True)
    for name in SOURCES:
        fetch(name)
    jobs = jobs_for(set(todo))
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        results = list(pool.map(render_job, jobs, chunksize=1))
    manifest_path = os.path.join(OUT, 'edm-manifest.json')
    old = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as f:
            old = {e['id']: e for e in json.load(f).get('sounds', [])}
    files = {}
    for sid in todo:
        res = [r for r in results if r['sid'] == sid]
        for base in (OUT, HQ):
            shutil.rmtree(os.path.join(base, sid), ignore_errors=True)
        if sid in KITS:
            level_drums(res, KITS[sid])
        else:
            level_melodic(res, next(m for m in MELODIC if m['id'] == sid))
        for r in res:
            files[(sid, r['key'], r['vel'])] = write_files(r, sid)
            if r.get('limited_db'):
                lim, short = r['limited_db']
                print(f"  {sid} {r['key']}-{r['vel']}: limited {lim:.1f} dB" + (f", {short:.1f} dB under its level" if short > 0.3 else ''))
    for sid in todo:
        res = [dict(key=r['key'], vel=r['vel'], loop=r['loop']) for r in results if r['sid'] == sid]
        if sid in KITS and not KITS[sid]['fx']:
            for k, piece in FX.items():
                v = piece[1][0]
                files[(sid, k, v)] = files[(FX_HOME, k, v)]
                res.append(dict(key=k, vel=v, loop=None))
        kind = 'drums' if sid in KITS else next(m for m in MELODIC if m['id'] == sid)['kind']
        e = old[sid] = sound_entry(sid, kind, res, files)
        print(f"{sid:22s} {len(e['zones']):3d} zones {sum(len(z['layers']) for z in e['zones']):4d} files "
              f"{e['bytes'] / 1e6:6.2f} MB mp3 {e['masterBytes'] / 1e6:6.2f} MB wav", flush=True)
    sounds = [old[i] for i in ids if i in old]
    version = hashlib.sha256(''.join(e['hash'] for e in sounds).encode()).hexdigest()[:12]
    man = dict(format=1, version=version, sampleRate=SR,
               source='Lumora EDM pack: Lumora designs and public-domain (CC0) recordings, see EDM-CREDITS.md', sounds=sounds)
    for d in (OUT, HQ):
        with open(os.path.join(d, 'edm-manifest.json'), 'w') as f:
            json.dump(man, f, separators=(',', ':'))
        shutil.copyfile(CREDITS, os.path.join(d, 'EDM-CREDITS.md'))
    keyboard_zip(sounds)
    app = sum(e['bytes'] for e in sounds)
    hq = sum(e['masterBytes'] for e in sounds)
    print(f'{len(sounds)} sounds; app files {app / 1e6:.1f} MB, masters {hq / 1e6:.1f} MB, '
          f'keyboard pack {os.path.getsize(KEYBOARD_ZIP) / 1e6:.1f} MB; version {version}')


if __name__ == '__main__':
    main()
