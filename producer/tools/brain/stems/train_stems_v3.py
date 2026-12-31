# The stem splitter's third version: the second version's mask network (the
# frame-by-frame MLP over 256 bands, train_stems_torch.py) with a small
# convolutional head after it. The head looks at the MLP's answers and the
# song's own levels over a patch of time and frequency (±8 frames, ±4
# bands) and corrects each band's shares, so a hit that is short in time and
# a note that is long in time are told apart where the two overlap.
#
#   STEM_BANDS=256 STEM_OFFSETS=-16,-8,-4,-2,-1,0,1,2,4,8,16 \
#     INIT_BIN=producer/src/brain/weights/stems.bin MODEL=<data>/v3.npz \
#     python3 producer/tools/brain/stems/train_stems_v3.py <data-dir> [epochs]
#
# Trains on windows of 64 frames (the MLP on 80, the head's ±8 frames
# around them). PyTorch is only for training: the app runs the network in
# plain TypeScript (stemModel.ts), and predict() below is the same steps in
# NumPy for eval_stems.py.

import os
import sys
import time

import numpy as np

import stemfeat as F

S = len(F.STEMS)
# The head: channels, and each layer's dilation in time (kernels are 3 x 3).
HC = int(os.environ.get('HC', 12))
DIL = [int(d) for d in os.environ.get('DIL', '1,2,4,1').split(',')]
HALO = sum(DIL)
# A second, wider head on the lowest bands only (LOW_BANDS, 0 for none), where kick and bass share the same
# bins: more channels there, the same dilations, so both heads read the same frames.
LOW_BANDS = int(os.environ.get('LOW_BANDS', 0))
LC = int(os.environ.get('LC', 24))
# The head's input channels: the MLP's four logits, the band level and the side share (both as the MLP reads them).
HIN = S + 2


def head_inputs(x, z):
    """Head input per frame (N, HIN, BANDS) from the MLP's normalized inputs x (N, FEATURES) and its logits z (N, 4, BANDS)."""
    o0 = F.OFFSETS.index(0) * F.BANDS
    n_lv = F.BANDS * len(F.OFFSETS)
    return np.concatenate([z, x[:, None, o0:o0 + F.BANDS], x[:, None, n_lv:n_lv + F.BANDS]], 1)


def conv_valid_time(h, w, b, dil):
    """One head layer in NumPy: h (C, T, BANDS) -> (O, T - 2*dil, BANDS); 3 x 3 kernel w (O, C, 3, 3), zeros past the bands' ends."""
    C, T, B = h.shape
    hp = np.zeros((C, T, B + 2), np.float32)
    hp[:, :, 1:-1] = h
    To = T - 2 * dil
    out = np.empty((w.shape[0], To, B), np.float32)
    out[:] = b[:, None, None]
    for kt in range(3):
        for kb in range(3):
            # (O, C) x (C, To, B)
            out += np.tensordot(w[:, :, kt, kb], hp[:, kt * dil: kt * dil + To, kb: kb + B], axes=(1, 0))
    return out


def run_head(P, hin):
    """The head on the whole song: hin (T, HIN, BANDS) -> logit corrections (T, 4, BANDS)."""
    dil = [int(d) for d in P.get('dil', DIL)]
    halo = sum(dil)
    h = np.transpose(hin, (1, 0, 2)).astype(np.float32)
    h = np.concatenate([np.repeat(h[:, :1], halo, 1), h, np.repeat(h[:, -1:], halo, 1)], 1)
    out = h
    for i, d in enumerate(dil):
        out = conv_valid_time(out, P[f'c{i + 1}w'], P[f'c{i + 1}b'], d)
        if i < len(dil) - 1:
            out = np.maximum(out, 0)
    if 'l1w' in P:
        nb = int(P['low_bands'])
        lo = h[:, :, :nb]
        for i, d in enumerate(dil):
            lo = conv_valid_time(lo, P[f'l{i + 1}w'], P[f'l{i + 1}b'], d)
            if i < len(dil) - 1:
                lo = np.maximum(lo, 0)
        out[:, :, :nb] += lo
    return np.transpose(out, (1, 0, 2))


def mlp_logits(P, x):
    h = np.maximum(x @ P['w1'] + P['b1'], 0)
    h = np.maximum(h @ P['w2'] + P['b2'], 0)
    return (h @ P['w3'] + P['b3']).reshape(-1, S, F.BANDS)


def softmax(z):
    e = np.exp(z - z.max(1, keepdims=True))
    return e / e.sum(1, keepdims=True)


def predict(P, base_padded, norm):
    """Band masks (T, 4, BANDS) for a padded base array, as the app makes them."""
    T = base_padded.shape[0] - 2 * F.PAD
    z = np.empty((T, S, F.BANDS), np.float32)
    hin = np.empty((T, HIN, F.BANDS), np.float32)
    for s in range(0, T, 4096):
        idx = np.arange(s, min(T, s + 4096)) + F.PAD
        x = ((F.context(base_padded, idx) - norm[0]) / norm[1]).astype(np.float32)
        z[s: s + len(idx)] = mlp_logits(P, x)
        hin[s: s + len(idx)] = head_inputs(x, z[s: s + len(idx)])
    if 'c1w' not in P:
        return softmax(z)
    return softmax(z + run_head(P, hin))


def quantized(P):
    """The weights as the app will have them (8-bit rows for the MLP; the head stays 32-bit)."""
    Q = dict(P)
    for k in ('w1', 'w2', 'w3'):
        w = P[k].T
        sc = np.abs(w).max(1) / 127
        sc[sc == 0] = 1
        Q[k] = (np.round(w / sc[:, None]) * sc[:, None]).T.astype(np.float32)
    return Q


# ---- Training (PyTorch) ----------------------------------------------------------------------------------


def build(torch):
    nn = torch.nn
    H1 = int(os.environ.get('H1', 512))
    H2 = int(os.environ.get('H2', 384))
    DROP = float(os.environ.get('DROP', 0.1))

    class Net(nn.Module):
        def __init__(self):
            super().__init__()
            self.l1 = nn.Linear(F.FEATURES, H1)
            self.l2 = nn.Linear(H1, H2)
            self.l3 = nn.Linear(H2, S * F.BANDS)
            self.drop = nn.Dropout(DROP)
            chans = [HIN] + [HC] * (len(DIL) - 1) + [S]
            self.convs = nn.ModuleList([nn.Conv2d(chans[i], chans[i + 1], 3, padding=(0, 1), dilation=(d, 1)) for i, d in enumerate(DIL)])
            lchans = [HIN] + [LC] * (len(DIL) - 1) + [S]
            self.lows = nn.ModuleList([nn.Conv2d(lchans[i], lchans[i + 1], 3, padding=(0, 1), dilation=(d, 1)) for i, d in enumerate(DIL)]) if LOW_BANDS else None
            with torch.no_grad():
                for last in [self.convs[-1]] + ([self.lows[-1]] if LOW_BANDS else []):
                    last.weight.zero_()
                    last.bias.zero_()

        def mlp(self, x):
            h = self.drop(torch.relu(self.l1(x)))
            h = self.drop(torch.relu(self.l2(h)))
            return self.l3(h).view(-1, S, F.BANDS)

        def forward(self, x, nb, wl):
            """x: (nb * (wl + 2*HALO), FEATURES) -> masks (nb, 4, wl, BANDS)."""
            z = self.mlp(x)
            o0 = F.OFFSETS.index(0) * F.BANDS
            n_lv = F.BANDS * len(F.OFFSETS)
            hin = torch.cat([z, x[:, None, o0:o0 + F.BANDS], x[:, None, n_lv:n_lv + F.BANDS]], 1)
            T = wl + 2 * HALO
            h0 = hin.view(nb, T, HIN, F.BANDS).permute(0, 2, 1, 3).contiguous()
            h = h0
            for i, c in enumerate(self.convs):
                h = c(h)
                if i < len(self.convs) - 1:
                    h = torch.relu(h)
            if self.lows is not None:
                lo = h0[..., :LOW_BANDS].contiguous()
                for i, c in enumerate(self.lows):
                    lo = c(lo)
                    if i < len(self.lows) - 1:
                        lo = torch.relu(lo)
                h = torch.cat([h[..., :LOW_BANDS] + lo, h[..., LOW_BANDS:]], -1)
            zc = z.view(nb, T, S, F.BANDS)[:, HALO:HALO + wl].permute(0, 2, 1, 3).contiguous()
            return torch.softmax(zc + h, 1)

    return Net()


def train(data_dir, epochs):
    import torch
    import train_stems_torch as TT
    import eval_stems as E

    torch.manual_seed(1)
    base, target, weight, frames = TT.load(data_dir)
    starts = np.concatenate([[0], np.cumsum(frames + 2 * F.PAD)[:-1]]) + F.PAD  # row of each clip's first frame
    tstart = np.concatenate([[0], np.cumsum(frames)[:-1]])  # target row of each clip's first frame
    rng = np.random.default_rng(int(os.environ.get('SEED', 1)))
    val_clip = rng.random(len(frames)) < 0.03
    WL = int(os.environ.get('WIN', 64))
    NB = int(os.environ.get('NB', 16))
    tr_clips = np.where(~val_clip & (frames >= WL))[0]
    va_clips = np.where(val_clip & (frames >= WL))[0]
    p_clip = frames[tr_clips] / frames[tr_clips].sum()

    net = build(torch)
    if os.environ.get('INIT_BIN'):
        P0, norm, _ = E.load_bin(os.environ['INIT_BIN'])
    else:
        z0 = np.load(os.environ['INIT'])
        P0 = {k: z0[k] for k in z0.files}
        norm = (z0['mean'], z0['std'])
    with torch.no_grad():
        for i, l in enumerate([net.l1, net.l2, net.l3], 1):
            l.weight.copy_(torch.from_numpy(np.ascontiguousarray(P0[f'w{i}'].T)))
            l.bias.copy_(torch.from_numpy(P0[f'b{i}']))
        for i, c in enumerate(net.convs, 1):
            if f'c{i}w' in P0:
                c.weight.copy_(torch.from_numpy(P0[f'c{i}w']))
                c.bias.copy_(torch.from_numpy(P0[f'c{i}b']))
        for i, c in enumerate(net.lows or [], 1):
            if f'l{i}w' in P0:
                c.weight.copy_(torch.from_numpy(P0[f'l{i}w']))
                c.bias.copy_(torch.from_numpy(P0[f'l{i}b']))
    mean_t, std_t = torch.from_numpy(norm[0].astype(np.float32)), torch.from_numpy(norm[1].astype(np.float32))

    lr_mlp = float(os.environ.get('LR_MLP', 1e-4))
    lr_head = float(os.environ.get('LR', 1e-3))
    mlp_params = [p for n, p in net.named_parameters() if not n.startswith(('convs', 'lows'))]
    head_params = [p for n, p in net.named_parameters() if n.startswith(('convs', 'lows'))]
    if os.environ.get('FREEZE'):
        for p in mlp_params:
            p.requires_grad_(False)
        groups = [{'params': head_params, 'lr': lr_head}]
    else:
        groups = [{'params': mlp_params, 'lr': lr_mlp}, {'params': head_params, 'lr': lr_head}]
    opt = torch.optim.Adam(groups)
    n_train = int(frames[tr_clips].sum())
    steps_per = int(n_train * float(os.environ.get('EPOCH_FRAC', 1.0)) // (WL * NB))
    total = steps_per * epochs
    warm = min(300, total // 20)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / warm) * 0.5 * (1 + np.cos(np.pi * min(1.0, s / total))))
    n_lv = F.BANDS * len(F.OFFSETS)
    band = np.arange(F.BANDS) / F.BANDS
    T = WL + 2 * HALO

    def batch(clips, st, augment=False):
        nb = len(clips)
        fr = st[:, None] + np.arange(-HALO, WL + HALO)[None, :]
        fr = np.clip(fr, 0, frames[clips][:, None] - 1)
        rows = (starts[clips][:, None] + fr).reshape(-1)
        x = F.context(base, rows).astype(np.float32)
        if augment:
            # A random EQ on the whole window (the same on every instrument leaves the shares the same).
            curve = rng.normal(0, 0.8, (nb, 1)) * (band - 0.5) + rng.normal(0, 0.5, (nb, 1)) * np.sin(np.pi * (band * rng.uniform(1, 4, (nb, 1)) + rng.uniform(0, 2, (nb, 1))))
            curve = np.repeat(curve.astype(np.float32), T, 0)
            x[:, :n_lv] += np.tile(curve, len(F.OFFSETS))
            x[:, n_lv + F.BANDS:] += curve
        x = (torch.from_numpy(x) - mean_t) / std_t
        trow = (tstart[clips][:, None] + st[:, None] + np.arange(WL)[None, :]).reshape(-1)
        y = torch.from_numpy(target[trow].astype(np.float32) * (1 / 255)).view(nb, WL, S, F.BANDS).permute(0, 2, 1, 3)
        w = torch.from_numpy(weight[trow].astype(np.float32)).view(nb, WL, 1, F.BANDS).permute(0, 2, 1, 3)
        return x, y, w

    vrng = np.random.default_rng(7)
    val_sets = []
    for c in va_clips:
        for s0 in range(0, frames[c] - WL + 1, WL):
            val_sets.append((c, s0))

    def val_loss():
        net.eval()
        tot = ws = 0.0
        with torch.no_grad():
            for i in range(0, len(val_sets), 32):
                part = val_sets[i: i + 32]
                x, y, w = batch(np.array([p[0] for p in part]), np.array([p[1] for p in part]))
                p = net(x, len(part), WL)
                tot += float((w * (p - y) ** 2).sum())
                ws += float(w.expand_as(p).sum())
        net.train()
        return tot / ws

    print('clips', len(frames), 'train frames', n_train, 'val windows', len(val_sets), 'steps/epoch', steps_per, flush=True)
    print(f'start val {val_loss():.5f}', flush=True)
    model_path = os.environ.get('MODEL') or os.path.join(data_dir, 'v3.npz')
    for ep in range(epochs):
        t0 = time.time()
        tl = 0.0
        for s in range(steps_per):
            clips = tr_clips[rng.choice(len(tr_clips), NB, p=p_clip)]
            st = (rng.random(NB) * (frames[clips] - WL + 1)).astype(np.int64)
            x, y, w = batch(clips, st, augment=True)
            p = net(x, NB, WL)
            loss = (w * (p - y) ** 2).sum() / (w.sum() * S)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tl += loss.item()
            if s % 500 == 0 and s:
                print(f'  step {s}/{steps_per} loss {tl / s:.5f} ({time.time() - t0:.0f} s)', flush=True)
        print(f'epoch {ep + 1}: train {tl / steps_per:.5f} val {val_loss():.5f} ({time.time() - t0:.0f} s)', flush=True)
        save(net, norm, model_path)
    return net


def save(net, norm, path):
    P = {}
    for i, l in enumerate([net.l1, net.l2, net.l3], 1):
        P[f'w{i}'] = l.weight.detach().numpy().T.copy()
        P[f'b{i}'] = l.bias.detach().numpy().copy()
    for i, c in enumerate(net.convs, 1):
        P[f'c{i}w'] = c.weight.detach().numpy().copy()
        P[f'c{i}b'] = c.bias.detach().numpy().copy()
    for i, c in enumerate(net.lows or [], 1):
        P[f'l{i}w'] = c.weight.detach().numpy().copy()
        P[f'l{i}b'] = c.bias.detach().numpy().copy()
    if net.lows is not None:
        P['low_bands'] = np.array(LOW_BANDS)
    np.savez(path, mean=norm[0], std=norm[1], dil=np.array(DIL), **P)


if __name__ == '__main__':
    import torch

    torch.set_num_threads(int(os.environ.get('THREADS', 4)))
    train(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 8)
