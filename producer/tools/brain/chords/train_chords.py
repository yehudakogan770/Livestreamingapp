# Trains the chord model (chords.ts) on chord-data.ts's output and writes
# chordWeights.ts: the beat model (the same small network for every root:
# 26 inputs turned to the root -> 32 -> 32 -> 7 kinds; a softmax over the
# 84 chords), then the key's score (a softmax over the 24 keys, from
# keyFeatures), then the Viterbi's costs (a change on each place in the bar,
# a chord outside the key), chosen on the held-out songs.
#
#   python3 producer/tools/brain/chords/train_chords.py <held-out.json> <train.json> [more train.json ...]
#
# PyTorch on the CPU, about a minute.

import itertools
import json
import os
import sys

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.environ.get('OUT') or os.path.normpath(os.path.join(HERE, '../../../src/brain/sounds/chordWeights.ts'))
KINDS = ['maj', 'min', '7', 'maj7', 'min7', 'dim', 'sus4', 'm7b5']
K = len(KINDS)
S = 12 * K
# chord-data.ts writes FALL numbers a beat; the model reads the first F (26: the
# music and bass pitch classes and levels; 38: and the music held through the
# beat; 50: and the music held from frame to frame).
FALL = 50
F = int(os.environ.get('F', 38))
# Where the key's score looks for the tonic starting things: the sections' first beats (STARTS=sections) or every 4th bar's.
STARTS = os.environ.get('STARTS', 'phrases')
H = int(os.environ.get('H', 32))
EPOCHS = int(os.environ.get('EPOCHS', 40))
TONES = {'maj': [0, 4, 7], 'min': [0, 3, 7], '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'min7': [0, 3, 7, 10], 'dim': [0, 3, 6], 'sus4': [0, 5, 7], 'm7b5': [0, 3, 6, 10]}
MAJOR = [0, 2, 4, 5, 7, 9, 11]
MINOR = [0, 2, 3, 5, 7, 8, 10]


def load(paths):
    songs = []
    for p in paths:
        songs += json.load(open(p))
    for s in songs:
        s['x'] = np.array(s['x'], np.float32).reshape(-1, FALL)[:, :F]
        s['label'] = np.array(s['label'], np.int64)
    return songs


def turn(x):
    """(beats, F) -> (beats, 12 roots, F): every pitch class counted from each root."""
    idx = (np.arange(12)[:, None] + np.arange(12)[None, :]) % 12  # [root, k] -> k + root
    music = x[:, :12][:, idx]
    bass = x[:, 12:24][:, idx]
    lv = np.repeat(x[:, None, 24:26], 12, 1)
    more = [x[:, g:g + 12][:, idx] for g in range(26, x.shape[1], 12)]
    return np.concatenate([music, bass, lv, *more], 2)


def in_key(root, kind, key_root, minor):
    steps = MINOR if minor else MAJOR
    st = {(s + key_root) % 12 for s in steps}
    if all((root + t) % 12 in st for t in TONES[KINDS[kind]]):
        return True
    return minor and (root - key_root) % 12 == 7 and kind in (0, 2)


IN_KEY = np.zeros((24, S), bool)
for kr in range(12):
    for m in range(2):
        for c in range(S):
            IN_KEY[m * 12 + kr, c] = in_key(c // K, c % K, kr, m == 1)


def viterbi(lp, place, change, key_idx, out_of_key):
    B = len(lp)
    bonus = np.zeros(S) if key_idx is None else np.where(IN_KEY[key_idx], 0.0, -out_of_key)
    score = lp[0] + bonus
    back = np.zeros((B, S), np.int64)
    for i in range(1, B):
        cost = change[place[i] & 3]
        best = int(np.argmax(score))
        move = score[best] - cost
        from_ = np.where(score >= move, np.arange(S), best)
        score = np.maximum(score, move) + lp[i] + bonus
        back[i] = from_
    c = int(np.argmax(score))
    path = [0] * B
    for i in range(B - 1, -1, -1):
        path[i] = c
        c = back[i, c]
    return path


KEYX = os.environ.get('KEYX', '1') == '1'


def phrase_grid(s):
    """Every 4th bar's first beat, counted from where most of the found sections start (their bar mod 4)."""
    votes = [0, 0, 0, 0]
    for b in s['sections']:
        if 0 < b < len(s['bars']):
            votes[b % 4] += 1
    o = int(np.argmax(votes)) if any(votes) else 0
    return [b for i, b in enumerate(s['bars']) if i % 4 == o]


def key_features(path, starts, key_root, minor, profile, grid=None):
    n = max(1, len(path))
    tonic = four = five = other = out = 0

    def is_tonic(c):
        return (c // K - key_root) % 12 == 0 and (c % K) in ((1, 4) if minor else (0, 3))

    for c in path:
        rel = (c // K - key_root) % 12
        if is_tonic(c):
            tonic += 1
        elif not in_key(c // K, c % K, key_root, minor):
            out += 1
        elif rel == 5:
            four += 1
        elif rel == 7:
            five += 1
        else:
            other += 1
    st = sum(1 for s in starts if s < len(path) and is_tonic(path[s]))
    first = 1 if path and is_tonic(path[0]) else 0
    last = 1 if path and is_tonic(path[-1]) else 0
    x = [tonic / n, four / n, five / n, other / n, out / n, st / max(1, len(starts)), first, last, profile, 1 if minor else 0]
    if grid is not None:
        x.append(sum(1 for g in grid if g < len(path) and is_tonic(path[g])) / max(1, len(grid)))
    return x


def all_key_features(path, s):
    if STARTS == 'sections':
        starts = [s['bars'][b] for b in s['sections'] if b < len(s['bars'])]
    else:
        starts = [b for i, b in enumerate(s['bars']) if i % 4 == 0]
    grid = phrase_grid(s) if KEYX else None
    return np.array([key_features(path, starts, r, m == 1, s['profile'][m * 12 + r], grid) for m in range(2) for r in range(12)], np.float32)


def best_key(kw, path, s):
    sc = all_key_features(path, s) @ kw
    return int(np.argmax(sc))


def main():
    held = load([sys.argv[1]])
    train = load(sys.argv[2:])
    xt = np.concatenate([s['x'][s['label'] >= 0] for s in train])
    yt = np.concatenate([s['label'][s['label'] >= 0] for s in train])
    xv = np.concatenate([s['x'][s['label'] >= 0] for s in held])
    yv = np.concatenate([s['label'][s['label'] >= 0] for s in held])
    print('beats', len(xt), 'held out', len(xv), 'kinds', np.bincount(yt % K, minlength=K))
    tt = turn(xt)
    mean = tt.reshape(-1, F).mean(0)
    std = tt.reshape(-1, F).std(0) + 1e-3
    torch.manual_seed(0)
    Xt = torch.tensor((tt - mean) / std)
    Yt = torch.tensor(yt)
    Xv = torch.tensor((turn(xv) - mean) / std)
    Yv = torch.tensor(yv)
    net = torch.nn.Sequential(torch.nn.Linear(F, H), torch.nn.ReLU(), torch.nn.Linear(H, H), torch.nn.ReLU(), torch.nn.Linear(H, K))
    opt = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, EPOCHS)
    lossf = torch.nn.CrossEntropyLoss(label_smoothing=0.02)
    logits = lambda X: net(X).reshape(len(X), S)
    best = (1e9, None)
    for ep in range(EPOCHS):
        net.train()
        perm = torch.randperm(len(Xt))
        for i in range(0, len(Xt), 256):
            idx = perm[i:i + 256]
            opt.zero_grad()
            lossf(logits(Xt[idx]), Yt[idx]).backward()
            opt.step()
        sched.step()
        net.eval()
        with torch.no_grad():
            pv = logits(Xv)
            lv = lossf(pv, Yv).item()
            p = pv.argmax(1)
            acc = (p == Yv).float().mean().item()
            racc = (p // K == Yv // K).float().mean().item()
        if ep % 5 == 4:
            print(ep + 1, f'held-out loss {lv:.4f} beat exact {acc:.3f} root {racc:.3f}', flush=True)
        if lv < best[0]:
            best = (lv, {k: v.clone() for k, v in net.state_dict().items()})
    net.load_state_dict(best[1])
    net.eval()

    def lps(songs):
        with torch.no_grad():
            for s in songs:
                lg = logits(torch.tensor((turn(s['x']) - mean) / std))
                s['lp'] = torch.log_softmax(lg, 1).numpy().astype(np.float64)

    lps(train)
    lps(held)

    # The key's score, on paths read without a key.
    change0 = [3.0, 6.0, 4.5, 6.0]

    def key_data(songs, change, ook, kw=None):
        xs, ys = [], []
        for s in songs:
            path = viterbi(s['lp'], s['place'], change, None, ook)
            if kw is not None:
                path = viterbi(s['lp'], s['place'], change, best_key(kw, path, s), ook)
            xs.append(all_key_features(path, s))
            ys.append((12 if s['key']['scale'] == 'minor' else 0) + s['key']['root'])
        return np.stack(xs), np.array(ys)

    def fit_key(xs, ys):
        X = torch.tensor(xs)
        Y = torch.tensor(ys)
        w = torch.zeros(X.shape[2], requires_grad=True)
        o = torch.optim.Adam([w], 0.05)
        for _ in range(600):
            o.zero_grad()
            l = torch.nn.functional.cross_entropy(X @ w, Y) + 1e-3 * (w ** 2).sum()
            l.backward()
            o.step()
        return w.detach().numpy().astype(np.float64)

    xs, ys = key_data(train, change0, 1.0)
    kw = fit_key(xs, ys)
    xs2, ys2 = key_data(train, change0, 1.0, kw)
    kw = fit_key(np.concatenate([xs, xs2]), np.concatenate([ys, ys2]))
    print('key weights', np.round(kw, 3))

    def run(songs, change, ook, kw):
        ok = tot = ex = rt = 0
        for s in songs:
            path = viterbi(s['lp'], s['place'], change, None, ook)
            k = best_key(kw, path, s)
            path = viterbi(s['lp'], s['place'], change, k, ook)
            k = best_key(kw, path, s)
            ok += k == (12 if s['key']['scale'] == 'minor' else 0) + s['key']['root']
            lab = s['label']
            m = lab >= 0
            p = np.array(path)
            ex += (p[m] == lab[m]).sum()
            rt += (p[m] // K == lab[m] // K).sum()
            tot += m.sum()
        return ok / len(songs), ex / tot, rt / tot

    print('held out, plain argmax: exact', np.mean([(s['lp'].argmax(1) == s['label'])[s['label'] >= 0].mean() for s in held]).round(3))
    best = None
    for c0, c2, c13, ook in itertools.product([0.25, 0.5, 1, 1.5], [1.5, 2, 3], [5, 6.5, 8], [0, 0.25, 0.5]):
        change = [c0, c13, c2, c13]
        r = run(held, change, ook, kw)
        if best is None or r[1] + 0.2 * r[0] > best[0][1] + 0.2 * best[0][0]:
            best = (r, change, ook)
    print('held out: key %.3f exact %.3f root %.3f' % best[0], 'change', best[1], 'out of key', best[2])
    _, change, ook = best
    xs, ys = key_data(train, change, ook)
    xs2, ys2 = key_data(train, change, ook, kw)
    kw = fit_key(np.concatenate([xs, xs2]), np.concatenate([ys, ys2]))
    print('again: held out: key %.3f exact %.3f root %.3f' % run(held, change, ook, kw), 'train: key %.3f exact %.3f root %.3f' % run(train, change, ook, kw))

    sd = {k: v.numpy() for k, v in net.state_dict().items()}
    layers = [(sd['0.weight'], sd['0.bias']), (sd['2.weight'], sd['2.bias']), (sd['4.weight'], sd['4.bias'])]

    def nums(a):
        return '[' + ','.join(f'{float(v):.5g}' for v in np.asarray(a).ravel()) + ']'

    with open(OUT, 'w') as f:
        f.write("// The chord model's weights (chords.ts), written by producer/tools/brain/chords/train_chords.py.\n\n")
        f.write('export interface ChordWeights {\n  mean: number[];\n  std: number[];\n  layers: { w: number[]; b: number[] }[];\n')
        f.write('  /** The Viterbi\'s costs: a change on each place in the bar (log), and a chord outside the key. */\n')
        f.write('  path: { change: number[]; outOfKey: number };\n  /** The key score\'s weights (keyFeatures). */\n  key: number[];\n}\n\n')
        f.write('// prettier-ignore\nexport const CHORD_WEIGHTS: ChordWeights = {\n')
        f.write(f'  mean: {nums(mean)},\n  std: {nums(std)},\n  layers: [\n')
        for w, b in layers:
            f.write(f'    {{ w: {nums(w)}, b: {nums(b)} }},\n')
        f.write(f'  ],\n  path: {{ change: {nums(change)}, outOfKey: {ook:g} }},\n  key: {nums(kw)},\n}};\n')
    print('wrote', OUT)


if __name__ == '__main__':
    main()
