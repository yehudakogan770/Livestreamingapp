# Songs for training the drum-step and bass-step models (brain/sounds/
# drumSteps.ts, bassSteps.ts): like the groove test songs
# (stems/make_groove_songs.py), one repeating drum bar and bass bar with the
# steps written down, but played with the sounds kept for training (or, with
# `test`, the held-out ones), a random 1-3 other parts, and about a third of
# them made loud like a mastered song.
#
#   CLIP_S=20 python3 producer/tools/brain/drums/make_step_songs.py <cache-dir> <out-dir> <from> <to> [train|test] [seed]
#
# Writes <i>.f32 (stereo, 44.1 kHz, interleaved) and <i>.json (tempo, style,
# drum steps, bass steps). <cache-dir> is stems/decode_samples.py's.

import json
import os
import sys

os.environ.setdefault('CLIP_S', '20')
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '../stems'))

import numpy as np

import make_groove_songs as G
import make_mixes as M


def song_of(seed, split):
    rng = np.random.default_rng(seed)
    pools = M.S['pools'][split]
    song = M.Song(rng, split)
    song.shift = 0.0
    song.swing = 0.0
    one = None
    while not one or len(one) < 3:
        one = [h for h in M.drum_pattern(song, rng)[0] if h[0] != 'crash' and float(h[1]).is_integer()]
    real = M.drum_pattern
    M.drum_pattern = lambda s, r: [one] * s.bars
    try:
        drums = M.render_drums(song, rng, pools)
    finally:
        M.drum_pattern = real
    # The bass: record where each note starts.
    starts = []
    real_place = M.place

    def spy(buf, x, at, pan=0.0):
        step = (at / M.SR - song.shift) / song.step
        if at < M.CLIP:
            starts.append(int(round(step)) % 16)
        real_place(buf, x, at, pan)

    M.place = spy
    try:
        bass = M.render_bass(song, rng, pools)
    finally:
        M.place = real_place
    other = sum(M.render_other_part(song, rng, pools) for _ in range(int(rng.integers(1, 4))))
    stems = {'drums': drums, 'bass': bass, 'other': other}
    for k in stems:
        rms = np.sqrt((stems[k] ** 2).mean()) + 1e-9
        stems[k] = stems[k] / rms * 0.1 * 10 ** (rng.uniform(-6, 3) / 20)
    if rng.random() < 0.35:
        stems = M.produce(stems, song, np.random.default_rng(seed + 7_777_777))
    mix = sum(stems.values())
    mix = mix / (np.max(np.abs(mix)) + 1e-9) * rng.uniform(0.5, 0.95)
    truth = {r: [0] * 16 for r in ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc']}
    for role, step, _v in one:
        rr = G.ROLE_OF[role]
        if rr:
            truth[rr][int(step)] = 1
    # A bass note starts on a step in at least half the bars.
    bars = M.CLIP / M.SR / song.bar
    bass_steps = [1 if starts.count(s) >= bars / 2 else 0 for s in range(16)]
    return mix.astype(np.float32), {'bpm': song.bpm, 'style': song.style, 'drums': truth, 'bass': bass_steps}


def main():
    cache, out, a, b = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    split = sys.argv[5] if len(sys.argv) > 5 else 'train'
    base = int(sys.argv[6]) if len(sys.argv) > 6 else 30_000_000
    os.makedirs(out, exist_ok=True)
    M.setup(cache)
    for i in range(a, b):
        mix, t = song_of(base + i, split)
        mix.tofile(os.path.join(out, f'{i}.f32'))
        json.dump(t, open(os.path.join(out, f'{i}.json'), 'w'))
    print('wrote', a, 'to', b)


if __name__ == '__main__':
    main()
