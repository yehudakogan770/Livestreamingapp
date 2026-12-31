# Trains the meter's two scores (brain/sounds/meter.ts) from meter-data.ts's
# file: which tempo reading (the tempo, its half, double, two thirds or three
# halves) is right, and which of the 16 ways the bar can start. Each is a
# weighted sum of its inputs, chosen by the highest (softmax and
# cross-entropy in training, with a little weight decay). Prints 5-fold
# held-out accuracy, then writes producer/src/brain/sounds/meterWeights.ts
# trained on all of it.
#
#   python3 producer/tools/brain/drums/train_meter.py <meter.json> [more.json ...]

import json
import os
import sys

import numpy as np
import torch

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../src/brain/sounds/meterWeights.ts')
DECAY = float(os.environ.get('DECAY', 1e-3))


def fit(groups, decay=DECAY):
    """groups: (inputs [k x F], index of the right one). Returns weights for the raw inputs."""
    X = np.concatenate([g for g, _ in groups])
    mu, sd = X.mean(0), X.std(0) + 1e-6
    xs = [torch.tensor((g - mu) / sd, dtype=torch.float64) for g, _ in groups]
    ys = [y for _, y in groups]
    w = torch.zeros(X.shape[1], dtype=torch.float64, requires_grad=True)
    opt = torch.optim.LBFGS([w], max_iter=500, line_search_fn='strong_wolfe')

    def closure():
        opt.zero_grad()
        loss = sum(-torch.log_softmax(x @ w, 0)[y] for x, y in zip(xs, ys)) / len(xs) + decay * (w * w).sum()
        loss.backward()
        return loss

    opt.step(closure)
    return w.detach().numpy() / sd


def accuracy(w, groups):
    return float(np.mean([np.argmax(g @ w) == y for g, y in groups])) if groups else 0.0


def main():
    songs = [s for p in sys.argv[1:] for s in json.load(open(p))]
    tempo, phase = [], []
    for s in songs:
        reads = s['reads']
        right = [i for i, r in enumerate(reads) if r['right']]
        if right:
            tempo.append((np.array([r['x'] for r in reads]), right[0]))
        for r in reads:
            if r['right'] and r['phase'] >= 0:
                phase.append((np.array(r['phases']), r['phase']))
    print(len(songs), 'songs:', len(tempo), 'with a right tempo reading,', len(phase), 'bar starts')
    # As it was: the first reading, and phase 0.
    print('before: tempo', f'{np.mean([y == 0 for _, y in tempo]):.3f}')
    rng = np.random.default_rng(1)
    for name, groups in [('tempo', tempo), ('phase', phase)]:
        idx = rng.permutation(len(groups))
        accs = []
        for k in range(5):
            test = set(idx[k::5].tolist())
            w = fit([g for i, g in enumerate(groups) if i not in test])
            accs.append(accuracy(w, [g for i, g in enumerate(groups) if i in test]))
        print(name, '5-fold held-out accuracy', f'{np.mean(accs):.3f}')
    wt = fit(tempo)
    wp = fit(phase)
    print('all: tempo', f'{accuracy(wt, tempo):.3f}', 'phase', f'{accuracy(wp, phase):.3f}')
    nums = lambda a: '[' + ', '.join(f'{float(v):.5g}' for v in a) + ']'
    with open(OUT, 'w') as f:
        f.write("// The meter's weights (meter.ts), written by producer/tools/brain/drums/train_meter.py.\n\n")
        f.write('// prettier-ignore\nexport const METER_WEIGHTS: { tempo: number[]; phase: number[] } = {\n')
        f.write(f'  tempo: {nums(wt)},\n  phase: {nums(wp)},\n}};\n')
    print('wrote', OUT)


if __name__ == '__main__':
    main()
