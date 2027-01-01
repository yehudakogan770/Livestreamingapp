# How well piano/keys and guitar could be split out of "everything else" at
# best: the ideal band masks (made from the true parts) on test mixes with
# held-out sounds, each mix with at least one keys part and one guitar part
# among its other parts. A learned model lands well below these (about 3 dB
# for drums, bass and the rest), so this says whether a keys or guitar stem
# is worth training.
#
#   STEM_BANDS=256 python3 producer/tools/brain/stems/ceiling_parts.py <cache-dir> [mixes]

import os
import sys

os.environ.setdefault('CLIP_S', '8')
os.environ['VOICES'] = '2'

import numpy as np  # noqa: E402

import make_mixes as M  # noqa: E402
import stemfeat as F  # noqa: E402

KEYS = ('grand', 'ep-', 'clav', 'piano', 'keys', 'harpsi', 'organ')
last = {}
_pick = M.pick_sound


def pick_sound(group, rng, want=None):
    notes = _pick(group, rng, want)
    last['sound'] = notes[0]['sound']
    return notes


M.pick_sound = pick_sound


def family(sound):
    if 'guitar' in sound:
        return 'guitar'
    return 'keys' if any(k in sound for k in KEYS) else 'other'


def mix_stems(c):
    rng = np.random.default_rng(50_000_000 + c)
    pools = M.S['pools']['test']
    song = M.Song(rng, 'test')
    z = np.zeros((M.CLIP, 2))
    st = {
        'drums': M.render_drums(song, rng, pools),
        'bass': M.render_bass(song, rng, pools),
        'vocals': M.reverb(M.render_vocals(song, rng, pools), rng) if rng.random() < 0.6 else z,
        'keys': z,
        'guitar': z,
        'other': z,
    }
    # Other parts until there is a keys part, a guitar part and zero to two more.
    need = {'keys', 'guitar'}
    extra = int(rng.integers(0, 3))
    for _ in range(40):
        if not need and extra <= 0:
            break
        p = M.render_other_part(song, rng, pools)
        f = family(last['sound'])
        if f in need:
            need.discard(f)
        elif extra > 0 and f == 'other':
            extra -= 1
        else:
            continue
        if rng.random() < 0.6:
            p = M.reverb(p, rng)
        st[f] = st[f] + p * 10 ** (rng.uniform(-8, 0) / 20)
    for k in st:
        rms = np.sqrt((st[k] ** 2).mean()) + 1e-9
        if rms > 1e-6:
            st[k] = st[k] / rms * 0.1 * 10 ** (rng.uniform(-9, 3) / 20)
    return st


def main():
    M.setup(sys.argv[1])
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 40
    res = {'keys': [], 'guitar': []}
    for c in range(n):
        st = mix_stems(c)
        mix = sum(st.values())
        XL, XR = F.stft(mix[:, 0]), F.stft(mix[:, 1])
        pw = np.stack([F.band_power(np.abs(F.stft(v[:, 0])) ** 2 + np.abs(F.stft(v[:, 1])) ** 2) for v in st.values()], 1)
        bm = pw / (pw.sum(1, keepdims=True) + 1e-12)
        for i, k in enumerate(st):
            if k not in res or (st[k] ** 2).mean() < 1e-7:
                continue
            m = F.band_to_bins(bm[:, i])
            est = np.stack([F.istft(XL * m, M.CLIP), F.istft(XR * m, M.CLIP)], 1)
            res[k].append(10 * np.log10((st[k] ** 2).sum() / ((st[k] - est) ** 2).sum()))
        print(c, {k: round(float(v[-1]), 2) for k, v in res.items() if v}, flush=True)
    print('median SDR of the ideal band masks', {k: round(float(np.median(v)), 2) for k, v in res.items()})


if __name__ == '__main__':
    main()
