# Trains Audio to notes' onset model (brain/notes/melody.ts) on
# onset-data.ts's output and writes its weights file for the app.
#
#   python3 producer/tools/brain/notes/train_onsets.py <train> <held-out>
#
# A small network (inputs -> 32 -> 16 -> a note starts here, ReLU, a
# sigmoid), AdamW, 40 epochs (cosine); the weights kept are those of the
# epoch with the lowest held-out loss. PyTorch on the CPU, a minute or two.

import os
import sys

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '../../../src/brain/notes/onsetWeights.ts'))
N_IN = 91
EPOCHS = int(os.environ.get('EPOCHS', 40))


def load(path):
    x = np.fromfile(path + '.x', np.float32).reshape(-1, N_IN)
    y = np.fromfile(path + '.y', np.uint8).astype(np.float32)[:, None]
    return x, y


def main():
    xt, yt = load(sys.argv[1])
    xv, yv = load(sys.argv[2])
    mean = xt.mean(0)
    std = xt.std(0) + 1e-3
    torch.manual_seed(0)
    Xt, Yt = torch.tensor((xt - mean) / std), torch.tensor(yt)
    Xv, Yv = torch.tensor((xv - mean) / std), torch.tensor(yv)
    net = torch.nn.Sequential(torch.nn.Linear(N_IN, 32), torch.nn.ReLU(), torch.nn.Dropout(0.1), torch.nn.Linear(32, 16), torch.nn.ReLU(), torch.nn.Linear(16, 1))
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, EPOCHS)
    lossf = torch.nn.BCEWithLogitsLoss()
    best = (1e9, None, 0)
    for ep in range(EPOCHS):
        net.train()
        perm = torch.randperm(len(Xt))
        for i in range(0, len(Xt), 1024):
            idx = perm[i:i + 1024]
            opt.zero_grad()
            lossf(net(Xt[idx]), Yt[idx]).backward()
            opt.step()
        sched.step()
        net.eval()
        with torch.no_grad():
            pv = net(Xv)
            lv = lossf(pv, Yv).item()
            p = (pv > 0).float()
            f1 = (2 * (p * Yv).sum() / (p.sum() + Yv.sum() + 1e-9)).item()
        if ep % 5 == 4:
            print(ep + 1, f'held-out loss {lv:.4f}', f'F1 {f1:.3f}', flush=True)
        if lv < best[0]:
            best = (lv, {k: v.clone() for k, v in net.state_dict().items()}, f1)
    print('kept: held-out loss', f'{best[0]:.4f}', 'F1 per reading', f'{best[2]:.3f}')
    sd = {k: v.numpy() for k, v in best[1].items()}
    layers = [(sd['0.weight'], sd['0.bias']), (sd['3.weight'], sd['3.bias']), (sd['5.weight'], sd['5.bias'])]

    def nums(a):
        return '[' + ','.join(f'{float(v):.5g}' for v in np.asarray(a).ravel()) + ']'

    with open(OUT, 'w') as f:
        f.write("// The onset model's weights (melody.ts), written by producer/tools/brain/notes/train_onsets.py.\n")
        f.write("import type { StepWeights } from '../sounds/drumSteps';\n\n// prettier-ignore\n")
        f.write('export const ONSET_WEIGHTS: StepWeights = {\n')
        f.write(f'  mean: {nums(mean)},\n  std: {nums(std)},\n  layers: [\n')
        for w, b in layers:
            f.write(f'    {{ w: {nums(w)}, b: {nums(b)} }},\n')
        f.write('  ],\n};\n')
    print('wrote', OUT)


if __name__ == '__main__':
    main()
