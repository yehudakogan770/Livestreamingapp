# Test loops for Replace drums (producer/src/brain/notes/drumReplace.ts):
# drum loops played with the app's own kits (docs/producer-samples: the
# recorded kits and the EDM kits), with every hit written down to the sample.
# Several tempos, straight and swung, each 16th pushed or pulled a little (3 ms), loud and soft
# hits, and each loop also "mastered" (pushed up 12 dB into a look-ahead
# limiter and a soft clip, as a finished track's drums are).
#
#   python3 producer/tools/brain/drums/make_replace_loops.py <out-dir> [count] [seed]
#
# Writes <i>.wav and <i>-master.wav (mono, 44.1 kHz, float) and <i>.json:
# the tempo, swing, kit and the hits (seconds, row kick|snare|hat, velocity).
# Needs ffmpeg and NumPy. Measured with drums/replace-eval.ts.

import json
import os
import subprocess
import sys
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLES = os.path.normpath(os.path.join(HERE, '../../../../docs/producer-samples'))
SR = 44100
SECONDS = 10.0
TEMPOS = [88, 100, 124, 128, 140, 150, 174]
SWINGS = [0.0, 0.0, 0.12, 0.25]


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'quiet', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).copy()
    # As the app plays a kit sample: from its attack (recipeDsp.trimStart's idea).
    peak = np.abs(x).max() + 1e-12
    i = int(np.argmax(np.abs(x) > peak * 0.01))
    return x[max(0, i - 2):]


def kits():
    out = []
    for name in ('manifest.json', 'edm-kits-manifest.json'):
        m = json.load(open(os.path.join(SAMPLES, name)))
        for s in m['sounds']:
            if s.get('kind') != 'drums':
                continue
            zones = {z['root']: z for z in s['zones']}
            if all(k in zones for k in (36, 38, 39, 42, 46)):
                out.append((s['id'], zones))
    return out


_cache = {}


def sample(zones, key, vel):
    z = zones[key]
    layer = next((l for l in z['layers'] if l['vlo'] <= vel <= l['vhi']), z['layers'][-1])
    f = layer['file']
    if f not in _cache:
        _cache[f] = decode(os.path.join(SAMPLES, f))
    return _cache[f]


def limit(x):
    """Mastered: +12 dB into a 5 ms look-ahead limiter at -0.5 dBFS (50 ms release), then a soft clip."""
    y = x * 10 ** (12 / 20)
    ceil = 10 ** (-0.5 / 20)
    look = int(0.005 * SR)
    env = np.abs(y)
    # Peak over the look-ahead window (so the gain is down before the peak).
    from numpy.lib.stride_tricks import sliding_window_view
    padded = np.concatenate([env, np.zeros(look)])
    peak = sliding_window_view(padded, look + 1).max(axis=1)[: len(y)]
    want = np.minimum(1.0, ceil / np.maximum(peak, 1e-9))
    g = np.empty_like(want)
    cur = 1.0
    rel = np.exp(-1 / (0.05 * SR))
    for i in range(len(want)):
        w = want[i]
        cur = w if w < cur else w + (cur - w) * rel
        g[i] = cur
    return np.tanh(y * g * 1.2) / np.tanh(1.2)


def loop(rng, kit_list, i):
    bpm = TEMPOS[i % len(TEMPOS)]
    swing = SWINGS[(i // len(TEMPOS)) % len(SWINGS)]
    kid, zones = kit_list[int(rng.integers(0, len(kit_list)))]
    step = 60.0 / bpm / 4
    clap = rng.random() < 0.35
    # One bar's pattern: row, 16th, velocity.
    bar = []
    four = rng.random() < 0.6
    for s in range(16):
        if (four and s % 4 == 0) or (not four and (s in (0, 10) or (s in (7, 14) and rng.random() < 0.5))):
            bar.append(('kick', s, int(rng.integers(100, 128))))
        if s in (4, 12):
            bar.append(('snare', s, int(rng.integers(100, 128))))
        elif rng.random() < 0.1 and not clap:
            bar.append(('snare', s, int(rng.integers(35, 70))))  # ghost notes
        hats = int(rng.choice([2, 1]))  # every 8th or every 16th
        if s % hats == 0:
            opened = s % 4 == 2 and rng.random() < 0.2
            bar.append(('open' if opened else 'hat', s, int(rng.integers(60, 120) if s % 2 == 0 else rng.integers(40, 95))))
    total = int(SECONDS * SR)
    x = np.zeros(total + SR, dtype=np.float64)
    hits = []
    t0 = 0.05 + rng.uniform(0, 0.1)
    n = 0
    events = []
    while True:
        base = t0 + n * 16 * step
        if base > SECONDS - 0.2:
            break
        # A little push and pull on each 16th (everything on it moves together, as a programmed groove's timing does).
        nudge = rng.normal(0, 0.003, 16)
        for row, s, vel in bar:
            at = base + s * step + (swing * step if s % 2 == 1 else 0) + nudge[s]
            if at >= SECONDS - 0.05:
                continue
            key = {'kick': 36, 'snare': 39 if clap and vel > 90 else 38, 'hat': 42, 'open': 46}[row]
            events.append((int(round(at * SR)), key, vel))
            k = int(round(at * SR))
            hits.append({'at': k / SR, 'row': 'hat' if row == 'open' else row, 'open': row == 'open', 'velocity': vel})
        n += 1
    # Play them; a hat chokes the open hat ringing before it (5 ms fade), as a kit's hats do.
    events.sort()
    hat_at = [k for k, key, _ in events if key in (42, 46)]
    for k, key, vel in events:
        y = sample(zones, key, vel) * (vel / 127) ** 1.5
        if key == 46:
            nxt = next((h for h in hat_at if h > k), None)
            if nxt is not None and nxt - k < len(y):
                fade = int(0.005 * SR)
                y = y[: nxt - k + fade].copy()
                y[nxt - k:] *= np.linspace(1, 0, len(y) - (nxt - k))
        m = min(len(y), len(x) - k)
        x[k:k + m] += y[:m]
    x = x[:total]
    x = x / (np.abs(x).max() + 1e-9) * 0.5
    return x, {'tempo': bpm, 'swing': swing, 'kit': kid, 'hits': sorted(hits, key=lambda h: h['at'])}


def write(path, x):
    y = (np.clip(x, -1, 1) * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(y.tobytes())


def main():
    out = sys.argv[1]
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 28
    rng = np.random.default_rng(int(sys.argv[3]) if len(sys.argv) > 3 else 7)
    os.makedirs(out, exist_ok=True)
    kit_list = kits()
    for i in range(count):
        x, meta = loop(rng, kit_list, i)
        write(os.path.join(out, f'{i}.wav'), x)
        write(os.path.join(out, f'{i}-master.wav'), limit(x))
        json.dump(meta, open(os.path.join(out, f'{i}.json'), 'w'))
        print(i, meta['tempo'], meta['swing'], meta['kit'], len(meta['hits']))


if __name__ == '__main__':
    main()
