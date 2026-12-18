# Measures the stem splitter on the held-out test mixes (sounds and kits it
# never learned from) as SDR (signal-to-distortion ratio, dB, higher is
# better), beside plain DSP ways of splitting, and the best the band masks
# could ever do (the "ideal" masks, made from the true stems).
#
#   python3 producer/tools/brain/stems/eval_stems.py <data-dir> [--write]
#
# --write also writes producer/src/brain/weights/stems.bin with the numbers.

import os
import sys

import numpy as np
from scipy.ndimage import median_filter

import stemfeat as F
import train_stems as T

GAMMAS = tuple(float(g) for g in os.environ.get('GAMMAS', '').split(',') if g)


def sdr(ref, est):
    num = (ref.astype(np.float64) ** 2).sum()
    den = ((ref.astype(np.float64) - est) ** 2).sum()
    return 10 * np.log10((num + 1e-9) / (den + 1e-9))


def sharpen(masks, alpha):
    """Masks (..., 4, bins) raised to `alpha` and made to add up to 1 again."""
    m = masks ** alpha
    return m / (m.sum(-2, keepdims=True) + 1e-9)


def apply_masks(L, R, mask_fn):
    """Stems from per-bin masks: mask_fn(XL, XR) -> (T, 4, BINS)."""
    XL = F.stft(L)
    XR = F.stft(R)
    m = mask_fn(XL, XR)
    out = {}
    for i, k in enumerate(F.STEMS):
        out[k] = np.stack([F.istft(XL * m[:, i], len(L)), F.istft(XR * m[:, i], len(R))], 1)
    return out


def model_masks(P, norm, L, R, alpha):
    base, _, _ = F.features(L, R)
    bm = T.predict(P, F.pad_edges(base), norm)  # T, 4, BANDS
    m = np.stack([F.band_to_bins(bm[:, i]) for i in range(4)], 1)
    return sharpen(m, alpha)


def percussive_ratio(XL, XR, k=17):
    M = np.abs((XL + XR) / 2)
    H = median_filter(M, size=(k, 1), mode='nearest')
    Pm = median_filter(M, size=(1, k), mode='nearest')
    return Pm ** 2 / (H ** 2 + Pm ** 2 + 1e-12)


def model_hpss_masks(P, norm, L, R, XL, XR, alpha, gamma):
    """The model's masks sharpened per bin by how percussive each bin is."""
    m = model_masks(P, norm, L, R, 1.0)
    pr = percussive_ratio(XL, XR)
    f = np.stack([pr, 1 - pr, 1 - pr, 1 - pr], 1) ** gamma + 0.05
    return sharpen(m * f, alpha)


def hpss_masks(XL, XR, low_hz=160):
    M = np.abs((XL + XR) / 2)
    H = median_filter(M, size=(17, 1), mode='nearest')
    Pm = median_filter(M, size=(1, 17), mode='nearest')
    mp = Pm ** 2 / (H ** 2 + Pm ** 2 + 1e-12)
    mh = 1 - mp
    f = np.arange(F.BINS) * F.RATE / F.N_FFT
    low = 1 / (1 + (f / low_hz) ** 8)
    out = np.zeros((M.shape[0], 4, F.BINS))
    out[:, 0] = mp
    out[:, 1] = mh * low[None, :]
    out[:, 3] = mh * (1 - low[None, :])
    return out


def ideal_masks(stems, XL, XR):
    pw = []
    for k in F.STEMS:
        a = F.stft(stems[k][:, 0].astype(np.float64))
        b = F.stft(stems[k][:, 1].astype(np.float64))
        pw.append(F.band_power(np.abs(a) ** 2 + np.abs(b) ** 2))
    pw = np.stack(pw, 1)
    bm = pw / (pw.sum(1, keepdims=True) + 1e-12)
    return np.stack([F.band_to_bins(bm[:, i]) for i in range(4)], 1)


def score(est, stems, silent):
    r = {}
    for k in F.STEMS:
        if not silent[k]:
            r[k] = sdr(stems[k], est[k])
    rest_ref = stems['vocals'].astype(np.float64) + stems['other']
    if not (silent['vocals'] and silent['other']):
        r['rest'] = sdr(rest_ref, est['vocals'] + est['other'])
    return r


def evaluate(data_dir, P=None, norm=None, alphas=(1.0,), limit=None):
    z = np.load(os.path.join(data_dir, 'test.npz'))
    n = len(z['mix']) if limit is None else min(limit, len(z['mix']))
    methods = {}
    for c in range(n):
        mix = z['mix'][c].astype(np.float64)
        L, R = mix[:, 0], mix[:, 1]
        stems = {k: z[k][c].astype(np.float64) for k in F.STEMS}
        silent = {k: (stems[k] ** 2).mean() < 1e-7 for k in F.STEMS}
        runs = {
            'mix as is': lambda: {k: mix * (1.0 if k == 'other' else 0.0) for k in F.STEMS},
            'dsp (hpss + low band)': lambda: apply_masks(L, R, hpss_masks),
            'ideal band masks': lambda: apply_masks(L, R, lambda a, b: ideal_masks(stems, a, b)),
        }
        if P is not None:
            for al in alphas:
                runs[f'model a={al}'] = (lambda al=al: apply_masks(L, R, lambda a, b: model_masks(P, norm, L, R, al)))
            for ga in GAMMAS:
                runs[f'model+hpss g={ga}'] = (lambda ga=ga: apply_masks(L, R, lambda a, b: model_hpss_masks(P, norm, L, R, a, b, 1.0, ga)))
        for name, fn in runs.items():
            res = score(fn(), stems, silent)
            for k, v in res.items():
                methods.setdefault(name, {}).setdefault(k, []).append(v)
    table = {}
    for name, res in methods.items():
        table[name] = {k: float(np.median(v)) for k, v in res.items()}
        print(f'{name:24s} ' + '  '.join(f'{k} {np.median(v):6.2f} (mean {np.mean(v):5.2f})' for k, v in res.items()))
    return table


if __name__ == '__main__':
    d = sys.argv[1]
    mz = np.load(os.path.join(d, 'model.npz'))
    P = {k: mz[k] for k in ('w1', 'b1', 'w2', 'b2', 'w3', 'b3')}
    norm = (mz['mean'], mz['std'])
    Q = T.quantized(P)
    alphas = tuple(float(a) for a in os.environ.get('ALPHAS', '1.0,1.5,2.0').split(','))
    table = evaluate(d, Q, norm, alphas)
    if '--write' in sys.argv:
        best = float(os.environ.get('ALPHA', '1.0'))
        meta = {
            'stems': F.STEMS,
            'bands': F.BANDS,
            'edges': [int(e) for e in F.EDGES],
            'rate': F.RATE,
            'nfft': F.N_FFT,
            'hop': F.HOP,
            'offsets': F.OFFSETS,
            'long': F.LONG,
            'alpha': best,
            # Median SDR (dB) over the test mixes; "rest" is vocals and other together.
            'sdr': {
                name: {s: round(v, 2) for s, v in table[key].items()}
                for name, key in [('model', f'model a={best}'), ('dsp', 'dsp (hpss + low band)'), ('ideal', 'ideal band masks')]
            },
        }
        T.save(P, norm, meta)
