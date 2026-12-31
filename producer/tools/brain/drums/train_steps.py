# Trains the drum-step model (`drums`) or the bass-step model (`bass`) on
# step-data.ts's output and writes its weights file for the app.
#
#   python3 producer/tools/brain/drums/train_steps.py drums <train> <held-out>
#   python3 producer/tools/brain/drums/train_steps.py bass <train> <held-out>
#
# A small network (inputs -> 32 -> 32 -> answers, ReLU, a sigmoid for each
# answer), AdamW, 60 epochs (cosine); the weights kept are those of the epoch
# with the lowest held-out loss. PyTorch on the CPU, about a minute.

import os
import sys

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '../../../src/brain/sounds'))
KINDS = {
    # name: (inputs, answers, data suffix, weights file, constant, what)
    'drums': (54, 4, '', 'drumStepsWeights.ts', 'DRUM_STEP_WEIGHTS', "The drum-step model's weights (drumSteps.ts)"),
    'bass': (14, 1, 'b', 'bassStepsWeights.ts', 'BASS_STEP_WEIGHTS', "The bass-step model's weights (bassSteps.ts)"),
}
H = int(os.environ.get('H', 32))
EPOCHS = int(os.environ.get('EPOCHS', 60))


def load(path, kind):
    n_in, n_out, sfx = KINDS[kind][:3]
    x = np.fromfile(f'{path}.{sfx}x', np.float32).reshape(-1, n_in)
    y = np.fromfile(f'{path}.{sfx}y', np.uint8).reshape(-1, n_out).astype(np.float32)
    return x, y


def main():
    kind, train, held = sys.argv[1], sys.argv[2], sys.argv[3]
    n_in, n_out, _, file, const, what = KINDS[kind]
    xt, yt = load(train, kind)
    xv, yv = load(held, kind)
    mean = xt.mean(0)
    std = xt.std(0) + 1e-3
    # The last four inputs say where the step is in its beat (one of four): kept as they are.
    mean[-4:] = 0
    std[-4:] = 1
    torch.manual_seed(0)
    Xt = torch.tensor((xt - mean) / std)
    Yt = torch.tensor(yt)
    Xv = torch.tensor((xv - mean) / std)
    Yv = torch.tensor(yv)
    net = torch.nn.Sequential(
        torch.nn.Linear(n_in, H), torch.nn.ReLU(), torch.nn.Dropout(0.1), torch.nn.Linear(H, H), torch.nn.ReLU(), torch.nn.Linear(H, n_out)
    )
    opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, EPOCHS)
    lossf = torch.nn.BCEWithLogitsLoss()
    best = (1e9, None, None)
    for ep in range(EPOCHS):
        net.train()
        perm = torch.randperm(len(Xt))
        for i in range(0, len(Xt), 512):
            idx = perm[i:i + 512]
            opt.zero_grad()
            lossf(net(Xt[idx]), Yt[idx]).backward()
            opt.step()
        sched.step()
        net.eval()
        with torch.no_grad():
            pv = net(Xv)
            lv = lossf(pv, Yv).item()
            p = (pv > 0).float()
            f1 = [(2 * (p[:, k] * Yv[:, k]).sum() / (p[:, k].sum() + Yv[:, k].sum() + 1e-9)).item() for k in range(n_out)]
        if ep % 5 == 4:
            print(ep + 1, f'held-out loss {lv:.4f}', 'F1 ' + ' '.join(f'{v:.3f}' for v in f1), flush=True)
        if lv < best[0]:
            best = (lv, {k: v.clone() for k, v in net.state_dict().items()}, f1)
    print('kept: held-out loss', f'{best[0]:.4f}', 'F1 per step', ' '.join(f'{v:.3f}' for v in best[2]))
    sd = {k: v.numpy() for k, v in best[1].items()}
    layers = [(sd['0.weight'], sd['0.bias']), (sd['3.weight'], sd['3.bias']), (sd['5.weight'], sd['5.bias'])]

    def nums(a):
        return '[' + ','.join(f'{float(v):.5g}' for v in np.asarray(a).ravel()) + ']'

    with open(os.path.join(OUT, file), 'w') as f:
        f.write(f'// {what}, written by producer/tools/brain/drums/train_steps.py.\n')
        f.write("import type { StepWeights } from './drumSteps';\n\n// prettier-ignore\n")
        f.write(f'export const {const}: StepWeights = {{\n')
        f.write(f'  mean: {nums(mean)},\n  std: {nums(std)},\n  layers: [\n')
        for w, b in layers:
            f.write(f'    {{ w: {nums(w)}, b: {nums(b)} }},\n')
        f.write('  ],\n};\n')
    print('wrote', file)


if __name__ == '__main__':
    main()
