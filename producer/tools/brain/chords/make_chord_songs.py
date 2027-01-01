# Test songs with known keys and chords for "Make a beat from a song": 45 s
# like make_real_groove_songs.py (a verse, a breakdown without drums and
# bass, and a drop; fills; swing on some; starting anywhere in a bar; a
# third mastered loud), with EDM-typical progressions in major and minor
# keys, sevenths and sus chords, chords that last two bars, change on the
# bar's third beat or are pushed an 8th early, and the parts playing them in
# different voicings (pads, stabs, plucked arpeggios, piano, a lead melody, a
# sung line). The key and the chord on every beat are written down, so the
# reading can be scored (chord-eval.ts).
#
#   python3 producer/tools/brain/chords/make_chord_songs.py <cache-dir> <out-dir> <count> [test|train] [seed]
#
# Writes <i>.f32 (stereo, 44.1 kHz, interleaved) and truth.json.

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'stems'))
os.environ.setdefault('CLIP_S', '45')

import numpy as np

import make_groove_songs as G
import make_mixes as M

TONES = {'maj': [0, 4, 7], 'min': [0, 3, 7], '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'min7': [0, 3, 7, 10], 'dim': [0, 3, 6], 'sus4': [0, 5, 7], 'm7b5': [0, 3, 6, 10]}
# MORE=1 (the training songs): also diminished and half-diminished chords
# (ii° and iiø in minor, vii° in major, a diminished chord passing a half
# step below the next chord) and leads with more notes outside the chord
# (passing notes held across the beat). Off, the songs are the same as
# before (the test songs).
MORE = os.environ.get('MORE') == '1'
MINOR_DIM_PROGS = [[0, 1, 4, 0], [5, 1, 4, 0], [3, 1, 4, 4], [0, 5, 1, 4]]
MAJOR_DIM_PROGS = [[0, 3, 6, 0], [5, 3, 6, 0], [0, 1, 6, 0], [3, 4, 6, 5]]
# Scale degrees (0-based) of EDM-typical progressions.
MINOR_PROGS = [[0, 5, 2, 6], [0, 6, 5, 6], [0, 3, 5, 4], [5, 6, 0, 0], [0, 5, 3, 4], [0, 2, 6, 5], [5, 3, 0, 6], [0, 3, 6, 2], [0, 0, 5, 6], [3, 5, 6, 0]]
MAJOR_PROGS = [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 3], [0, 4, 3, 3], [3, 4, 0, 0], [0, 3, 0, 4], [0, 1, 3, 4], [0, 2, 3, 4]]
SWUNG = ('four', 'garage', 'hiphop', 'pop', 'ballad', 'dembow', 'techno')


def triad(scale, d):
    """The diatonic triad's quality on degree `d` of `scale`."""
    third = (scale[(d + 2) % 7] - scale[d]) % 12
    fifth = (scale[(d + 4) % 7] - scale[d]) % 12
    if fifth == 6:
        return 'dim'
    return 'maj' if third == 4 else 'min'


def seventh(scale, d):
    q = triad(scale, d)
    sev = (scale[(d + 6) % 7] - scale[d]) % 12
    if q == 'dim':
        return 'dim'
    if q == 'maj':
        return 'maj7' if sev == 11 else '7'
    return 'min7'


def harmony(rng, song, n_bars):
    """The chord segments: (start 16th, end 16th, root pitch class, quality), and the 16th the parts play each from (pushes)."""
    minor = song.scale is M.MINOR
    prog = list((MINOR_PROGS if minor else MAJOR_PROGS)[int(rng.integers(0, len(MINOR_PROGS if minor else MAJOR_PROGS)))])
    if MORE and rng.random() < 0.3:
        progs = MINOR_DIM_PROGS if minor else MAJOR_DIM_PROGS
        prog = list(progs[int(rng.integers(0, len(progs)))])
    passing = MORE and rng.random() < 0.2
    rhythm = rng.choice(['bar', 'bar', 'two', 'half', 'push', 'mixed'])
    sevenths = rng.random() < 0.35
    dominant = minor and rng.random() < 0.5  # v becomes V (or V7), as in harmonic minor
    sus = rng.random() < 0.3
    # Chords of one cycle: (length in beats, degree).
    cycle = []
    if rhythm == 'two':
        cycle = [(8, d) for d in prog]
    elif rhythm == 'half':
        # Two chords a bar: the progression twice as fast, or only the last bar split.
        if rng.random() < 0.5:
            cycle = [(2, d) for d in prog] * 2
        else:
            cycle = [(4, d) for d in prog[:3]] + [(2, prog[3]), (2, prog[(3 + 1) % 4] if prog[0] != prog[3] else (prog[3] + 1) % 7)]
    elif rhythm == 'mixed':
        cycle = [(4, prog[0]), (4, prog[1]), (4, prog[2]), (3, prog[3]), (1, prog[0] if prog[3] != prog[0] else 4)]
    else:
        cycle = [(4, d) for d in prog]
    push = rhythm == 'push' or (rhythm == 'bar' and rng.random() < 0.25)
    segs = []
    beat = 0
    total = n_bars * 4
    k = 0
    while beat < total:
        length, d = cycle[k % len(cycle)]
        k += 1
        root = (song.root + song.scale[d % 7]) % 12
        q = seventh(song.scale, d) if sevenths and rng.random() < 0.8 else triad(song.scale, d)
        if MORE and q == 'dim' and (sevenths or rng.random() < 0.3):
            q = 'm7b5'
        if dominant and d == 4:
            q = '7' if rng.random() < 0.5 else 'maj'
        if sus and length >= 4 and q in ('maj', '7') and rng.random() < 0.6:
            # A sus4 that resolves on the bar's third beat.
            segs.append([beat * 4, (beat + 2) * 4, root, 'sus4'])
            segs.append([(beat + 2) * 4, (beat + length) * 4, root, q])
        elif sus and length >= 4 and rng.random() < 0.12:
            segs.append([beat * 4, (beat + length) * 4, root, 'sus4'])
        elif passing and length >= 4:
            # The chord's last two beats: a diminished chord a half step below the next one.
            nl, nd = cycle[k % len(cycle)]
            nxt = (song.root + song.scale[nd % 7]) % 12
            segs.append([beat * 4, (beat + length - 2) * 4, root, q])
            segs.append([(beat + length - 2) * 4, (beat + length) * 4, (nxt + 11) % 12, 'dim'])
        else:
            segs.append([beat * 4, (beat + length) * 4, root, q])
        beat += length
    # Merge repeats (the same chord twice in a row is one chord).
    out = []
    for s in segs:
        if out and out[-1][2] == s[2] and out[-1][3] == s[3]:
            out[-1][1] = s[1]
        else:
            out.append(s)
    # Where each chord is played from: pushed chords come an 8th early on bar lines.
    plays = [s[0] - 2 if push and s[0] % 16 == 0 and s[0] > 0 else s[0] for s in out]
    return out, plays, {'rhythm': str(rhythm), 'sevenths': sevenths, 'sus': sus, 'push': push}


def voicing(rng, root, q, low, inv):
    tones = TONES[q]
    notes = [low + ((root - low) % 12) + t for t in tones]
    for _ in range(inv % len(notes)):
        notes = notes[1:] + [notes[0] + 12]
    return notes


def chord_at(segs, plays, step):
    """The chord the parts play at 16th `step` (pushes included)."""
    cur = segs[0]
    for s, p in zip(segs, plays):
        if p <= step:
            cur = s
    return cur


def render_parts(song, rng, pools, segs, plays, n_steps, kinds):
    buf = np.zeros((M.CLIP, 2), np.float32)
    group = pools['mel']['other']
    want = {
        'pad': ['pad', 'strings', 'organ', 'choir', 'supersaw'],
        'stabs': ['stab', 'piano', 'brass', 'pluck', 'supersaw', 'organ', 'synth-keys'],
        'comp': ['grand', 'ep-', 'guitar', 'organ', 'clav', 'house-piano', 'harpsichord'],
        'arp': ['pluck', 'bell', 'marimba', 'harp', 'celesta', 'kalimba', 'vibraphone', 'glock'],
        'lead': ['lead', 'sax', 'trumpet', 'flute', 'violin', 'guitar', 'saw', 'square', 'whistle'],
    }
    for kind in kinds:
        part = np.zeros((M.CLIP, 2), np.float32)
        notes = M.pick_sound(group, rng, want[kind])
        pan = rng.uniform(-0.6, 0.6)
        low = int(rng.choice([48, 52, 55, 57, 60]))
        inv = int(rng.integers(0, 3))
        double = rng.random() < 0.3
        events = []
        if kind == 'pad':
            for i, (s, p) in enumerate(zip(segs, plays)):
                ch = voicing(rng, s[2], s[3], low, inv)
                if double:
                    ch = [ch[0] - 12] + ch
                end = max(p + 1, plays[i + 1] if i + 1 < len(segs) else s[1])
                events += [(p, end - p, n) for n in ch]
        elif kind in ('stabs', 'comp'):
            if kind == 'stabs':
                steps = [[2, 6, 10, 14], [0, 3, 6, 10, 12], [0, 3, 6, 8, 11, 14], [0, 4, 8, 12]][int(rng.integers(0, 4))]
                length = float(rng.choice([1, 1.5, 2]))
            else:
                steps = [0, 4, 8, 12] if rng.random() < 0.6 else [0, 6, 8, 14]
                length = 3.0
            starts = set()
            for b in range(n_steps // 16 + 1):
                starts.update(b * 16 + s for s in steps)
            starts.update(plays)  # each chord is struck when it comes in
            for st in sorted(starts):
                if st >= n_steps:
                    continue
                c = chord_at(segs, plays, st)
                events += [(st, length, n) for n in voicing(rng, c[2], c[3], low, inv)]
        elif kind == 'arp':
            rate = 1 if rng.random() < 0.5 else 2
            up = rng.random() < 0.6
            for st in range(0, n_steps, rate):
                c = chord_at(segs, plays, st)
                seq = voicing(rng, c[2], c[3], low + 12, 0)
                seq = seq + [seq[0] + 12]
                if not up:
                    seq = seq[::-1]
                events.append((st, rate * 0.9, seq[(st // rate) % len(seq)]))
        else:
            # A lead melody: chord tones on the beats, scale steps between.
            st = 0
            pitch = 72 + song.root % 12
            outside = MORE and rng.random() < 0.6
            while st < n_steps:
                length = int(rng.choice([1, 2, 2, 3, 4, 6]))
                if rng.random() < 0.8:
                    c = chord_at(segs, plays, st)
                    if outside and rng.random() < 0.35:
                        # A note outside the chord, often held over the beat (a suspension or passing note).
                        tones = {(c[2] + t) % 12 for t in TONES[c[3]]}
                        cands = [72 + ((song.root + x) % 12) for x in song.scale if (song.root + x) % 12 not in tones]
                        length = int(rng.choice([2, 3, 4, 6]))
                    elif st % 4 == 0 or rng.random() < 0.4:
                        cands = [72 + ((c[2] + t) % 12) for t in TONES[c[3]]]
                    else:
                        cands = [72 + ((song.root + x) % 12) for x in song.scale]
                    cands = [x + o for x in cands for o in (-12, 0)]
                    pitch = min(cands, key=lambda x: abs(x - pitch) + rng.uniform(0, 4))
                    events.append((st, length * 0.95, pitch))
                st += length
        for st, length, n in events:
            m = M.nearest(notes, n)
            x = M.play(m, n, length * song.step, rng.uniform(70, 115), rng)
            M.place(part, x, song.t(0, st), float(np.clip(pan + rng.uniform(-0.2, 0.2), -1, 1)))
        if rng.random() < 0.5:
            part = M.reverb(part, rng)
        rms = np.sqrt((part ** 2).mean()) + 1e-9
        buf += part / rms * 10 ** (rng.uniform(-6, 0) / 20)
    return buf


def render_bass(song, rng, pools, segs, plays, n_steps, push_bass):
    buf = np.zeros((M.CLIP, 2), np.float32)
    group = pools['mel']['bass']
    edm = song.style in ('four', 'techno', 'trance', 'trap', 'dubstep', 'dnb', 'garage')
    notes = M.pick_sound(group, rng, ['edm', 'synth', 'reese', '808', 'lead-bass'] if edm else ['finger', 'pick', 'upright', 'acoustic', 'fretless'])
    base = int(rng.choice([24, 28, 31, 36])) if 'edm-808' in notes[0]['sound'] else int(rng.choice([28, 33, 36, 40]))
    kind = rng.choice(['roots', 'offbeat', 'eighths', 'long', 'synco'])
    if song.style in ('trap', 'dubstep') and rng.random() < 0.6:
        kind = 'long'
    if song.style in ('four', 'garage') and rng.random() < 0.5:
        kind = 'offbeat'
    pat = {
        'roots': [(s, 4) for s in (0, 4, 8, 12)],
        'offbeat': [(s, 2) for s in (2, 6, 10, 14)],
        'eighths': [(s, 1.6) for s in range(0, 16, 2)],
        'long': [(0, 8), (8, 8)],
        'synco': [(s, 2.5) for s in (0, 3, 6, 10, 13)],
    }[kind]
    starts = set()
    for b in range(n_steps // 16 + 1):
        starts.update((b * 16 + s, l) for s, l in pat)
    bp = plays if push_bass else [s[0] for s in segs]
    starts.update((p, 2.0) for p in bp)  # a new note when the chord changes
    for st, length in sorted(starts):
        if st >= n_steps:
            continue
        c = chord_at(segs, bp, st)
        n = base + (c[2] - base) % 12
        oct_ = 12 if kind == 'eighths' and (st // 2) % 4 == 3 and rng.random() < 0.3 else 0
        x = M.play(M.nearest(notes, n + oct_), n + oct_, length * song.step * rng.uniform(0.7, 1.0), rng.uniform(85, 125), rng)
        M.place(buf, x, song.t(0, st), rng.uniform(-0.05, 0.05))
    if rng.random() < 0.35:
        g = rng.uniform(1.5, 6)
        buf = np.tanh(buf * g) / np.tanh(g) * np.max(np.abs(buf) + 1e-9)
    return buf


def song_of(seed, split):
    rng = np.random.default_rng(seed)
    pools = M.S['pools'][split]
    song = M.Song(rng, split)
    song.scale = M.MINOR if rng.random() < 0.6 else M.MAJOR
    song.bpm = float(np.clip(song.bpm, 70, 175))
    song.beat = 60.0 / song.bpm
    song.step = song.beat / 4
    song.bar = song.beat * 4
    song.bars = int(np.ceil(M.CLIP_S / song.bar)) + 2
    ratio = float(rng.uniform(0.55, 0.66)) if song.style in SWUNG and rng.random() < 0.3 else 0.5
    song.swing = 2 * ratio - 1
    song.shift = -float(rng.uniform(0, song.bar))
    n = song.bars
    n_steps = n * 16
    one = None
    while not one or len(one) < 3:
        one = [h for h in M.drum_pattern(song, rng)[0] if h[0] not in ('crash', 'tom') and float(h[1]).is_integer()]
    phrase = 4 if rng.random() < 0.5 else 8
    verse = max(2, 4 * int(0.35 * n / 4))
    brk = 4 if n > 18 else 2
    kind = ['verse'] * verse + ['break'] * brk + ['drop'] * (n - verse - brk)
    bars = []
    for b in range(n):
        if kind[b] == 'break':
            h = [x for x in one if x[0] in ('hat', 'ohat')] if rng.random() < 0.4 else []
            if b + 1 < n and kind[b + 1] == 'drop':
                h = [('snare', s, 70 + 3 * s) for s in range(0, 16, 2)]
        elif (b + 1) % phrase == 0 and rng.random() < 0.6:
            h = [x for x in one if x[1] < 8] + [('snare', s, 100) for s in range(8, 16, 2)]
        else:
            h = list(one)
        bars.append(h)
    real = M.drum_pattern
    M.drum_pattern = lambda s, r: bars
    try:
        drums = M.render_drums(song, rng, pools)
    finally:
        M.drum_pattern = real
    segs, plays, how = harmony(rng, song, n)
    bass = render_bass(song, rng, pools, segs, plays, n_steps, how['push'] and rng.random() < 0.6)
    t = (np.arange(M.CLIP) / M.SR - song.shift) / song.bar
    bi = np.clip(np.floor(t).astype(int), 0, n - 1)
    is_brk = np.array([k == 'break' for k in kind])[bi]
    is_drop = np.array([k == 'drop' for k in kind])[bi]
    fade = lambda m: np.convolve(m.astype(np.float32), np.ones(256) / 256, mode='same')
    bass = bass * fade(~is_brk)[:, None]
    # The chords: at least one part that plays them, often two; a lead or a sung line on some.
    harm = ['pad', 'stabs', 'comp', 'arp']
    kinds = [str(rng.choice(harm))]
    if rng.random() < 0.6:
        kinds.append(str(rng.choice([k for k in harm if k != kinds[0]])))
    if rng.random() < (0.6 if MORE else 0.45):
        kinds.append('lead')
    other = render_parts(song, rng, pools, segs, plays, n_steps, kinds)
    lift = render_parts(song, rng, pools, segs, plays, n_steps, [str(rng.choice(harm))])
    other = other * fade(np.where(is_drop, 1.0, np.where(is_brk, 0.8, 0.6)))[:, None] + lift * fade(is_drop)[:, None] * 0.7
    vocals = np.zeros((M.CLIP, 2), np.float32)
    if rng.random() < 0.3:
        # A sung line in the key (sung_line counts its notes from E).
        line = M.sung_line(type('S', (), {'root': (song.root - 4) % 12, 'scale': song.scale, 'step': song.step})(), rng, M.CLIP).astype(np.float32)
        vocals = M.reverb(line[:, None].repeat(2, 1), rng)
    stems = {'drums': drums, 'bass': bass, 'other': other, 'vocals': vocals}
    for k in stems:
        rms = np.sqrt((stems[k] ** 2).mean())
        if rms > 1e-6:
            stems[k] = stems[k] / rms * 0.1 * 10 ** (rng.uniform(-4, 2) / 20)
    loud = rng.random() < 0.35
    if loud:
        real808 = M.kick_808
        M.kick_808 = lambda s, r: np.zeros((M.CLIP, 2), np.float32)
        try:
            stems = M.produce(stems, song, np.random.default_rng(seed + 7_777_777))
        finally:
            M.kick_808 = real808
    mix = sum(stems.values())
    mix = mix / (np.max(np.abs(mix)) + 1e-9) * 0.8
    # The chord on each beat from bar 0's first beat (written: pushes count from the bar line).
    beats = []
    for k in range(n * 4):
        c = next((s for s in segs if s[0] <= k * 4 < s[1]), segs[-1])
        beats.append([int(c[2]), c[3]])
    truth_drums = {r: [0] * 16 for r in ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc']}
    for role, step, _v in one:
        rr = G.ROLE_OF[role]
        if rr:
            truth_drums[rr][int(step)] = 1
    return mix.astype(np.float32), {
        'bpm': song.bpm,
        'style': song.style,
        'key': {'root': int(song.root), 'scale': 'minor' if song.scale is M.MINOR else 'major'},
        # Beat k is at beat0 + k * 60 / bpm seconds.
        'beat0': song.shift,
        'beats': beats,
        'downbeat': song.shift + song.bar,
        'swing': ratio,
        'loud': bool(loud),
        'harmony': how,
        'parts': kinds,
        'drums': truth_drums,
    }


def main():
    cache, out, count = sys.argv[1], sys.argv[2], int(sys.argv[3])
    split = sys.argv[4] if len(sys.argv) > 4 else 'test'
    base = int(sys.argv[5]) if len(sys.argv) > 5 else 80_000_000
    os.makedirs(out, exist_ok=True)
    M.setup(cache)
    truth = []
    for i in range(count):
        mix, t = song_of(base + i, split)
        mix.tofile(os.path.join(out, f'{i}.f32'))
        truth.append(t)
    json.dump(truth, open(os.path.join(out, 'truth.json'), 'w'))
    print('wrote', count)


if __name__ == '__main__':
    main()
