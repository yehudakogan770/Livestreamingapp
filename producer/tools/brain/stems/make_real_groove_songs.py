# Harder test songs for "Make a beat from a song", more like real ones: 45 s
# with a verse, a breakdown (the drums and bass drop out) and a drop; a fill
# at the end of every 4 or 8 bars; swung 16ths on some (55-66%); tempos from
# 70 to 175, with half-time trap and dubstep and drum & bass; the song
# starting anywhere in a bar; and some mastered loud. The groove of the drop,
# the bass steps, the tempo, the swing and where the bars start are written
# down, so the reading can be scored (groove-eval.ts).
#
#   python3 producer/tools/brain/stems/make_real_groove_songs.py <cache-dir> <out-dir> <count> [test|train] [seed]
#
# SWING=1 makes every song swung (with off-beat 16ths to hear it on).
#
# Writes <i>.f32 (stereo, 44.1 kHz, interleaved) and truth.json.

import json
import os
import sys

os.environ.setdefault('CLIP_S', '45')

import numpy as np

import make_groove_songs as G
import make_mixes as M

# The tempos kept to (TEMPOS=60,180 for the meter's training songs: wider than the tests).
LIMITS = [float(x) for x in os.environ.get('TEMPOS', '70,175').split(',')]
SWUNG = ('four', 'garage', 'hiphop', 'pop', 'ballad', 'dembow', 'techno')


def fill_of(one, rng):
    """The bar's first half as it is, then a snare or tom fill."""
    h = [x for x in one if x[1] < 8]
    role = 'tom' if rng.random() < 0.5 else 'snare'
    for s in range(8, 16):
        if rng.random() < 0.7:
            h.append((role, s, int(rng.integers(80, 120))))
    return h


def song_of(seed, split):
    rng = np.random.default_rng(seed)
    pools = M.S['pools'][split]
    song = M.Song(rng, split)
    force = bool(os.environ.get('SWING'))
    if force and song.style not in SWUNG:
        song.style = str(rng.choice(SWUNG))
        song.bpm = float(rng.uniform(*M.STYLES[song.style]))
    song.bpm = float(np.clip(song.bpm, *LIMITS))
    song.beat = 60.0 / song.bpm
    song.step = song.beat / 4
    song.bar = song.beat * 4
    song.bars = int(np.ceil(M.CLIP_S / song.bar)) + 2
    # Swing: where the off-beat 16th of each pair lands (0.5 straight).
    ratio = float(rng.uniform(0.55, 0.66)) if song.style in SWUNG and (force or rng.random() < 0.5) else 0.5
    song.swing = 2 * ratio - 1
    # The song starts anywhere in its first bar.
    song.shift = -float(rng.uniform(0, song.bar))
    one = None
    while not one or len(one) < 3:
        one = [h for h in M.drum_pattern(song, rng)[0] if h[0] not in ('crash', 'tom') and float(h[1]).is_integer()]
    if force and not any(h[1] % 2 == 1 for h in one):
        # Swung songs (SWING=1) always have off-beat 16ths to hear it on.
        one += [('hat', s, 55) for s in range(1, 16, 2)]
    n = song.bars
    phrase = 4 if rng.random() < 0.5 else 8
    verse = max(2, 4 * int(0.35 * n / 4))
    brk = 4 if n > 18 else 2
    kind = ['verse'] * verse + ['break'] * brk + ['drop'] * (n - verse - brk)
    bars = []
    for b in range(n):
        if kind[b] == 'break':
            # Hats only, or nothing; a snare build in the last bar.
            h = [x for x in one if x[0] in ('hat', 'ohat')] if rng.random() < 0.4 else []
            if b + 1 < n and kind[b + 1] == 'drop':
                h = [('snare', s, 70 + 3 * s) for s in range(0, 16, 2 if rng.random() < 0.5 else 1)]
        elif (b + 1) % phrase == 0 and rng.random() < 0.8:
            h = fill_of(one, rng)
        else:
            h = list(one)
            if (b % phrase == 0) and kind[b] == 'drop' and rng.random() < 0.6:
                h.append(('crash', 0, 110))
        bars.append(h)
    real = M.drum_pattern
    M.drum_pattern = lambda s, r: bars
    try:
        drums = M.render_drums(song, rng, pools)
    finally:
        M.drum_pattern = real
    # The bass (where each note starts, outside the breakdown).
    starts = []
    real_place = M.place

    def spy(buf, x, at, pan=0.0):
        pos = (at / M.SR - song.shift) / song.step
        bar = int(np.floor((pos + 0.5) / 16))
        if 0 <= at < M.CLIP and 0 <= bar < n and kind[bar] != 'break':
            starts.append(int(round(pos)) % 16)
        real_place(buf, x, at, pan)

    M.place = spy
    try:
        bass = M.render_bass(song, rng, pools)
    finally:
        M.place = real_place
    # Each section's level: the breakdown has no bass, the drop is the loudest.
    t = (np.arange(M.CLIP) / M.SR - song.shift) / song.bar
    bi = np.clip(np.floor(t).astype(int), 0, n - 1)
    is_brk = np.array([k == 'break' for k in kind])[bi]
    is_drop = np.array([k == 'drop' for k in kind])[bi]
    fade = lambda m: np.convolve(m.astype(np.float32), np.ones(256) / 256, mode='same')
    bass = bass * fade(~is_brk)[:, None]
    other = sum(M.render_other_part(song, rng, pools) for _ in range(2))
    lift = M.render_other_part(song, rng, pools)
    other = other * fade(np.where(is_drop, 1.0, np.where(is_brk, 0.8, 0.55)))[:, None] + lift * fade(is_drop)[:, None]
    stems = {'drums': drums, 'bass': bass, 'other': other}
    for k in stems:
        rms = np.sqrt((stems[k] ** 2).mean()) + 1e-9
        stems[k] = stems[k] / rms * 0.1 * 10 ** (rng.uniform(-4, 2) / 20)
    loud = rng.random() < 0.35
    if loud:
        # Mastered loud (no added 808: it would play where the written kicks don't).
        real808 = M.kick_808
        M.kick_808 = lambda s, r: np.zeros((M.CLIP, 2), np.float32)
        try:
            stems = M.produce(stems, song, np.random.default_rng(seed + 7_777_777))
        finally:
            M.kick_808 = real808
    mix = sum(stems.values())
    mix = mix / (np.max(np.abs(mix)) + 1e-9) * 0.8
    truth = {r: [0] * 16 for r in ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc']}
    for role, step, _v in one:
        rr = G.ROLE_OF[role]
        if rr:
            truth[rr][int(step)] = 1
    # Swing is only heard on the off-beat 16ths: straight when no drum plays one.
    if not any(v[s] for v in truth.values() for s in range(1, 16, 2)):
        ratio = 0.5
    played = sum(1 for k in kind if k != 'break')
    bass_steps = [1 if starts.count(s) >= played / 2 else 0 for s in range(16)]
    return mix.astype(np.float32), {
        'bpm': song.bpm,
        'style': song.style,
        'drums': truth,
        'bass': bass_steps,
        'swing': ratio,
        # The first bar line in the song (seconds).
        'downbeat': song.shift + song.bar,
        'loud': bool(loud),
        'phrase': phrase,
    }


def main():
    cache, out, count = sys.argv[1], sys.argv[2], int(sys.argv[3])
    split = sys.argv[4] if len(sys.argv) > 4 else 'test'
    base = int(sys.argv[5]) if len(sys.argv) > 5 else 50_000_000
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
