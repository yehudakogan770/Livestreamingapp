# Made-up songs for training and testing the stem splitter, played with the
# app's own recorded sounds (decode_samples.py) and a sung-voice synth:
# drums, bass, vocals and everything else, each kept apart, then mixed.
#
#   python3 producer/tools/brain/stems/make_mixes.py <cache-dir> <out-dir> <train clips> <test clips>
#
# Writes train.npz (features and targets per frame) and test.npz (the test
# mixes' audio and stems). Sounds and kits are split into learned-from and
# test-only, so the test mixes use sounds the model never heard.

import json
import os
import sys
import zlib
from multiprocessing import Pool

import numpy as np
from scipy.signal import butter, fftconvolve, lfilter, sosfilt

import stemfeat as F
import voices as V

# VOICES=2: the voices of voices.py (many kinds of made-up singer, rap, chops); otherwise the first sung-voice synth below.
VOICES = int(os.environ.get('VOICES', 1))
# How often a mix has vocals.
VOCAL_P = float(os.environ.get('VOCAL_P', 0.6))

SR = F.RATE
# Seconds a training mix lasts (shorter: more different mixes for the same frames).
CLIP_S = float(os.environ.get('CLIP_S', 8.0))
CLIP = int(CLIP_S * SR)

S = {}


def load(cache):
    meta = json.load(open(os.path.join(cache, 'flat.json')))
    flat = np.load(os.path.join(cache, 'flat.npy'), mmap_mode='r')
    arrays = {m['key']: flat[m['off']: m['off'] + m['len']] for m in meta}
    return meta, arrays


def is_test(name):
    return zlib.crc32(name.encode()) % 100 < 16


def setup(cache):
    meta, arrays = load(cache)
    S['arrays'] = arrays
    pools = {}
    for split in ('train', 'test'):
        kits = {}
        mel = {'bass': {}, 'vocals': {}, 'other': {}, 'drumlike': {}}
        pool = {}
        for m in meta:
            name = m['sound'] if m['sound'] != 'pool' else m['file']
            if is_test(name) != (split == 'test'):
                continue
            if m['kind'] == 'drums':
                kits.setdefault(m['sound'], {}).setdefault(m['root'], []).append(m)
            elif m['kind'] == 'pool':
                base = os.path.basename(m['file']).replace('rec-', '').replace('syn-', '')
                for role, pat in [('kick', 'kick'), ('snare', 'snare'), ('clap', 'clap'), ('hat', 'hat'), ('cym', 'crash'), ('cym', 'ride'), ('perc', 'shaker'), ('perc', 'conga'), ('perc', 'bongo'), ('tom', 'tom'), ('perc', 'cowbell'), ('perc', 'rim'), ('perc', 'tamb')]:
                    if base.startswith(pat):
                        pool.setdefault(role, []).append(m)
                        break
            elif m['stem'] == 'drums':
                mel['drumlike'].setdefault(m['sound'], []).append(m)
            else:
                mel[m['stem']].setdefault(m['sound'], []).append(m)
        kits = {k: v for k, v in kits.items() if 36 in v or 35 in v}
        pools[split] = {'kits': kits, 'mel': mel, 'pool': pool}
    S['pools'] = pools


def arr(m):
    return S['arrays'][m['key']].astype(np.float32)


# ---- Playing one note ---------------------------------------------------------------------


def play(m, note, dur, vel, rng, pitched=True):
    a = arr(m)
    ratio = 2 ** ((note - m['root']) / 12.0) if pitched else 2 ** (rng.uniform(-0.6, 0.6) / 12.0)
    rel = rng.uniform(0.03, 0.25)
    need = int((dur + rel) * SR * ratio) + 2
    loop = m.get('loop')
    if loop and need > len(a) and loop[1] <= len(a) and loop[1] - loop[0] > 2000:
        l0, l1 = loop
        reps = (need - l0) // (l1 - l0) + 1
        a = np.concatenate([a[:l0]] + [a[l0:l1]] * reps, axis=0)
    pos = np.arange(0, min(len(a) - 1, need), ratio)
    if len(pos) < 8:
        return np.zeros((8, 2), np.float32)
    i = pos.astype(np.int64)
    f = (pos - i)[:, None]
    out = a[i] * (1 - f) + a[i + 1] * f
    n = len(out)
    end = int(dur * SR)
    if end < n:
        r = np.ones(n, np.float32)
        tail = n - end
        r[end:] = np.linspace(1, 0, tail) ** 2
        out = out * r[:, None]
    return out * (vel / 127.0) ** 1.6


def place(buf, x, at, pan=0.0):
    at = int(at)
    if at >= len(buf) or at + len(x) <= 0:
        return
    if at < 0:
        x = x[-at:]
        at = 0
    n = min(len(x), len(buf) - at)
    g = np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)]) * np.sqrt(2)
    buf[at:at + n] += x[:n] * g[None, :]


# ---- Music --------------------------------------------------------------------------------

MAJOR = [0, 2, 4, 5, 7, 9, 11]
MINOR = [0, 2, 3, 5, 7, 8, 10]
STYLES = {
    # name: (tempo range, swing)
    'four': (118, 132),
    'techno': (125, 140),
    'trance': (132, 142),
    'trap': (130, 160),
    'dnb': (165, 176),
    'dubstep': (138, 150),
    'pop': (90, 128),
    'rock': (95, 150),
    'hiphop': (78, 98),
    'dembow': (90, 105),
    'garage': (128, 138),
    'ballad': (64, 84),
}


def chord_notes(root, scale, degree, octave_base):
    """A triad (sometimes a seventh) on `degree` of the scale."""
    out = []
    for step in (0, 2, 4, 6):
        d = degree + step
        out.append(octave_base + root + scale[d % 7] + 12 * (d // 7))
    return out


class Song:
    def __init__(self, rng, split):
        self.rng = rng
        self.split = split
        self.style = rng.choice(list(STYLES))
        lo, hi = STYLES[self.style]
        self.bpm = rng.uniform(lo, hi)
        self.beat = 60.0 / self.bpm
        self.step = self.beat / 4
        self.swing = rng.uniform(0, 0.12) if self.style in ('hiphop', 'garage', 'pop') else 0.0
        self.root = int(rng.integers(0, 12))
        self.scale = MINOR if rng.random() < 0.7 else MAJOR
        prog = [[0, 5, 2, 6], [0, 3, 4, 3], [5, 3, 0, 4], [0, 0, 3, 4], [0, 6, 5, 6], [3, 4, 0, 0]][int(rng.integers(0, 6))]
        self.prog = prog
        self.bar = self.beat * 4
        self.bars = int(np.ceil(CLIP_S / self.bar)) + 2
        # Start a little into the song (not always on a downbeat).
        self.shift = -rng.uniform(0, self.bar)

    def t(self, bar, step):
        s = step + (self.swing if step % 2 == 1 else 0)
        return (self.shift + bar * self.bar + s * self.step) * SR

    def degree(self, bar):
        return self.prog[bar % len(self.prog)]


def drum_pattern(song, rng):
    """(role, step 0-15, velocity) hits of one bar, per bar."""
    st = song.style
    bars = []
    for b in range(song.bars):
        h = []
        fill = b % 4 == 3 and rng.random() < 0.4
        if st in ('four', 'techno', 'trance', 'garage'):
            for s in (0, 4, 8, 12):
                if not (st == 'garage' and s in (4, 12)):
                    h.append(('kick', s, 120))
            if st == 'garage':
                h += [('kick', 10, 105)]
            h += [('clap', 4, 110), ('clap', 12, 110)]
            for s in (2, 6, 10, 14):
                h.append(('ohat', s, 90))
            if rng.random() < 0.7:
                for s in range(16):
                    if s % 4 != 2:
                        h.append(('hat', s, 60 + 30 * (s % 2 == 0)))
        elif st in ('trap', 'dubstep'):
            h += [('kick', 0, 120), ('snare', 8, 120)]
            for s in rng.choice([3, 6, 7, 10, 11, 14], size=int(rng.integers(1, 4)), replace=False):
                h.append(('kick', int(s), 110))
            for s in range(0, 16, 2):
                h.append(('hat', s, 85))
            if st == 'trap':
                for s in range(16):
                    if rng.random() < 0.25:
                        h.append(('hat', s + 0.5, 65))
                        h.append(('hat', s + 0.25, 55))
        elif st == 'dnb':
            h += [('kick', 0, 120), ('snare', 4, 120), ('kick', 10, 110), ('snare', 12, 120)]
            for s in range(0, 16, 2):
                h.append(('hat', s, 80))
            if rng.random() < 0.5:
                h.append(('ride', 0, 70))
        elif st == 'dembow':
            h += [('kick', 0, 120), ('kick', 4, 120), ('kick', 8, 120), ('kick', 12, 120)]
            h += [('snare', 3, 105), ('snare', 6, 100), ('snare', 11, 105), ('snare', 14, 100)]
            for s in range(0, 16, 2):
                h.append(('hat', s, 70))
        else:
            h += [('kick', 0, 120), ('snare', 4, 115), ('snare', 12, 115)]
            h.append(('kick', int(rng.choice([8, 10, 7, 11])), 110))
            if rng.random() < 0.5:
                h.append(('kick', int(rng.choice([6, 14, 3])), 100))
            ride = st == 'ballad' and rng.random() < 0.4
            div = 2 if rng.random() < 0.7 else 1
            for s in range(0, 16, div):
                h.append(('ride' if ride else 'hat', s, 70 + 20 * (s % 4 == 0)))
        if b % 4 == 0 and rng.random() < 0.5:
            h.append(('crash', 0, 110))
        if rng.random() < 0.4:
            for s in rng.choice(16, size=int(rng.integers(1, 5)), replace=False):
                h.append(('perc', int(s), int(rng.integers(60, 110))))
        if fill:
            h = [x for x in h if x[1] < 8]
            role = 'tom' if rng.random() < 0.5 else 'snare'
            for s in range(8, 16):
                if rng.random() < 0.7:
                    h.append((role, s, int(rng.integers(80, 120))))
        bars.append(h)
    return bars


ROLE_KEYS = {
    'kick': [36, 35],
    'snare': [38, 40],
    'clap': [39, 38],
    'hat': [42, 44],
    'ohat': [46, 42],
    'ride': [51, 59, 42],
    'crash': [49, 57, 55],
    'tom': [45, 47, 48, 50, 43, 41],
    'perc': [37, 54, 56, 60, 61, 62, 63, 64, 69, 70, 75, 76, 77],
}


def render_drums(song, rng, pools):
    buf = np.zeros((CLIP, 2), np.float32)
    kits = pools['kits']
    if not kits:
        return buf
    kit = kits[list(kits)[int(rng.integers(0, len(kits)))]]
    pool = pools['pool']
    # Sometimes a sample from the one-shot pool replaces the kit's.
    swap = {}
    for role, prole in [('kick', 'kick'), ('snare', 'snare'), ('clap', 'clap'), ('hat', 'hat')]:
        if pool.get(prole) and rng.random() < 0.3:
            swap[role] = pool[prole][int(rng.integers(0, len(pool[prole])))]
    pans = {r: rng.uniform(-0.4, 0.4) for r in ROLE_KEYS}
    pans['kick'] = 0
    pans['snare'] = rng.uniform(-0.1, 0.1)
    for b, hits in enumerate(drum_pattern(song, rng)):
        for role, step, vel in hits:
            if role in swap:
                m = swap[role]
            else:
                keys = [k for k in ROLE_KEYS[role] if k in kit]
                if role == 'perc' or role == 'tom':
                    keys = keys[:]
                    rng.shuffle(keys)
                if not keys:
                    continue
                cands = kit[keys[0]]
                m = cands[int(rng.integers(0, len(cands)))]
            v = max(20, min(127, vel + rng.normal(0, 8)))
            x = play(m, 0, 0.25 if role in ('hat',) else 2.0, v, rng, pitched=False)
            place(buf, x, song.t(b, step) + rng.normal(0, 0.004) * SR, pans[role])
    # A pitched drum-like sound (taiko, toms, woodblock) now and then.
    dl = pools['mel']['drumlike']
    if dl and rng.random() < 0.15:
        notes = dl[list(dl)[int(rng.integers(0, len(dl)))]]
        for b in range(song.bars):
            for s in rng.choice(16, size=int(rng.integers(1, 4)), replace=False):
                m = notes[int(rng.integers(0, len(notes)))]
                place(buf, play(m, m['root'], 0.5, 100, rng), song.t(b, int(s)), rng.uniform(-0.5, 0.5))
    return buf


def pick_sound(group, rng, want=None):
    names = list(group)
    if want:
        f = [n for n in names if any(w in n for w in want)]
        if f and rng.random() < 0.7:
            names = f
    notes = group[names[int(rng.integers(0, len(names)))]]
    return notes


def nearest(notes, note):
    return min(notes, key=lambda m: abs(m['root'] - note) + (0 if m['vel'] >= 100 else 0.5))


def render_bass(song, rng, pools):
    buf = np.zeros((CLIP, 2), np.float32)
    group = pools['mel']['bass']
    edm = song.style in ('four', 'techno', 'trance', 'trap', 'dubstep', 'dnb', 'garage')
    notes = pick_sound(group, rng, ['edm', 'synth', 'reese', '808', 'lead-bass'] if edm else ['finger', 'pick', 'upright', 'acoustic', 'fretless'])
    base = int(rng.choice([24, 28, 31, 36])) if 'edm-808' in notes[0]['sound'] else int(rng.choice([28, 33, 36, 40]))
    kind = rng.choice(['roots', 'offbeat', 'eighths', 'long', 'synco', 'walk'])
    if song.style in ('trap', 'dubstep') and rng.random() < 0.6:
        kind = 'long'
    if song.style in ('four', 'garage') and rng.random() < 0.5:
        kind = 'offbeat'
    for b in range(song.bars):
        root = base + (song.root + song.scale[song.degree(b)]) % 12
        if kind == 'roots':
            pat = [(s, 4, 0) for s in (0, 4, 8, 12)]
        elif kind == 'offbeat':
            pat = [(s, 2, 0) for s in (2, 6, 10, 14)]
        elif kind == 'eighths':
            pat = [(s, 1.6, 12 if (s // 2) % 4 == 3 and rng.random() < 0.3 else 0) for s in range(0, 16, 2)]
        elif kind == 'long':
            pat = [(0, 10, 0), (10, 6, int(rng.choice([0, 7, -2, 12])))]
        elif kind == 'walk':
            pat = [(s, 3.5, [0, 2, 4, 5, 7][int(rng.integers(0, 5))] if s else 0) for s in (0, 4, 8, 12)]
        else:
            pat = [(s, 2.5, 0) for s in (0, 3, 6, 10, 13) if rng.random() < 0.85]
        for s, length, iv in pat:
            n = root + iv
            m = nearest(notes, n)
            x = play(m, n, length * song.step * rng.uniform(0.7, 1.0), rng.uniform(85, 125), rng)
            place(buf, x, song.t(b, s), rng.uniform(-0.05, 0.05))
    if rng.random() < 0.35:
        # Some grit, as EDM basses have.
        g = rng.uniform(1.5, 6)
        buf = np.tanh(buf * g) / np.tanh(g) * np.max(np.abs(buf) + 1e-9)
    return buf


def render_other_part(song, rng, pools):
    buf = np.zeros((CLIP, 2), np.float32)
    group = pools['mel']['other']
    role = rng.choice(['pad', 'stabs', 'comp', 'arp', 'lead', 'lead', 'low'])
    want = {
        'pad': ['pad', 'strings', 'organ', 'choir', 'supersaw'],
        'stabs': ['stab', 'piano', 'brass', 'pluck', 'supersaw', 'organ', 'synth-keys'],
        'comp': ['grand', 'ep-', 'guitar', 'organ', 'clav', 'house-piano', 'harpsichord'],
        'arp': ['pluck', 'bell', 'marimba', 'harp', 'celesta', 'kalimba', 'vibraphone', 'glock'],
        'lead': ['lead', 'sax', 'trumpet', 'flute', 'violin', 'guitar', 'saw', 'square', 'whistle'],
        'low': ['cello', 'grand', 'tuba', 'trombone', 'bassoon', 'baritone', 'organ'],
    }[role]
    notes = pick_sound(group, rng, want)
    pan = rng.uniform(-0.7, 0.7)
    width = rng.uniform(0, 0.5)
    deg_prev = 0
    for b in range(song.bars):
        d = song.degree(b)
        if role == 'low':
            ch = chord_notes(song.root, song.scale, d, 36)[:2]
        else:
            ch = chord_notes(song.root, song.scale, d, 48 + 12 * int(rng.random() < 0.3))[:3 + int(rng.random() < 0.4)]
        if role in ('pad', 'low'):
            events = [(0, 16, n) for n in ch]
        elif role == 'stabs':
            steps = [2, 6, 10, 14] if rng.random() < 0.5 else [0, 3, 6, 10, 12]
            events = [(s, 1.5, n) for s in steps for n in ch]
        elif role == 'comp':
            events = [(s, 3, n) for s in range(0, 16, 4) for n in ch]
        elif role == 'arp':
            seq = ch + [ch[0] + 12]
            events = [(s, 1.2, seq[(s // 1) % len(seq)] + 12) for s in range(0, 16, 1 if rng.random() < 0.5 else 2)]
        else:
            events = []
            s = 0
            deg = deg_prev
            while s < 16:
                length = int(rng.choice([1, 2, 2, 3, 4, 6]))
                if rng.random() < 0.8:
                    deg = int(np.clip(deg + rng.integers(-2, 3), -3, 9))
                    n = 60 + song.root + song.scale[deg % 7] + 12 * (deg // 7) + 12 * int(rng.random() < 0.2)
                    events.append((s, length * 0.95, n))
                s += length
            deg_prev = deg
        for s, length, n in events:
            m = nearest(notes, n)
            x = play(m, n, length * song.step, rng.uniform(70, 120), rng)
            place(buf, x, song.t(b, s), float(np.clip(pan + rng.uniform(-width, width), -1, 1)))
    return buf


# A sung voice: a glottal pulse through vowel formants, with consonants.
VOWELS = [(730, 1090, 2440), (530, 1840, 2480), (270, 2290, 3010), (570, 840, 2410), (300, 870, 2240), (660, 1720, 2410), (490, 1350, 1690)]


def resonate(x, f, bw):
    r = np.exp(-np.pi * bw / SR)
    a1 = -2 * r * np.cos(2 * np.pi * f / SR)
    a2 = r * r
    return lfilter([1 - r], [1, a1, a2], x)


def sung_line(song, rng, n_samples):
    out = np.zeros(n_samples)
    female = rng.random() < 0.5
    base = 64 if female else 52
    shift = 1.15 if female else 1.0
    pos = int(rng.uniform(0, 0.5) * SR)
    deg = int(rng.integers(0, 5))
    while pos < n_samples - SR // 10:
        syll = int(rng.choice([1, 1, 2, 2, 3, 4, 6]) * song.step * SR)
        deg = int(np.clip(deg + rng.integers(-2, 3), -2, 9))
        note = base + song.root % 12 + song.scale[deg % 7] + 12 * (deg // 7)
        n = min(syll, n_samples - pos)
        t = np.arange(n) / SR
        vib = 0.3 * np.sin(2 * np.pi * rng.uniform(4.5, 6.5) * t) * np.clip(t / 0.3, 0, 1)
        glide = -rng.uniform(0, 1.0) * np.exp(-t / 0.05)
        f0 = 440 * 2 ** ((note - 69 + vib + glide + rng.normal(0, 0.05, n).cumsum() * 0.002) / 12)
        phase = np.cumsum(f0 / SR)
        src = (phase % 1.0) * 2 - 1
        src = src - np.concatenate([[0], src[:-1]]) * 0.9
        src += rng.normal(0, 0.02, n)
        v1, v2 = VOWELS[int(rng.integers(0, len(VOWELS)))], VOWELS[int(rng.integers(0, len(VOWELS)))]
        y = np.zeros(n)
        for i in range(3):
            fa, fb = v1[i] * shift, v2[i] * shift
            fm = (fa + fb) / 2
            y += resonate(src, fm, 80 + 40 * i) * (1.0, 0.5, 0.25)[i]
        env = np.minimum(1, np.minimum(t / 0.03, (n / SR - t) / 0.06)).clip(0, 1)
        y *= env * rng.uniform(0.5, 1.0)
        out[pos:pos + n] += y
        # A consonant (s, t, k, sh) before the next syllable, sometimes.
        if rng.random() < 0.5 and pos + n + SR // 10 < n_samples:
            cl = int(rng.uniform(0.02, 0.12) * SR)
            noise = rng.normal(0, 1, cl)
            sos = butter(2, [rng.uniform(2500, 5000), min(SR / 2 - 100, rng.uniform(7000, 12000))], 'bandpass', fs=SR, output='sos')
            c = sosfilt(sos, noise) * np.hanning(cl) * rng.uniform(0.05, 0.3)
            out[pos + n - cl // 2: pos + n - cl // 2 + cl] += c
        pos += n + int(rng.choice([0, 0, 0, 0.5, 1, 2]) * song.step * SR)
    return out


def render_vocals(song, rng, pools):
    buf = np.zeros((CLIP, 2), np.float32)
    group = pools['mel']['vocals']
    synth = None
    if VOICES == 2 and song.split == 'test':
        if rng.random() < 0.85 or not group:
            return V.vocal_part(song, rng, CLIP, True)
    elif VOICES == 2:
        # Training mixes: the new voices, a quarter the first synth's, the rest the app's choir and voice sounds.
        pick = rng.random()
        if pick < 0.6 or not group:
            return V.vocal_part(song, rng, CLIP, False)
        synth = pick < 0.85
    if synth if synth is not None else (rng.random() < 0.65 or not group):
        line = sung_line(song, rng, CLIP).astype(np.float32)
        place(buf, line[:, None].repeat(2, 1), 0, rng.uniform(-0.05, 0.05))
        if rng.random() < 0.3:
            # A harmony or double.
            h = sung_line(song, rng, CLIP).astype(np.float32) * rng.uniform(0.3, 0.6)
            place(buf, h[:, None].repeat(2, 1), 0, rng.uniform(-0.5, 0.5))
    else:
        notes = pick_sound(group, rng)
        for b in range(song.bars):
            ch = chord_notes(song.root, song.scale, song.degree(b), 55)[:3]
            for n in ch:
                m = nearest(notes, n)
                place(buf, play(m, n, 16 * song.step, rng.uniform(80, 115), rng), song.t(b, 0), rng.uniform(-0.3, 0.3))
    return buf


def reverb(x, rng):
    secs = rng.uniform(0.3, 2.5)
    n = int(secs * SR)
    t = np.arange(n) / SR
    decay = np.exp(-6.9 * t / secs)
    ir = rng.normal(0, 1, (n, 2)) * decay[:, None]
    ir[: int(0.01 * SR)] *= np.linspace(0, 1, int(0.01 * SR))[:, None]
    ir /= np.sqrt((ir ** 2).sum(0, keepdims=True))
    wet = np.stack([fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in range(2)], 1)
    return x + wet * rng.uniform(0.1, 0.5)


def eq(x, rng):
    if rng.random() < 0.4:
        b, a = butter(1, rng.uniform(2000, 12000), 'low', fs=SR)
        x = lfilter(b, a, x, axis=0)
    if rng.random() < 0.3:
        b, a = butter(1, rng.uniform(80, 400), 'high', fs=SR)
        x = lfilter(b, a, x, axis=0)
    return x


def kick_808(song, rng):
    """Long, pitched 808-style kicks (a falling sine with a click) on the kick steps: drums that sit where the bass does."""
    buf = np.zeros((CLIP, 2), np.float32)
    f0 = rng.uniform(38, 65)
    secs = rng.uniform(0.25, 1.2)
    n = int(secs * SR)
    t = np.arange(n) / SR
    f = f0 * (1 + rng.uniform(1, 4) * np.exp(-t / rng.uniform(0.01, 0.05)))
    x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / (secs / 3))
    x[: int(0.003 * SR)] += rng.normal(0, rng.uniform(0, 0.3), int(0.003 * SR))
    if rng.random() < 0.5:
        g = rng.uniform(1.5, 5)
        x = np.tanh(x * g) / np.tanh(g)
    x = x.astype(np.float32)
    for b in range(song.bars):
        for s in ([0, 4, 8, 12] if rng.random() < 0.5 else [0, int(rng.choice([6, 7, 10, 11]))]):
            place(buf, x[:, None].repeat(2, 1), song.t(b, s))
    return buf


def comp_gain(x, rng, ratio, thresh, att, rel):
    """A compressor's gain over time for the signal x (both channels), as one number per sample."""
    lvl = np.abs(x).max(1)
    # Envelope: fast attack, slower release (one pole each), at a 32-sample step.
    step = 32
    blk = lvl[: len(lvl) // step * step].reshape(-1, step).max(1)
    env = np.zeros_like(blk)
    a_a = np.exp(-step / (att * SR))
    a_r = np.exp(-step / (rel * SR))
    e = 0.0
    for i, v in enumerate(blk):
        e = a_a * e + (1 - a_a) * v if v > e else a_r * e + (1 - a_r) * v
        env[i] = e
    over = np.maximum(env / thresh, 1.0)
    g = over ** (1 / ratio - 1)
    g = np.repeat(g, step)
    return np.concatenate([g, np.full(len(lvl) - len(g), g[-1] if len(g) else 1.0)])


def produce(stems, song, rng):
    """More of how real songs are made: 808 kicks, saturated and roomy drums, a glued and loud master.

    Every change is made to one stem, or as a gain over time on all of them, so the stems still add up to the mix.
    """
    if song.style in ('trap', 'hiphop', 'dubstep', 'dembow', 'pop') and rng.random() < 0.35 or rng.random() < 0.08:
        k = kick_808(song, rng)
        rms = np.sqrt((k ** 2).mean()) + 1e-9
        d_rms = np.sqrt((stems['drums'] ** 2).mean())
        lvl = d_rms if d_rms > 1e-6 else 0.1
        stems['drums'] = stems['drums'] + k / rms * lvl * 10 ** (rng.uniform(-6, 3) / 20)
    if rng.random() < 0.3 and np.abs(stems['drums']).max() > 1e-6:
        d = stems['drums']
        pk = np.abs(d).max()
        g = rng.uniform(1.5, 5)
        stems['drums'] = (np.tanh(d / pk * g) / np.tanh(g) * pk).astype(np.float32)
    if rng.random() < 0.25 and np.abs(stems['drums']).max() > 1e-6:
        stems['drums'] = reverb(stems['drums'], rng).astype(np.float32)
    if rng.random() < 0.2 and np.abs(stems['other']).max() > 1e-6:
        o = stems['other']
        pk = np.abs(o).max()
        g = rng.uniform(1.5, 4)
        stems['other'] = np.tanh(o / pk * g) / np.tanh(g) * pk
    if rng.random() < 0.6:
        # Master bus: a glue compressor and/or a hard, loud limiter.
        mix = sum(stems.values())
        pk = np.abs(mix).max() + 1e-9
        g = np.ones(len(mix))
        if rng.random() < 0.6:
            g *= comp_gain(mix, rng, rng.uniform(2, 4), pk * rng.uniform(0.2, 0.5), rng.uniform(0.005, 0.03), rng.uniform(0.05, 0.3))
        if rng.random() < 0.7:
            g *= comp_gain(mix * g[:, None], rng, 20, pk * rng.uniform(0.15, 0.5), 0.0005, rng.uniform(0.02, 0.15))
        stems = {k: (v * g[:, None]).astype(np.float32) for k, v in stems.items()}
    return stems


def make_clip(seed, split):
    rng = np.random.default_rng(seed)
    pools = S['pools'][split]
    song = Song(rng, split)
    stems = {}
    stems['drums'] = render_drums(song, rng, pools) if rng.random() < 0.88 else np.zeros((CLIP, 2), np.float32)
    stems['bass'] = render_bass(song, rng, pools) if rng.random() < 0.85 else np.zeros((CLIP, 2), np.float32)
    stems['vocals'] = reverb(render_vocals(song, rng, pools), rng) if rng.random() < VOCAL_P else np.zeros((CLIP, 2), np.float32)
    other = np.zeros((CLIP, 2))
    for _ in range(int(rng.integers(1, 4))):
        p = render_other_part(song, rng, pools)
        if rng.random() < 0.6:
            p = reverb(p, rng)
        other += p * 10 ** (rng.uniform(-8, 0) / 20)
    if rng.random() < 0.1:
        # A noisy effect (rain, sea, crowd) under the music.
        fx = pools['mel']['other']
        fxn = [n for n in fx if any(w in n for w in ('seashore', 'applause', 'rain', 'fx-'))]
        if fxn:
            m = fx[fxn[int(rng.integers(0, len(fxn)))]][0]
            x = play(m, m['root'], 8, 90, rng)[:CLIP]
            other[: len(x)] += x * rng.uniform(0.2, 0.6)
    stems['other'] = other if rng.random() < 0.95 else np.zeros((CLIP, 2))
    for k in stems:
        rms = np.sqrt((stems[k] ** 2).mean()) + 1e-9
        if rms > 1e-6:
            stems[k] = eq(stems[k], rng) / rms * 0.1 * 10 ** (rng.uniform(-9, 3) / 20)
    # The kick ducks the music (sidechain), in dance styles.
    if song.style in ('four', 'techno', 'trance', 'garage', 'dubstep') and rng.random() < 0.6:
        env = np.ones(CLIP)
        for b in range(song.bars):
            for s in (0, 4, 8, 12):
                at = int(song.t(b, s))
                n = int(song.beat * SR * 0.8)
                if 0 <= at < CLIP:
                    seg = 1 - rng.uniform(0.3, 0.8) * np.exp(-np.arange(n) / (n / 4))
                    env[at:at + n] = seg[: max(0, min(n, CLIP - at))]
        stems['bass'] = stems['bass'] * env[:, None]
        stems['other'] = stems['other'] * env[:, None]
    if (split == 'train' and not os.environ.get('NO_PRODUCE')) or os.environ.get('PRODUCE_TEST'):
        # (PRODUCE_TEST: a second test set made the same way, mastered like the training mixes.)
        stems = produce(stems, song, np.random.default_rng(seed + 7_777_777))
    mix = sum(stems.values())
    peak = np.max(np.abs(mix)) + 1e-9
    g = rng.uniform(0.25, 0.95) / peak
    return {k: (v * g).astype(np.float32) for k, v in stems.items()}, (mix * g).astype(np.float32), song.style


def clip_data(args):
    seed, split = args
    stems, mix, style = make_clip(seed, split)
    base, pm, mean = F.features(mix[:, 0].astype(np.float64), mix[:, 1].astype(np.float64))
    tp = []
    for k in F.STEMS:
        L = F.stft(stems[k][:, 0].astype(np.float64))
        R = F.stft(stems[k][:, 1].astype(np.float64))
        tp.append(F.band_power(np.abs(L) ** 2 + np.abs(R) ** 2))
    tp = np.stack(tp, 1)  # T, 4, BANDS
    tot = tp.sum(1, keepdims=True) + 1e-10 * mean
    # The shares as 8-bit (0-255), as training keeps them.
    target = np.round(tp / tot * 255).astype(np.uint8)
    # How much each band of the frame counts in learning.
    weight = ((pm / mean) ** 0.3).astype(np.float16)
    out = {'base': F.pad_edges(base).astype(np.float16), 'target': target, 'weight': weight}
    if split == 'test':
        out['stems'] = {k: v.astype(np.float16) for k, v in stems.items()}
        out['mix'] = mix.astype(np.float16)
        out['style'] = style
    return out


def main():
    cache, out_dir, n_train, n_test = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    os.makedirs(out_dir, exist_ok=True)
    seed0 = int(os.environ.get('SEED', 0))
    test0 = int(os.environ.get('TEST_SEED', 10_000_000))
    jobs = [(seed0 + i, 'train') for i in range(n_train)] + [(test0 + i, 'test') for i in range(n_test)]
    with Pool(int(os.environ.get('PROCS', 4)), initializer=setup, initargs=(cache,)) as p:
        res = p.map(clip_data, jobs, chunksize=4)
    tr = [r for r, j in zip(res, jobs) if j[1] == 'train']
    te = [r for r, j in zip(res, jobs) if j[1] == 'test']
    if tr:
        np.savez(
            os.path.join(out_dir, os.environ.get('TRAIN_NAME', 'train') + '.npz'),
            base=np.concatenate([r['base'] for r in tr]),
            target=np.concatenate([r['target'] for r in tr]),
            weight=np.concatenate([r['weight'] for r in tr]),
            frames=np.array([len(r['target']) for r in tr]),
        )
    if te:
        np.savez(
            os.path.join(out_dir, os.environ.get('TEST_NAME', 'test') + '.npz'),
            mix=np.stack([r['mix'] for r in te]),
            **{k: np.stack([r['stems'][k] for r in te]) for k in F.STEMS},
            style=np.array([r['style'] for r in te]),
        )
    print('train frames', sum(len(r['target']) for r in tr), 'test clips', len(te))


if __name__ == '__main__':
    main()
