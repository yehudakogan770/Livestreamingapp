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
import train_stems_v3 as V3

# The stereo Wiener filter's delta, and the mask sharpenings to try it with.
WIENER = float(os.environ.get('WIENER', 0.03))
WIENER_ALPHAS = tuple(float(a) for a in os.environ.get('WIENER_ALPHAS', '').split(',') if a)
GAMMAS = tuple(float(g) for g in os.environ.get('GAMMAS', '').split(',') if g)


def sdr(ref, est):
    num = (ref.astype(np.float64) ** 2).sum()
    den = ((ref.astype(np.float64) - est) ** 2).sum()
    return 10 * np.log10((num + 1e-9) / (den + 1e-9))


def sharpen(masks, alpha):
    """Masks (..., 4, bins) raised to `alpha` (one number, or one per stem) and made to add up to 1 again."""
    a = np.asarray(alpha, np.float64)
    m = masks ** (a[:, None] if a.ndim else a)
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


def wiener(XL, XR, m, delta, power=2.0):
    """Stems' spectra (left, right) by a stereo Wiener filter from bin masks m (T, 4, BINS), as the app makes them.

    Each stem's power in a bin is its share squared times the song's; where it
    sits between left and right is learned over the whole song (a 2 x 2
    covariance per bin); delta keeps a little of the plain share.
    """
    X = np.stack([XL, XR], -1)
    mag2 = (np.abs(XL) ** 2 + np.abs(XR) ** 2) / 2
    v = (m ** power) * mag2[:, None, :]
    I = np.eye(2)[None, None]
    parts = []
    C = np.zeros(XL.shape + (2, 2), complex)
    for j in range(m.shape[1]):
        y = m[:, j, :, None] * X
        R = np.einsum('tbi,tbk->bik', y, y.conj()) / ((np.abs(y) ** 2).sum((0, 2)) / 2 + 1e-12)[:, None, None]
        Pj = v[:, j, :, None, None] * (R[None] + delta * I)
        parts.append(Pj)
        C += Pj
    C += 1e-10 * I
    Ci = np.linalg.inv(C)
    return [np.einsum('tbik,tbk->tbi', Pj @ Ci, X) for Pj in parts]


def apply_wiener(L, R, m, delta):
    XL = F.stft(L)
    XR = F.stft(R)
    Ys = wiener(XL, XR, m, delta)
    return {k: np.stack([F.istft(Ys[i][..., 0], len(L)), F.istft(Ys[i][..., 1], len(R))], 1) for i, k in enumerate(F.STEMS)}


def model_masks(P, norm, L, R, alpha):
    base, _, _ = F.features(L, R)
    bm = V3.predict(P, F.pad_edges(base), norm)  # T, 4, BANDS (the head too, when the model has one)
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
    z = np.load(os.path.join(data_dir, os.environ.get('TEST', 'test') + '.npz'))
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
        if os.environ.get('MODEL_ONLY'):
            # Only the model (the reference ways take as long again).
            runs = {}
        if P is not None:
            for al in alphas:
                runs[f'model a={al}'] = (lambda al=al: apply_masks(L, R, lambda a, b: model_masks(P, norm, L, R, al)))
            for al in WIENER_ALPHAS:
                runs[f'model+wiener a={al}'] = (lambda al=al: apply_wiener(L, R, model_masks(P, norm, L, R, al), WIENER))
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


def load_bin(path):
    """A model file (stems.bin) as weights, input scaling and meta, as the app reads it."""
    import json
    import struct
    b = open(path, 'rb').read()
    magic, hl = struct.unpack('<II', b[:8])
    head = json.loads(b[8:8 + hl])
    data = b[8 + hl:]
    out = {}
    for e in head['entries']:
        shape = e['shape']
        n = int(np.prod(shape))
        if e['type'] == 'i8':
            rows = shape[0]
            sc = np.frombuffer(data, np.float32, rows, e['offset'])
            q = np.frombuffer(data, np.int8, n, e['offset'] + 4 * rows).reshape(rows, -1).astype(np.float32)
            out[e['name']] = (q * sc[:, None]).reshape(shape)
        else:
            out[e['name']] = np.frombuffer(data, np.float32, n, e['offset']).reshape(shape).copy()
    P = {k: (out[k].T if k.startswith('w') else out[k]) for k in ('w1', 'b1', 'w2', 'b2', 'w3', 'b3')}
    # The third version's head (stored as it is, 32-bit) and its dilations.
    P.update({k: v for k, v in out.items() if k[0] in 'cl' and k[1:-1].isdigit()})
    if 'head' in head['meta']:
        P['dil'] = head['meta']['head']['dil']
        if 'lowBands' in head['meta']['head']:
            P['low_bands'] = head['meta']['head']['lowBands']
    return P, (out['mean'], out['std']), head['meta']


if __name__ == '__main__':
    d = sys.argv[1]
    if os.environ.get('BIN'):
        # Measure a model file as shipped (its own context frames).
        Q, norm, meta = load_bin(os.environ['BIN'])
        F.OFFSETS[:] = meta['offsets']
        F.set_bands(meta['bands'])
        F.PAD = max(abs(o) for o in F.OFFSETS)
        if 'wiener' in meta:
            WIENER = meta['wiener']
            WIENER_ALPHAS = (meta['alpha'],)
        evaluate(d, Q, norm, (meta['alpha'],), limit=int(os.environ['LIMIT']) if os.environ.get('LIMIT') else None)
        sys.exit(0)
    mz = np.load(os.environ.get('MODEL') or os.path.join(d, 'model.npz'))
    P = {k: mz[k] for k in mz.files if k not in ('mean', 'std')}
    norm = (mz['mean'], mz['std'])
    Q = T.quantized(P)
    # Each is one number for all stems, or one per stem joined by ':' (drums:bass:vocals:other).
    def alpha_of(a):
        v = tuple(float(x) for x in a.split(':'))
        return v[0] if len(v) == 1 else v

    alphas = tuple(alpha_of(a) for a in os.environ.get('ALPHAS', '1.0,1.5,2.0').split(','))
    table = evaluate(d, Q, norm, alphas)
    if '--write' in sys.argv:
        best = alpha_of(os.environ.get('ALPHA', '1.0'))
        meta = {
            'stems': F.STEMS,
            'bands': F.BANDS,
            'edges': [int(e) for e in F.EDGES],
            'rate': F.RATE,
            'nfft': F.N_FFT,
            'hop': F.HOP,
            'offsets': F.OFFSETS,
            'long': F.LONG,
            **({'head': {'dil': [int(x) for x in P['dil']], 'kernel': 3, **({'lowBands': int(P['low_bands'])} if 'l1w' in P else {})}} if 'c1w' in P else {}),
            'alpha': list(best) if isinstance(best, tuple) else best,
            # Median SDR (dB) over the test mixes; "rest" is vocals and other together.
            'sdr': {
                name: {s: round(v, 2) for s, v in table[key].items()}
                for name, key in [('model', f'model a={best}'), ('dsp', 'dsp (hpss + low band)'), ('ideal', 'ideal band masks')]
            },
        }
        T.save(P, norm, meta, os.environ.get('OUT_BIN') or T.OUT)
