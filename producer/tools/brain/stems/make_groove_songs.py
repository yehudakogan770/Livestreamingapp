# Test songs for "Make a beat from a song" with and without stems: 30 s of
# one repeating drum bar and bass bar (test-only sounds), with the steps
# written down, so the reading can be scored.
#
#   python3 producer/tools/brain/stems/make_groove_songs.py <cache-dir> <out-dir> <count>
#
# Writes <i>.f32 (stereo, 44.1 kHz, interleaved) and truth.json.

import json
import os
import sys

os.environ.setdefault('CLIP_S', '30')

import numpy as np

import make_mixes as M

ROLE_OF = {'kick': 'kick', 'snare': 'snare', 'clap': 'clap', 'hat': 'hat', 'ohat': 'openHat', 'ride': 'hat', 'crash': None, 'tom': 'perc', 'perc': 'perc'}


def song_of(seed):
    rng = np.random.default_rng(seed)
    pools = M.S['pools']['test']
    song = M.Song(rng, 'test')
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
    other = sum(M.render_other_part(song, rng, pools) for _ in range(2))
    stems = {'drums': drums, 'bass': bass, 'other': other}
    for k in stems:
        rms = np.sqrt((stems[k] ** 2).mean()) + 1e-9
        stems[k] = stems[k] / rms * 0.1 * 10 ** (rng.uniform(-4, 2) / 20)
    mix = sum(stems.values())
    mix = mix / (np.max(np.abs(mix)) + 1e-9) * 0.8
    truth = {r: [0] * 16 for r in ['kick', 'snare', 'clap', 'hat', 'openHat', 'perc']}
    for role, step, _v in one:
        rr = ROLE_OF[role]
        if rr:
            truth[rr][int(step)] = 1
    # A bass note starts on a step in at least half the bars.
    bars = M.CLIP / M.SR / song.bar
    bass_steps = [1 if starts.count(s) >= bars / 2 else 0 for s in range(16)]
    return mix.astype(np.float32), {'bpm': song.bpm, 'style': song.style, 'drums': truth, 'bass': bass_steps}


def main():
    cache, out, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
    os.makedirs(out, exist_ok=True)
    M.setup(cache)
    truth = []
    for i in range(n):
        mix, t = song_of(20_000_000 + i)
        mix.tofile(os.path.join(out, f'{i}.f32'))
        truth.append(t)
    json.dump(truth, open(os.path.join(out, 'truth.json'), 'w'))
    print('wrote', n)


if __name__ == '__main__':
    main()
