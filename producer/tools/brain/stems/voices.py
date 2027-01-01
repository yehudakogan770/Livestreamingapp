# Made-up voices for the stem splitter's training and test mixes (make_mixes.py
# with VOICES=2): no recordings, every voice is synthesized here.
#
# A voice is a glottal source (harmonics with a spectral tilt, jitter and
# shimmer, breath noise pulsed with each cycle) through a vocal tract (five
# formants that move from vowel to vowel and through consonants, a singer's
# formant, a nose), then consonant bursts and hiss on top. What it sings is a
# score of syllables, so doubles and harmonies sing the same words:
#
# - sung lines (vibrato, scoops, slides, legato, breaths between phrases),
#   sometimes hard-tuned (the pitch jumps to each note, no vibrato);
# - rap and talk (speech rhythm and pitch, short vowels, many consonants);
# - EDM vocal chops (short syllables re-pitched to the scale, gated,
#   stuttered, sometimes reversed);
# - doubles, harmonies and ad-libs, then a vocal chain (high-pass,
#   saturation, tempo delay throws, reverb is added by make_mixes.py).
#
# Held-out voices: the test mixes' voices are drawn from other settings than
# the training ones (other vowels; formant size, vibrato, tilt, breath and
# pitch from the gaps between the training ranges), so the test measures
# voices the model never heard.

import numpy as np
from scipy.signal import butter, sosfilt

SR = 44100
HOP = 256
NFFT = 1024

# Vowel formants (F1-F5, Hz, for an adult male tract). Training voices sing set A, test voices set B.
VOWELS_A = [
    (730, 1090, 2440, 3400, 4200),  # a
    (530, 1840, 2480, 3500, 4300),  # e
    (270, 2290, 3010, 3600, 4400),  # i
    (570, 840, 2410, 3300, 4100),  # o
    (300, 870, 2240, 3300, 4100),  # u
    (660, 1720, 2410, 3400, 4200),  # ae
    (520, 1190, 2390, 3400, 4200),  # uh
]
VOWELS_B = [
    (580, 1800, 2550, 3500, 4300),  # eh
    (590, 880, 2540, 3300, 4100),  # aw
    (440, 1020, 2240, 3300, 4100),  # oo (book)
    (390, 1990, 2550, 3600, 4400),  # ih
    (280, 1650, 2150, 3300, 4200),  # y (French u)
    (400, 1500, 2300, 3300, 4200),  # oe
    (710, 1100, 2540, 3400, 4200),  # ah
]


def _pick(rng, lo, hi, test, bins=6):
    """A value in [lo, hi]: training voices from the even sixths of the range, test voices from the odd ones."""
    b = int(rng.integers(0, bins // 2)) * 2 + (1 if test else 0)
    return lo + (hi - lo) * (b + rng.random()) / bins


class Voice:
    def __init__(self, rng, test, kind=None):
        self.test = test
        self.vowels = VOWELS_B if test else VOWELS_A
        kind = kind or rng.choice(['male', 'female', 'female', 'high'])
        self.kind = kind
        # Formant size (vocal tract length) and the pitch the voice sits at.
        k = {'male': (0.92, 1.08), 'female': (1.08, 1.24), 'high': (1.2, 1.38)}[kind]
        self.k = _pick(rng, *k, test)
        self.base = {'male': 50, 'female': 60, 'high': 64}[kind] + int(rng.integers(0, 5))
        self.tilt = _pick(rng, 0.9, 2.1, test)  # harmonic h at h^-tilt: lower is brighter
        self.ripple = rng.uniform(0, 0.6)
        self.oq = rng.uniform(0.3, 0.8)
        self.breath = _pick(rng, 0.0, 0.35, test) ** 1.5
        self.jitter = rng.uniform(0.002, 0.012)
        self.shimmer = rng.uniform(0.02, 0.12)
        self.vib_rate = _pick(rng, 4.2, 7.0, test)
        self.vib_depth = rng.uniform(0.05, 0.8)
        self.vib_delay = rng.uniform(0.05, 0.5)
        self.ring = rng.uniform(0, 1.2) if kind != 'male' or rng.random() < 0.6 else 0.0  # singer's formant
        self.ring_f = rng.uniform(2700, 3300) * (1 + (self.k - 1) * 0.5)
        self.bw = rng.uniform(0.7, 1.5)  # formant bandwidths
        self.gains = np.array([1.0, rng.uniform(0.5, 0.95), rng.uniform(0.25, 0.6), rng.uniform(0.1, 0.35), rng.uniform(0.05, 0.25)])
        self.nasal = rng.uniform(0, 0.4)
        self.sib = rng.uniform(0.5, 1.5)  # how strong the s and t are


# ---- A score: syllables in time ------------------------------------------------------------------

CONS = ['s', 'sh', 'f', 't', 'k', 'p', 'h', 'm', 'n', 'l', 'd', 'ch', '']


def _syll(rng, voice, t0, dur, notes, onset_p=0.6, coda_p=0.25):
    """notes: list of (time from start, pitch in semitones MIDI) the syllable's pitch goes through."""
    v1 = int(rng.integers(0, len(voice.vowels)))
    v2 = v1 if rng.random() < 0.65 else int(rng.integers(0, len(voice.vowels)))
    return {
        't0': t0,
        'dur': dur,
        'notes': notes,
        'v1': v1,
        'v2': v2,
        'on': CONS[int(rng.integers(0, len(CONS)))] if rng.random() < onset_p else '',
        'coda': rng.choice(['s', 't', 'k', 'n', 'm', 'sh', 'f', 'd']) if rng.random() < coda_p else '',
        'amp': rng.uniform(0.6, 1.0),
    }


def sung_score(song, rng, voice, n_samples, legato=None):
    """A sung melody in the song's key: phrases of notes with breaths between."""
    out = []
    step = song.step
    t = rng.uniform(0, 1.0)
    deg = int(rng.integers(0, 5))
    legato = rng.random() < 0.4 if legato is None else legato
    total = n_samples / SR
    while t < total - 0.1:
        # One phrase.
        phrase_end = t + rng.uniform(1.0, 4.0)
        while t < min(phrase_end, total - 0.1):
            length = float(rng.choice([1, 1, 2, 2, 2, 3, 4, 6, 8])) * step
            deg = int(np.clip(deg + rng.integers(-2, 3), -3, 10))
            note = voice.base + song.root % 12 + song.scale[deg % 7] + 12 * (deg // 7)
            notes = [(0.0, note)]
            if rng.random() < 0.2 and length > 2 * step:
                # A run: two or three notes on one vowel (melisma).
                for j in range(1, int(rng.integers(2, 4))):
                    d2 = int(np.clip(deg + rng.integers(-2, 3), -3, 10))
                    notes.append((length * j / 3, voice.base + song.root % 12 + song.scale[d2 % 7] + 12 * (d2 // 7)))
            dur = length * (rng.uniform(0.9, 1.0) if legato else rng.uniform(0.55, 0.95))
            out.append(_syll(rng, voice, t, dur, notes))
            t += length
        t += float(rng.choice([1, 2, 2, 4, 6])) * step
    return out


def rap_score(song, rng, voice, n_samples, talk=False):
    """Rap or talk: speech rhythm on the grid (or loose, for talk), speech pitch falling over each phrase."""
    out = []
    step = song.step
    total = n_samples / SR
    mean = voice.base - (5 if not talk else 7) + rng.uniform(-2, 2)
    t = rng.uniform(0, 0.6)
    while t < total - 0.1:
        n_syl = int(rng.integers(4, 16))
        start = t
        for i in range(n_syl):
            if talk:
                length = rng.uniform(0.1, 0.3)
            else:
                length = float(rng.choice([0.5, 1, 1, 1, 2, 2, 4 / 3, 2 / 3])) * step
            decl = -3.0 * (t - start) / max(0.5, n_syl * length)
            p = mean + decl + rng.normal(0, 1.5) + (2.5 if rng.random() < 0.2 else 0)
            notes = [(0.0, p), (length * 0.8, p + rng.normal(-0.8, 1.0))]
            s = _syll(rng, voice, t, length * rng.uniform(0.6, 0.95), notes, onset_p=0.85, coda_p=0.35)
            s['speech'] = True
            out.append(s)
            t += length
            if t > total - 0.1:
                break
        t += rng.uniform(0.15, 1.0) if talk else float(rng.choice([1, 2, 4])) * step
    return out


# ---- Rendering a score -----------------------------------------------------------------------------


def _stft(x):
    w = np.hanning(NFFT + 1)[:-1]
    n = len(x)
    T = n // HOP + 1
    p = np.zeros(T * HOP + NFFT)
    p[NFFT // 2: NFFT // 2 + n] = x
    idx = np.arange(NFFT)[None, :] + HOP * np.arange(T)[:, None]
    return np.fft.rfft(p[idx] * w, axis=1)


def _istft(X, n):
    w = np.hanning(NFFT + 1)[:-1]
    fr = np.fft.irfft(X, n=NFFT, axis=1) * w
    T = X.shape[0]
    out = np.zeros(T * HOP + NFFT)
    for i in range(NFFT // HOP):
        # Add each frame's quarter at once (frames i, i+4, ... don't overlap).
        blk = fr[i::NFFT // HOP]
        starts = (np.arange(i, T, NFFT // HOP)) * HOP
        flat = out[starts[0]: starts[0] + len(blk) * NFFT].reshape(len(blk), NFFT) if len(blk) else None
        if flat is not None:
            flat += blk
    return out[NFFT // 2: NFFT // 2 + n] / 1.5


def _band_noise(rng, n, lo, hi):
    hi = min(hi, SR / 2 - 200)
    lo = min(lo, hi * 0.7)
    sos = butter(2, [lo, hi], 'bandpass', fs=SR, output='sos')
    return sosfilt(sos, rng.normal(0, 1, n + 256))[256:]


CONS_NOISE = {
    # (low Hz, high Hz, length s, level) of the noise, for an adult male; scaled by the voice's size.
    's': (4500, 11000, (0.06, 0.16), 0.35),
    'sh': (2000, 6500, (0.07, 0.16), 0.35),
    'ch': (2200, 7000, (0.04, 0.08), 0.4),
    'f': (1200, 12000, (0.05, 0.12), 0.12),
    't': (3000, 9000, (0.008, 0.025), 0.5),
    'k': (1500, 4500, (0.01, 0.03), 0.45),
    'p': (300, 3500, (0.006, 0.02), 0.5),
    'd': (2500, 7000, (0.005, 0.012), 0.25),
}


def render_score(score, voice, rng, n_samples, tune=0.0, hard_tune=False, vibrato=True):
    """A mono voice for a score. tune: semitones added (harmonies are made by the score, doubles by tune and timing)."""
    nc = n_samples // HOP + 2
    ct = np.arange(nc) * HOP / SR
    f0c = np.zeros(nc)
    voic = np.zeros(nc)
    asp = np.zeros(nc)
    Fc = np.zeros((nc, 5))
    Bc = np.zeros((nc, 5))
    nas = np.zeros(nc)
    bursts = []
    base_bw = np.array([80, 90, 120, 150, 200]) * voice.bw
    k = voice.k
    prev_pitch = None
    for s in score:
        a = int(s['t0'] * SR / HOP)
        b = int((s['t0'] + s['dur']) * SR / HOP)
        if a < 0 or a >= nc - 1 or b <= a:
            continue
        b = min(b, nc - 1)
        tt = ct[a:b] - ct[a]
        L = ct[b] - ct[a]
        # Pitch: through the syllable's notes, with a scoop or slide in and vibrato.
        times = [n[0] for n in s['notes']] + [L + 1]
        p = np.zeros(b - a)
        for i, (t_n, note) in enumerate(s['notes']):
            m = (tt >= t_n) & (tt < times[i + 1])
            if s.get('speech'):
                t_end = s['notes'][-1][0] if len(s['notes']) > 1 else L
                p[:] = s['notes'][0][1] + (s['notes'][-1][1] - s['notes'][0][1]) * np.clip(tt / max(t_end, 1e-3), 0, 1)
                break
            if hard_tune:
                p[m] = note
            else:
                # Each note glides in from the one before (or scoops up from below).
                frm = prev_pitch if (prev_pitch is not None and i == 0 and rng.random() < 0.5) else note - rng.uniform(0, 1.2)
                tau = rng.uniform(0.02, 0.08)
                p[m] = note + (frm - note) * np.exp(-(tt[m] - t_n) / tau)
            prev_pitch = note
        if hard_tune:
            # Hard tuning: a very short glide between notes, no vibrato, no drift.
            p = np.convolve(np.concatenate([np.full(2, p[0]), p, np.full(2, p[-1])]), np.ones(5) / 5, 'valid')
        elif vibrato and not s.get('speech'):
            dep = voice.vib_depth * np.clip((tt - voice.vib_delay) / 0.2, 0, 1)
            p = p + dep * np.sin(2 * np.pi * voice.vib_rate * tt + rng.uniform(0, 6.3))
            p = p + np.cumsum(rng.normal(0, 0.02, len(p))) * 0.3
        f0c[a:b] = 440 * 2 ** ((p + tune - 69) / 12)
        # Loudness: attack, release, a swell on long notes.
        att = rng.uniform(0.01, 0.06)
        rel = rng.uniform(0.02, 0.1)
        env = np.clip(np.minimum(tt / att, (L - tt) / rel), 0, 1)
        if L > 0.5 and rng.random() < 0.4:
            env = env * (0.7 + 0.3 * np.clip(tt / L * 1.5, 0, 1))
        voic[a:b] = np.maximum(voic[a:b], env * s['amp'])
        # Breathiness through the syllable, more at its start for an h.
        asp[a:b] = np.maximum(asp[a:b], env * s['amp'] * voice.breath)
        # Formants: from the first vowel to the second, from a consonant's place at the start.
        v1 = np.array(voice.vowels[s['v1']], float) * k
        v2 = np.array(voice.vowels[s['v2']], float) * k
        x = np.clip(tt / max(L, 1e-3), 0, 1)[:, None] ** 1.5
        Fc[a:b] = v1 * (1 - x) + v2 * x
        Bc[a:b] = base_bw
        on = s['on']
        on_len = 0
        if on in ('m', 'n', 'l'):
            # A nasal or l: a low, dull first formant, fading into the vowel.
            on_len = min(b - a, int(rng.uniform(0.04, 0.09) * SR / HOP))
            w = np.linspace(1, 0, on_len)[:, None]
            Fc[a:a + on_len] = Fc[a:a + on_len] * (1 - w) + np.array([250, 1100 if on == 'm' else 1700, 2300, 3300, 4100]) * k * w
            nas[a:a + on_len] = np.maximum(nas[a:a + on_len], w[:, 0])
        elif on in ('t', 'k', 'p', 'd', 'ch', 's', 'sh', 'f', 'h'):
            # The formants move from the consonant's place into the vowel.
            loc = {'t': 1800, 'd': 1800, 's': 1800, 'ch': 2100, 'sh': 2100, 'k': 2300, 'p': 900, 'f': 1000, 'h': None}[on]
            on_len = min(b - a, int(rng.uniform(0.03, 0.06) * SR / HOP))
            if loc:
                w = np.linspace(1, 0, on_len)
                Fc[a:a + on_len, 1] = Fc[a:a + on_len, 1] * (1 - w) + loc * k * w
                Fc[a:a + on_len, 0] *= 1 - 0.4 * w
            if on == 'h':
                asp[a:a + on_len] = np.maximum(asp[a:a + on_len], np.linspace(0.6, 0, on_len) * s['amp'])
            else:
                c = CONS_NOISE[on]
                # Unvoiced consonants sound before the vowel starts (the syllable's start is the vowel's).
                bursts.append((s['t0'] - (c[2][0] + c[2][1]) / 2 * 0.7, on, s['amp']))
        if s['coda'] and s['coda'] in CONS_NOISE:
            bursts.append((s['t0'] + s['dur'], s['coda'], s['amp'] * 0.8))
        elif s['coda'] in ('n', 'm'):
            cl = min(b - a, int(0.05 * SR / HOP))
            nas[b - cl:b] = np.maximum(nas[b - cl:b], np.linspace(0, 1, cl))
    # Breaths before phrases: a soft noisy intake where there is a gap of a third of a second or more.
    starts = [s['t0'] for s in score]
    ends = [s['t0'] + s['dur'] for s in score]
    for i in range(1, len(score)):
        gap = starts[i] - ends[i - 1]
        if gap > 0.3 and rng.random() < 0.6:
            a = int((starts[i] - min(gap * 0.8, 0.45)) * SR / HOP)
            b = int((starts[i] - 0.03) * SR / HOP)
            if 0 <= a < b < nc:
                e = np.sin(np.linspace(0, np.pi, b - a)) * rng.uniform(0.1, 0.35)
                asp[a:b] = np.maximum(asp[a:b], e)
                Fc[a:b] = np.array(voice.vowels[int(rng.integers(0, len(voice.vowels)))]) * k * 0.9
                Bc[a:b] = base_bw * 2.5
    Fc[Fc == 0] = 1000
    Bc[Bc == 0] = 200
    # Nasal: wider upper formants, less level above F1.
    Bc[:, 1:] *= 1 + 2.5 * np.maximum(nas, voice.nasal * 0.3)[:, None]

    # ---- The source ----
    tt = np.arange(n_samples) / SR
    f0 = np.interp(tt, ct, f0c)
    vo = np.interp(tt, ct, voic)
    ap = np.interp(tt, ct, asp)
    voiced_any = f0 > 0
    out_src = np.zeros(n_samples)
    if voiced_any.any():
        jit = sosfilt(butter(1, 30, 'low', fs=SR, output='sos'), rng.normal(0, 1, n_samples)) * voice.jitter * 6
        f0j = np.where(voiced_any, f0 * (1 + jit), 0)
        ph = 2 * np.pi * np.cumsum(f0j) / SR
        fmin = max(60.0, float(f0[voiced_any].min()))
        H = int(min(90, 14000 / fmin))
        shim = 1 + voice.shimmer * sosfilt(butter(1, 40, 'low', fs=SR, output='sos'), rng.normal(0, 1, n_samples)) * 5
        top = 14000 + rng.uniform(-3000, 3000)
        src = np.zeros(n_samples, np.float32)
        f0f = f0j.astype(np.float32)
        phf = ph.astype(np.float64)
        for h in range(1, H + 1):
            amp = h ** -voice.tilt * (1 + voice.ripple * np.cos(2 * np.pi * h * voice.oq))
            lim = np.clip((top - h * f0f) / 1500, 0, 1)
            if not lim.any():
                break
            src += (amp * lim * np.sin(h * phf)).astype(np.float32)
        src *= 1 / (np.abs(src).max() + 1e-9)
        noise = rng.normal(0, 1, n_samples) * (0.6 + 0.4 * np.cos(ph))
        noise = sosfilt(butter(1, 500, 'high', fs=SR, output='sos'), noise) * 0.35
        out_src = src * vo * shim + noise * ap
    # ---- The vocal tract, frame by frame ----
    X = _stft(out_src)
    T = X.shape[0]
    fr = np.arange(X.shape[1]) * SR / NFFT
    idx = np.minimum(np.arange(T), nc - 1)
    Fm = Fc[idx][:, :, None]
    Bm = Bc[idx][:, :, None]
    E = (voice.gains[None, :, None] / (1 + ((fr[None, None, :] - Fm) / (Bm / 2)) ** 2)).sum(1)
    if voice.ring:
        E += voice.ring * 0.4 / (1 + ((fr[None, :] - voice.ring_f) / 300) ** 2)
    E += 0.02
    y = _istft(X * E, n_samples)
    # ---- Consonant noise on top ----
    for t0, c, amp in bursts:
        lo, hi, (l0, l1), lvl = CONS_NOISE[c]
        n = int(rng.uniform(l0, l1) * SR)
        at = int(t0 * SR)
        if at < 0 or at + n >= n_samples or n < 16:
            continue
        nz = _band_noise(rng, n, lo * (0.8 + 0.2 * k), hi * (0.8 + 0.2 * k))
        if c in ('t', 'k', 'p', 'd'):
            env = np.exp(-np.arange(n) / (n / 3))
        else:
            env = np.sin(np.linspace(0, np.pi, n)) ** 0.7
        y[at:at + n] += nz * env * lvl * amp * voice.sib * (np.abs(y).max() + 1e-3) * 0.8
    return y / (np.abs(y).max() + 1e-9)


# ---- Whole vocal parts ---------------------------------------------------------------------------------


def _shift_pitch(x, semis):
    """Resample (pitch and formants move together, as a chopped sample played up or down)."""
    r = 2 ** (semis / 12)
    pos = np.arange(0, len(x) - 1, r)
    i = pos.astype(np.int64)
    f = pos - i
    return x[i] * (1 - f) + x[i + 1] * f


def _diatonic(note, song, up):
    """A note moved `up` steps along the song's scale (a harmony a third up is 2)."""
    rel = note - song.root % 12
    octv, pc = divmod(int(round(rel)), 12)
    idx = int(np.argmin([min(abs(pc - x), 12 - abs(pc - x)) for x in song.scale]))
    d = octv * 7 + idx + up
    return song.root % 12 + 12 * (d // 7) + song.scale[d % 7] + (note - round(note))


def chops(song, rng, voice, n_samples):
    """An EDM vocal-chop part: a few short sung syllables, re-pitched to the scale on a rhythm, gated and stuttered."""
    src_len = int(2.5 * SR)
    sc = []
    t = 0.05
    for _ in range(int(rng.integers(2, 6))):
        L = rng.uniform(0.12, 0.45)
        deg = int(rng.integers(0, 7))
        note = voice.base + song.root % 12 + song.scale[deg]
        sc.append(_syll(rng, voice, t, L, [(0.0, note)], onset_p=0.5, coda_p=0.15))
        t += L + 0.08
    raw = render_score(sc, voice, rng, src_len, hard_tune=rng.random() < 0.5)
    pieces = []
    for s in sc:
        a = max(0, int((s['t0'] - 0.04) * SR))
        b = int((s['t0'] + s['dur'] + 0.02) * SR)
        pieces.append(raw[a:b])
    out = np.zeros(n_samples)
    # A pitch for the chops: the voice's own, or an octave up (the chipmunk sound), or down.
    oct_shift = float(rng.choice([0, 0, 12, 12, 7, -5, -12]))
    density = rng.uniform(0.25, 0.7)
    rhythm = [st for st in range(16) if rng.random() < density]
    if not rhythm:
        rhythm = [0, 6, 12]
    for bar in range(song.bars):
        for st in rhythm:
            at = int(song.t(bar, st))
            if at >= n_samples or at < -SR:
                continue
            x = pieces[int(rng.integers(0, len(pieces)))]
            deg = song.degree(bar) + int(rng.choice([0, 2, 4, 7, 0]))
            semis = oct_shift + song.scale[deg % 7] + 12 * (deg // 7) - song.scale[0] + rng.choice([0, -12]) * (oct_shift > 6)
            y = _shift_pitch(x, semis)
            if rng.random() < 0.15:
                y = y[::-1]
            gate = int(rng.choice([1, 1, 2, 3]) * song.step * SR)
            if rng.random() < 0.15:
                # A stutter: the first slice repeated.
                sl = int(song.step * SR / 2)
                y = np.tile(y[:sl], 4)
            y = y[:gate].copy()
            if len(y) < 32:
                continue
            fade = min(len(y) // 3, int(0.012 * SR))
            y[-fade:] *= np.linspace(1, 0, fade)
            y[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
            a = max(0, at)
            y = y[a - at:]
            n = min(len(y), n_samples - a)
            out[a:a + n] += y[:n] * rng.uniform(0.6, 1.0)
    return out


def _delay(x, song, rng):
    """A tempo delay throw (ping-pong, darker each repeat) on a stereo part."""
    d = int(song.beat * SR * float(rng.choice([0.5, 0.75, 1.0, 1.5])))
    fb = rng.uniform(0.25, 0.55)
    wet = np.zeros_like(x)
    tap = x.copy()
    sos = butter(1, rng.uniform(2000, 6000), 'low', fs=SR, output='sos')
    for i in range(1, 6):
        tap = sosfilt(sos, tap, axis=0) * fb
        sh = tap[:-d * i] if d * i < len(x) else tap[:0]
        if not len(sh):
            break
        seg = sh[:, ::-1] if i % 2 else sh
        wet[d * i:] += seg
    return x + wet * rng.uniform(0.3, 0.8)


def vocal_part(song, rng, n_samples, test):
    """A whole vocal stem (stereo, before reverb): lead, doubles, harmonies, ad-libs or chops, and a vocal chain."""
    buf = np.zeros((n_samples, 2))
    lead = Voice(rng, test)
    mode = rng.choice(['sung', 'sung', 'sung', 'tuned', 'rap', 'talk', 'chops', 'chops'])
    if mode == 'chops':
        x = chops(song, rng, lead, n_samples)
        pan = rng.uniform(-0.3, 0.3)
        buf += x[:, None] * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)])[None] * np.sqrt(2)
        if rng.random() < 0.3:
            # A second chop part from another voice, panned.
            other = Voice(rng, test)
            x2 = chops(song, rng, other, n_samples) * rng.uniform(0.3, 0.7)
            p2 = rng.choice([-0.6, 0.6])
            buf += x2[:, None] * np.array([np.cos((p2 + 1) * np.pi / 4), np.sin((p2 + 1) * np.pi / 4)])[None] * np.sqrt(2)
    else:
        if mode in ('rap', 'talk'):
            sc = rap_score(song, rng, lead, n_samples, talk=mode == 'talk')
        else:
            sc = sung_score(song, rng, lead, n_samples)
        hard = mode == 'tuned'
        x = render_score(sc, lead, rng, n_samples, hard_tune=hard)
        buf += x[:, None]
        if rng.random() < 0.35:
            # Doubles: the same words, a little late and out of tune, left and right.
            for side in (-1, 1) if rng.random() < 0.6 else (rng.choice([-1, 1]),):
                sc2 = [dict(s, t0=s['t0'] + rng.normal(0, 0.012)) for s in sc]
                d = render_score(sc2, lead, rng, n_samples, tune=rng.normal(0, 0.08), hard_tune=hard)
                g = rng.uniform(0.3, 0.7)
                pan = side * rng.uniform(0.4, 0.9)
                buf += g * d[:, None] * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)])[None] * np.sqrt(2)
        if mode != 'talk' and rng.random() < 0.3:
            # A harmony a third or fifth up (or down) in the key, by another or the same voice.
            hv = lead if rng.random() < 0.5 else Voice(rng, test, lead.kind)
            up = int(rng.choice([2, 2, 4, -3]))
            sc3 = [dict(s, notes=[(tn, _diatonic(note, song, up)) for tn, note in s['notes']]) for s in sc]
            h = render_score(sc3, hv, rng, n_samples, hard_tune=hard)
            pan = rng.uniform(-0.6, 0.6)
            buf += rng.uniform(0.3, 0.6) * h[:, None] * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)])[None] * np.sqrt(2)
        if rng.random() < 0.25:
            # Ad-libs: a few short high phrases from another voice, off to a side.
            av = Voice(rng, test)
            sc4 = [s for s in sung_score(song, rng, av, n_samples) if rng.random() < 0.3]
            if sc4:
                a = render_score(sc4, av, rng, n_samples, tune=float(rng.choice([0, 12])))
                pan = rng.uniform(-0.8, 0.8)
                buf += rng.uniform(0.2, 0.5) * a[:, None] * np.array([np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)])[None] * np.sqrt(2)
    # ---- The vocal chain ----
    buf = sosfilt(butter(2, rng.uniform(70, 180), 'high', fs=SR, output='sos'), buf, axis=0)
    if rng.random() < 0.1:
        # A telephone or radio sound.
        buf = sosfilt(butter(2, [rng.uniform(300, 600), rng.uniform(2500, 4000)], 'bandpass', fs=SR, output='sos'), buf, axis=0) * 2
    if rng.random() < 0.5:
        pk = np.abs(buf).max() + 1e-9
        g = rng.uniform(1.2, 4)
        buf = np.tanh(buf / pk * g) / np.tanh(g) * pk
    if rng.random() < 0.3:
        buf = _delay(buf, song, rng)
    return buf.astype(np.float32)
