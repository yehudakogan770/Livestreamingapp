# Writes test mixes and the Python tools' stems for them (with the shipped
# model file), for parity.ts to check the app's TypeScript against.
#
#   python3 producer/tools/brain/stems/parity_stems.py <data-dir> <out-dir> [count]

import os
import sys

import numpy as np

import stemfeat as F
import eval_stems as E

if __name__ == '__main__':
    d, out = sys.argv[1], sys.argv[2]
    count = int(sys.argv[3]) if len(sys.argv) > 3 else 3
    os.makedirs(out, exist_ok=True)
    P, norm, meta = E.load_bin(os.environ.get('BIN') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../src/brain/weights/stems.bin'))
    F.OFFSETS[:] = meta['offsets']
    F.set_bands(meta['bands'])
    F.PAD = max(abs(o) for o in F.OFFSETS)
    z = np.load(os.path.join(d, 'test.npz'))
    for c in range(count):
        mix = z['mix'][c].astype(np.float32)
        mix.tofile(os.path.join(out, f'mix{c}.f32'))
        L, R = mix[:, 0].astype(np.float64), mix[:, 1].astype(np.float64)
        est = E.apply_masks(L, R, lambda a, b: E.model_masks(P, norm, L, R, meta['alpha']))
        for k in F.STEMS:
            est[k].astype(np.float32).tofile(os.path.join(out, f'mix{c}-{k}.f32'))
    print('wrote', count, 'mixes to', out)
