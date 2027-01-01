# A separate vocal network for the stem splitter (Jan 1, 2027; tried, not
# shipped: see producer/tools/brain/README.md). The third version (the
# shipped stems.bin) makes its masks as before; this network says each
# band's vocals share, and drums, bass and other keep their shares of what
# is left (masks_full). It is a small U-Net over time and frequency (256
# bands and the song's frames, pooled to 128, 64 and 32 bands at half, a
# quarter and an eighth of the frames), so it reads about ±56 frames and
# ±56 bands around each band, far wider than the third version's head.
#
#   MODEL=<data>/voc.npz python3 producer/tools/brain/stems/train_vocals.py <round dir> [epochs]
#   MODEL=<data>/voc.npz python3 producer/tools/brain/stems/train_vocals.py --eval <data dir> testv,testv_m,test,test_m
#
# A round dir holds make_mixes.py's train_*.npz (256 bands); the network's
# inputs are made from them once (vprep_*.npy, about 3.6 KB a frame), after
# which the train_*.npz files can go. VCH sets the channels at each level
# (the same VCH for --eval); INIT starts from a narrower network's weights
# (widened so it gives the same answers). IDEAL=1 and IDEAL_BINS=1 add the
# best possible masks to --eval.
#
# The third try (Jan 1, later still; not shipped either): PITCH=1 adds three
# inputs per band from a cheap pitch tracker over the single-bin bands
# (pitch_feats: the frame's harmonicity, its pitch, and how close the band
# sits to a harmonic of it), HALF=1 runs the network at half the frame rate
# (pairs of frames averaged in, each answer used for both; about half the
# time in the app), ZERO_PITCH=1 trains with the pitch inputs zeroed (the
# control). TIME_S or END_AT (seconds since 1970) train for a set time, the
# learning rate's cosine over it. A model file says pitch / half in
# meta.vocals, and vocal-net-app.patch reads them.
#
# Input per band and frame (7 channels): the band's level, side share and
# long average (scaled as the third version reads them) and the third
# version's four shares. Output: a correction to the logit of the third
# version's own vocals share (the last layer starts at zero, so training
# starts exactly at the third version). The loss is each window's error
# over its vocals' weight (so quiet vocals count as much as loud ones).
# The song runs in tiles of 256 frames with 32 more read either side
# (predict_f() below; vocal-net-app.patch does the same in the app).

import os
import sys
import time

import numpy as np

import stemfeat as F
import eval_stems as E
import train_stems_v3 as V3

HERE = os.path.dirname(os.path.abspath(__file__))
V3_BIN = os.environ.get('V3_BIN') or os.path.join(HERE, '../../../src/brain/weights/stems.bin')
# Channels at each level (256, 128, 64 and 32 bands).
CH = [int(c) for c in os.environ.get('VCH', '12,16,32,32').split(',')]
# PITCH=1: three more input channels per band from a cheap pitch tracker (pitch_feats below).
PITCH = bool(int(os.environ.get('PITCH', 0)))
VIN = 10 if PITCH else 7
# HALF=1: the network runs at half the frame rate (pairs of frames averaged in; each answer used for both).
HALF = bool(int(os.environ.get('HALF', 0)))
# ZERO_PITCH=1: train with the pitch inputs zeroed (their weights stay at zero; a control for PITCH=1).
ZERO_PITCH = bool(int(os.environ.get('ZERO_PITCH', 0)))
# Frames read either side of a tile, and the tile.
HALO = 32
TILE = 256
EPS = 1e-4
# The vocals' masks in the app: sharpened by this (f^a against (1-f)^a).
VALPHA = float(os.environ.get('VALPHA', 1.0))


def layer_names():
    """(name, ins, outs, kernel, time dilation) of every layer, in order."""
    c0, c1, c2, c3 = CH
    return [
        ('e0', VIN, c0, 3, 1),
        ('e0b', c0, c0, 3, 2),
        ('e1', c0, c1, 3, 1),
        ('e2', c1, c2, 3, 1),
        ('e2b', c2, c2, 3, 2),
        ('e3', c2, c3, 3, 1),
        ('e3b', c3, c3, 3, 2),
        ('e3c', c3, c3, 3, 4),
        ('d2', c3 + c2, c2, 3, 1),
        ('d1a', c2 + c1, c1, 1, 1),
        ('d1', c1, c1, 3, 1),
        ('d0', c1 + c0, c0, 1, 1),
        ('out', c0, 1, 3, 1),
    ]


def load_v3():
    P, norm, meta = E.load_bin(V3_BIN)
    F.OFFSETS[:] = meta['offsets']
    F.set_bands(meta['bands'])
    F.PAD = max(abs(o) for o in F.OFFSETS)
    return P, norm, meta


def feat_norm(norm):
    """Mean and std of the three level channels (T, 3, BANDS order), as the third version scales them."""
    B = F.BANDS
    o0 = F.OFFSETS.index(0) * B
    n0 = len(F.OFFSETS) * B
    idx = np.concatenate([np.arange(o0, o0 + B), np.arange(n0, n0 + B), np.arange(n0 + B, n0 + 2 * B)])
    return norm[0][idx].reshape(3, B).astype(np.float32), norm[1][idx].reshape(3, B).astype(np.float32)


def vocal_inputs(base, probs, fn):
    """Network input (T, VIN, BANDS) from the song's base features (T, 3*BANDS, unpadded) and the third version's shares (T, 4, BANDS)."""
    B = F.BANDS
    lv = base.reshape(-1, 3, B).astype(np.float32)
    # base holds level, side, long average
    x = (lv - fn[0][None]) / fn[1][None]
    parts = [x, probs.astype(np.float32)]
    if PITCH:
        parts.append(pitch_feats(base[:, :B]))
    return np.concatenate(parts, 1)


# ---- Pitch (PITCH=1) ----------------------------------------------------------------------------------------
# Per frame, the strongest pitch from 80 to 1000 Hz (a quarter-tone grid) by a harmonic comb over the bands that
# are single FFT bins (up to about 2.3 kHz): the sum of up to 12 harmonics of the level's fourth root
# (0.85 less for each harmonic up) minus the same sum halfway between them. The inputs: that frame's
# harmonicity ((on - off) / (on + off) at the best pitch), the pitch itself (-1 at 80 Hz, 1 at 1000 Hz) and, per
# band, how close it sits to a harmonic of that pitch (1 on it, 0 a bin or more away) times the harmonicity.

PITCH_LO = 80.0
PITCH_STEPS = 88
PITCH_H = 12
PITCH_DECAY = 0.85
PITCH_MAX_H = 24


def _pitch_tables():
    B = F.BANDS
    e = F.EDGES
    K = 0
    while K < B and e[K] == K and e[K + 1] == K + 1:
        K += 1
    hz = F.RATE / F.N_FFT
    f0 = PITCH_LO * 2.0 ** (np.arange(PITCH_STEPS) / 24.0)
    top = K - 2
    h = np.arange(1, PITCH_H + 1)
    on = f0[:, None] * h[None, :] / hz
    off = f0[:, None] * (h[None, :] - 0.5) / hz
    ok = on <= top
    w = np.where(ok, PITCH_DECAY ** (h[None, :] - 1), 0.0)
    wsum = w.sum(1)
    return K, f0, on, off, w, wsum


def pitch_feats(logp):
    """(T, 3, BANDS) pitch inputs from the level channel (T, BANDS: the log band power against the song's mean)."""
    K, f0, on, off, w, wsum = _pitch_tables()
    B = F.BANDS
    T = logp.shape[0]
    c = np.exp(0.25 * logp[:, :K].astype(np.float64))

    def at(pos):
        i = np.floor(pos).astype(np.int64)
        i = np.minimum(i, K - 2)
        fr = pos - i
        return c[:, i] * (1 - fr) + c[:, i + 1] * fr

    hon = (at(on) * w).sum(2)
    hoff = (at(off) * w).sum(2)
    score = (hon - hoff) / wsum
    best = np.argmax(score, 1)
    r = np.arange(T)
    sal = (hon[r, best] - hoff[r, best]) / (hon[r, best] + hoff[r, best] + 1e-9)
    fb = f0[best]
    hz = F.RATE / F.N_FFT
    ratio = F.CENTERS[None, :] * hz / fb[:, None]
    hn = np.floor(ratio + 0.5)
    d = np.abs(ratio - hn) * fb[:, None] / hz
    width = np.maximum(1.0, (F.EDGES[1:] - F.EDGES[:-1]).astype(np.float64))
    g = np.maximum(0.0, 1.0 - d / width[None, :])
    g = np.where((hn >= 1) & (hn <= PITCH_MAX_H), g, 0.0)
    out = np.empty((T, 3, B), np.float32)
    out[:, 0] = sal[:, None]
    out[:, 1] = (np.log2(fb / PITCH_LO) / np.log2(f0[-1] / PITCH_LO) * 2 - 1)[:, None]
    out[:, 2] = np.maximum(sal, 0)[:, None] * g
    return out


# ---- NumPy (as the app) ----------------------------------------------------------------------------------


def conv_same(h, w, b, dil, relu):
    """h (C, T, B) -> (O, T, B); kernel w (O, C, k, k), k 1 or 3; 3 x 3 with a dilation in time; zeros past the edges."""
    C, T, B = h.shape
    O, _, k, _ = w.shape
    out = np.empty((O, T, B), np.float32)
    out[:] = b[:, None, None]
    if k == 1:
        out += np.tensordot(w[:, :, 0, 0], h, axes=(1, 0))
    else:
        hp = np.zeros((C, T + 2 * dil, B + 2), np.float32)
        hp[:, dil:dil + T, 1:-1] = h
        for kt in range(3):
            for kb in range(3):
                out += np.tensordot(w[:, :, kt, kb], hp[:, kt * dil: kt * dil + T, kb: kb + B], axes=(1, 0))
    return np.maximum(out, 0) if relu else out


def pool(h):
    C, T, B = h.shape
    return h.reshape(C, T // 2, 2, B // 2, 2).mean((2, 4)).astype(np.float32)


def up(h):
    return np.repeat(np.repeat(h, 2, 1), 2, 2)


def unet_np(V, x):
    """x (VIN, T, BANDS), T a multiple of 8 (16 with HALF) -> logit corrections (T, BANDS)."""
    if HALF:
        C, T, B = x.shape
        x = x.reshape(C, T // 2, 2, B).mean(2).astype(np.float32)
    L = {n: (V[n + 'w'], V[n + 'b'], d) for n, _, _, _, d in layer_names()}

    def c(n, h, relu=True):
        w, b, d = L[n]
        return conv_same(h, w, b, d, relu)

    e0 = c('e0b', c('e0', x))
    e1 = c('e1', pool(e0))
    e2 = c('e2b', c('e2', pool(e1)))
    e3 = c('e3c', c('e3b', c('e3', pool(e2))))
    d2 = c('d2', np.concatenate([up(e3), e2], 0))
    d1 = c('d1', c('d1a', np.concatenate([up(d2), e1], 0)))
    d0 = c('d0', np.concatenate([up(d1), e0], 0))
    g = c('out', d0, relu=False)[0]
    return np.repeat(g, 2, 0) if HALF else g


def tiles(T):
    """(start, frames) of each tile, and the frames its input reads (a multiple of 8)."""
    out = []
    for s in range(0, T, TILE):
        n = min(TILE, T - s)
        m = 16 if HALF else 8
        out.append((s, n, -(-(n + 2 * HALO) // m) * m))
    return out


def predict_f(V, xin):
    """The vocals' part of the vocals-and-other share (T, BANDS), from the inputs (T, 7, BANDS)."""
    T = xin.shape[0]
    f = np.empty((T, F.BANDS), np.float32)
    h = np.transpose(xin, (1, 0, 2))
    for s, n, L in tiles(T):
        idx = np.clip(np.arange(s - HALO, s - HALO + L), 0, T - 1)
        g = unet_np(V, h[:, idx])[HALO:HALO + n]
        pv = xin[s:s + n, 5]
        z = np.log(pv + EPS) - np.log(1 - pv + EPS) + g
        f[s:s + n] = 1 / (1 + np.exp(-z))
    return f


def song_parts(P, norm, L, R):
    """The third version's band shares (T, 4, BANDS) and the vocal network's input (T, 7, BANDS) for a song."""
    base, _, _ = F.features(L, R)
    probs = V3.predict(P, F.pad_edges(base), norm)
    return probs, vocal_inputs(base, probs, feat_norm(norm))


def masks_with_vocals(probs, f, alpha, valpha):
    """Bin masks (T, 4, BINS) as the app makes them: the third version's masks sharpened as before, then its
    vocals-and-other share split by f (its own sharpening), so drums and bass are exactly as before."""
    m = np.stack([F.band_to_bins(probs[:, i]) for i in range(4)], 1)
    m = E.sharpen(m, alpha)
    rest = m[:, 2] + m[:, 3]
    fb = F.band_to_bins(f)
    if valpha != 1:
        a = fb ** valpha
        fb = a / (a + (1 - fb) ** valpha + 1e-9)
    m[:, 2] = rest * fb
    m[:, 3] = rest * (1 - fb)
    return m


def masks_full(probs, q, alpha, valpha):
    """Bin masks (T, 4, BINS) with the vocals' share q (T, BANDS) of the whole band: the third version's
    masks sharpened as before, its vocals replaced by q and the other three scaled to fill the rest."""
    m = np.stack([F.band_to_bins(probs[:, i]) for i in range(4)], 1)
    m = E.sharpen(m, alpha)
    qb = F.band_to_bins(q)
    if valpha != 1:
        a = qb ** valpha
        qb = a / (a + (1 - qb) ** valpha + 1e-9)
    nv = m[:, 0] + m[:, 1] + m[:, 3]
    sc = (1 - qb) / (nv + 1e-9)
    for i in (0, 1, 3):
        m[:, i] *= sc
    m[:, 2] = qb
    return m


# ---- Training data ----------------------------------------------------------------------------------------


def prep(round_dir, P, norm):
    """Per frame: the inputs (T, 7, BANDS, float16), the true vocals and other shares (uint8) and the weights.
    Kept in the round's folder (vprep_*.npy), read back mapped from the disk."""
    path = os.path.join(round_dir, ('vprep_%s.npy' if VIN == 7 else 'vprep%d_%%s.npy' % VIN))
    if not os.path.exists(path % 'frames'):
        fn = feat_norm(norm)
        names = sorted(f for f in os.listdir(round_dir) if f.startswith('train') and f.endswith('.npz'))
        frs = np.concatenate([np.load(os.path.join(round_dir, nm))['frames'] for nm in names])
        N = int(frs.sum())
        x = np.lib.format.open_memmap(path % 'x', 'w+', np.float16, (N, VIN, F.BANDS))
        y = np.empty((N, 2, F.BANDS), np.uint8)
        w = np.empty((N, F.BANDS), np.float16)
        t0 = time.time()
        v3 = v3_torch(P, norm)
        at = 0
        for name in names:
            z = np.load(os.path.join(round_dir, name))
            fr = z['frames']
            b = z['base']
            tg = z['target']
            wt = z['weight']
            pad = (len(b) - fr.sum()) // (2 * len(fr))
            ob = ot = 0
            for k in fr:
                base = b[ob + pad: ob + pad + k].astype(np.float32)
                probs = v3(F.pad_edges(base))
                x[at: at + k] = vocal_inputs(base, probs, fn)
                y[at: at + k] = tg[ot: ot + k, 2:4]
                w[at: at + k] = wt[ot: ot + k]
                at += k
                ob += k + 2 * pad
                ot += k
            del b, tg, wt, z
            print(name, len(fr), 'clips', f'{time.time() - t0:.0f} s', flush=True)
        x.flush()
        del x
        np.save(path % 'y', y)
        np.save(path % 'w', w)
        np.save(path % 'frames', frs)
    return (np.load(path % 'x', mmap_mode='r'), np.load(path % 'y'), np.load(path % 'w'), np.load(path % 'frames'))


def v3_torch(P, norm):
    """The third version in PyTorch (the same numbers as V3.predict, much faster): padded base -> shares (T, 4, BANDS)."""
    import torch
    V3.DIL = [int(d) for d in P['dil']]
    V3.HALO = sum(V3.DIL)
    V3.HC = P['c1w'].shape[0]
    V3.LOW_BANDS = int(P.get('low_bands', 0))
    if V3.LOW_BANDS:
        V3.LC = P['l1w'].shape[0]
    net = V3.build(torch)
    with torch.no_grad():
        for i, l in enumerate([net.l1, net.l2, net.l3], 1):
            l.weight.copy_(torch.from_numpy(np.ascontiguousarray(P[f'w{i}'].T)))
            l.bias.copy_(torch.from_numpy(P[f'b{i}']))
        for pre, mods in (('c', net.convs), ('l', net.lows or [])):
            for i, c in enumerate(mods, 1):
                c.weight.copy_(torch.from_numpy(P[f'{pre}{i}w']))
                c.bias.copy_(torch.from_numpy(P[f'{pre}{i}b']))
    net.eval()
    mean, std = norm[0].astype(np.float32), norm[1].astype(np.float32)

    def run(base_padded):
        T = base_padded.shape[0] - 2 * F.PAD
        rows = np.clip(np.arange(-V3.HALO, T + V3.HALO), 0, T - 1) + F.PAD
        x = ((F.context(base_padded, rows) - mean) / std).astype(np.float32)
        with torch.no_grad():
            return net(torch.from_numpy(x), 1, T)[0].permute(1, 0, 2).numpy()

    return run


# ---- PyTorch ---------------------------------------------------------------------------------------------


def build(torch):
    nn = torch.nn

    class Net(nn.Module):
        def __init__(self):
            super().__init__()
            self.layers = nn.ModuleDict()
            for n, i, o, k, d in layer_names():
                self.layers[n] = nn.Conv2d(i, o, k, padding=((d, 1) if k == 3 else 0), dilation=((d, 1) if k == 3 else 1))
            with torch.no_grad():
                self.layers['out'].weight.zero_()
                self.layers['out'].bias.zero_()

        def forward(self, x):
            """x (N, VIN, T, BANDS) -> f (N, T, BANDS)."""
            tf = torch.nn.functional
            L = self.layers
            r = torch.relu
            pl = lambda h: tf.avg_pool2d(h, 2)
            upn = lambda h: tf.interpolate(h, scale_factor=2, mode='nearest')
            xin = tf.avg_pool2d(x, (2, 1)) if HALF else x
            e0 = r(L['e0b'](r(L['e0'](xin))))
            e1 = r(L['e1'](pl(e0)))
            e2 = r(L['e2b'](r(L['e2'](pl(e1)))))
            e3 = r(L['e3c'](r(L['e3b'](r(L['e3'](pl(e2)))))))
            d2 = r(L['d2'](torch.cat([upn(e3), e2], 1)))
            d1 = r(L['d1'](r(L['d1a'](torch.cat([upn(d2), e1], 1)))))
            d0 = r(L['d0'](torch.cat([upn(d1), e0], 1)))
            g = L['out'](d0)[:, 0]
            if HALF:
                g = torch.repeat_interleave(g, 2, 1)
            z = torch.log(x[:, 5] + EPS) - torch.log(1 - x[:, 5] + EPS) + g
            return torch.sigmoid(z)

    return Net()


def save(net, path):
    V = {}
    for n, m in net.layers.items():
        V[n + 'w'] = m.weight.detach().numpy().copy()
        V[n + 'b'] = m.bias.detach().numpy().copy()
    np.savez(path, ch=np.array(CH), pitch=np.array(int(PITCH)), half=np.array(int(HALF)), **V)


def load_v(path):
    z = np.load(path)
    return {k: z[k] for k in z.files}


def widen(V0, rng):
    """A narrower network's weights in this one's shape (CH), giving exactly the same answers: its channels
    first, the new channels' outputs started small and random, and what reads them started at zero."""
    old = [int(c) for c in V0['ch']]
    global CH
    new = CH
    CH = old
    names_old = {n: (i, o) for n, i, o, _, _ in layer_names()}
    CH = new
    c0o, c1o, c2o, c3o = old
    c0n, c1n, c2n, c3n = new
    # Where each old input channel sits now (the concatenations move the second part).
    cat = {'d2': (c3o, c3n), 'd1a': (c2o, c2n), 'd0': (c1o, c1n)}
    V = {'ch': np.array(new)}
    for n, i, o, k, _ in layer_names():
        io, oo = names_old[n]
        w = np.zeros((o, i, k, k), np.float32)
        idx = np.arange(io)
        if n in cat:
            a, b = cat[n]
            idx = np.where(idx < a, idx, idx - a + b)
        w[:oo, idx] = V0[n + 'w']
        if o > oo:
            w[oo:] = rng.normal(0, np.sqrt(2.0 / (i * k * k)), (o - oo, i, k, k))
        bb = np.zeros(o, np.float32)
        bb[:oo] = V0[n + 'b']
        V[n + 'w'] = w
        V[n + 'b'] = bb
    return V


def train(round_dirs, epochs):
    import torch

    torch.manual_seed(1)
    P, norm, _ = load_v3()
    W = int(os.environ.get('WIN', 160))
    NB = int(os.environ.get('NB', 12))
    WP = float(os.environ.get('WP', 1.5))
    FLOOR = float(os.environ.get('FLOOR', 0.02))
    net = build(torch)
    if os.environ.get('INIT'):
        V0 = load_v(os.environ['INIT'])
        if V0['e0w'].shape[1] < VIN:
            w0 = np.zeros((V0['e0w'].shape[0], VIN, 3, 3), np.float32)
            w0[:, :V0['e0w'].shape[1]] = V0['e0w']
            V0['e0w'] = w0
        if list(V0['ch']) != CH:
            V0 = widen(V0, rng=np.random.default_rng(5))
        with torch.no_grad():
            for n, m in net.layers.items():
                m.weight.copy_(torch.from_numpy(V0[n + 'w']))
                m.bias.copy_(torch.from_numpy(V0[n + 'b']))
    model_path = os.environ.get('MODEL', 'voc.npz')
    lr = float(os.environ.get('LR', 1e-3))
    opt = torch.optim.Adam(net.parameters(), lr=lr)
    # One round's mixes at a time (the inputs stay on the disk, mapped).
    x, y, w, frames = prep(round_dirs[0], P, norm)
    start = np.concatenate([[0], np.cumsum(frames)[:-1]])
    rng = np.random.default_rng(int(os.environ.get('SEED', 1)))
    val = rng.random(len(frames)) < 0.03
    tr = np.where(~val & (frames >= W))[0]
    va = np.where(val & (frames >= W))[0]
    p_clip = frames[tr] / frames[tr].sum()
    n_train = int(frames[tr].sum())
    C = W - 2 * HALO
    steps = int(n_train * float(os.environ.get('EPOCH_FRAC', 1.0)) // (C * NB))
    total = steps * epochs
    warm = min(200, total // 20)
    # TIME_S: train for that many seconds (from the first step), the learning rate's cosine over the time instead of the steps.
    time_s = float(os.environ.get('TIME_S', 0)) or (1.0 if os.environ.get('END_AT') else 0.0)
    t_start = [None]

    def done_frac(s):
        if time_s:
            return 0.0 if t_start[0] is None else min(1.0, (time.time() - t_start[0]) / time_s)
        return min(1.0, s / total)

    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / warm) * 0.5 * (1 + np.cos(np.pi * done_frac(s))))
    band = np.arange(F.BANDS) / F.BANDS
    fn = feat_norm(norm)

    def batch(clips, st, augment=False):
        rows = (start[clips][:, None] + st[:, None] + np.arange(W)[None, :]).reshape(-1)
        xb = x[rows].astype(np.float32).reshape(len(clips), W, VIN, F.BANDS)
        if augment:
            # A random EQ (in dB on the level and long average, scaled as the inputs are).
            curve = rng.normal(0, 0.8, (len(clips), 1)) * (band - 0.5) + rng.normal(0, 0.5, (len(clips), 1)) * np.sin(np.pi * (band * rng.uniform(1, 4, (len(clips), 1)) + rng.uniform(0, 2, (len(clips), 1))))
            xb[:, :, 0] += (curve / fn[1][0])[:, None]
            xb[:, :, 2] += (curve / fn[1][2])[:, None]
        if ZERO_PITCH:
            xb[:, :, 7:] = 0
        xt = torch.from_numpy(np.ascontiguousarray(xb.transpose(0, 2, 1, 3)))
        yb = torch.from_numpy(y[rows].astype(np.float32).reshape(len(clips), W, 2, F.BANDS) * (1 / 255))
        wb = torch.from_numpy(w[rows].astype(np.float32).reshape(len(clips), W, F.BANDS)) ** (WP / 1.0)
        return xt, yb, wb

    def loss_of(xt, yb, wb):
        q = net(xt)[:, HALO:W - HALO]
        tv = yb[:, HALO:W - HALO, 0]
        ww = wb[:, HALO:W - HALO]
        err = (ww * (q - tv) ** 2).sum((1, 2))
        den = (ww * tv ** 2).sum((1, 2)) + FLOOR * ww.sum((1, 2))
        return (err / (den + 1e-6)).mean()

    vsets = [(c, s) for c in va for s in range(0, frames[c] - W + 1, C)]

    def val_loss():
        net.eval()
        tot = 0.0
        with torch.no_grad():
            for i in range(0, len(vsets), 16):
                part = vsets[i:i + 16]
                xt, yb, wb = batch(np.array([p[0] for p in part]), np.array([p[1] for p in part]))
                tot += float(loss_of(xt, yb, wb)) * len(part)
        net.train()
        return tot / max(1, len(vsets))

    print('clips', len(frames), 'train frames', n_train, 'steps/epoch', steps, 'val windows', len(vsets), flush=True)
    print(f'start val {val_loss():.5f}', flush=True)
    t_start[0] = time.time()
    if os.environ.get('END_AT'):
        # END_AT: a clock time (seconds since 1970) to stop by, instead of TIME_S.
        time_s = float(os.environ['END_AT']) - t_start[0]
    for ep in range(epochs):
        if time_s and time.time() - t_start[0] >= time_s:
            break
        t0 = time.time()
        tl = 0.0
        for s in range(steps):
            clips = tr[rng.choice(len(tr), NB, p=p_clip)]
            st = (rng.random(NB) * (frames[clips] - W + 1)).astype(np.int64)
            loss = loss_of(*batch(clips, st, augment=True))
            opt.zero_grad()
            if not torch.isfinite(loss):
                print('  a batch gave', float(loss), '(skipped)', flush=True)
                continue
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
            opt.step()
            sched.step()
            tl += loss.item()
            if s % 500 == 0 and s:
                print(f'  step {s}/{steps} loss {tl / s:.5f} ({time.time() - t0:.0f} s)', flush=True)
        print(f'epoch {ep + 1}: train {tl / steps:.5f} val {val_loss():.5f} ({time.time() - t0:.0f} s)', flush=True)
        save(net, model_path)


# ---- Measuring ---------------------------------------------------------------------------------------------


def evaluate(data_dir, sets, V, alpha=(1.5, 1.0, 1.25, 1.25), valphas=(1.0,), limit=None):
    P, norm, meta = load_v3()
    out = {}
    for name in sets:
        z = np.load(os.path.join(data_dir, name + '.npz'))
        cache = os.path.join(data_dir, name + '.v3probs.npy')
        n = len(z['mix']) if limit is None else min(limit, len(z['mix']))
        allp = np.load(cache, allow_pickle=True) if os.path.exists(cache) else None
        plist = []
        res = {}
        for c in range(n):
            mix = z['mix'][c].astype(np.float64)
            L, R = mix[:, 0], mix[:, 1]
            stems = {k: z[k][c].astype(np.float64) for k in F.STEMS}
            silent = {k: (stems[k] ** 2).mean() < 1e-7 for k in F.STEMS}
            if allp is not None:
                probs = allp[c].astype(np.float32)
                base, _, _ = F.features(L, R)
                xin = vocal_inputs(base, probs, feat_norm(norm))
            else:
                probs, xin = song_parts(P, norm, L, R)
                plist.append(probs.astype(np.float16))
            runs = {'v3': lambda: E.sharpen(np.stack([F.band_to_bins(probs[:, i]) for i in range(4)], 1), alpha)}
            if V is not None:
                f = predict_f(V, xin)
                for va in valphas:
                    runs[f'vocal net a={va}'] = (lambda va=va: masks_full(probs, f, alpha, va))
            if os.environ.get('IDEAL'):
                # The best this split could do: the true vocals' part of the true vocals and other, over the third version's rest.
                tp = []
                for k in ('vocals', 'other'):
                    a = F.stft(stems[k][:, 0])
                    b = F.stft(stems[k][:, 1])
                    tp.append(F.band_power(np.abs(a) ** 2 + np.abs(b) ** 2))
                fi = (tp[0] / (tp[0] + tp[1] + 1e-12)).astype(np.float32)
                runs['ideal split'] = lambda: masks_with_vocals(probs, fi, alpha, 1.0)
                tp = []
                for k in F.STEMS:
                    a = F.stft(stems[k][:, 0])
                    b = F.stft(stems[k][:, 1])
                    tp.append(F.band_power(np.abs(a) ** 2 + np.abs(b) ** 2))
                qi = (tp[2] / (sum(tp) + 1e-12)).astype(np.float32)
                runs['ideal full'] = lambda: masks_full(probs, qi, alpha, 1.0)
            if os.environ.get('IDEAL_BINS'):
                # The best any mask could do with a share per FFT bin (finer than the bands).
                def ideal_bins():
                    pw = []
                    for k in F.STEMS:
                        a = F.stft(stems[k][:, 0])
                        b = F.stft(stems[k][:, 1])
                        pw.append(np.abs(a) ** 2 + np.abs(b) ** 2)
                    pw = np.stack(pw, 1)
                    return pw / (pw.sum(1, keepdims=True) + 1e-12)
                runs['ideal bins'] = ideal_bins
            for rn, fnm in runs.items():
                r = E.score(E.apply_masks(L, R, lambda a, b: fnm()), stems, silent)
                for k, v in r.items():
                    res.setdefault(rn, {}).setdefault(k, []).append(v)
        if allp is None and limit is None:
            arr = np.empty(len(plist), object)
            arr[:] = plist
            np.save(cache, arr, allow_pickle=True)
        out[name] = {}
        for rn, r in res.items():
            out[name][rn] = {k: float(np.median(v)) for k, v in r.items()}
            print(f'{name:8s} {rn:18s} ' + '  '.join(f'{k} {np.median(v):6.2f}' for k, v in r.items()), flush=True)
            if 'vocals' in r and rn != 'v3':
                v = np.array(r['vocals'])
                print(f'{"":8s} {"":18s} vocals: mean {v.mean():.2f}, under 6 dB {int((v < 6).sum())} of {len(v)}', flush=True)
    return out


if __name__ == '__main__':
    import torch

    torch.set_num_threads(int(os.environ.get('THREADS', 4)))
    if sys.argv[1] == '--eval':
        load_v3()
        V = load_v(os.environ['MODEL']) if os.environ.get('MODEL') else None
        va = tuple(float(a) for a in os.environ.get('VALPHAS', '1.0').split(','))
        evaluate(sys.argv[2], sys.argv[3].split(','), V, valphas=va, limit=int(os.environ['LIMIT']) if os.environ.get('LIMIT') else None)
    else:
        load_v3()
        train(sys.argv[1].split(','), int(sys.argv[2]) if len(sys.argv) > 2 else 8)


# ---- The model file ----------------------------------------------------------------------------------------


def write_bin(V, out_path, valpha, sdr=None):
    """The third version's file with the vocal network added (its tensors 'v<layer>w' / 'v<layer>b', 32-bit, and
    meta.vocals); the third version's own bytes are kept exactly as they are."""
    import json
    import struct
    b = open(V3_BIN, 'rb').read()
    magic, hl = struct.unpack('<II', b[:8])
    head = json.loads(b[8:8 + hl])
    data = bytearray(b[8 + hl:])
    for n, *_ in layer_names():
        for suf in ('w', 'b'):
            a = np.ascontiguousarray(V[n + suf], np.float32)
            head['entries'].append({'name': f'v{n}{suf}', 'shape': list(a.shape), 'type': 'f32', 'offset': len(data)})
            data += a.tobytes()
    head['meta']['vocals'] = {'alpha': valpha, **({'pitch': True} if PITCH else {}), **({'half': True} if HALF else {}), **({'sdr': sdr} if sdr else {})}
    hb = json.dumps(head, separators=(',', ':')).encode()
    hb += b' ' * ((4 - (8 + len(hb)) % 4) % 4)
    open(out_path, 'wb').write(struct.pack('<II', magic, len(hb)) + hb + bytes(data))
    print('wrote', out_path, os.path.getsize(out_path), 'bytes')


def vocal_from_bin(path):
    """The vocal network's weights and sharpening from a model file (None if it has none)."""
    import json
    import struct
    b = open(path, 'rb').read()
    _, hl = struct.unpack('<II', b[:8])
    head = json.loads(b[8:8 + hl])
    if 'vocals' not in head['meta']:
        return None, 1.0
    # The file says whether its network reads the pitch inputs and runs at half the frame rate.
    global PITCH, HALF, VIN
    PITCH = bool(head['meta']['vocals'].get('pitch'))
    HALF = bool(head['meta']['vocals'].get('half'))
    VIN = 10 if PITCH else 7
    data = b[8 + hl:]
    V = {}
    for e in head['entries']:
        if e['name'].startswith('v') and e['type'] == 'f32' and e['name'][1:-1] in {n for n, *_ in layer_names()}:
            V[e['name'][1:]] = np.frombuffer(data, np.float32, int(np.prod(e['shape'])), e['offset']).reshape(e['shape']).copy()
    return V, head['meta']['vocals']['alpha']
