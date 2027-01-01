# Test clips for Audio to notes (brain/notes), played with the app's own
# recorded sounds (stems/decode_samples.py) and a sung-voice synth, with
# every note, chord and drum hit written down:
#
#   lead     a lead synth line (saw and square leads, supersaw, synth brass, plucks, sine)
#   solo     a solo instrument line (flute, sax, trumpet, violin, clarinet, piano, guitar…)
#   sung     a sung line: a glottal pulse through vowel formants, vibrato, a
#            scoop into each note, consonants between some
#   hum      a hummed line: the same voice on "mm" and "oo", legato (no gaps)
#   whistle  a whistled line: a pure tone, vibrato and breath
#   chords   piano, electric piano, organ, guitar, strings or a pad playing
#            a progression (held, comped or arpeggiated), a chord or two a bar
#   drums    a drum loop: the song grooves of stems/make_mixes.py on the
#            held-out kits (those the drum-step model never heard)
#
#   python3 producer/tools/brain/notes/make_note_clips.py <cache-dir> <out-dir> <count per kind> [seed] [test|train]
#
# Writes <kind>-<i>.wav (mono, 44.1 kHz, 16-bit) and <kind>-<i>.json: the
# tempo and the notes (start, end, pitch), the chord on every beat (root,
# kind) or the drum hits (seconds, role). The sounds are the held-out ones
# (those no model learned from: stems/make_mixes.py's split) unless `train`;
# the drums always use the held-out kits.

import json
import os
import sys

os.environ.setdefault('CLIP_S', '10')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '../stems'))

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, lfilter, sosfilt

import make_groove_songs as G
import make_mixes as M

SR = M.SR
MINOR = [0, 2, 3, 5, 7, 8, 10]
MAJOR = [0, 2, 4, 5, 7, 9, 11]

LEAD = ('s-lead-', 's-edm-supersaw', 's-edm-pluck', 's-synth-brass', 's-edm-saw-brass', 's-sine', 's-edm-future-stab')
SOLO = ('flute', 'sax', 'trumpet', 'violin', 'clarinet', 'oboe', 'harmonica', 'recorder', 'ocarina', 'piccolo', 'trombone', 'horn',
        's-cello', 's-pro-grand', 's-grand', 's-ep-tine', 's-guitar-clean', 's-guitar-nylon', 's-guitar-steel', 's-pro-guitar-clean',
        's-vibraphone', 's-pro-marimba', 's-whistle', 's-shakuhachi', 's-fiddle', 's-viola')
CHORDS = ('s-pro-grand', 's-grand', 's-grand-mellow', 's-ep-tine', 's-ep-fm', 's-var-ep-bright', 's-organ-drawbar', 's-pro-organ-soft',
          's-guitar-clean', 's-guitar-nylon', 's-guitar-steel', 's-pro-guitar-clean', 's-pro-strings', 's-strings', 's-pad-warm',
          's-pad-poly', 's-edm-warm-pad', 's-edm-supersaw-pad', 's-edm-house-piano', 's-edm-synth-keys', 's-synth-strings1', 's-harp')
KINDS = {'maj': [0, 4, 7], 'min': [0, 3, 7], '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'min7': [0, 3, 7, 10], 'dim': [0, 3, 6], 'sus4': [0, 5, 7]}


def sounds(prefixes, splits):
    """Sounds whose id matches any of `prefixes` (by start, or anywhere for a plain word)."""
    out = {}
    for split in splits:
        for stem in ('other', 'vocals'):
            for sid, notes in M.S['pools'][split]['mel'][stem].items():
                # Fifths and the sections play more than one note at once: not one-note lines.
                if sid == 's-lead-fifths' or 'section' in sid:
                    continue
                if any(sid.startswith(p) if p.startswith('s-') else p in sid for p in prefixes):
                    out[sid] = notes
    return out


def line(rng, bpm, low, high, seconds, legato=False):
    """(start, end, pitch) of a line in a key: steps, leaps, repeated notes, rests."""
    root = int(rng.integers(0, 12))
    scale = MINOR if rng.random() < 0.6 else MAJOR
    pitches = [p for p in range(low, high + 1) if (p - root) % 12 in scale]
    step = 60.0 / bpm / 4
    at = rng.uniform(0.15, 0.4)
    i = int(rng.integers(len(pitches) // 3, 2 * len(pitches) // 3 + 1))
    out = []
    while True:
        length = int(rng.choice([1, 2, 2, 2, 3, 4, 4, 6, 8])) * step
        if at + length > seconds - 0.3:
            break
        r = rng.random()
        if r < 0.15:
            pass  # the same note again
        elif r < 0.8:
            i += int(rng.choice([-2, -1, -1, 1, 1, 2]))
        else:
            i += int(rng.choice([-5, -4, -3, 3, 4, 5]))
        i = int(np.clip(i, 0, len(pitches) - 1))
        gap = 0.0 if legato else (rng.uniform(0.03, 0.2) * length)
        out.append((at, at + length - gap, pitches[i]))
        at += length
        if not legato and rng.random() < 0.15:
            at += step * int(rng.integers(1, 4))
    return out


def sampled_line(rng, group, bpm):
    names = list(group)
    name = names[int(rng.integers(0, len(names)))]
    notes = group[name]
    roots = sorted(m['root'] for m in notes)
    low = max(roots[0] - 5, 36)
    high = min(roots[-1] + 5, 96)
    mid = (low + high) // 2
    low, high = max(low, mid - 10), min(high, mid + 12)
    ln = line(rng, bpm, low, high, M.CLIP_S)
    buf = np.zeros((M.CLIP, 2), np.float32)
    for a, b, p in ln:
        m = M.nearest(notes, p)
        x = M.play(m, p, b - a, rng.uniform(70, 120), rng)
        M.place(buf, x, a * SR)
    return buf.mean(1), ln, name


def resonate(x, f, bw):
    r = np.exp(-np.pi * bw / SR)
    return lfilter([1 - r], [1, -2 * r * np.cos(2 * np.pi * f / SR), r * r], x)


VOWELS = [(730, 1090, 2440), (530, 1840, 2480), (270, 2290, 3010), (570, 840, 2410), (300, 870, 2240), (660, 1720, 2410), (490, 1350, 1690)]
HUM = [(250, 900, 2200), (300, 870, 2240)]


def voice_line(rng, bpm, hum=False):
    """A sung (or hummed) line and its notes."""
    female = rng.random() < 0.5
    low, high = (57, 76) if female else (45, 64)
    shift = 1.15 if female else 1.0
    ln = line(rng, bpm, low, high, M.CLIP_S, legato=hum)
    out = np.zeros(M.CLIP)
    # The pitch, sample by sample: each note with vibrato and a scoop; a glide between legato notes.
    f0 = np.zeros(M.CLIP)
    amp = np.zeros(M.CLIP)
    drift = rng.normal(0, 0.15)
    for k, (a, b, p) in enumerate(ln):
        i0, i1 = int(a * SR), min(M.CLIP, int(b * SR))
        t = np.arange(i1 - i0) / SR
        vib = rng.uniform(0.15, 0.4) * np.sin(2 * np.pi * rng.uniform(4.5, 6.5) * t) * np.clip(t / 0.25, 0, 1)
        scoop = -rng.uniform(0, 0.8) * np.exp(-t / 0.04) if not hum or k == 0 else 0
        f0[i0:i1] = p + drift + vib + scoop + rng.normal(0, 0.05, len(t)).cumsum() * 0.002
        amp[i0:i1] = np.minimum(1, np.minimum(t / 0.03, (len(t) / SR - t) / 0.05)).clip(0, 1) * rng.uniform(0.6, 1.0)
        if hum and k > 0:
            # A short glide from the note before.
            g = min(int(0.03 * SR), i1 - i0)
            prev = ln[k - 1][2] + drift
            f0[i0:i0 + g] = prev + (f0[i0:i0 + g] - prev) * np.linspace(0, 1, g)
            amp[i0:i0 + g] = np.maximum(amp[i0:i0 + g], 0.7)
    voiced = amp > 0
    phase = np.cumsum(np.where(voiced, 440 * 2 ** ((f0 - 69) / 12), 0) / SR)
    src = (phase % 1.0) * 2 - 1
    src = src - np.concatenate([[0], src[:-1]]) * 0.9
    src += rng.normal(0, 0.02, M.CLIP)
    src *= amp
    # Vowels: one a note (hummed: "mm" or "oo" for the whole line).
    hv = HUM[int(rng.integers(0, len(HUM)))]
    for a, b, p in ln:
        i0, i1 = int(a * SR), min(M.CLIP, int(b * SR) + int(0.02 * SR))
        v = hv if hum else VOWELS[int(rng.integers(0, len(VOWELS)))]
        seg = np.zeros(i1 - i0)
        for i in range(3):
            seg += resonate(src[i0:i1], v[i] * shift, 80 + 40 * i) * (1.0, 0.5 if not hum else 0.2, 0.25 if not hum else 0.05)[i]
        out[i0:i1] += seg
        # A consonant before some sung notes.
        if not hum and rng.random() < 0.5 and i0 > int(0.1 * SR):
            cl = int(rng.uniform(0.02, 0.08) * SR)
            sos = butter(2, [rng.uniform(2500, 5000), min(SR / 2 - 100, rng.uniform(7000, 12000))], 'bandpass', fs=SR, output='sos')
            out[i0 - cl:i0] += sosfilt(sos, rng.normal(0, 1, cl)) * np.hanning(cl) * rng.uniform(0.05, 0.2)
    return out, ln


def whistle_line(rng, bpm):
    ln = line(rng, bpm, 72, 91, M.CLIP_S)
    out = np.zeros(M.CLIP)
    for a, b, p in ln:
        i0, i1 = int(a * SR), min(M.CLIP, int(b * SR))
        t = np.arange(i1 - i0) / SR
        m = p + 0.2 * np.sin(2 * np.pi * rng.uniform(5, 7) * t) * np.clip(t / 0.2, 0, 1) - 0.4 * np.exp(-t / 0.02)
        ph = np.cumsum(440 * 2 ** ((m - 69) / 12) / SR)
        env = np.minimum(1, np.minimum(t / 0.02, (len(t) / SR - t) / 0.03)).clip(0, 1)
        out[i0:i1] += np.sin(2 * np.pi * ph) * env * 0.3
    # Breath: a little noise throughout.
    sos = butter(2, [1500, 8000], 'bandpass', fs=SR, output='sos')
    out += sosfilt(sos, rng.normal(0, 1, M.CLIP)) * 0.01
    return out, ln


def chord_clip(rng, group, bpm):
    names = list(group)
    name = names[int(rng.integers(0, len(names)))]
    notes = group[name]
    root = int(rng.integers(0, 12))
    minor = rng.random() < 0.6
    scale = MINOR if minor else MAJOR
    beat = 60.0 / bpm
    bars = int((M.CLIP_S - 0.5) / (4 * beat))
    lead = 0.25
    style = rng.choice(['held', 'comp', 'arp'])
    buf = np.zeros((M.CLIP, 2), np.float32)
    beats = []
    degrees = [[0, 5, 2, 6], [0, 3, 4, 3], [5, 3, 0, 4], [0, 6, 5, 6], [0, 4, 5, 3], [1, 4, 0, 0]][int(rng.integers(0, 6))]
    sevenths = rng.random() < 0.35
    k = 0
    for b in range(bars):
        halves = 2 if rng.random() < 0.25 else 1
        for h in range(halves):
            deg = degrees[k % 4]
            k += 1
            r = (root + scale[deg % 7]) % 12
            third = (scale[(deg + 2) % 7] - scale[deg % 7]) % 12
            fifth = (scale[(deg + 4) % 7] - scale[deg % 7]) % 12
            kind = 'maj' if third == 4 else ('dim' if fifth == 6 else 'min')
            if sevenths and kind != 'dim':
                sev = (scale[(deg + 6) % 7] - scale[deg % 7]) % 12
                kind = {('maj', 11): 'maj7', ('maj', 10): '7', ('min', 10): 'min7'}.get((kind, sev), kind)
            if kind == 'maj' and rng.random() < 0.08:
                kind = 'sus4'
            tones = [r + x for x in KINDS[kind]]
            # A voicing from C3 up, turned (an inversion) at random.
            base = 48 + (tones[0] % 12)
            voiced = sorted(base + ((t - tones[0]) % 12) for t in tones)
            for _ in range(int(rng.integers(0, len(voiced)))):
                voiced = voiced[1:] + [voiced[0] + 12]
            if rng.random() < 0.6:
                voiced = [36 + r] + voiced
            nb = 4 // halves
            a = lead + (b * 4 + h * nb) * beat
            for j in range(nb):
                beats.append({'t': a + j * beat, 'root': r, 'kind': kind})
            dur = nb * beat
            if style == 'held':
                events = [(0.0, dur * 0.97, p) for p in voiced]
            elif style == 'comp':
                events = []
                for j in range(nb * 2):
                    if j == 0 or rng.random() < 0.55:
                        events += [(j * beat / 2, beat / 2 * 0.9, p) for p in voiced]
            else:
                order = voiced + voiced[-2:0:-1]
                events = [(j * beat / 2, beat * 0.9, order[j % len(order)]) for j in range(nb * 2)]
                events.append((0.0, dur * 0.97, voiced[0]))
            for off, d, p in events:
                m = M.nearest(notes, p)
                M.place(buf, M.play(m, p, d, rng.uniform(70, 105), rng), (a + off) * SR)
    return buf.mean(1), {'beats': beats, 'style': str(style), 'sound': name, 'bars': bars, 'lead': lead}


def drum_clip(rng):
    pools = M.S['pools']['test']
    song = M.Song(rng, 'test')
    song.swing = 0.0
    song.shift = song.beat
    hits = []
    real = M.drum_pattern

    def pattern(s, r):
        bars = real(s, r)
        bars = [[h for h in bar if h[0] != 'crash' and float(h[1]).is_integer()] for bar in bars]
        for b, bar in enumerate(bars):
            for role, step, _v in bar:
                rr = G.ROLE_OF[role]
                t = song.t(b, step) / SR
                if rr and t < M.CLIP_S - 0.3:
                    hits.append({'t': t, 'role': rr, 'step': b * 16 + int(step) + 4})
        return bars

    M.drum_pattern = pattern
    try:
        buf = M.render_drums(song, rng, pools)
    finally:
        M.drum_pattern = real
    return buf.mean(1), {'hits': hits, 'style': str(song.style), 'bpm': float(song.bpm), 'lead': float(song.shift)}


def main():
    cache, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
    seed = int(sys.argv[4]) if len(sys.argv) > 4 else 50_000_000
    splits = ('train',) if len(sys.argv) > 5 and sys.argv[5] == 'train' else ('test',)
    os.makedirs(out, exist_ok=True)
    M.setup(cache)
    groups = {'lead': sounds(LEAD, splits), 'solo': sounds(SOLO, splits), 'chords': sounds(CHORDS, splits)}
    for kind in ['lead', 'solo', 'sung', 'hum', 'whistle', 'chords', 'drums']:
        for i in range(n):
            rng = np.random.default_rng([seed, i, ['lead', 'solo', 'sung', 'hum', 'whistle', 'chords', 'drums'].index(kind)])
            bpm = float(rng.uniform(85, 140))
            info = {'kind': kind, 'bpm': bpm}
            if kind in ('lead', 'solo'):
                x, ln, info['sound'] = sampled_line(rng, groups[kind], bpm)
                info['notes'] = [{'start': a, 'end': b, 'pitch': int(p)} for a, b, p in ln]
            elif kind in ('sung', 'hum'):
                x, ln = voice_line(rng, bpm, hum=kind == 'hum')
                info['notes'] = [{'start': a, 'end': b, 'pitch': int(p)} for a, b, p in ln]
            elif kind == 'whistle':
                x, ln = whistle_line(rng, bpm)
                info['notes'] = [{'start': a, 'end': b, 'pitch': int(p)} for a, b, p in ln]
            elif kind == 'chords':
                x, more = chord_clip(rng, groups['chords'], bpm)
                info.update(more)
            else:
                x, more = drum_clip(rng)
                info.update(more)
            x = np.asarray(x, np.float64)
            x = x / (np.max(np.abs(x)) + 1e-9) * rng.uniform(0.3, 0.9)
            wavfile.write(os.path.join(out, f'{kind}-{i}.wav'), SR, (x * 32767).astype(np.int16))
            json.dump(info, open(os.path.join(out, f'{kind}-{i}.json'), 'w'))
    print('written', 7 * n)


if __name__ == '__main__':
    main()
