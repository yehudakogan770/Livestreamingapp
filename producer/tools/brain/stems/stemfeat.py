# The stem splitter's spectrogram, bands and features, exactly as the app
# computes them (producer/src/brain/stems/stemFeatures.ts). Keep the two in step.

import os

import numpy as np

RATE = 44100
N_FFT = 2048
HOP = 512
BINS = N_FFT // 2 + 1
# Bands the masks are made in (STEM_BANDS tries others; the app reads them from the model file).
BANDS = int(os.environ.get('STEM_BANDS', 96))
# Frames of context (offsets from the frame being split).
# STEM_OFFSETS tries others (the app reads them from the model file).
OFFSETS = [int(o) for o in os.environ.get('STEM_OFFSETS', '-8,-4,-2,-1,0,1,2,4,8').split(',')]
PAD = max(abs(o) for o in OFFSETS)
LONG = 32
STEMS = ['drums', 'bass', 'vocals', 'other']
FEATURES = BANDS * len(OFFSETS) + BANDS * 2


def hz_to_mel(f):
    return 2595.0 * np.log10(1.0 + f / 700.0)


def mel_to_hz(m):
    return 700.0 * (10 ** (m / 2595.0) - 1.0)


def band_edges():
    """Bin edges of the bands: mel spaced, each at least one bin wide. Band b is bins [e[b], e[b+1])."""
    top = hz_to_mel(RATE / 2)
    e = [0]
    for b in range(1, BANDS):
        want = int(round(mel_to_hz(top * b / BANDS) / (RATE / N_FFT)))
        e.append(max(e[-1] + 1, want))
    e.append(BINS)
    return np.array(e, dtype=np.int64)


EDGES = band_edges()
CENTERS = (EDGES[:-1] + EDGES[1:] - 1) / 2.0


def window():
    n = np.arange(N_FFT)
    return 0.5 - 0.5 * np.cos(2 * np.pi * n / N_FFT)


WIN = window()


def frames_of(n):
    return n // HOP + 1


def stft(x):
    """Complex spectrogram (frames, BINS) of a 1-D signal, frames centered on t*HOP."""
    n = len(x)
    T = frames_of(n)
    p = np.zeros(T * HOP + N_FFT, dtype=np.float64)
    p[N_FFT // 2: N_FFT // 2 + n] = x
    idx = np.arange(N_FFT)[None, :] + HOP * np.arange(T)[:, None]
    return np.fft.rfft(p[idx] * WIN[None, :], axis=1)


def istft(S, n):
    T = S.shape[0]
    frames = np.fft.irfft(S, n=N_FFT, axis=1) * WIN[None, :]
    out = np.zeros(T * HOP + N_FFT)
    for t in range(T):
        out[t * HOP: t * HOP + N_FFT] += frames[t]
    # Hann analysis and synthesis at a quarter hop add up to 1.5.
    return out[N_FFT // 2: N_FFT // 2 + n] / 1.5


def band_power(P):
    """Bin powers (T, BINS) summed into bands (T, BANDS)."""
    c = np.concatenate([np.zeros((P.shape[0], 1)), np.cumsum(P, axis=1)], axis=1)
    return c[:, EDGES[1:]] - c[:, EDGES[:-1]]


def features(L, R):
    """Base features per frame (T, 3*BANDS): log band power, side share, long log power. Then the specs."""
    M = stft((L + R) * 0.5)
    S = stft((L - R) * 0.5)
    pm = band_power(M.real ** 2 + M.imag ** 2)
    ps = band_power(S.real ** 2 + S.imag ** 2)
    mean = max(pm.mean(), 1e-12)
    logp = np.log(pm + 1e-6 * mean) - np.log(mean)
    side = ps / (pm + ps + 1e-6 * mean)
    # The average of the log power over +-LONG frames.
    T = logp.shape[0]
    c = np.concatenate([np.zeros((1, BANDS)), np.cumsum(logp, axis=0)], axis=0)
    lo = np.clip(np.arange(T) - LONG, 0, T)
    hi = np.clip(np.arange(T) + LONG + 1, 0, T)
    longp = (c[hi] - c[lo]) / (hi - lo)[:, None]
    return np.concatenate([logp, side, longp], axis=1).astype(np.float32), pm, mean


def context(base, idx):
    """Network inputs for frames `idx` of a base array padded by PAD frames at each end."""
    parts = [base[idx + o, :BANDS] for o in OFFSETS]
    parts.append(base[idx, BANDS:3 * BANDS])
    return np.concatenate(parts, axis=1)


def pad_edges(base):
    return np.concatenate([np.repeat(base[:1], PAD, 0), base, np.repeat(base[-1:], PAD, 0)], axis=0)


def band_to_bins(m):
    """Masks per band (T, BANDS) to masks per bin (T, BINS), linear between band centers."""
    return m[:, _LO] * (1 - _W) + m[:, _HI] * _W


def _interp_table():
    k = np.arange(BINS, dtype=np.float64)
    hi = np.clip(np.searchsorted(CENTERS, k), 1, BANDS - 1)
    lo = hi - 1
    w = np.clip((k - CENTERS[lo]) / (CENTERS[hi] - CENTERS[lo]), 0, 1)
    return lo, hi, w


_LO, _HI, _W = _interp_table()


def set_bands(n):
    """Use n bands from here on (as a model file says)."""
    global BANDS, FEATURES, EDGES, CENTERS, _LO, _HI, _W
    BANDS = n
    FEATURES = BANDS * len(OFFSETS) + BANDS * 2
    EDGES = band_edges()
    CENTERS = (EDGES[:-1] + EDGES[1:] - 1) / 2.0
    _LO, _HI, _W = _interp_table()
