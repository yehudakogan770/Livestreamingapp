"""The recipe renderer of Lumora's recipe drum kits: the reference for the app's renderer
(producer/src/audio/kits/recipeDsp.ts does exactly the same, sample for sample, in the browser) and the
renderer of the keyboard export and of the checks (make-recipe-kits.py).

A recipe makes one key's sound at a velocity (0-1) and a round robin from up to three sources of the pool:

    hs  [Hz, dB per unit of velocity]: a high shelf, brighter on hard hits (around velocity 0.6); hc: the key's own
        shelf curve, dB added at velocities 0.1, 0.2 ... 1 (straight lines between), where its recordings need it
    vc  dB added per unit of velocity below 1 (set by the leveler: the engine scales the level by velocity,
        the recipe only the sound)
    l   layers: [source index, gain dB, semitones, delay ms, velocity sensitivity] (gain x v^sens)
    pv  semitones added per unit of velocity above 0.75 (harder hits sound a little higher, as a skin does)
    hp  high-pass Hz (0 off)          lp  low-pass Hz (0 off); lv: octaves darker at velocity 0
    eq  [Hz, dB, Q] peaking EQ
    dr  drive (tanh), dv: more drive per unit of velocity
    tr  transient shaping (+ sharper attack, - softer), tv: more per unit of velocity (around 0.5)
    at  attack edge: the band over 2 kHz of the first milliseconds x (1 + at (v - 0.5)): a hard hit's
        stick edge, a soft hit's rounder start; ae: the key's own edge curve, added at velocities 0.1, 0.2 ... 1
        (straight lines between), where its recordings need it
    a   attack ms (fade in), h: hold s, d: decay s (time constant; 0 = none), dk: decay change per
        unit of velocity (around 0.5), n: length s (cut with a fade)
    cp  compression amount (0-1)
    rm  room (early reflections) amount, rv: more per unit of velocity (around 0.5), rs: room size 0-1
    g   level dB (set by the leveler)

Sources: a list of {layers: [{v, f: [files of the round robins], p: semitones}]}; the velocity crossfades
between the two layers around it, so a sound changes smoothly from soft to hard.
"""

import math

import numpy as np
from scipy import signal
from scipy.ndimage import maximum_filter1d

SR = 44100
RR_SEMIS = (0.0, 0.12, -0.1)
RR_DB = (0.0, -0.3, 0.2)
RR_TILT = (0.0, -1.5, 1.2)
# Samples of the peak hold of the envelope followers: 12 ms, longer than half a period of a 50 Hz kick.
HOLD = 2 * round(0.006 * SR) + 1
# The attack edge: the band over EDGE_HZ, in the first few milliseconds (time constant EDGE_S).
EDGE_HZ = 2000.0
EDGE_S = 0.005
ROOM_MS = (7.1, 11.3, 17.9, 23.7, 31.1, 41.3, 53.9, 67.1, 83.3, 101.9)


def trim_start(x):
    """Where the sound starts (the app's sampler does the same to decoded MP3s: some decoders keep the
    encoder's delay): the first sample above 0.3 % of the peak in the first 0.2 s, less 1 ms."""
    if len(x) == 0:
        return x
    pk = float(np.max(np.abs(x)))
    if pk <= 0:
        return x
    n = min(len(x), int(SR * 0.2))
    hit = np.nonzero(np.abs(x[:n]) > pk * 0.003)[0]
    if len(hit) == 0:
        return x
    return x[max(0, int(hit[0]) - round(SR * 0.001)):]


def curve(c, v):
    """Value of a curve given at velocities 0.1, 0.2 ... 1 at velocity v (straight lines between, flat outside)."""
    x = v * 10 - 1
    if x <= 0:
        return c[0]
    if x >= len(c) - 1:
        return c[-1]
    i = int(math.floor(x))
    f = x - i
    return c[i] * (1 - f) + c[i + 1] * f


def db(g):
    return 10.0 ** (g / 20.0)


def biquad(kind, f, q, gain_db=0.0):
    """RBJ cookbook coefficients (b, a), normalized."""
    w = 2 * math.pi * f / SR
    cw, sw = math.cos(w), math.sin(w)
    al = sw / (2 * q)
    if kind == 'lp':
        b = [(1 - cw) / 2, 1 - cw, (1 - cw) / 2]
        a = [1 + al, -2 * cw, 1 - al]
    elif kind == 'hp':
        b = [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2]
        a = [1 + al, -2 * cw, 1 - al]
    elif kind == 'hs':
        A = 10 ** (gain_db / 40)
        al = sw / 2 * math.sqrt(2)
        sa = 2 * math.sqrt(A) * al
        b = [A * ((A + 1) + (A - 1) * cw + sa), -2 * A * ((A - 1) + (A + 1) * cw), A * ((A + 1) + (A - 1) * cw - sa)]
        a = [(A + 1) - (A - 1) * cw + sa, 2 * ((A - 1) - (A + 1) * cw), (A + 1) - (A - 1) * cw - sa]
    else:
        A = 10 ** (gain_db / 40)
        b = [1 + al * A, -2 * cw, 1 - al * A]
        a = [1 + al / A, -2 * cw, 1 - al / A]
    return np.array(b) / a[0], np.array(a) / a[0]


def peak_hold(x):
    """The peak of |x| over the last HOLD samples (so the followers ride the level, not each wave)."""
    return maximum_filter1d(np.abs(x), size=HOLD, origin=(HOLD - 1) // 2, mode='constant', cval=0.0)


def one_pole(x, tau):
    c = 1 - math.exp(-1 / (tau * SR))
    return signal.lfilter([c], [1, -(1 - c)], x)


def resample(x, rate):
    if rate == 1:
        return x.copy()
    m = int(math.floor((len(x) - 1) / rate)) + 1
    return np.interp(np.arange(m) * rate, np.arange(len(x)), x)


def pick_layers(layers, v):
    """[(layer index, weight)]: the two layers around velocity v, crossfaded."""
    if v <= layers[0]['v'] or len(layers) == 1:
        return [(0, 1.0)]
    if v >= layers[-1]['v']:
        return [(len(layers) - 1, 1.0)]
    for i in range(len(layers) - 1):
        a, b = layers[i]['v'], layers[i + 1]['v']
        if a <= v < b:
            w = (v - a) / (b - a)
            return [(i, 1 - w), (i + 1, w)]
    return [(len(layers) - 1, 1.0)]


def render(r, v, rr, sources, load):
    """The sound of recipe `r` at velocity v (0-1), round robin rr, as float64 at 44.1 kHz. `sources` is
    the kit file's source list, `load(file)` gives a file's samples (already trimmed with trim_start)."""
    v = min(1.0, max(0.0, float(v)))
    # Round robins of a single recording differ a little too (as a drummer's hits do): pitch, level and
    # brightness (RR_TILT, dB on the velocity shelf).
    hum = RR_SEMIS[rr % 3]
    parts = []
    for s, gain, semis, delay, vs in r['l']:
        src = sources[s]
        for li, w in pick_layers(src['layers'], v):
            lay = src['layers'][li]
            f = lay['f'][rr % len(lay['f'])]
            rate = 2 ** ((semis + lay.get('p', 0) + r.get('pv', 0) * (v - 0.75) + hum) / 12)
            y = resample(load(f), rate)
            k = db(gain) * w * max(v, 0.05) ** vs
            parts.append((round(delay * SR / 1000), y * k))
    mix_len = max(d + len(y) for d, y in parts)
    rm = max(0.0, r.get('rm', 0) * (1 + r.get('rv', 0) * (v - 0.5)))
    rs = 0.6 + 0.8 * r.get('rs', 0.5)
    taps = [round(SR * ms * rs / 1000) for ms in ROOM_MS]
    tail = taps[-1] + round(0.03 * SR) if rm > 0 else 0
    n = min(mix_len + tail, round(r['n'] * SR))
    y = np.zeros(n)
    for d, p in parts:
        if d < n:
            m = min(len(p), n - d)
            y[d:d + m] += p[:m]
    if r.get('hp', 0) > 0:
        y = signal.lfilter(*biquad('hp', r['hp'], 0.7071), y)
    if r.get('lp', 0) > 0:
        fc = min(r['lp'] * 2 ** (-r.get('lv', 0) * (1 - v)), SR * 0.45)
        y = signal.lfilter(*biquad('lp', fc, 0.7071), y)
    if r.get('hs'):
        f, k = r['hs']
        y = signal.lfilter(*biquad('hs', f, 0.7071, k * (v - 0.6) + RR_TILT[rr % 3] + (curve(r['hc'], v) if r.get('hc') else 0.0)), y)
    if r.get('eq'):
        f, g, q = r['eq']
        y = signal.lfilter(*biquad('peak', f, q, g), y)
    k = r.get('dr', 0) + r.get('dv', 0) * v
    if k > 0.001:
        y = np.tanh(k * y) / k
    a = r.get('tr', 0) + r.get('tv', 0) * (v - 0.5)
    if abs(a) > 0.001:
        held = peak_hold(y)
        fast = one_pole(held, 0.0005)
        slow = one_pole(held, 0.015)
        y = y * np.clip((fast + 1e-5) / (slow + 1e-5), 0.25, 4.0) ** a
    if r.get('at', 0) or r.get('ae'):
        ka = max(-0.9, r.get('at', 0) * (v - 0.5) + (curve(r['ae'], v) if r.get('ae') else 0.0))
        c = 1 - math.exp(-2 * math.pi * EDGE_HZ / SR)
        lp = signal.lfilter([c], [1, -(1 - c)], y)
        # From the hit's onset (its first sample at a tenth of the peak of its first 200 ms)
        head = np.abs(y[: round(0.2 * SR)])
        on = int(np.argmax(head >= 0.1 * float(head.max())))
        w = np.exp(-np.maximum(np.arange(n) - on, 0) / (EDGE_S * SR))
        y = y + ka * (y - lp) * w
    t = np.arange(n) / SR
    env = np.ones(n)
    if r.get('a', 0) > 0:
        env = np.minimum(1.0, t / (r['a'] / 1000))
    d = r.get('d', 0) * (1 + r.get('dk', 0) * (v - 0.5))
    if d > 0:
        env = env * np.exp(-np.maximum(t - r.get('h', 0), 0) / d)
    y = y * env
    if r.get('cp', 0) > 0:
        e = one_pole(peak_hold(y), 0.005)
        thr = 0.3 * float(np.max(e)) + 1e-12
        y = y * np.where(e > thr, (np.maximum(e, thr) / thr) ** (-r['cp'] * 0.6), 1.0)
    if rm > 0:
        w = np.zeros(n)
        for i, dly in enumerate(taps):
            if dly < n:
                w[dly:] += (0.75 ** i) * (1 if i % 2 == 0 else -1) * y[: n - dly]
        c = 1 - math.exp(-2 * math.pi * 4000 / SR)
        w = signal.lfilter([c], [1, -(1 - c)], w)
        y = y + rm * w
    fade = min(n, round(0.003 * SR))
    if fade > 0:
        y[n - fade:] *= 0.5 + 0.5 * np.cos(np.pi * (np.arange(fade) + 1) / fade)
    return y * db(r.get('g', 0) + r.get('vc', 0) * (1 - v) + RR_DB[rr % 3])
