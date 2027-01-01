# Trains the stem splitter's mask network with PyTorch (CPU), the same
# network and the same model file as train_stems.py, only much faster, so a
# finer and bigger model (more bands, STEM_BANDS) can learn in an hour.
#
#   STEM_BANDS=256 H1=384 H2=384 python3 producer/tools/brain/stems/train_stems_torch.py <data-dir> [epochs]
#
# Writes <data-dir>/model.npz (or MODEL), read by eval_stems.py as before.
# PyTorch is only for training: the app runs the network in plain TypeScript.

import os
import sys
import time

import numpy as np
import torch

import stemfeat as F

H1 = int(os.environ.get('H1', 384))
H2 = int(os.environ.get('H2', 384))
DROP = float(os.environ.get('DROP', 0.1))
S = len(F.STEMS)


class Net(torch.nn.Module):
    def __init__(self, n_in, n_out):
        super().__init__()
        self.l1 = torch.nn.Linear(n_in, H1)
        self.l2 = torch.nn.Linear(H1, H2)
        self.l3 = torch.nn.Linear(H2, n_out)
        self.drop = torch.nn.Dropout(DROP)

    def forward(self, x):
        h = self.drop(torch.relu(self.l1(x)))
        h = self.drop(torch.relu(self.l2(h)))
        z = self.l3(h).view(-1, S, F.BANDS)
        return torch.softmax(z, 1)


def load(data_dir):
    use = os.environ.get('TRAIN_FILES', '').split(',') if os.environ.get('TRAIN_FILES') else None
    names = [f for f in sorted(os.listdir(data_dir)) if f.startswith('train') and f.endswith('.npz') and (not use or f[:-4] in use)]
    print('files', names, flush=True)
    # Filled in place, one file at a time, so it all fits in memory.
    fr_all = [np.load(os.path.join(data_dir, f))['frames'] for f in names]
    n = int(sum(fr.sum() for fr in fr_all))
    clips = sum(len(fr) for fr in fr_all)
    base = np.empty((n + 2 * F.PAD * clips, 3 * F.BANDS), np.float16)
    target = np.empty((n, len(F.STEMS), F.BANDS), np.uint8)
    weight = np.empty((n, F.BANDS), np.float16)
    ob = ot = 0
    for f, fr in zip(names, fr_all):
        z = np.load(os.path.join(data_dir, f))
        b = z['base']
        pad = (len(b) - fr.sum()) // (2 * len(fr))
        o = 0
        for k in fr:
            # Each clip padded again to F.PAD (the files may have been made with other context frames).
            base[ob: ob + k + 2 * F.PAD] = F.pad_edges(b[o + pad: o + pad + k])
            ob += k + 2 * F.PAD
            o += k + 2 * pad
        del b
        t = z['target']
        m = len(t)
        for s in range(0, m, 65536):
            # The shares kept as 8-bit (0-255), to fit more mixes in memory.
            target[ot + s: ot + min(m, s + 65536)] = t[s:s + 65536] if t.dtype == np.uint8 else np.round(t[s:s + 65536].astype(np.float32) * 255)
        del t
        weight[ot: ot + m] = z['weight']
        ot += m
        print('loaded', f, flush=True)
    return base, target, weight, np.concatenate(fr_all)


def train(data_dir, epochs):
    torch.manual_seed(1)
    base, target, weight, frames = load(data_dir)
    assert base.shape[1] == 3 * F.BANDS, (base.shape, F.BANDS)
    rows = []
    o = 0
    for n in frames:
        rows.append(np.arange(n) + o + F.PAD)
        o += n + 2 * F.PAD
    rows = np.concatenate(rows)
    rng = np.random.default_rng(1)
    clip_of = np.repeat(np.arange(len(frames)), frames)
    val_clip = rng.random(len(frames)) < 0.03
    tr = np.where(~val_clip[clip_of])[0]
    va = np.where(val_clip[clip_of])[0]
    sample = F.context(base, rows[rng.choice(tr, 50000)]).astype(np.float32)
    norm = (sample.mean(0).astype(np.float32), (sample.std(0) + 1e-3).astype(np.float32))
    mean_t, std_t = torch.from_numpy(norm[0]), torch.from_numpy(norm[1])
    net = Net(F.FEATURES, S * F.BANDS)
    if os.environ.get('INIT'):
        z0 = np.load(os.environ['INIT'])
        with torch.no_grad():
            for i, l in enumerate([net.l1, net.l2, net.l3], 1):
                l.weight.copy_(torch.from_numpy(z0[f'w{i}'].T.copy()))
                l.bias.copy_(torch.from_numpy(z0[f'b{i}']))
        norm = (z0['mean'], z0['std'])
        mean_t, std_t = torch.from_numpy(norm[0]), torch.from_numpy(norm[1])
    else:
        with torch.no_grad():
            net.l3.weight.mul_(0.1)
    B = int(os.environ.get('BATCH', 1024))
    lr0 = float(os.environ.get('LR', 1e-3))
    opt = torch.optim.Adam(net.parameters(), lr=lr0)
    steps_per = len(tr) // B
    total = steps_per * epochs
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=lr0, total_steps=total, pct_start=0.05) if not os.environ.get('INIT') else torch.optim.lr_scheduler.CosineAnnealingLR(opt, total)
    n_lv = F.BANDS * len(F.OFFSETS)
    band = np.arange(F.BANDS) / F.BANDS

    def batch(ix, augment=False):
        x = F.context(base, rows[ix]).astype(np.float32)
        if augment:
            k = len(ix)
            curve = rng.normal(0, 0.8, (k, 1)) * (band - 0.5) + rng.normal(0, 0.5, (k, 1)) * np.sin(np.pi * (band * rng.uniform(1, 4, (k, 1)) + rng.uniform(0, 2, (k, 1))))
            curve = curve.astype(np.float32)
            x[:, :n_lv] += np.tile(curve, len(F.OFFSETS))
            x[:, n_lv + F.BANDS:] += curve
        x = (torch.from_numpy(x) - mean_t) / std_t
        return x, torch.from_numpy(target[ix].astype(np.float32) * (1 / 255)), torch.from_numpy(weight[ix].astype(np.float32))[:, None, :]

    def val_loss():
        net.eval()
        tot = 0.0
        ws = 0.0
        with torch.no_grad():
            for s in range(0, len(va), 8192):
                x, y, w = batch(va[s: s + 8192])
                p = net(x)
                tot += float((w * (p - y) ** 2).sum())
                ws += float(w.expand_as(p).sum())
        net.train()
        return tot / ws

    print('frames', len(rows), 'train', len(tr), 'val', len(va), 'params', sum(p.numel() for p in net.parameters()), flush=True)
    for ep in range(epochs):
        t0 = time.time()
        perm = rng.permutation(tr)
        tl = 0.0
        for s in range(steps_per):
            x, y, w = batch(perm[s * B:(s + 1) * B], augment=True)
            p = net(x)
            loss = (w * (p - y) ** 2).sum() / (w.sum() * S)
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            tl += loss.item()
            if s % 500 == 0 and s:
                print(f'  step {s}/{steps_per} loss {tl / s:.5f} ({time.time() - t0:.0f} s)', flush=True)
        print(f'epoch {ep + 1}: train {tl / steps_per:.5f} val {val_loss():.5f} ({time.time() - t0:.0f} s)', flush=True)
        save(net, norm, data_dir)
    return net, norm


def save(net, norm, data_dir):
    P = {}
    for i, l in enumerate([net.l1, net.l2, net.l3], 1):
        P[f'w{i}'] = l.weight.detach().numpy().T.copy()
        P[f'b{i}'] = l.bias.detach().numpy().copy()
    np.savez(os.environ.get('MODEL') or os.path.join(data_dir, 'model.npz'), mean=norm[0], std=norm[1], **P)


if __name__ == '__main__':
    torch.set_num_threads(int(os.environ.get('THREADS', 4)))
    train(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 8)
