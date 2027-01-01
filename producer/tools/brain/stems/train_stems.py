# Trains the stem splitter's mask network on the made-up mixes
# (make_mixes.py) and writes producer/src/brain/weights/stems.bin.
#
#   python3 producer/tools/brain/stems/train_stems.py <data-dir> [epochs]
#
# Plain NumPy: a small network reads 9 frames of band levels around each
# frame and says how much of each band is drums, bass, vocals or other.

import json
import os
import struct
import sys
import time

import numpy as np

import stemfeat as F

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '../../../src/brain/weights/stems.bin'))
H1 = int(os.environ.get('H1', 512))
H2 = int(os.environ.get('H2', 384))
OUTS = len(F.STEMS) * F.BANDS
DROP = float(os.environ.get('DROP', 0.2))


def init(rng, n_in, n_out):
    return (rng.normal(0, np.sqrt(2.0 / n_in), (n_in, n_out))).astype(np.float32), np.zeros(n_out, np.float32)


def forward(P, x):
    h1 = np.maximum(x @ P['w1'] + P['b1'], 0)
    h2 = np.maximum(h1 @ P['w2'] + P['b2'], 0)
    z = (h2 @ P['w3'] + P['b3']).reshape(-1, len(F.STEMS), F.BANDS)
    z = z - z.max(1, keepdims=True)
    e = np.exp(z)
    p = e / e.sum(1, keepdims=True)
    return h1, h2, p


def predict(P, base_padded, norm):
    """Band masks (T, 4, BANDS) for a padded base array."""
    T = base_padded.shape[0] - 2 * F.PAD
    out = np.empty((T, len(F.STEMS), F.BANDS), np.float32)
    for s in range(0, T, 4096):
        idx = np.arange(s, min(T, s + 4096)) + F.PAD
        x = (F.context(base_padded, idx) - norm[0]) / norm[1]
        out[s: s + len(idx)] = forward(P, x.astype(np.float32))[2]
    return out


def widen(path):
    import eval_stems as E
    P0, norm0, meta = E.load_bin(path)
    old, B = meta['offsets'], F.BANDS
    w1 = np.zeros((F.FEATURES, P0['w1'].shape[1]), np.float32)
    mean = np.zeros(F.FEATURES, np.float32)
    std = np.ones(F.FEATURES, np.float32)
    for i, o in enumerate(F.OFFSETS):
        src = old.index(o) if o in old else old.index(0)
        mean[i * B:(i + 1) * B] = norm0[0][src * B:(src + 1) * B]
        std[i * B:(i + 1) * B] = norm0[1][src * B:(src + 1) * B]
        if o in old:
            w1[i * B:(i + 1) * B] = P0['w1'][src * B:(src + 1) * B]
    n_new, n_old = len(F.OFFSETS) * B, len(old) * B
    w1[n_new:] = P0['w1'][n_old:]
    mean[n_new:] = norm0[0][n_old:]
    std[n_new:] = norm0[1][n_old:]
    P = {k: np.asarray(v, np.float32) for k, v in P0.items()}
    P['w1'] = w1
    return P, (mean, std)


def train(data_dir, epochs):
    # Every train*.npz in the folder (made in batches).
    use = os.environ.get('TRAIN_FILES', '').split(',') if os.environ.get('TRAIN_FILES') else None
    zs = [np.load(os.path.join(data_dir, f)) for f in sorted(os.listdir(data_dir)) if f.startswith('train') and f.endswith('.npz') and (not use or f[:-4] in use)]
    base = np.concatenate([z['base'] for z in zs])
    target = np.concatenate([z['target'] for z in zs])
    if target.dtype == np.uint8:
        # make_mixes.py keeps the shares as 8-bit (0-255) since Jan 1.
        target = (target.astype(np.float32) / 255).astype(np.float16)
    weight = np.concatenate([z['weight'] for z in zs])
    frames = np.concatenate([z['frames'] for z in zs])
    del zs
    # How much each band counts: its power to WPOW (the files keep power ** 0.3).
    wpow = float(os.environ.get('WPOW', 0.3))
    if wpow != 0.3:
        weight = (weight.astype(np.float32) ** (wpow / 0.3)).astype(np.float16)
    # Each stem counted against its own loudness in the clip (SPOW 1: as SDR does), so quiet stems count too.
    spow = float(os.environ.get('SPOW', 0))
    stem_w = np.ones((len(target), len(F.STEMS)), np.float32)
    if spow:
        pw = weight.astype(np.float32) ** (1 / wpow) if wpow else np.ones(weight.shape, np.float32)
        for c0, c1 in zip(np.concatenate([[0], np.cumsum(frames)[:-1]]), np.cumsum(frames)):
            e = (target[c0:c1].astype(np.float32) * pw[c0:c1, None, :]).sum((0, 2))
            tot = e.sum() + 1e-9
            stem_w[c0:c1] = np.minimum((tot / (e + 0.02 * tot)) ** spow, 20) / 4
    # Where each frame's row is in the padded base array.
    rows = []
    o = 0
    for n in frames:
        rows.append(np.arange(n) + o + F.PAD)
        o += n + 2 * F.PAD
    rows = np.concatenate(rows)
    n = len(rows)
    rng = np.random.default_rng(1)
    clip_of = np.repeat(np.arange(len(frames)), frames)
    val_clip = rng.random(len(frames)) < 0.05
    tr = np.where(~val_clip[clip_of])[0]
    va = np.where(val_clip[clip_of])[0]
    sample = F.context(base, rows[rng.choice(tr, 50000)]).astype(np.float32)
    norm = (sample.mean(0).astype(np.float32), (sample.std(0) + 1e-3).astype(np.float32))
    P = {}
    P['w1'], P['b1'] = init(rng, F.FEATURES, H1)
    P['w2'], P['b2'] = init(rng, H1, H2)
    P['w3'], P['b3'] = init(rng, H2, OUTS)
    P['w3'] *= 0.1
    if os.environ.get('INIT_BIN'):
        # Go on from a model file (stems.bin), its context widened to these
        # offsets: frames it never read start with no weight, so it begins
        # exactly where the file is.
        P, norm = widen(os.environ['INIT_BIN'])
    elif os.environ.get('INIT'):
        # Go on from a model trained before (with its input scaling).
        z0 = np.load(os.environ['INIT'])
        P = {k: z0[k].astype(np.float32) for k in P}
        norm = (z0['mean'], z0['std'])
    m = {k: np.zeros_like(v) for k, v in P.items()}
    v = {k: np.zeros_like(v) for k, v in P.items()}
    step = 0
    B = 512
    lr0 = float(os.environ.get('LR', 1e-3))

    def batch(ix, augment=False):
        x = F.context(base, rows[ix]).astype(np.float32)
        if augment:
            # The same EQ on every instrument leaves the shares the same: a
            # smooth random tilt and bumps across the bands, on the levels only.
            k = len(ix)
            band = np.arange(F.BANDS) / F.BANDS
            curve = rng.normal(0, 0.8, (k, 1)) * (band - 0.5) + rng.normal(0, 0.5, (k, 1)) * np.sin(np.pi * (band * rng.uniform(1, 4, (k, 1)) + rng.uniform(0, 2, (k, 1))))
            n_lv = F.BANDS * len(F.OFFSETS)
            x[:, :n_lv] += np.tile(curve, len(F.OFFSETS))
            x[:, n_lv + F.BANDS:] += curve
        x = (x - norm[0]) / norm[1]
        return x.astype(np.float32), target[ix].astype(np.float32), weight[ix].astype(np.float32)[:, None, :] * stem_w[ix][:, :, None]

    def val_loss():
        tot = 0.0
        wsum = 0.0
        for s in range(0, len(va), 8192):
            x, y, w = batch(va[s: s + 8192])
            p = forward(P, x)[2]
            tot += float((w * (p - y) ** 2).sum())
            wsum += float(w.sum())
        return tot / wsum

    print('frames', n, 'train', len(tr), 'val', len(va), 'params', sum(x.size for x in P.values()))
    for ep in range(epochs):
        t0 = time.time()
        perm = rng.permutation(tr)
        lr = lr0 * (0.5 ** max(0, ep - epochs // 2)) if epochs > 2 else lr0
        tl = 0.0
        for s in range(0, len(perm) - B + 1, B):
            x, y, w = batch(perm[s: s + B], augment=True)
            h1, h2, p = forward(P, x)
            if DROP:
                # Dropout on the hidden layers (redone here so the masks reach the gradients).
                k1 = (rng.random(h1.shape) > DROP).astype(np.float32) / (1 - DROP)
                h1 = h1 * k1
                h2 = np.maximum(h1 @ P['w2'] + P['b2'], 0)
                k2 = (rng.random(h2.shape) > DROP).astype(np.float32) / (1 - DROP)
                h2 = h2 * k2
                z = (h2 @ P['w3'] + P['b3']).reshape(-1, len(F.STEMS), F.BANDS)
                e = np.exp(z - z.max(1, keepdims=True))
                p = e / e.sum(1, keepdims=True)
            wn = w / (w.sum() + 1e-9)
            g = 2 * wn * (p - y)
            tl += float((wn * (p - y) ** 2).sum())
            dz = p * (g - (p * g).sum(1, keepdims=True))
            dz = dz.reshape(len(x), OUTS)
            G = {'w3': h2.T @ dz, 'b3': dz.sum(0)}
            d2 = (dz @ P['w3'].T) * (h2 > 0)
            if DROP:
                d2 *= k2
            G['w2'] = h1.T @ d2
            G['b2'] = d2.sum(0)
            d1 = (d2 @ P['w2'].T) * (h1 > 0)
            if DROP:
                d1 *= k1
            G['w1'] = x.T @ d1
            G['b1'] = d1.sum(0)
            step += 1
            for k in P:
                m[k] = 0.9 * m[k] + 0.1 * G[k]
                v[k] = 0.999 * v[k] + 0.001 * G[k] * G[k]
                mh = m[k] / (1 - 0.9 ** step)
                vh = v[k] / (1 - 0.999 ** step)
                P[k] -= (lr * mh / (np.sqrt(vh) + 1e-8)).astype(np.float32)
        print(f'epoch {ep + 1}: train {tl / (len(perm) // B):.5f} val {val_loss():.5f} ({time.time() - t0:.0f} s)', flush=True)
    return P, norm


# ---- The model file (the app's "LBRN" format, producer/src/brain/pack.ts) -----------------


def pack(meta, tensors, int8):
    entries = []
    blobs = []
    off = 0
    for name, t in tensors.items():
        t = np.asarray(t, np.float32)
        if name in int8:
            rows = t.shape[0]
            flat = t.reshape(rows, -1)
            mx = np.abs(flat).max(1)
            sc = np.where(mx > 0, mx / 127, 1).astype(np.float32)
            q = np.round(flat / sc[:, None]).astype(np.int8)
            b = sc.tobytes() + q.tobytes()
            entries.append({'name': name, 'shape': list(t.shape), 'type': 'i8', 'offset': off})
        else:
            b = t.tobytes()
            entries.append({'name': name, 'shape': list(t.shape), 'type': 'f32', 'offset': off})
        blobs.append(b)
        off += len(b)
        pad = (4 - off % 4) % 4
        if pad:
            blobs.append(bytes(pad))
            off += pad
    head = json.dumps({'meta': meta, 'entries': entries}, separators=(',', ':')).encode()
    head += b' ' * ((4 - (8 + len(head)) % 4) % 4)
    return struct.pack('<II', 0x4E52424C, len(head)) + head + b''.join(blobs)


def save(P, norm, meta, path=OUT):
    # Stored as the app reads them: each output's weights in a row (out x in).
    tensors = {
        'mean': norm[0],
        'std': norm[1],
        'w1': P['w1'].T,
        'b1': P['b1'],
        'w2': P['w2'].T,
        'b2': P['b2'],
        'w3': P['w3'].T,
        'b3': P['b3'],
    }
    # The third version's head (train_stems_v3.py): its 3 x 3 kernels (out, in, time, band) and biases, as they are.
    tensors.update({k: P[k] for k in sorted(P) if k[0] in 'cl' and k[1:-1].isdigit()})
    open(path, 'wb').write(pack(meta, tensors, ['w1', 'w2', 'w3']))
    print('wrote', path, os.path.getsize(path), 'bytes')


def quantized(P):
    """The weights as the app will have them (8-bit rows)."""
    Q = dict(P)
    for k in ('w1', 'w2', 'w3'):
        w = P[k].T
        sc = np.abs(w).max(1) / 127
        sc[sc == 0] = 1
        Q[k] = (np.round(w / sc[:, None]) * sc[:, None]).T.astype(np.float32)
    return Q


if __name__ == '__main__':
    data_dir = sys.argv[1]
    epochs = int(sys.argv[2]) if len(sys.argv) > 2 else 12
    P, norm = train(data_dir, epochs)
    np.savez(os.environ.get('MODEL') or os.path.join(data_dir, 'model.npz'), mean=norm[0], std=norm[1], **P)
    print('saved model.npz')
