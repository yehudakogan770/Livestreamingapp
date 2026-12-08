#!/usr/bin/env python3
"""Lumora Producer's Pro pack: a concert grand, studio strings, brass, saxophones, woodwinds, basses,
guitars, mallets and real acoustic drum kits, made from the best freely redistributable multi-sampled
recordings, in the same format as the General MIDI bank (producer/tools/make-samples.py).

    pip install numpy scipy numba soundfile soxr             (ffmpeg with libmp3lame must be on the PATH; git too)
    python3 producer/tools/make-pro.py                  # everything
    python3 producer/tools/make-pro.py grand kit        # some (the "s-" / "s-pro-" prefix is optional)

Where the sounds come from
--------------------------
Every sound is a recording of a real instrument; nothing is synthesized. The sources (see SOURCES and
producer/tools/PRO-CREDITS.md) are public domain (CC0 1.0), except the Salamander Grand Piano (CC BY 3.0,
credited in PRO-CREDITS.md, which ships with the app's files and the keyboard packs). The script fetches
them itself from GitHub at pinned commits (a partial clone: only the files it uses are downloaded) into
LUMORA_PRO_CACHE (default ~/.cache/lumora-pro-sources).

How each sound is made
----------------------
- Every sample is read at its own rate and depth (24-bit / 48 kHz for some) and brought to 44.1 kHz in
  64-bit float with a very-high-quality resampler (soxr VHQ); a rumble filter (20 Hz) takes out DC.
- Tuning: each sustained sample's pitch is measured (YIN over the steady part) and corrected to the
  key it plays (the name gives the note; a sample more than half a semitone from it stops the build);
  the piano uses Salamander's own per-note retuning (natural stretch tuning kept).
- Ensembles (Studio Strings, Brass Section) mix the sections that can play each note in unison, every
  part tuned to the same key and lined up on its attack (violins, violas, cellos, basses / trumpet,
  horn, trombone).
- Drums mix the close and overhead microphones of each hit with the balance the kit's author ships
  (the close mics panned as in the kit, the overheads in stereo); a kit's keys follow the General MIDI
  drum map, and each piece's level matches the same piece of the General MIDI Standard Kit.
- Notes start 1 ms before the attack (faded in); decaying notes end where they fall into the recording's
  noise or to -60 dB, or at the sound's longest length, with a long fade. Sustained notes loop over the
  steady part: both ends on rising zero crossings, the end where the waveform best matches the start,
  the level evened out across the loop, a crossfade baked into its end, and the dither repeated so the
  16-bit loop is seamless (end exclusive; the audio after the end repeats the audio after the start).
- Levels as make-samples.py: an ear-weighted RMS per sound and velocity layer (zones keep half of their
  own balance); every file peaks at or below -1 dBFS.

Output (the layout, names and manifest format of make-samples.py, format 1)
--------------------------------------------------------------------------
docs/producer-samples/<sound-id>/<root>-<vel>.mp3   the app's files, LAME VBR V3, 44.1 kHz (committed)
docs/producer-samples/pro-manifest.json            the Pro sounds (format 1, as manifest.json)
docs/producer-samples/PRO-CREDITS.md               the sources, their licenses and URLs
producer/tools/out/                                not committed (too big for the repository)
    hq/<sound-id>/<root>-<vel>.wav                 lossless masters, 16-bit (TPDF dither), 44.1 kHz
    hq/pro-manifest.json, hq/PRO-CREDITS.md        the same manifest and credits
    lumora-pro-for-keyboard-<n>.zip                for Yamaha Expansion Manager, split to stay under
                                                   480 MB each: WAVs with `smpl` (root, loop) and `inst`
                                                   (key and velocity range) chunks, a README and credits
"""

import glob
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf
import soxr
from numba import njit
from scipy import signal
from scipy.ndimage import minimum_filter1d, uniform_filter1d

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'docs', 'producer-samples')
HQ = os.path.join(ROOT, 'producer', 'tools', 'out', 'hq')
ZIP_BASE = os.path.join(ROOT, 'producer', 'tools', 'out', 'lumora-pro-for-keyboard')
CREDITS = os.path.join(ROOT, 'producer', 'tools', 'PRO-CREDITS.md')
CACHE = os.environ.get('LUMORA_PRO_CACHE', os.path.join(os.path.expanduser('~'), '.cache', 'lumora-pro-sources'))
ZIP_LIMIT = 470e6  # bytes of WAV per keyboard zip (each zip stays under 480 MB)

# The GM bank's tools: the same loudness meter, loop search, WAV chunks and note names.
_spec = importlib.util.spec_from_file_location('make_samples', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'make-samples.py'))
gm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gm)

SR = gm.SR
TARGET = gm.TARGET
CEILING = gm.CEILING

# ---- Sources (pinned commits on GitHub) ------------------------------------------------------

SOURCES = {
    'salamander': ('sfzinstruments/SalamanderGrandPiano', '3382bf9496bba2486f5ab0de55a264d1dfc38404'),
    'vsco': ('sgossner/VSCO-2-CE', '440300901dfe9275fd84e0b7763af1f8443ae62e'),
    'vcsl': ('sgossner/VCSL', 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e'),
    'rusty': ('sfzinstruments/karoryfer.big-rusty-drums', 'f07ce00df34a46b6b08375be56fe116cf15782bc'),
    'growly': ('sfzinstruments/karoryfer.growlybass', '4f483268fc66b5a6d5781d421c0d11b8d08d3fc6'),
    'meat': ('sfzinstruments/karoryfer.meatbass', 'ac9e859564bda286ab5ec672d00ff1aa2fef2895'),
    'weresax': ('sfzinstruments/karoryfer.weresax', 'a4d756b21d2a573aca0d840cce7e71ba5effd4c6'),
    'bearsax': ('sfzinstruments/karoryfer.bear-sax', '7abb3c652525a15dfac80e1b5dfbba9964ee568f'),
    'shiny': ('sfzinstruments/karoryfer.shinyguitar', '57243cca85277dbcc120ce17c6178032f93c80f3'),
    'emily': ('sfzinstruments/karoryfer.emilyguitar', 'b4920dc662fd9cad6dcaccdeecffdd91c8725d8c'),
}


def repo_dir(src):
    return os.path.join(CACHE, SOURCES[src][0].split('/')[1])


def fetch(src, patterns):
    """Check out the files of `src` that match the git pathspecs (downloading only those)."""
    repo, commit = SOURCES[src]
    d = repo_dir(src)
    if not os.path.isdir(os.path.join(d, '.git')):
        os.makedirs(CACHE, exist_ok=True)
        subprocess.run(['git', 'clone', '-q', '--filter=blob:none', '--no-checkout', f'https://github.com/{repo}', d], check=True)
        subprocess.run(['git', '-C', d, 'config', 'gc.auto', '0'], check=True)
    have = subprocess.run(['git', '-C', d, 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
    if have != commit:
        subprocess.run(['git', '-C', d, 'fetch', '-q', '--filter=blob:none', 'origin', commit], check=True)
    missing = [p for p in patterns if not glob.glob(os.path.join(d, p))]
    if missing:
        subprocess.run(['git', '-C', d, 'checkout', '-q', commit, '--'] + missing, check=True)


def files(src, pattern):
    return sorted(glob.glob(os.path.join(repo_dir(src), pattern)))


# ---- Notes -------------------------------------------------------------------------------------

PC = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}


def midi(name, c4):
    """'A#3', 'Eb2', 'db2' -> MIDI note; `c4` is the MIDI note of the name's C4 (60 scientific, 72 when
    the names put middle C at C3 as Yamaha does, 48 for octave numbers one higher)."""
    m = re.fullmatch(r'([A-Ga-g])([#b]?)(-?\d)', name)
    if not m:
        raise ValueError(name)
    k = PC[m.group(1).lower()] + {'#': 1, 'b': -1, '': 0}[m.group(2)]
    return c4 + 12 * (int(m.group(3)) - 4) + k


# ---- Reading and pitch -------------------------------------------------------------------------


def read(path):
    """A recording as float64 at its own rate, always (n, 2)."""
    x, sr = sf.read(path, always_2d=True, dtype='float64')
    if x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    return x[:, :2], sr


def f0_yin(m, sr, lo=25.0, hi=2500.0):
    """Fundamental (Hz) of a steady stretch of audio (YIN, cumulative-mean-normalized difference)."""
    w = min(len(m) // 2, int(0.06 * sr))
    taus = np.arange(max(2, int(sr / hi)), int(sr / lo))
    taus = taus[taus < len(m) - w]
    if len(taus) < 3:
        return 0.0
    x0 = m[:w]
    e0 = np.sum(x0 ** 2)
    c = np.concatenate([[0.0], np.cumsum(m ** 2)])
    corr = signal.fftconvolve(m, x0[::-1], mode='full')[w - 1:]
    d = e0 + (c[taus + w] - c[taus]) - 2 * corr[taus]
    cm = d * np.arange(1, len(d) + 1) / np.maximum(np.cumsum(d), 1e-18)
    idx = np.nonzero(cm < 0.12)[0]
    if len(idx):
        i = int(idx[0])
        while i + 1 < len(cm) and cm[i + 1] < cm[i]:
            i += 1
    else:
        i = int(np.argmin(cm))
    off = 0.0
    if 0 < i < len(cm) - 1:
        a, b, cc = cm[i - 1], cm[i], cm[i + 1]
        den = a - 2 * b + cc
        off = 0.5 * (a - cc) / den if den else 0.0
    return sr / (taus[i] + off)


def measured_key(x, sr, near):
    """The pitch of a sustained recording as a fractional MIDI key: the median of YIN over the
    steady part, searched within a fifth of `near`."""
    m = x.mean(axis=1)
    pk = np.abs(m).max()
    on = int(np.argmax(np.abs(m) > pk * 0.05))
    hz = 440.0 * 2 ** ((near - 69) / 12)
    est = []
    for k in range(8):
        a = on + int((0.25 + 0.2 * k) * sr)
        seg = m[a: a + int(0.2 * sr)]
        if len(seg) < int(0.2 * sr) or np.sqrt(np.mean(seg ** 2)) < pk * 0.02:
            break
        f = f0_yin(seg, sr, hz / 1.5, hz * 1.5)
        if f > 0:
            est.append(69 + 12 * np.log2(f / 440.0))
    return float(np.median(est)) if est else float(near)


def resample(x, sr, semis=0.0):
    """To 44.1 kHz, raised by `semis` semitones (the sample is played that much faster)."""
    rate = sr * 2 ** (semis / 12)
    if abs(rate - SR) < 1e-9:
        return x.copy()
    return soxr.resample(np.ascontiguousarray(x), rate, SR, quality='VHQ')


def onset(x, rel=0.003):
    m = np.abs(x).max(axis=1)
    pk = m.max()
    return int(np.argmax(m > pk * rel)) if pk > 0 else 0


def pan_mono(x, pan):
    """A mono-summed signal placed at `pan` (-1 left .. 1 right), constant power."""
    m = x.mean(axis=1)
    a = (pan + 1) * np.pi / 4
    return np.stack([m * np.cos(a), m * np.sin(a)], axis=1) * np.sqrt(2)


_HP = signal.butter(2, 20, 'highpass', fs=SR, output='sos')


def part_audio(p, root, tune):
    """One part of a sample: read, tuned to `root`, at 44.1 kHz, its mix gain and pan applied.
    p = dict(src, path, key (the note it was recorded at), gain, pan (None keeps stereo), cents)."""
    x, sr = read(p['path'])
    cents = p.get('cents')
    if cents is None and tune:
        got = measured_key(x, sr, p['key'])
        off = got - p['key']
        if abs(off) > 2.2:
            raise SystemExit(f"{p['path']}: sounds at key {got:.2f}, named {p['key']} (check the note names)")
        if abs(off) > 0.5:  # a mislabeled file (it sounds a semitone or two away): tuned to its key all the same
            print(f"  note: {os.path.basename(p['path'])} sounds at key {got:.2f}, named {p['key']}", flush=True)
        cents = -off * 100 if abs(off) > 0.03 else 0.0
    x = resample(x, sr, (root - p['key']) + (cents or 0.0) / 100)
    if p.get('pan') is not None:
        x = pan_mono(x, p['pan'])
    return x * p.get('gain', 1.0)


def mix_parts(parts, root, tune, align=True):
    """The parts of one sample summed; ensembles are lined up on their attacks."""
    xs = [part_audio(p, root, tune) for p in parts]
    if align and len(xs) > 1:
        ons = [onset(x, 0.02) for x in xs]
        first = min(ons)
        xs = [x[o - first:] for x, o in zip(xs, ons)]
    n = max(len(x) for x in xs)
    out = np.zeros((n, 2))
    for x in xs:
        out[: len(x)] += x
    return signal.sosfilt(_HP, out, axis=0)


# ---- Shaping a note --------------------------------------------------------------------------------


def env_rms(m, hop=441, win=882):
    """RMS per 10 ms (20 ms window)."""
    c = np.concatenate([[0.0], np.cumsum(m ** 2)])
    idx = np.arange(0, max(1, len(m) - win), hop)
    return np.sqrt((c[idx + win] - c[idx]) / win) if len(m) > win else np.array([np.sqrt(np.mean(m ** 2))])


def start_at_attack(x):
    """Cut the silence before the note: the file starts 1 ms before the attack, faded in."""
    a = max(0, onset(x) - int(0.001 * SR))
    x = x[a:].copy()
    n = min(int(0.001 * SR), len(x))
    x[:n] *= (0.5 - 0.5 * np.cos(np.linspace(0, np.pi, n)))[:, None]
    return x


def decay_end(x, cap):
    """Decaying sounds: end where the note falls into the recording's noise or to -60 dB, at most
    `cap` seconds, with a long fade."""
    m = x.mean(axis=1)
    e = env_rms(m)
    pk = e.max()
    floor = max(pk * 1e-3, np.percentile(e[-max(5, len(e) // 10):], 50) * 2.0)
    above = np.nonzero(e > floor)[0]
    end = min(len(x), (int(above[-1]) + 3) * 441 if len(above) else len(x), int(cap * SR))
    x = x[:end].copy()
    fade = min(int(1.0 * SR), max(int(0.05 * SR), end // 6))
    x[-fade:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade)))[:, None]
    return x


def sustain_loop(x, loop_len=2.0, settle=0.3, xf_max=0.25):
    """Sustained sounds: a seamless loop over the steady part. Returns (audio, (start, end))."""
    m = x.mean(axis=1)
    e = np.convolve(env_rms(m), np.ones(25) / 25, mode='same')  # 250 ms: bow strokes and vibrato even out
    top = e[: min(len(e), 300)].max()
    att = int(np.argmax(e >= top * 0.7))
    ss = att + int(settle * 100)
    ref = np.median(e[ss: ss + 100]) if ss + 10 < len(e) else top
    j = ss
    while j < len(e) and e[j] >= ref * 0.4:
        j += 1
    se = j - 5  # the steady part ends 50 ms before the level falls away
    avail = (se - ss) / 100
    if avail < 0.62:
        raise ValueError(f'steady part only {avail:.2f} s')
    length = min(loop_len, avail - 0.04)
    ls_t, le_t = ss * 441, int((ss / 100 + length) * SR)
    ls, le, corr = gm.best_loop(m, ls_t, le_t)
    if le > se * 441 + int(0.03 * SR):
        le = se * 441
    x = x.copy()
    n = int(0.1 * SR)
    lvl_a = np.sqrt(np.mean(m[ls: ls + n] ** 2))
    lvl_b = np.sqrt(np.mean(m[le - n: le] ** 2))
    if lvl_a > 0 and lvl_b > 0:
        r = float(np.clip(lvl_a / lvl_b, 0.5, 2.0))
        x[ls:le] *= np.linspace(1, r, le - ls)[:, None]
    xf = min(int(xf_max * SR), (le - ls) // 3, ls)
    w = np.linspace(0, 1, xf)[:, None]
    fo, fi = (1 - w, w) if corr >= 0.5 else (np.sqrt(1 - w), np.sqrt(w))
    x[le - xf: le] = x[le - xf: le] * fo + x[ls - xf: ls] * fi
    x = np.concatenate([x[:le], x[ls: ls + int(0.1 * SR)]])
    return x, (int(ls), int(le))


# ---- What to make ------------------------------------------------------------------------------------
#
# A melodic sound is a list of samples: dict(root, vel, parts=[part]); a part is one recorded file
# (src, path, key it was recorded at, gain, pan, cents). Zones are the samples' roots; layers are the
# velocities (vel = the middle of the velocity range it was recorded for).


def P(src, path, key, gain=1.0, pan=None, cents=None):
    return dict(src=src, path=path, key=key, gain=gain, pan=pan, cents=cents)


def vel_names(n):
    """Nominal velocities for n layers, evenly over 1-127 (the middle of each range)."""
    return [int(round(127 * (2 * i + 1) / (2 * n))) for i in range(n)]


def by_name(src, pattern, regex, c4, layer_of, keep=None):
    """Samples from file names: `regex` captures the note name and the layer token; `layer_of` maps a
    token to a layer index (or None to skip); returns [(key, layer, path)]."""
    out = []
    for f in files(src, pattern):
        m = re.search(regex, os.path.basename(f))
        if not m:
            continue
        g = m.re.groupindex
        li = layer_of(m.group('layer') if 'layer' in g else m.group(2))
        if li is None:
            continue
        k = midi(m.group('note') if 'note' in g else m.group(1), c4)
        if keep and not keep(k):
            continue
        out.append((k, li, f))
    return out


def simple(src, pattern, regex, c4, layer_of, nlayers, step=None, keep=None, **part):
    """One recorded file per sample. With `step`, only keys at least `step` semitones apart are kept."""
    got = by_name(src, pattern, regex, c4, layer_of, keep)
    keys = sorted({k for k, _, _ in got})
    if step:
        chosen = []
        for k in keys:
            if not chosen or k - chosen[-1] >= step:
                chosen.append(k)
        keys = chosen
    vels = vel_names(nlayers)
    out = []
    for k in keys:
        for li in range(nlayers):
            f = next((p for kk, l, p in got if kk == k and l == li), None)
            if f:
                out.append(dict(root=k, vel=vels[li], parts=[P(src, f, k, **part)]))
    return out


def ensemble(sections, roots, nlayers):
    """A section mix per root: sections = [(samples [(key, layer, path)], src, gain, lo, hi)]; each
    section whose range (lo..hi) holds the root plays its nearest sample, tuned to the root."""
    vels = vel_names(nlayers)
    out = []
    for r in roots:
        for li in range(nlayers):
            parts = []
            for got, src, gain, lo, hi in sections:
                if not lo <= r <= hi:
                    continue
                cands = [(abs(k - r), k, p) for k, l, p in got if l == li]
                if cands:
                    _, k, p = min(cands)
                    parts.append(P(src, p, k, gain))
            if parts:
                out.append(dict(root=r, vel=vels[li], parts=parts))
    return out


# -- Piano: Salamander Grand Piano V3 (Yamaha C5), 5 of its 16 velocity layers, minor thirds.
SAL_LAYERS = [4, 7, 10, 13, 16]  # its layers 4, 7, 10, 13, 16 (velocities 37-43, 51-56, 73-80, 97-104, 121-127)
SAL_VEL = [40, 54, 77, 101, 124]


def salamander():
    d = repo_dir('salamander')
    tune = {}
    with open(os.path.join(d, 'Data', 'tune_ret.txt')) as f:
        for line in f:
            m = re.match(r'#define \$TUNE(\d+) (-?\d+)', line)
            if m:
                tune[int(m.group(1))] = int(m.group(2))
    out = []
    for i, name in enumerate(['A0'] + [f'{n}{o}' for o in range(1, 8) for n in ('C', 'D#', 'F#', 'A')] + ['C8']):
        k = midi(name, 60)
        for v, layer in zip(SAL_VEL, SAL_LAYERS):
            out.append(dict(root=k, vel=v, parts=[P('salamander', os.path.join(d, 'Samples', f'{name}v{layer}.flac'), k, cents=tune.get(i + 1, 0))]))
    return out


def piano_cap(key):
    return 12.0 - 9.0 * (key - 21) / (108 - 21)


# -- Strings and brass ensembles (VSCO 2 CE; note names put middle C at C3)
def vsco(pattern, regex, layers):
    return by_name('vsco', pattern, regex, 72, lambda t: layers.get(t))


def studio_strings():
    vln = vsco('Strings/Violin Section/susVib/*.wav', r'_([A-G]#?\d)_(v\d)', {'v1': 0, 'v2': 1})
    vla = vsco('Strings/Viola Section/susvib/*.wav', r'_([A-G]#?\d)_(v\d)_1', {'v1': 0, 'v2': 1})
    vc = vsco('Strings/Cello Section/susvib/*.wav', r'_([A-G]#?\d)_(v\d)_1', {'v1': 0, 'v3': 1})
    cb = vsco('Strings/Solo Contrabass/SusVib/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', {'v1': 0, 'v3': 1})
    roots = list(range(28, 98, 3))
    return ensemble([(vln, 'vsco', 1.0, 55, 127), (vla, 'vsco', 0.9, 48, 86), (vc, 'vsco', 1.0, 36, 76),
                     (cb, 'vsco', 0.7, 0, 52)], roots, 2)


def brass_section():
    tpt = vsco('Brass/Trumpet/sus/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', {'v1': 0, 'v3': 1})
    hn = vsco('Brass/F Horn/sus/*.wav', r'_([A-G]#?\d)_(v\d)_1', {'v1': 0, 'v3': 1})
    tbn = vsco('Brass/Tenor Trombone/sus/*.wav', r'_([A-G]#?\d)_(v\d)_1', {'v1': 0, 'v3': 1})
    roots = list(range(40, 89, 3))
    return ensemble([(tpt, 'vsco', 1.0, 54, 127), (hn, 'vsco', 0.7, 41, 77), (tbn, 'vsco', 0.9, 0, 70)], roots, 2)


def studio_pizz():
    vln = vsco('Strings/Violin Section/Pizz/*_rr1.wav', r'_([A-G]#?\d)_(v\d)_rr1', {'v1': 0, 'v2': 1})
    vla = vsco('Strings/Viola Section/pizz/*_rr1.wav', r'_([A-G]#?\d)_(v\d)_rr1', {'v1': 0, 'v2': 1})
    vc = vsco('Strings/Cello Section/pizzT/*_RR1.wav', r'_([A-G]#?\d)_(v\d)_RR1', {'v1': 0, 'v2': 1})
    cb = vsco('Strings/Solo Contrabass/Pizz/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', {'v1': 0, 'v3': 1})
    roots = list(range(28, 98, 3))
    return ensemble([(vln, 'vsco', 1.0, 55, 127), (vla, 'vsco', 0.9, 48, 86), (vc, 'vsco', 1.0, 36, 76),
                     (cb, 'vsco', 0.7, 0, 52)], roots, 2)


# -- Drums: Big Rusty Drums (Karoryfer), close + overhead mics mixed as the kit's own default program.
RUSTY_MICS = {  # piece folder -> [(mic folder, gain, pan or None for stereo)]
    'kick_24': [('kick', 1.0, 0.0), ('oh', 0.3, None)],
    'kick_24_nodamp': [('kick', 1.0, 0.0), ('oh', 0.3, None)],
    'snare_14': [('btm', 1.0, 0.0), ('top', 0.4, 0.0), ('oh', 0.6, None)],
    'hihat_14': [('cl', 1.0, 0.0), ('oh', 1.0, None)],
    'tom_22': [('cl', 1.0, 0.55), ('oh', 0.7, None)],
    'tom_18': [('cl', 1.0, 0.37), ('oh', 0.7, None)],
    'tom_15': [('cl', 1.0, -0.37), ('oh', 0.7, None)],
    'tom_14': [('cl', 1.0, -0.68), ('oh', 0.7, None)],
    'ride_22': [('cl', 0.4, 0.53), ('oh', 1.0, None)],
    'crash_17': [('cl', 0.4, -0.53), ('oh', 1.0, None)],
    'crash_sizzle_17': [('cl', 0.4, 0.3), ('oh', 1.0, None)],
    'china_18': [('cl', 0.4, 0.6), ('oh', 1.0, None)],
}


def rusty(piece, art, n, cap):
    """A hit of Big Rusty Drums: n of its velocity layers (spread evenly, the faintest left out when
    there are more than enough), round robin 1, every mic mixed."""
    d = os.path.join(repo_dir('rusty'), 'Samples', piece, art)
    mics = RUSTY_MICS[piece]
    found = sorted(glob.glob(os.path.join(d, mics[0][0], '*_vl*_rr1.flac')), key=lambda f: int(re.search(r'_vl(\d+)_', f).group(1)))
    if len(found) > n:
        found = found[1:] if len(found) > n + 1 else found
        found = [found[int(round(i * (len(found) - 1) / (n - 1)))] for i in range(n)] if n > 1 else found[-1:]
    out = []
    for vel, f in zip(vel_names(len(found)), found):
        name = os.path.basename(f)
        parts = [P('rusty', os.path.join(d, mic, name), 60, gain, pan) for mic, gain, pan in mics]
        out.append(dict(vel=vel, parts=parts, cap=cap))
    return out


def one_file(src, path, vel=100, cap=3.0, gain=1.0, pan=0.0):
    return dict(vel=vel, parts=[P(src, os.path.join(repo_dir(src), path), 60, gain, pan)], cap=cap)


def vcsl_layers(pattern, cap, pan=0.0, n=None):
    """Velocity layers of a VCSL hit from a glob, softest first (sorted by name: v1 < v2 ...)."""
    fs = files('vcsl', pattern)
    if n and len(fs) > n:
        fs = [fs[int(round(i * (len(fs) - 1) / (n - 1)))] for i in range(n)] if n > 1 else fs[-1:]
    vels = vel_names(len(fs))
    return [dict(vel=v, parts=[P('vcsl', f, 60, 1.0, pan)], cap=cap) for v, f in zip(vels, fs)]


V = 'Idiophones/Struck Idiophones/'
M = 'Membranophones/Struck Membranophones/'

# Latin and orchestral percussion (VCSL) on the General MIDI keys, shared by the kits.
PERCUSSION = {
    39: lambda: vcsl_layers(V + 'Claps/Clap_rr1.wav', 1.5),
    54: lambda: vcsl_layers(V + 'Tambourine 1/Tamb1_Hit_v*_rr1_Mid.wav', 1.5, 0.3),
    56: lambda: vcsl_layers(V + 'Cowbells/Cowbell1_Hit_v*_rr1_Mid.wav', 1.2, 0.2, n=2),
    60: lambda: vcsl_layers(M + 'Bongos/BongoH_Hit1_v*_rr1_Mid.wav', 1.0, 0.25),
    61: lambda: vcsl_layers(M + 'Bongos/BongoL_Hit1_v*_rr1_Mid.wav', 1.2, 0.15),
    62: lambda: vcsl_layers(M + 'Conga/Quinto_HitFM1_v*_rr1_Sum.wav', 1.0, -0.2),
    63: lambda: vcsl_layers(M + 'Conga/Conga_HitN_v*_rr1_Sum.wav', 1.5, -0.25),
    64: lambda: vcsl_layers(M + 'Conga/Tumba_HitN_v*_rr1_Sum.wav', 1.8, -0.35),
    67: lambda: vcsl_layers(V + 'Agogo Bells/Agogo_High_v*_rr1_Mid.wav', 1.5, 0.3),
    68: lambda: vcsl_layers(V + 'Agogo Bells/Agogo_Low_v*_rr1_Mid.wav', 1.5, 0.3),
    69: lambda: vcsl_layers(V + 'Cabasa/Cabasa1_Hit_rr1_Mid.wav', 1.0, -0.3),
    70: lambda: vcsl_layers(V + 'Shaker, Small/Mid_Shaker_Slap_rr1.wav', 1.0, 0.3),
    73: lambda: vcsl_layers(V + 'Guiro/Guiro_Hit_rr1_Mid.wav', 1.0, 0.25),
    74: lambda: vcsl_layers(V + 'Guiro/Guiro_Med_rr1_Mid.wav', 2.0, 0.25),
    75: lambda: vcsl_layers(V + 'Claves/Claves1_Hit_v*_rr1_Mid.wav', 1.0, 0.3),
    76: lambda: vcsl_layers(V + 'Woodblock/wood_click_[pf]*_rr1.wav', 1.0, 0.2)[::-1][:1] + vcsl_layers(V + 'Woodblock/wood_click_ff.wav', 1.0, 0.2),
    77: lambda: vcsl_layers(V + 'Woodblock/wood_click3_vl*.wav', 1.0, 0.2),
    80: lambda: vcsl_layers(V + 'Triangles/Triangle3_HitM_v*_rr1_Mid.wav', 1.2, 0.4),
    81: lambda: vcsl_layers(V + 'Triangles/Triangle3_Hit_v*_rr1_Mid.wav', 4.0, 0.4),
    82: lambda: vcsl_layers(V + 'Shaker, Small/Mid_ShakerDouble_Down_rr1.wav', 1.0, 0.3),
    83: lambda: vcsl_layers(V + 'Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav', 2.0, 0.3),
}

def studio_kit():
    k = {
        36: rusty('kick_24', 'kick', 5, 1.5),
        35: rusty('kick_24_nodamp', 'kick', 3, 1.8),
        37: rusty('snare_14', 'sidestick', 4, 1.0),
        38: rusty('snare_14', 'center', 5, 1.6),
        40: rusty('snare_14', 'rimshot', 3, 1.6),
        42: rusty('hihat_14', 'cl', 4, 1.2),
        44: rusty('hihat_14', 'chik', 3, 1.0),
        46: rusty('hihat_14', 'open', 3, 3.5),
        41: rusty('tom_22', 'center', 3, 2.8),
        43: rusty('tom_18', 'center', 4, 2.4),
        45: rusty('tom_15', 'center', 3, 2.2),
        47: [dict(l, root=46) for l in rusty('tom_15', 'center', 3, 2.2)],
        48: rusty('tom_14', 'center', 3, 2.0),
        50: [dict(l, root=48) for l in rusty('tom_14', 'center', 3, 2.0)],
        49: rusty('crash_17', 'cr', 3, 5.0),
        57: rusty('crash_sizzle_17', 'cr', 3, 5.0),
        51: rusty('ride_22', 'rd', 4, 4.0),
        53: rusty('ride_22', 'bl', 3, 4.0),
        52: rusty('china_18', 'cn', 3, 4.0),
        55: [dict(l, root=50) for l in rusty('crash_17', 'cr', 2, 2.5)],
        59: [dict(l, root=58) for l in rusty('ride_22', 'rd', 3, 4.0)],
    }
    return k


def brush_kit():
    return {
        36: rusty('kick_24', 'kick', 4, 1.5),
        35: rusty('kick_24_nodamp', 'kick', 2, 1.8),
        38: rusty('snare_14', 'brush', 4, 1.4),
        37: rusty('snare_14', 'sidestick', 3, 1.0),
        42: rusty('hihat_14', 'cl_brush', 3, 1.2),
        44: rusty('hihat_14', 'chik', 2, 1.0),
        46: rusty('hihat_14', 'open_brush', 3, 3.5),
        41: rusty('tom_22', 'brush', 2, 2.5),
        43: rusty('tom_18', 'brush', 2, 2.2),
        45: rusty('tom_15', 'brush', 2, 2.0),
        47: [dict(l, root=46) for l in rusty('tom_15', 'brush', 2, 2.0)],
        48: rusty('tom_14', 'brush', 2, 1.8),
        50: [dict(l, root=48) for l in rusty('tom_14', 'brush', 2, 1.8)],
        49: rusty('crash_17', 'brush', 2, 4.0),
        51: rusty('ride_22', 'brush', 3, 3.0),
        53: rusty('ride_22', 'bl', 2, 3.0),
        # The rest of the GM kit keys, so a pattern written for the Standard Kit has no gaps.
        40: rusty('snare_14', 'brush', 2, 1.4),
        57: [dict(l, root=56) for l in rusty('crash_17', 'brush', 2, 4.0)],
        52: rusty('china_18', 'cn', 2, 4.0),
        55: [dict(l, root=50) for l in rusty('crash_17', 'brush', 2, 2.5)],
        59: [dict(l, root=58) for l in rusty('ride_22', 'brush', 2, 3.0)],
    }


def darbuka_kit():
    """Darbuka (doumbek) strokes on the kick, snare and tom keys, so a drum pattern plays as a darbuka
    rhythm; frame drums, tambourine, finger cymbals, claps and the Latin percussion around them."""
    def dar(n, cap, pan=0.0):
        return vcsl_layers(M + f'Darbuka/Darbuka_{n}_hit_vl*_rr1.wav', cap, pan)

    def frame(kind, cap, pan):
        return vcsl_layers(M + f'Frame Drum/{kind}_v*_rr1_Sum.wav', cap, pan)

    kit = {
        36: dar(1, 1.5),  # doum (the low center stroke)
        38: dar(2, 1.0, 0.15),  # tek (the rim stroke)
        37: dar(3, 0.8, -0.15),  # ka (the other hand's rim stroke)
        40: dar(4, 1.0, 0.1),  # slap
        39: vcsl_layers(V + 'Claps/Clap_rr1.wav', 1.5),
        35: frame('HDrumL_Hit', 2.5, 0.0),  # large frame drum, open
        41: frame('HDrumL_HitMuted', 1.5, -0.25),
        43: dar(5, 1.0, 0.2),  # muted doum
        45: frame('HDrumS_Hit', 2.0, 0.3),  # small frame drum
        47: frame('HDrumS_HitMuted', 1.2, 0.3),
        42: vcsl_layers(V + 'Tambourine 1/Tamb1_Shake_rr1_Mid.wav', 1.0, 0.35),
        44: vcsl_layers(V + 'Tambourine 1/Tamb1_Hit_v*_rr1_Mid.wav', 1.5, 0.35),
        46: vcsl_layers(V + 'Tambourine 1/Tamb1_Roll_v*_rr1_Mid.wav', 2.0, 0.35, n=2),
        49: vcsl_layers(V + 'Finger Cymbals/Fing_Cymb.wav', 3.0, 0.4),
        # The rest of the GM kit keys: higher frame drums for the high toms, finger cymbals for the cymbals.
        48: [dict(l, root=45) for l in frame('HDrumS_Hit', 2.0, -0.3)],
        50: [dict(l, root=44) for l in frame('HDrumS_HitMuted', 1.2, -0.3)],
        51: [dict(l, root=50) for l in vcsl_layers(V + 'Finger Cymbals/Fing_Cymb.wav', 3.0, -0.4)],
        53: [dict(l, root=55) for l in vcsl_layers(V + 'Finger Cymbals/Fing_Cymb.wav', 2.0, -0.4)],
        57: [dict(l, root=56) for l in vcsl_layers(V + 'Finger Cymbals/Fing_Cymb.wav', 3.0, 0.4)],
    }
    return with_percussion(kit)


def with_percussion(kit):
    out = dict(kit)
    for key, fn in PERCUSSION.items():
        out.setdefault(key, fn())
    return out


def mel(id, name, kind, build, stereo=False, tune=True, cap=4.0, loop_len=2.0, settle=0.3, xf=0.25, prep=None, stereo_ref=False):
    return dict(id=id, name=name, kind=kind, build=build, stereo=stereo, tune=tune, cap=cap, loop_len=loop_len,
                settle=settle, xf=xf, prep=prep, stereo_ref=stereo_ref)


def drums(id, name, build, ref='s-kit-standard'):
    return dict(id=id, name=name, kind='drums', build=build, stereo=True, tune=False, ref=ref)


def amp_tone(x):
    """A direct guitar through a clean amp's cabinet: low cut at 80 Hz, a soft roll-off above 5 kHz."""
    sos = np.vstack([signal.butter(2, 80, 'highpass', fs=SR, output='sos'), signal.butter(2, 5200, 'lowpass', fs=SR, output='sos')])
    return signal.sosfilt(sos, x, axis=0)


K2 = lambda tokens: (lambda t: tokens.index(t) if t in tokens else None)

SOUNDS = [
    mel('s-pro-grand', 'Concert Grand', 'decay', salamander, stereo=True, tune=False, cap=piano_cap, stereo_ref=True),
    mel('s-pro-strings', 'Studio Strings', 'sustain', studio_strings, stereo=True, tune=True, loop_len=2.2, settle=0.5, xf=0.35, stereo_ref=True),
    mel('s-pro-violin', 'Solo Violin', 'sustain',
        lambda: simple('vsco', 'Strings/Solo Violin/Arco Vib/*.wav', r'_([A-G]#?\d)_([pf])\.wav', 60, K2(['p', 'f']), 2),
        loop_len=1.6, xf=0.3),
    mel('s-pro-cellos', 'Cellos', 'sustain',
        lambda: simple('vsco', 'Strings/Cello Section/susvib/*.wav', r'_([A-G]#?\d)_(v\d)_1', 72, K2(['v1', 'v3']), 2),
        stereo=True, loop_len=2.0, settle=0.5, xf=0.35),
    mel('s-pro-trumpet', 'Studio Trumpet', 'sustain',
        lambda: simple('vsco', 'Brass/Trumpet/sus/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', 72, K2(['v1', 'v3']), 2), loop_len=1.4),
    mel('s-pro-trombone', 'Studio Trombone', 'sustain',
        lambda: simple('vsco', 'Brass/Tenor Trombone/sus/*.wav', r'_([A-G]#?\d)_(v\d)_1', 72, K2(['v1', 'v2', 'v3']), 3), loop_len=1.4),
    mel('s-pro-horn', 'Studio French Horn', 'sustain',
        lambda: simple('vsco', 'Brass/F Horn/sus/*.wav', r'_([A-G]#?\d)_(v\d)_1', 72, K2(['v1', 'v2', 'v3']), 3), loop_len=1.6),
    mel('s-pro-brass', 'Studio Brass', 'sustain', brass_section, stereo=True, loop_len=1.4, settle=0.35),
    mel('s-pro-tuba', 'Studio Tuba', 'sustain',
        lambda: simple('vsco', 'Brass/Tuba/sus/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', 72, K2(['v1', 'v3']), 2), loop_len=1.4),
    mel('s-pro-sax-alto', 'Studio Alto Sax', 'sustain',
        lambda: simple('weresax', 'Samples/alto/*_rr1_cnd.wav', r'^([a-g]b?\d)_([pf])_', 72, K2(['p', 'f']), 2, step=2),
        loop_len=1.2, xf=0.2),
    mel('s-pro-sax-tenor', 'Studio Tenor Sax', 'sustain',
        lambda: simple('vcsl', 'Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato/*_rr1.wav', r'_([A-G]#?\d)_(vl\d)_rr1', 72,
                       K2(['vl2', 'vl3']), 2), loop_len=1.2, xf=0.2),
    mel('s-pro-sax-bari', 'Studio Baritone Sax', 'sustain',
        lambda: simple('bearsax', 'Samples/*_looped_*.wav', r'^([a-g]b?\d)_looped_([pf])', 72, K2(['p', 'f']), 2), loop_len=1.4),
    mel('s-pro-flute', 'Studio Flute', 'sustain',
        lambda: simple('vsco', 'Woodwinds/Flute/susvib/*_1.wav', r'_([A-G]#?\d)_(v1)_1', 72, K2(['v1']), 1), loop_len=1.6, xf=0.3),
    mel('s-pro-clarinet', 'Studio Clarinet', 'sustain',
        lambda: simple('vsco', 'Woodwinds/Clarinet/susLong/*.wav', r'_([A-G]#?\d)_(v\d)_rr1', 72, K2(['v1', 'v2', 'v3']), 3), loop_len=1.4),
    mel('s-pro-oboe', 'Studio Oboe', 'sustain',
        lambda: simple('vsco', 'Woodwinds/Oboe/Vib/*.wav', r'_([A-G]#?\d)_(v\d)_Main', 72, K2(['v1', 'v3']), 2), loop_len=1.4, xf=0.3),
    mel('s-pro-bass-finger', 'Studio Finger Bass', 'decay',
        lambda: simple('growly', 'sustain/*_rr1.wav', r'^([a-g]b?\d)_(pp|p|f|ff)_rr1', 48, K2(['pp', 'p', 'f', 'ff']), 4), cap=3.0),
    mel('s-pro-bass-upright', 'Upright Bass', 'decay',
        lambda: simple('meat', 'Samples/pizz/*_rr1.wav', r'^([a-g]b?\d)_(vl\d)_rr1', 48, K2(['vl1', 'vl2', 'vl3', 'vl4']), 4), cap=2.5),
    mel('s-pro-guitar-archtop', 'Archtop Guitar', 'decay',
        lambda: simple('shiny', 'Samples/acoustic/*_rr1_1.wav', r'^([a-g]b?\d)_(vl\d)_rr1_1', 60, K2(['vl1', 'vl2', 'vl3', 'vl4']), 4), cap=4.0),
    mel('s-pro-guitar-clean', 'Studio Clean Guitar', 'decay',
        lambda: simple('emily', 'notes/*_rr1.wav', r'^([a-g]b?\d)_(p|mp|mf|f)_rr1', 60, K2(['p', 'mp', 'mf', 'f']), 4), cap=4.0,
        prep=amp_tone),
    mel('s-pro-harp', 'Concert Harp', 'decay',
        lambda: simple('vcsl', 'Chordophones/Composite Chordophones/Concert Harp/*.wav', r'_([A-G]\d)_(mf|f)\d', 60, K2(['mf', 'f']), 2),
        stereo=True, cap=5.0),
    mel('s-pro-vibraphone', 'Studio Vibraphone', 'decay',
        lambda: simple('vcsl', 'Idiophones/Struck Idiophones/Vibraphone/Soft Mallets/*.wav', r'_([A-G]\d)_(v\d)_rr', 72, K2(['v1', 'v2']), 2),
        stereo=True, tune=False, cap=5.0),
    mel('s-pro-marimba', 'Studio Marimba', 'decay',
        lambda: simple('vcsl', 'Idiophones/Struck Idiophones/Marimba/*_01.wav', r'_([A-G]\d)_(soft|med|loud)_01', 72,
                       K2(['soft', 'med', 'loud']), 3), stereo=True, tune=False, cap=2.5),
    mel('s-pro-pizz', 'Studio Pizzicato', 'decay', studio_pizz, stereo=True, tune=False, cap=1.6),
    mel('s-pro-harmonica', 'Chromatic Harmonica', 'sustain',
        lambda: simple('vcsl', 'Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Normal/*.wav', r'_(?P<layer>N)ormal _(?P<note>[A-G]#?\d)',
                       72, K2(['N']), 1), loop_len=1.0, xf=0.2),
    mel('s-pro-organ-pipe', 'Concert Pipe Organ', 'sustain',
        lambda: simple('vcsl', 'Aerophones/Edge-blown Aerophones/Pipe Organ/Loud/*.wav', r'_(?P<layer>M)an3Open_(?P<note>[A-G]#?\d)', 72, K2(['M']), 1),
        stereo=True, loop_len=2.0, settle=0.5, xf=0.4),
    mel('s-pro-organ-soft', 'Soft Pipe Organ', 'sustain',
        lambda: simple('vcsl', 'Aerophones/Edge-blown Aerophones/Pipe Organ/Quiet/*_rr1.wav', r'_(?P<layer>M)an3Quiet_(?P<note>[A-G]#?\d)', 72, K2(['M']), 1),
        stereo=True, loop_len=2.0, settle=0.5, xf=0.4),
    mel('s-pro-xylophone', 'Studio Xylophone', 'decay',
        lambda: simple('vcsl', 'Idiophones/Struck Idiophones/Xylophone/Medium Mallets/*.wav', r'_([A-G]\d)_(pp|ff)_01', 72, K2(['pp', 'ff']), 2),
        stereo=True, tune=False, cap=1.5),
    mel('s-pro-tubular-bells', 'Concert Tubular Bells', 'decay',
        lambda: simple('vcsl', 'Idiophones/Struck Idiophones/Tubular Bells 2/*.wav', r'_([A-G]\d)_(v[24])_', 60, K2(['v2', 'v4']), 2),
        stereo=True, tune=False, cap=6.0),
    drums('s-pro-kit', 'Studio Kit', lambda: with_percussion(studio_kit())),
    drums('s-pro-kit-brush', 'Studio Brush Kit', lambda: with_percussion(brush_kit()), ref='s-kit-brush'),
    drums('s-pro-kit-darbuka', 'Darbuka Kit', darbuka_kit),
]

FETCH = {
    'salamander': ['Samples/*v4.flac', 'Samples/*v7.flac', 'Samples/*v10.flac', 'Samples/*v13.flac', 'Samples/*v16.flac', 'Data/tune_ret.txt'],
    'vsco': ['Strings/Violin Section/susVib', 'Strings/Viola Section/susvib', 'Strings/Cello Section/susvib', 'Strings/Solo Contrabass/SusVib',
             'Strings/Solo Violin/Arco Vib', 'Brass/Trumpet/sus', 'Brass/Tenor Trombone/sus', 'Brass/F Horn/sus', 'Brass/Tuba/sus',
             'Woodwinds/Flute/susvib', 'Woodwinds/Clarinet/susLong', 'Woodwinds/Oboe/Vib', 'Strings/Violin Section/Pizz',
             'Strings/Viola Section/pizz', 'Strings/Cello Section/pizzT', 'Strings/Solo Contrabass/Pizz'],
    'vcsl': ['Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato', 'Chordophones/Composite Chordophones/Concert Harp',
             V + 'Vibraphone/Soft Mallets', V + 'Marimba', M + 'Darbuka', M + 'Frame Drum', M + 'Bongos', M + 'Conga', V + 'Claps',
             V + 'Tambourine 1', V + 'Cowbells', V + 'Agogo Bells', V + 'Cabasa', V + 'Shaker, Small', V + 'Guiro', V + 'Claves',
             V + 'Woodblock', V + 'Triangles', V + 'Sleigh Bells', V + 'Finger Cymbals', V + 'Xylophone/Medium Mallets',
             V + 'Tubular Bells 2', 'Aerophones/Free Aerophones/Harmonica-Hohner-Super64/Sustains/Normal',
             'Aerophones/Edge-blown Aerophones/Pipe Organ/Loud', 'Aerophones/Edge-blown Aerophones/Pipe Organ/Quiet'],
    'rusty': [f'Samples/{piece}/{art}/*/*_rr1.flac' for piece, art in (
        ('kick_24', 'kick'), ('kick_24_nodamp', 'kick'), ('snare_14', 'center'), ('snare_14', 'rimshot'), ('snare_14', 'sidestick'),
        ('snare_14', 'brush'), ('hihat_14', 'cl'), ('hihat_14', 'chik'), ('hihat_14', 'open'),
        ('hihat_14', 'cl_brush'), ('hihat_14', 'open_brush'), ('tom_22', 'center'), ('tom_18', 'center'), ('tom_15', 'center'),
        ('tom_14', 'center'), ('tom_22', 'brush'), ('tom_18', 'brush'), ('tom_15', 'brush'), ('tom_14', 'brush'), ('crash_17', 'cr'),
        ('crash_17', 'brush'), ('crash_sizzle_17', 'cr'), ('ride_22', 'rd'), ('ride_22', 'bl'), ('ride_22', 'brush'), ('china_18', 'cn'))],
    'growly': ['sustain/*_rr1.wav'],
    'meat': ['Samples/pizz/*_rr1.wav'],
    'weresax': ['Samples/alto/*_rr1_cnd.wav'],
    'bearsax': ['Samples/*_looped_*.wav'],
    'shiny': ['Samples/acoustic/*_rr1_1.wav'],
    'emily': ['notes/*_rr1.wav'],
}


def find(sid):
    return next(s for s in SOUNDS if s['id'] == sid)


# ---- Making the files ------------------------------------------------------------------------------


def samples_of(s):
    """[(key, sample)]: melodic sounds' samples carry their root; a kit's samples are listed by key
    (a hit may play at another root, to tune it)."""
    if s['kind'] != 'drums':
        return [(smp['root'], smp) for smp in s['build']()]
    out = []
    for key, layers in sorted(s['build']().items()):
        for smp in layers:
            out.append((key, dict(smp, root=smp.get('root', key))))
    return out


def render(job):
    """One file's audio (float stereo, 44.1 kHz) and loop."""
    sid, key, smp = job
    s = find(sid)
    # Drum hits are not retuned here (a key that plays a hit higher does it by its zone's root).
    x = mix_parts(smp['parts'], smp['parts'][0]['key'] if s['kind'] == 'drums' else smp['root'], s['tune'], s['kind'] != 'drums')
    if s.get('prep'):
        x = s['prep'](x)
    x = start_at_attack(x)
    loop = None
    if s['kind'] == 'sustain':
        try:
            x, loop = sustain_loop(x, s['loop_len'], s['settle'], s['xf'])
        except ValueError as err:
            raise SystemExit(f"{sid} {smp['root']}-{smp['vel']} ({os.path.basename(smp['parts'][0]['path'])}): {err}")
    else:
        cap = smp.get('cap') or (s['cap'](smp['root']) if callable(s['cap']) else s['cap'])
        x = decay_end(x, cap)
    return dict(sid=sid, key=key, root=smp['root'], vel=smp['vel'], audio=x, loop=loop)


def loudness(r, drums, snd=None):
    """Loudness as make-samples.py measures it (the mono sum), for a file kept stereo as the app hears it.
    On a track of mono sounds the app's panner plays a mono file at -3 dB a side and a stereo file as it
    is, so a stereo file is measured by both sides' power (+3 dB over a mono file of the same level),
    unless its General MIDI counterpart is stereo too. A drum kit's room effect makes its track stereo,
    which plays a mono hit at full level on both sides: there a stereo hit is measured per side."""
    a = r['audio']
    both = snd is not None and snd['stereo'] and not snd.get('stereo_ref') and not is_mono(a)
    chans = [a[:, 0], a[:, 1]] if both else [a.mean(axis=1)]
    per = len(chans) if drums else 1

    def meter(x0, x1):
        return float(np.sqrt(sum(gm.weighted_rms(c[x0: x1]) ** 2 for c in chans) / per))

    n = len(a)
    if r['loop']:
        return meter(r['loop'][0], r['loop'][1])
    if drums:
        w = int(0.3 * SR)
        return max(meter(x, x + w) for x in range(0, max(1, n - w + 1), int(0.01 * SR)))
    return meter(0, int(0.5 * SR))


@njit(cache=True)
def _release(g, rel):
    out = np.empty_like(g)
    cur = 1.0
    for n in range(g.shape[0]):
        cur = min(g[n], cur * rel + (1.0 - rel))
        out[n] = cur
    return out


def limit(x, ceiling, look=0.0015, release=0.06):
    """Look-ahead peak limiter (as make-edm.py): the gain is the lowest needed within +-look, averaged,
    then recovers smoothly; for the spike of a drum's or a plucked string's attack."""
    pk = np.abs(x).max(axis=1)
    req = np.minimum(1.0, ceiling / np.maximum(pk, 1e-12))
    n = max(1, int(look * SR))
    g = minimum_filter1d(req, 2 * n + 1, mode='nearest')
    g = np.minimum(uniform_filter1d(g, n + 1, mode='nearest'), req)
    g = _release(g, np.exp(-1 / (release * SR)))
    return x * g[:, None]


def apply_gain(r, g, most_db):
    """Gain `g`, keeping the peak at or under -1 dBFS: up to `most_db` of the excess is taken by the
    limiter, the rest by turning the note down. Records how far the note stays under its level."""
    a = r['audio'] * g
    pk = np.abs(a).max()
    if pk > CEILING:
        over = 20 * np.log10(pk / CEILING)
        lim = min(over, most_db)
        if lim > 0.05:
            a = limit(a, CEILING * 10 ** ((over - lim) / 20) * 0.995)
        a *= min(1.0, CEILING / np.abs(a).max())
    r['short_db'] = 20 * np.log10(g * np.abs(r['audio']).max() / max(np.abs(a).max(), 1e-12)) if pk > CEILING else 0.0
    r['audio'] = a


LIMIT_DRUMS = 6.0  # dB of a hit's attack spike the limiter may take
LIMIT_PLUCKED = 3.0  # for plucked and struck melodic sounds


def level_melodic(res, snd):
    """As make-samples.py: one loudness per velocity layer, zones keep half of their own balance."""
    for v in sorted({r['vel'] for r in res}):
        group = [r for r in res if r['vel'] == v]
        lv = {id(r): loudness(r, False, snd) for r in group}
        med = float(np.median(list(lv.values())))
        for r in group:
            g = (TARGET / med) * (med / lv[id(r)]) ** 0.5
            apply_gain(r, g, 0.0 if r['loop'] else LIMIT_PLUCKED)


_GM_REF = {}


def gm_kit_levels(kit='s-kit-standard'):
    """A General MIDI kit's loudness per key (its loudest layer), from its masters."""
    if kit not in _GM_REF:
        ref = _GM_REF[kit] = {}
        with open(os.path.join(OUT, 'manifest.json')) as f:
            std = next(e for e in json.load(f)['sounds'] if e['id'] == kit)
        for z in std['zones']:
            if z['lo'] >= 84:
                continue
            l = z['layers'][-1]
            p = os.path.join(HQ, l['master'])
            if os.path.exists(p):
                pcm = gm.master_pcm(p).astype(np.float64) / 32768
                a = pcm if pcm.shape[1] == 2 else np.repeat(pcm, 2, axis=1)
            else:  # no masters here: decode the app's file
                a = decode_mp3(os.path.join(OUT, l['file']), l['ch'])
            ref[z['lo']] = loudness(dict(audio=a, loop=None), True)
    return _GM_REF[kit]


def decode_mp3(path, ch):
    # Decoded with its own channels: ffmpeg's mono-to-stereo upmix would turn it down 3 dB.
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', str(ch), '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, dtype='<f4').reshape(-1, ch).astype(np.float64)
    return a if ch == 2 else np.repeat(a, 2, axis=1)


SOFT_KEEP = 0.5  # a kit's softer layers keep half of their natural level difference (the app scales by velocity too)


def level_drums(res, snd):
    """Each piece at the level of the same piece in its General MIDI kit (else -6 dB under the kick)."""
    ref = gm_kit_levels(snd['ref'])
    kick = ref.get(36, 10 ** (-17 / 20))
    for key in sorted({r['key'] for r in res}):
        group = sorted([r for r in res if r['key'] == key], key=lambda r: r['vel'])
        lv = [loudness(r, True, snd) for r in group]
        top = max(lv[-1], 1e-9)
        want = ref.get(key, kick * 10 ** (-6 / 20))
        for r, l in zip(group, lv):
            rel_db = 20 * np.log10(max(l, 1e-9) / top) * SOFT_KEEP
            g = want * 10 ** (rel_db / 20) / max(l, 1e-9)
            apply_gain(r, g, LIMIT_DRUMS)


def is_mono(a):
    mid = (a[:, 0] + a[:, 1]) / 2
    side = (a[:, 0] - a[:, 1]) / 2
    return np.sum(side ** 2) < 0.003 * np.sum(mid ** 2)


def to_pcm16(x, seed, stereo, loop=None):
    """Float -> 16-bit with TPDF dither; mono unless kept stereo (and really stereo). With a loop, the
    dither after the loop end repeats the dither after its start, so the 16-bit loop is seamless."""
    data = x if stereo and not is_mono(x) else x.mean(axis=1, keepdims=True)
    rnd = np.random.default_rng(seed)
    d = rnd.random(data.shape) - rnd.random(data.shape)
    if loop:
        a, b = loop
        d[b:] = d[a: a + len(d) - b]
    return np.clip(np.round(data * 32767 + d), -32768, 32767).astype('<i2')


def write_files(r, s):
    """The master WAV and the app's MP3 (encoded from the master's samples, as make-samples.py)."""
    seed = int(hashlib.sha256(f"{r['sid']}-{r['key']}-{r['vel']}".encode()).hexdigest()[:8], 16)
    pcm = to_pcm16(r['audio'], seed, s['stereo'], r['loop'])
    name = f"{r['key']}-{r['vel']}"
    gm.encode(pcm, os.path.join(OUT, s['id'], name + '.mp3'), os.path.join(HQ, s['id'], name + '.wav'))
    return dict(file=f"{s['id']}/{name}.mp3", master=f"{s['id']}/{name}.wav", frames=int(len(pcm)), ch=int(pcm.shape[1]),
                pcm=hashlib.sha256(pcm.tobytes()).hexdigest()[:16])


def folder_bytes(base, sid):
    folder = os.path.join(base, sid)
    return sum(os.path.getsize(os.path.join(folder, f)) for f in os.listdir(folder)) if os.path.isdir(folder) else 0


def make_sound(s, res):
    """Level, write and describe one sound (its manifest entry)."""
    drums = s['kind'] == 'drums'
    (level_drums if drums else level_melodic)(res, s)
    short = [r for r in res if r.get('short_db', 0) > 1.0]
    if short:
        worst = max(short, key=lambda r: r['short_db'])
        print(f"  {s['id']}: {len(short)} of {len(res)} notes stay more than 1 dB under their level (peak ceiling); "
              f"most {worst['short_db']:.1f} dB ({worst['key']}-{worst['vel']})", flush=True)
    for base in (OUT, HQ):
        shutil.rmtree(os.path.join(base, s['id']), ignore_errors=True)
        os.makedirs(os.path.join(base, s['id']))
    zones = []
    keys = sorted({r['key'] for r in res})
    kr = [(k, k) for k in keys] if drums else gm.ranges(keys, 0, 127)
    for k, (lo, hi) in zip(keys, kr):
        group = sorted([r for r in res if r['key'] == k], key=lambda r: r['vel'])
        layers = []
        for r, (vlo, vhi) in zip(group, gm.ranges([r['vel'] for r in group], 1, 127)):
            f = write_files(r, s)
            layer = dict(vel=r['vel'], vlo=vlo, vhi=vhi, file=f['file'], master=f['master'], frames=f['frames'], ch=f['ch'])
            if r['loop']:
                layer['loop'] = [r['loop'][0], r['loop'][1]]
            layer['pcm'] = f['pcm']
            layers.append(layer)
        zones.append(dict(root=group[0]['root'], lo=lo, hi=hi, layers=layers))
    return dict(id=s['id'], kind=s['kind'], zones=zones)


def dedupe(sounds):
    """A file that is the same in several kits is kept once (the first kit's)."""
    seen = {}
    for e in sounds:
        if e['kind'] != 'drums':
            continue
        for z in e['zones']:
            for l in z['layers']:
                h = l['pcm']
                if h in seen and seen[h]['file'] != l['file']:
                    for base, field in ((OUT, 'file'), (HQ, 'master')):
                        p = os.path.join(base, l[field])
                        if os.path.exists(p):
                            os.remove(p)
                    l['file'], l['master'] = seen[h]['file'], seen[h]['master']
                else:
                    seen.setdefault(h, l)


def finish(e):
    h = hashlib.sha256()
    for z in e['zones']:
        for l in z['layers']:
            h.update(json.dumps(l, sort_keys=True).encode())
    e['hash'] = h.hexdigest()[:16]
    e['bytes'] = folder_bytes(OUT, e['id'])
    e['masterBytes'] = folder_bytes(HQ, e['id'])


# ---- The keyboard packs ----------------------------------------------------------------------------

README = """Lumora Producer Pro sounds for the keyboard (part {part} of {parts})
===========================================================

One folder per sound: 44.1 kHz 16-bit WAV files, named <MIDI note>-<note>-v<velocity>.wav
(note names as on Yamaha keyboards: middle C, MIDI note 60, is C3). Each file carries its root
key and loop in a `smpl` chunk and its key and velocity range in an `inst` chunk; the ranges are
also listed below, for setting them by hand in Yamaha Expansion Manager if it does not take them
from the file. Sustained sounds loop seamlessly between the loop points listed (sample frames;
the end is the last frame of the loop).

Drum kits: one file per key (the key is its own range); a file whose root differs from its key
plays tuned. The Darbuka Kit puts the darbuka on the drum keys: C1 (36) doum, D1 (38) tek,
C#1 (37) ka, E1 (40) slap, G1 (43) muted doum; frame drums on B0 (35), F1 (41), A1 (45), B1 (47);
tambourine on F#1 (42), G#1 (44), A#1 (46); finger cymbals on C#2 (49); hand claps on D#1 (39).

The size of each sound (the WAVs) is listed, so you can choose what fits the keyboard's memory.

Recorded instruments, free to use; the Salamander Grand Piano is CC BY 3.0 (credit Alexander
Holm), everything else CC0. See PRO-CREDITS.md.

"""


def keyboard_zips(sounds):
    """The keyboard packs, split so that each zip stays under the size limit."""
    names = {s['id']: s['name'] for s in SOUNDS}
    for old in glob.glob(ZIP_BASE + '-*.zip'):
        os.remove(old)
    groups, cur, size = [], [], 0
    for e in sounds:
        b = sum(os.path.getsize(os.path.join(HQ, l['master'])) + 200 for z in e['zones'] for l in z['layers'])
        if cur and size + b > ZIP_LIMIT:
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
            z.write(CREDITS, 'PRO-CREDITS.md')
            for e, b in group:
                folder = names.get(e['id'], e['id']).replace('/', '-')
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
    ids = [s['id'] for s in SOUNDS]
    want = set()
    for a in sys.argv[1:]:
        hit = [c for c in (a, f's-{a}', f's-pro-{a}') if c in ids]
        if not hit:
            sys.exit(f'unknown sound: {a} (sounds: {", ".join(ids)})')
        want.add(hit[0])
    todo = [i for i in ids if not want or i in want]
    for src, pats in FETCH.items():
        fetch(src, pats)
    for d in (OUT, HQ):
        os.makedirs(d, exist_ok=True)
    jobs = []
    for sid in todo:
        for key, smp in samples_of(find(sid)):
            jobs.append((sid, key, smp))
    with ProcessPoolExecutor(max_workers=os.cpu_count() or 2) as pool:
        results = list(pool.map(render, jobs, chunksize=1))
    manifest_path = os.path.join(OUT, 'pro-manifest.json')
    old = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as f:
            old = {e['id']: e for e in json.load(f).get('sounds', [])}
    for sid in todo:
        e = make_sound(find(sid), [r for r in results if r['sid'] == sid])
        old[sid] = e
    sounds = [old[i] for i in ids if i in old]
    dedupe(sounds)
    for e in sounds:
        finish(e)
        print(f"{e['id']:24s} {len(e['zones']):3d} zones {sum(len(z['layers']) for z in e['zones']):4d} files "
              f"{e['bytes'] / 1e6:6.2f} MB mp3 {e['masterBytes'] / 1e6:7.2f} MB wav", flush=True)
    version = hashlib.sha256(''.join(e['hash'] for e in sounds).encode()).hexdigest()[:12]
    man = dict(format=1, version=version, sampleRate=SR,
               source='Lumora Pro pack: recorded instruments (CC0; Salamander Grand Piano CC BY 3.0), see PRO-CREDITS.md', sounds=sounds)
    for d in (OUT, HQ):
        with open(os.path.join(d, 'pro-manifest.json'), 'w') as f:
            json.dump(man, f, separators=(',', ':'))
        shutil.copyfile(CREDITS, os.path.join(d, 'PRO-CREDITS.md'))
    zips = keyboard_zips(sounds)
    app = sum(e['bytes'] for e in sounds)
    hq = sum(e['masterBytes'] for e in sounds)
    print(f'{len(sounds)} sounds; app files {app / 1e6:.1f} MB, masters {hq / 1e6:.1f} MB; version {version}')
    for z in zips:
        print(f'  {z}: {os.path.getsize(z) / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
