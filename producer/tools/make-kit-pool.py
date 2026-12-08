#!/usr/bin/env python3
"""The source pool of Lumora's recipe drum kits: a compact set of high-quality one-shots that the 200
kits of producer/tools/make-recipe-kits.py are built from (each kit is a recipe over these sources:
layering, pitch, filters, drive, transient, envelope, room; see kit_dsp.py).

    pip install numpy scipy numba soundfile          (ffmpeg with libmp3lame must be on the PATH)
    python3 producer/tools/make-kit-pool.py

Two kinds of source:
- Lumora's own synthesis (kicks, snares, claps, hi-hats, toms, cymbals, electronic percussion), designed
  in layers at 176.4 kHz (4x oversampling, the DSP of make-edm.py) and rendered at four strengths and two
  round-robin variants: a soft hit is a different sound from a hard one (a kick gets more beater click
  and punch, a snare more crack and body against its wires), not just a quieter copy.
- Public-domain (CC0 1.0) recordings of real drums and percussion, recorded at several strengths with
  round robins (Versilian Community Sample Library, see RECIPE-KITS-CREDITS.md); downloaded once from the
  pinned commit into ~/.cache/lumora-kit-sources (shared with make-edm-kits.py).

Every file is mono, 44.1 kHz, starts on its transient, ends in silence, peak -1 dBFS (the recipes set the
level). Output:
    docs/producer-samples/kit-pool/<source>-<layer>-<rr>.mp3   the app's files (LAME VBR, committed)
    producer/tools/out/hq/kit-pool/<source>-<layer>-<rr>.wav   lossless masters (keyboard export, QA)
    producer/tools/out/kit-pool.json                           the pool: sources, layers, files
"""

import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('make_edm', os.path.join(HERE, 'make-edm.py'))
E = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(E)

ROOT = E.ROOT
SR, FS = E.SR, E.FS
OUT = os.path.join(ROOT, 'docs', 'producer-samples', 'kit-pool')
HQ = os.path.join(ROOT, 'producer', 'tools', 'out', 'hq', 'kit-pool')
POOL_JSON = os.path.join(ROOT, 'producer', 'tools', 'out', 'kit-pool.json')
CACHE = os.environ.get('LUMORA_KITS_CACHE', os.path.join(os.path.expanduser('~'), '.cache', 'lumora-kit-sources'))
VCSL = ('sgossner/VCSL', 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e')
PEAK = 10 ** (-1 / 20)

hp, lp, bp, peq, shelf, sat, compress = E.hp, E.lp, E.bp, E.peq, E.shelf, E.sat, E.compress
tvec, phase_of, down = E.tvec, E.phase_of, E.down

# Strengths of the synthesized layers (velocity 0-1 they stand for), and round robins.
STRENGTHS = (0.3, 0.55, 0.8, 1.0)
RR = 2


# ---- Recorded sources (CC0) -------------------------------------------------------------------------------

M = 'Membranophones/Struck Membranophones/'
I = 'Idiophones/Struck Idiophones/'
A = 'Aerophones/Edge-blown Aerophones/'


def vset(folder, stem, vels, rrs=(1, 2), tail='_Mid.wav', vtag='v'):
    """A velocity set of VCSL files: [(velocity 0-1, [paths of the round robins])] (strength order)."""
    hi = max(vels)
    return [(round(0.15 + 0.85 * (k / hi), 3), [f'{folder}{stem}_{vtag}{k}_rr{r}{tail}' for r in rrs]) for k in vels]


def named(folder, files):
    """A velocity set from named dynamics (pp, mp, f...): [(velocity, [path])]."""
    return [(v, [folder + f]) for v, f in files]


RECORDED = {
    # Snares: real velocity layers and round robins (Snare Drum, Modern 1/3; rope-tension snares)
    'rec-snare-modern1': vset(M + 'Snare Drum, Modern 1/', 'Snare2_HitSN', (3, 5, 6, 7, 9)),
    'rec-snare-modern1-off': vset(M + 'Snare Drum, Modern 1/', 'Snare2_HitNS', (2, 4, 5, 6)),
    'rec-snare-modern2': vset(M + 'Snare Drum, Modern 2/', 'Snare3M_HitSN', (2, 3, 4, 5)),
    'rec-snare-modern3': vset(M + 'Snare Drum, Modern 3/', 'Snare4_HitSN', (2, 4, 5)),
    'rec-snare-rim3': vset(M + 'Snare Drum, Modern 3/', 'Snare4_rimshot', (4,), rrs=(1,)),
    'rec-snare-rope-hi': vset(M + 'Snare Drum, Rope Tension/Hi/', 'RopeSnare_hi_sn_Main', (1, 2, 3, 4), rrs=(1,), tail='.wav', vtag='vl'),
    'rec-snare-rope-low': vset(M + 'Snare Drum, Rope Tension/Low/', 'RopeSnare_low_tsn_Main', (1, 2, 3), rrs=(1, 2), tail='.wav', vtag='vl'),
    'rec-side-stick': [(1.0, [M + 'Snare Drum, Modern 3/Snare4_Xstick_v2_rr1_Mid.wav'])],
    'rec-sticks': [(1.0, [M + 'Snare Drum, Modern 1/Snare2_stick_v1_rr1_Mid.wav', M + 'Snare Drum, Modern 1/Snare2_stick_v1_rr2_Mid.wav'])],
    'rec-snare-roll': [(1.0, [M + 'Snare Drum, Modern 3/Snare4_rollSN_v4_rr1_Mid.wav'])],
    # Kicks
    'rec-kick-studio': vset(M + 'Bass Drum 1/', 'BDrumNew_hit', (2, 3, 5, 7), tail='_Sum.wav'),
    'rec-kick-concert': named(M + 'Bass Drum 2/', [(0.3, 'bassdrum_hit_pp1.wav'), (0.55, 'bassdrum_hit_mp1.wav'), (0.8, 'bassdrum_hit_f.wav'), (1.0, 'bassdrum_hit_ff.wav')]),
    # Toms (stick and mallet), two drums tuned across the six tom keys by the recipes
    'rec-tom-hi': vset(M + 'Tom 1/Stick/', 'TomH_HitS', (2, 3, 4)),
    'rec-tom-lo': vset(M + 'Tom 2/Stick/', 'TomL_HitS', (2, 3, 4)),
    'rec-tom-lo-mallet': vset(M + 'Tom 2/Mallet/', 'TomL_HitM', (2, 3, 4), rrs=(1,)),
    # Hi-hat
    'rec-hat-closed': vset(I + 'Hi-Hat Cymbal/', 'HiHat_HitC', (1, 2, 3, 4)),
    'rec-hat-pedal': [(1.0, [I + 'Hi-Hat Cymbal/HiHat_Close_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_Close_rr2_Mid.wav'])],
    'rec-hat-open': [(1.0, [I + 'Hi-Hat Cymbal/HiHat_HitO_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitO_rr2_Mid.wav'])],
    'rec-hat-loose': [(1.0, [I + 'Hi-Hat Cymbal/HiHat_HitLoose_rr1_Mid.wav', I + 'Hi-Hat Cymbal/HiHat_HitLoose_rr2_Mid.wav'])],
    # Cymbals (suspended cymbals: pp to fff, a darker swell soft and a bright crash hard)
    'rec-crash-a': named(I + 'Suspended Cymbal 1/', [(0.3, 'susCymb1_hit_pp1.wav'), (0.55, 'susCymb1_hit_mp1.wav'), (0.8, 'susCymb1_hit_f1.wav'), (1.0, 'susCymb1_hit_fff1.wav')]),
    'rec-crash-b': named(I + 'Suspended Cymbal 2/', [(0.3, 'susCymb2_hit_pp1.wav'), (0.5, 'susCymb2_hit_mp1.wav'), (0.7, 'susCymb2_hit_mf1.wav'), (0.85, 'susCymb2_hit_f1.wav'), (1.0, 'susCymb2_hit_fff1.wav')]),
    'rec-ride-stick-a': named(I + 'Suspended Cymbal 1/', [(0.3, 'susCymb1_hit_stick_pp1.wav'), (0.65, 'susCymb1_hit_stick_mp1.wav'), (1.0, 'susCymb1_hit_stick_f1.wav')]),
    'rec-ride-stick-b': named(I + 'Suspended Cymbal 2/', [(0.3, 'susCymb2_hit_stick_pp1.wav'), (0.65, 'susCymb2_hit_stick_mp1.wav'), (1.0, 'susCymb2_hit_stick_mf1.wav')]),
    'rec-ride-bell-a': named(I + 'Suspended Cymbal 1/', [(0.3, 'susCymb1_hit_bell_pp1.wav'), (0.65, 'susCymb1_hit_bell_mf1.wav'), (1.0, 'susCymb1_hit_bell_fff1.wav')]),
    'rec-ride-bell-b': named(I + 'Suspended Cymbal 2/', [(0.4, 'susCymb2_hit_bell_p1.wav'), (1.0, 'susCymb2_hit_bell_f1.wav')]),
    'rec-clash': named(I + 'Clash Cymbals 1/', [(0.3, 'cymbal_crash1_pp1.wav'), (0.55, 'cymbal_crash1_mp1.wav'), (0.8, 'cymbal_crash1_mf1.wav'), (1.0, 'cymbal_crash1_ff2.wav')]),
    'rec-clash-short': [(1.0, [I + 'Clash Cymbals 1/cymbal_crash1_short1.wav', I + 'Clash Cymbals 1/cymbal_crash1_short2.wav'])],
    'rec-gong': named(I + 'Gong 1/', [(0.35, 'gong_p.wav'), (0.7, 'gong_mf.wav'), (1.0, 'gong_f.wav')]),
    'rec-finger-cymbal': [(1.0, [I + 'Finger Cymbals/Fing_Cymb.wav'])],
    # Latin and world percussion
    'rec-bongo-hi': vset(M + 'Bongos/', 'BongoH_Hit1', (1, 2, 3)),
    'rec-bongo-lo': vset(M + 'Bongos/', 'BongoL_Hit1', (1, 2, 3)),
    'rec-bongo-hi-mute': vset(M + 'Bongos/', 'BongoH_HitMuted1', (1, 2, 3)),
    'rec-conga-mute': vset(M + 'Conga/', 'Quinto_HitFM1', (1, 2), tail='_Sum.wav'),
    'rec-conga-hi': vset(M + 'Conga/', 'Quinto_HitN', (1, 2, 3), tail='_Sum.wav'),
    'rec-conga-lo': vset(M + 'Conga/', 'Tumba_HitN', (1, 2, 3, 4), tail='_Sum.wav'),
    'rec-conga-mid': vset(M + 'Conga/', 'Conga_HitN', (1, 2, 3), tail='_Sum.wav'),
    'rec-agogo-hi': vset(I + 'Agogo Bells/', 'Agogo_High', (1, 2, 3), rrs=(1,)),
    'rec-agogo-lo': vset(I + 'Agogo Bells/', 'Agogo_Low', (1, 2), rrs=(1,)),
    'rec-cabasa': [(1.0, [I + 'Cabasa/Cabasa1_Hit_rr1_Mid.wav', I + 'Cabasa/Cabasa1_Hit_rr2_Mid.wav'])],
    'rec-shaker': [(1.0, [I + 'Shaker, Small/Mid_Shaker_Slap_rr1.wav', I + 'Shaker, Small/Mid_Shaker_Slap_rr2.wav'])],
    'rec-shaker-large': [(1.0, [I + 'Shaker, Large/LShaker_Hit_rr1_Mid.wav', I + 'Shaker, Large/LShaker_Hit_rr2_Mid.wav'])],
    'rec-whistle-short': [(1.0, [A + 'Ball Whistle/Main_BallWhistle_Short-001.wav'])],
    'rec-whistle-long': [(1.0, [A + 'Ball Whistle/Main_BallWhistle_Long-001.wav'])],
    'rec-guiro-short': [(1.0, [I + 'Guiro/Guiro_Hit_rr1_Mid.wav'])],
    'rec-guiro-long': [(1.0, [I + 'Guiro/Guiro_Slow_rr1_Mid.wav'])],
    'rec-claves': vset(I + 'Claves/', 'Claves1_Hit', (1, 2, 3), rrs=(1,)),
    'rec-claves-2': vset(I + 'Claves/', 'Claves2_Hit', (1, 2, 3), rrs=(1,)),
    'rec-woodblock-hi': named(I + 'Woodblock/', [(0.35, 'wood_click_pp_rr1.wav'), (0.7, 'wood_click_mp.wav'), (1.0, 'wood_click_ff.wav')]),
    'rec-woodblock-lo': named(I + 'Woodblock/', [(0.5, 'wood_click3_vl1.wav'), (1.0, 'wood_click3_vl2.wav')]),
    'rec-triangle-mute': [(1.0, [I + 'Triangles/Triangle1_HitM_v1_rr1_Mid.wav', I + 'Triangles/Triangle1_HitM_v1_rr2_Mid.wav'])],
    'rec-triangle-open': vset(I + 'Triangles/', 'Triangle1_Hit', (1, 2), rrs=(1,)),
    'rec-tambourine': vset(I + 'Tambourine 1/', 'Tamb1_Hit', (1, 2), rrs=(1,)),
    'rec-tambourine-2': vset(I + 'Tambourine 2/', 'Tamb2_Hit', (1, 2), rrs=(1,)),
    'rec-cowbell': vset(I + 'Cowbells/', 'Cowbell1_Hit', (2, 3, 4), rrs=(1,)),
    'rec-cowbell-2': vset(I + 'Cowbells/', 'Cowbell2_Normal', (2, 3), rrs=(1,)),
    'rec-sleighbells': [(1.0, [I + 'Sleigh Bells/Sleighbells_Hit_rr1_Mid.wav', I + 'Sleigh Bells/Sleighbells_Hit_rr2_Mid.wav'])],
    'rec-mark-tree': [(1.0, [I + 'Mark Trees/Legacy/windchimes_desc1.wav'])],
    'rec-vibraslap': [(1.0, [I + 'Vibraslap/Legacy/vibraslap_rr1.wav', I + 'Vibraslap/Legacy/vibraslap_rr2.wav'])],
    'rec-slapstick': [(0.45, [I + 'Slapstick/slapstick_quiet_rr1.wav', I + 'Slapstick/slapstick_quiet_rr2.wav']), (1.0, [I + 'Slapstick/slapstick_rr1.wav', I + 'Slapstick/slapstick_rr2.wav'])],
    'rec-cajon': [(v, [I + f'Cajon/Cajon_hit1_{d}_rr1.wav', I + f'Cajon/Cajon_hit1_{d}_rr2.wav']) for v, d in ((0.35, 'mp'), (0.7, 'f'), (1.0, 'fff'))],
    'rec-cajon-slap': [(v, [I + f'Cajon/Cajon_hit3_{d}_rr1.wav', I + f'Cajon/Cajon_hit3_{d}_rr2.wav']) for v, d in ((0.35, 'p'), (0.7, 'mp'), (1.0, 'f'))],
    'rec-darbuka-doum': [(0.5, [M + 'Darbuka/Darbuka_1_hit_vl1_rr1.wav', M + 'Darbuka/Darbuka_1_hit_vl1_rr2.wav']), (1.0, [M + 'Darbuka/Darbuka_1_hit_vl2_rr1.wav', M + 'Darbuka/Darbuka_1_hit_vl2_rr2.wav'])],
    'rec-darbuka-tek': [(0.5, [M + 'Darbuka/Darbuka_3_hit_vl1_rr1.wav', M + 'Darbuka/Darbuka_3_hit_vl1_rr2.wav']), (1.0, [M + 'Darbuka/Darbuka_3_hit_vl2_rr1.wav', M + 'Darbuka/Darbuka_3_hit_vl2_rr2.wav'])],
    'rec-darbuka-ka': [(0.5, [M + 'Darbuka/Darbuka_5_hit_vl1_rr1.wav', M + 'Darbuka/Darbuka_5_hit_vl1_rr2.wav']), (1.0, [M + 'Darbuka/Darbuka_5_hit_vl2_rr1.wav', M + 'Darbuka/Darbuka_5_hit_vl2_rr2.wav'])],
    'rec-frame-lo': vset(M + 'Frame Drum/', 'HDrumL_Hit', (2, 3), tail='_Sum.wav'),
    'rec-frame-hi': vset(M + 'Frame Drum/', 'HDrumS_Hit', (2, 3), tail='_Sum.wav'),
    'rec-timpani': vset(M + 'Timpani/Hit/', 'Timpani3_Hit', (2, 3, 4), tail='_Sum.wav'),
    'rec-anvil': vset(I + 'Anvil/', 'Anvil_Hit1', (1, 2, 3), rrs=(1,)),
    'rec-brake-drum': vset(I + 'Brake Drum/', 'BrakeDrum1_Hammer', (1, 2, 3), rrs=(1,)),
    'rec-slit-hi': vset(I + 'Slit Drum/', 'LogDrumHi_MedM', (1, 2, 3), rrs=(1,)),
    'rec-slit-lo': vset(I + 'Slit Drum/', 'LogDrumLo_MedM', (1, 2, 3), rrs=(1,)),
    'rec-ratchet': [(1.0, [I + 'Ratchet/Ratchet1_Fast_rr1.wav'])],
    'rec-hand-clap': [(0.4, [I + 'Claps/SoloClap_vl1.wav', I + 'Claps/SoloClap_vl2.wav']), (1.0, [I + 'Claps/SoloClap_vl3.wav', I + 'Claps/SoloClap_vl4.wav'])],
    'rec-group-clap': [(1.0, [I + 'Claps/Clap_rr1.wav', I + 'Claps/Clap_rr2.wav', I + 'Claps/Clap_rr3.wav'])],
}

# Real paths where the VCSL listing differs from the pattern above (checked against the repository's tree).
_VCSL_INDEX = None


def vcsl_index():
    """Every file of VCSL (its listing, cached by make-edm-kits.py), to resolve names."""
    global _VCSL_INDEX
    if _VCSL_INDEX is None:
        path = os.path.join(CACHE, 'vcsl.json')
        files = []
        if os.path.exists(path):
            d = json.load(open(path))
            for k, v in d.items():
                if isinstance(v, list):
                    files += [urllib.parse.unquote(p) for p in v]
        _VCSL_INDEX = files
    return _VCSL_INDEX


def resolve(path):
    """The repository path of a VCSL file: as named, else the listed file of the same name (the folders of a
    few instruments are nested differently), else the nearest round robin."""
    idx = vcsl_index()
    if not idx or path in idx:
        return path
    name = path.rsplit('/', 1)[1]
    hit = [p for p in idx if p.endswith('/' + name)]
    if hit:
        return hit[0]
    stem = name.split('_rr')[0]
    hit = [p for p in idx if p.rsplit('/', 1)[1].startswith(stem + '_rr') or p.rsplit('/', 1)[1].startswith(stem + '.')]
    if hit:
        return sorted(hit)[0]
    raise FileNotFoundError(path)


def fetch(path):
    """A VCSL recording as mono float64 at 44.1 kHz (downloaded once into the cache)."""
    path = resolve(path)
    local = os.path.join(CACHE, VCSL[1][:12], path)
    if not os.path.exists(local):
        os.makedirs(os.path.dirname(local), exist_ok=True)
        url = f'https://raw.githubusercontent.com/{VCSL[0]}/{VCSL[1]}/{urllib.parse.quote(path)}'
        with urllib.request.urlopen(url, timeout=120) as r, open(local + '.part', 'wb') as f:
            f.write(r.read())
        os.replace(local + '.part', local)
    x, sr = sf.read(local, always_2d=True, dtype='float64')
    x = x.mean(axis=1)
    if sr != SR:
        g = np.gcd(sr, SR)
        x = signal.resample_poly(x, SR // g, sr // g)
    return x - x.mean(), path


# ---- Finishing a one-shot ---------------------------------------------------------------------------------


def onset(x, thresh_db=-30, floor_db=-54):
    """Start on the transient (as make-edm.py's trim_onset, mono)."""
    m = np.abs(x)
    pk = m.max()
    if pk <= 0:
        return x
    hit = int(np.argmax(m > pk * 10 ** (thresh_db / 20)))
    start = hit
    lim = max(0, hit - int(0.003 * SR))
    quiet = pk * 10 ** (min(floor_db, thresh_db - 6) / 20)
    while start > lim and m[start - 1] > quiet:
        start -= 1
    y = x[start:].copy()
    k = min(16, len(y))
    y[:k] *= np.linspace(0, 1, k + 1)[1:]
    return y


def finish(x, floor_db=-64, cap=None, fade=0.03, slow_onset=False):
    """DC blocked, on its transient, the silent tail cut with a fade, peak -1 dBFS."""
    x = hp(x, 15, SR, order=2)
    x = onset(x, -45 if slow_onset else -30)
    m = np.abs(x)
    pk = m.max()
    if pk <= 0:
        raise ValueError('silent source')
    # The tail: where a 10 ms window stays under the floor for good.
    win = int(0.01 * SR)
    env = np.sqrt(np.convolve(x * x, np.ones(win) / win, 'same'))
    above = np.nonzero(env > pk * 10 ** (floor_db / 20))[0]
    end = int(above[-1]) + win if len(above) else len(x)
    if cap:
        end = min(end, int(cap * SR))
    x = x[: max(end, int(0.02 * SR))].copy()
    n = min(len(x) // 3, int(fade * SR))
    if n > 0:
        x[-n:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, n))
    return x * (PEAK / np.abs(x).max())


# ---- Synthesis ---------------------------------------------------------------------------------------------


def noise(n, rng):
    return rng.standard_normal(n)


def env_ar(t, a, tau):
    """A fast linear attack then an exponential fall."""
    return np.minimum(1.0, t / max(a, 1e-6)) * np.exp(-np.maximum(t - a, 0) / tau)


def kick(p, v, rng):
    """A kick in layers: a sine body sweeping down to its note (two time constants), driven; a sub that
    holds the note; a beater click (a short tick and a noise burst); optional shell resonance (acoustic),
    distorted "tok" (hard dance), FM bark (electro), rumble. `v` (0-1) is how hard it is hit: more sweep,
    click and drive at the top."""
    dur = p['len']
    n = int(dur * FS)
    t = tvec(n)
    jit = 1 + rng.uniform(-0.006, 0.006)
    f0 = p['f'] * jit
    sweep = p['sweep'] * (0.55 + 0.45 * v)
    f = f0 + sweep * np.exp(-t / p['tp']) + p['sweep2'] * (0.6 + 0.4 * v) * np.exp(-t / p['tp2'])
    ph = phase_of(f)
    hold = p['hold']
    amp = np.where(t < hold, 1.0, np.exp(-(t - hold) / p['dec']))
    amp *= np.minimum(1.0, t / 0.0004)
    body = np.sin(ph + p.get('fm', 0.0) * (0.5 + 0.5 * v) * np.exp(-t / 0.02) * np.sin(ph * 1.5)) * amp
    drive = p['drive'] * (0.6 + 0.4 * v)
    if drive > 0.05:
        body = np.tanh(drive * body + p.get('bias', 0.0)) - np.tanh(p.get('bias', 0.0))
        body /= np.abs(body).max() + 1e-9
    sub = np.sin(ph) * np.where(t < hold * 1.5, 1.0, np.exp(-(t - hold * 1.5) / (p['dec'] * p.get('subk', 1.3))))
    x = body * p.get('bodyg', 0.8) + sub * p.get('subg', 0.35)
    if p.get('tok', 0) > 0:
        tok = bp(np.tanh(6 * body), 400, 3500) * np.exp(-t / p.get('tokdec', 0.06))
        x += p['tok'] * (0.5 + 0.5 * v) * tok
    click = p['click'] * (0.25 + 0.75 * v ** 1.3)
    cf = p.get('clickf', 3000) * (0.85 + 0.3 * v)
    x += click * np.sin(2 * np.pi * cf * t) * np.exp(-t / 0.0015)
    x += click * 0.8 * bp(noise(n, rng), 1500, min(14000, 6000 + 8000 * v)) * np.exp(-t / p.get('nclick', 0.002))
    if p.get('shell', 0) > 0:
        sh = bp(noise(n, rng), p.get('shellf', 90) * 0.8, p.get('shellf', 90) * 2.2) * env_ar(t, 0.001, 0.05)
        x += p['shell'] * (0.6 + 0.4 * v) * sh / (np.abs(sh).max() + 1e-9)
    if p.get('rumble', 0) > 0:
        ir = E.make_ir(1.2, 1.6, FS, seed=int(rng.integers(1, 99)), predelay=0.02, early=False)[:, 0]
        r = signal.fftconvolve(lp(np.tanh(3 * body), 400), ir)[:n]
        x += p['rumble'] * lp(np.tanh(2 * r / (np.abs(r).max() + 1e-9)), 180) * np.minimum(1, t / 0.05)
    x = lp(x, p.get('lp', 9000) * (0.6 + 0.4 * v))
    x = hp(x, p.get('hp', 25))
    return down(x)


def snare(p, v, rng):
    """A snare in layers: a drum body of two or three modes (180-260 Hz, a small pitch drop), the crack
    (a short broadband burst), the snare wires (noise shaped 2-9 kHz, lagging a millisecond), optional
    rimshot ring and an electronic tone. Soft hits: more wires against the body, darker, less crack and a
    shorter ring; hard hits: a bright crack, more body, and at the top a rimshot edge."""
    n = int(p['len'] * FS)
    t = tvec(n)
    tone = p['tone'] * (1 + rng.uniform(-0.005, 0.005))
    drop = p.get('drop', 0.35) * (0.5 + 0.5 * v)
    modes = p.get('modes', (1.0, 1.59, 2.14))
    gains = p.get('mgains', (1.0, 0.55, 0.3))
    body = np.zeros(n)
    for m, g in zip(modes, gains):
        f = tone * m * (1 + drop * np.exp(-t / 0.007))
        body += g * np.sin(phase_of(f) + rng.uniform(0, 2 * np.pi)) * np.exp(-t / (p['bdec'] * (0.75 + 0.25 * v) / (m ** 0.5)))
    body *= np.minimum(1.0, t / 0.0005)
    wires = noise(n, rng)
    wires = hp(wires, p.get('whp', 900) * (0.85 + 0.25 * v))
    wires = peq(wires, p.get('wpeak', 3200), p.get('wpg', 5.0), 0.9)
    wires = lp(wires, p.get('wlp', 6500) * (0.6 + 0.4 * v) + 1000, order=4)
    wd = p['wdec'] * (0.85 + 0.3 * v)
    wenv = (0.7 * np.exp(-t / wd) + 0.3 * np.exp(-t / (wd * 2.5))) * np.minimum(1, np.maximum(t - 0.0008, 0) / 0.002)
    wires *= wenv
    thwack = bp(noise(n, rng), 350, 1400) * np.exp(-t / p.get('thdec', 0.03))
    crack = bp(noise(n, rng), 1000, min(16000, 4000 + 5000 * v)) * np.exp(-t / p.get('cdec', 0.004))
    x = (p.get('bodyg', 1.0) * (0.45 + 0.55 * v)) * body / (np.abs(body).max() + 1e-9)
    x += (p.get('wireg', 0.8) * 0.55 * (1.1 - 0.3 * v)) * wires / (np.abs(wires).max() + 1e-9)
    x += (p.get('thg', 0.35) * (0.5 + 0.5 * v)) * thwack / (np.abs(thwack).max() + 1e-9)
    x += (p.get('crackg', 0.6) * 0.5 * v ** 1.5) * crack / (np.abs(crack).max() + 1e-9)
    if p.get('rim', 0) > 0 and v > 0.7:
        ring = np.sin(2 * np.pi * p.get('rimf', 950) * t) * np.exp(-t / 0.035) + 0.5 * np.sin(2 * np.pi * p.get('rimf', 950) * 2.3 * t) * np.exp(-t / 0.02)
        x += p['rim'] * (v - 0.7) / 0.3 * ring * 0.5
    if p.get('etone', 0) > 0:
        et = (np.sin(phase_of(p['etf'] * (1 + 0.6 * np.exp(-t / 0.01)))) + 0.6 * np.sin(phase_of(p['etf'] * 1.65 * (1 + 0.4 * np.exp(-t / 0.01))))) * np.exp(-t / p.get('etdec', 0.05))
        x += p['etone'] * (0.6 + 0.4 * v) * et
    drive = p.get('drive', 1.0) * (0.6 + 0.6 * v)
    if drive > 0.05:
        x = np.tanh(drive * x) / np.tanh(drive)
    x = hp(x, p.get('hp', 90))
    x = down(x)
    if p.get('comp', 0) > 0:
        x = compress(x, -16, 2 + 3 * p['comp'], 0.002, 0.06, fs=SR)
    if p.get('room', 0) > 0:
        r = E.reverb(x, E.ir(p.get('ir', 'room')), 1.0, SR)[:, 0][: len(x)]
        x = x + p['room'] * (0.6 + 0.5 * v) * (r - x)
    return x


def clap(p, v, rng):
    """A clap: several bursts of band-passed noise a few milliseconds apart (each a hand), the last one
    ringing out, plus a room tail. Harder: tighter, brighter, louder last burst."""
    n = int(p['len'] * FS)
    t = tvec(n)
    env = np.zeros(n)
    sp = p['spacing'] * (1.15 - 0.25 * v)
    for i in range(p['bursts']):
        t0 = i * sp * (1 + rng.uniform(-0.18, 0.18))
        last = i == p['bursts'] - 1
        e = np.where(t >= t0, np.exp(-(t - t0) / (p['decay'] * (0.8 + 0.3 * v) if last else 0.004 + 0.0015 * rng.random())), 0.0)
        env += e * (1.0 if last else 0.75 + 0.2 * rng.random())
    c = p['center'] * (0.85 + 0.3 * v)
    nz = noise(n, rng)
    x = bp(nz, c * 0.55, c * 1.6) + 0.45 * p.get('air', 0.3) * (0.4 + 0.6 * v) * bp(nz, 3000, 8000, order=1)
    x *= env
    x = down(x)
    if p.get('real', 0) > 0:
        src = RECORDED['rec-group-clap'][0][1]
        r, _ = fetch(src[int(rng.integers(0, len(src)))])
        r = onset(hp(r, 300, SR))
        r = r / (np.abs(r).max() + 1e-9) * np.abs(x).max() * p['real']
        x = E.fit(x[:, None], max(len(x), len(r)))[:, 0]
        x[: len(r)] += r
    if p.get('room', 0) > 0:
        rr = E.reverb(x, E.ir(p.get('ir', 'plate')), 1.0, SR)[:, 0][: len(x)]
        x = x + p['room'] * (rr - x)
    return x


_HAT_RATIOS = np.array([1.0, 1.4826, 1.8, 2.5459, 2.6303, 3.8968])


def metal(n, base, rng, pw=0.5):
    """Six band-limited pulse waves at inharmonic ratios: the classic metallic hi-hat and cymbal bank."""
    x = np.zeros(n)
    for r in _HAT_RATIOS:
        x += E.pulse(np.full(n, base * r * (1 + rng.uniform(-0.002, 0.002))), pw, FS, rng.random())
    return x


def hat(p, v, rng, kind):
    """Hi-hat: the metallic bank and noise through band-pass and high-pass filters. Closed: a tick;
    pedal: a softer chick; open: the wash rings. Harder hits: brighter, more noise, a sharper attack."""
    dec = {'closed': p['cdec'], 'pedal': p['pdec'], 'open': p['odec']}[kind]
    n = int(min(2.2, dec * 6 + 0.05) * FS)
    t = tvec(n)
    m = metal(n, p['base'], rng)
    nz = noise(n, rng)
    x = (1 - p['noise']) * m + p['noise'] * 2.5 * nz
    x = bp(x, p['bp'] * (0.85 + 0.25 * v), min(17000, p['bp'] * 1.7))
    x = hp(x, p['hp'] * (0.9 + 0.2 * v), order=2)
    a = 0.0004 if kind != 'pedal' else 0.004
    env = np.minimum(1.0, t / a) * (0.75 * np.exp(-t / (dec * (0.75 + 0.35 * v))) + 0.25 * np.exp(-t / (dec * 0.25)))
    if kind == 'open':
        env = np.minimum(1.0, t / a) * np.exp(-t / (dec * (0.7 + 0.4 * v)))
    x *= env
    tick = hp(noise(n, rng), 9000) * np.exp(-t / 0.0007) * (0.2 + 0.6 * v)
    x = x / (np.abs(x).max() + 1e-9) + tick
    stick = bp(noise(n, rng), 900, 3500) * np.exp(-t / 0.002) * (0.05 + 0.12 * v)
    x = lp(x + stick, 6000 + 6000 * v ** 1.2)
    return down(x)


def cymbal(p, v, rng):
    """Synthesized cymbal: inharmonic partials of a metallic bank, ring-modulated for trash (china),
    a noise wash and a slow brightness fall; a bell ping for ride cups. Soft: a darker swell; hard: bright."""
    n = int(p['len'] * FS)
    t = tvec(n)
    m = metal(n, p['base'], rng, 0.5) + 0.7 * metal(n, p['base'] * 1.37, rng, 0.3)
    if p.get('trash', 0) > 0:
        m = m * (1 - p['trash'] + p['trash'] * np.sign(np.sin(2 * np.pi * 437 * t)))
    nz = noise(n, rng)
    x = 0.6 * m / (np.abs(m).max() + 1e-9) + p.get('noise', 0.5) * nz / 3
    x = hp(x, p.get('hp', 2500) * 0.35 * (0.8 + 0.3 * v))
    # Brightness falls over the ring: a moving low-pass (crossfade of two fixed ones).
    bright = lp(x, 12000 * (0.55 + 0.45 * v))
    dark = lp(x, 3200 * (0.7 + 0.3 * v))
    w = np.exp(-t / (p['dec'] * 0.35))
    x = bright * w + dark * (1 - w)
    att = p.get('att', 0.0006) * (1.8 - 0.8 * v)
    env = np.minimum(1.0, t / att) * (0.6 * np.exp(-t / p['dec']) + 0.4 * np.exp(-t / (p['dec'] * 0.2)))
    if p.get('swell', 0) > 0:
        env *= 1 - p['swell'] * (1 - v) * np.exp(-t / 0.05)
    x *= env
    if p.get('bell', 0) > 0:
        b = sum(np.sin(2 * np.pi * p['bellf'] * r * t) * np.exp(-t / (p['dec'] * 0.5 / r)) for r in (1.0, 2.41, 3.73, 5.2))
        x = x / (np.abs(x).max() + 1e-9) + p['bell'] * (0.6 + 0.4 * v) * b / 4
    return down(x)


def tom(p, v, rng):
    """A tom: a membrane mode sweeping down to its note, a second mode, a stick attack, shell noise.
    Electronic toms are a clean sweep with noise; harder hits sweep further and are brighter."""
    n = int(p['len'] * FS)
    t = tvec(n)
    f0 = p['f'] * (1 + rng.uniform(-0.004, 0.004))
    sweep = p['sweep'] * (0.5 + 0.5 * v)
    f = f0 * (1 + sweep * np.exp(-t / p['tp']))
    x = np.sin(phase_of(f)) * np.exp(-t / p['dec'])
    x += p.get('m2', 0.35) * np.sin(phase_of(f * 1.59)) * np.exp(-t / (p['dec'] * 0.45))
    x *= np.minimum(1, t / 0.0005)
    x += p.get('stick', 0.3) * (0.3 + 0.7 * v) * bp(noise(n, rng), 1500, 9000) * np.exp(-t / 0.003)
    x += p.get('shell', 0.15) * bp(noise(n, rng), f0 * 1.5, f0 * 6) * np.exp(-t / (p['dec'] * 0.3))
    if p.get('drive', 0) > 0:
        x = np.tanh(p['drive'] * (0.6 + 0.4 * v) * x)
    x = lp(x, 4000 + 9000 * v)
    return down(hp(x, 30))


def perc(p, v, rng):
    """Electronic percussion: tuned blips (cowbell from two square tones through a band-pass, conga and
    bongo from sweeping sines, claves and rim from short resonant tones), noise shakers, zaps and clicks."""
    n = int(p['len'] * FS)
    t = tvec(n)
    k = p['kind']
    if k == 'cowbell':
        x = E.pulse(np.full(n, p['f']), 0.5) + E.pulse(np.full(n, p['f'] * 1.48), 0.5)
        x = bp(x, p['f'] * 0.9, p['f'] * 4) * (0.65 * np.exp(-t / 0.02) + 0.35 * np.exp(-t / p['dec']))
    elif k == 'tone':
        f = p['f'] * (1 + p.get('sweep', 0.2) * (0.5 + 0.5 * v) * np.exp(-t / p.get('tp', 0.01)))
        x = np.sin(phase_of(f)) * np.exp(-t / p['dec'])
        if p.get('m2', 0):
            x += p['m2'] * np.sin(phase_of(f * p.get('r2', 2.7))) * np.exp(-t / (p['dec'] * 0.5))
        x += p.get('click', 0.2) * (0.4 + 0.6 * v) * bp(noise(n, rng), 2000, 10000) * np.exp(-t / 0.001)
    elif k == 'noise':
        x = bp(noise(n, rng), p['lo'], p['hi']) * env_ar(t, p.get('a', 0.002), p['dec'])
    elif k == 'zap':
        f = p['f'] * np.exp(-t / p.get('tp', 0.03)) + p.get('f1', 80)
        x = np.sin(phase_of(f)) * np.exp(-t / p['dec'])
    elif k == 'click':
        x = (np.sin(2 * np.pi * p['f'] * t) * np.exp(-t / p['dec']) + 0.3 * bp(noise(n, rng), 3000, 12000) * np.exp(-t / 0.0008))
    elif k == 'snap':
        x = bp(noise(n, rng), 1800, 6500) * np.exp(-t / 0.012) + 0.6 * np.sin(2 * np.pi * 2300 * t) * np.exp(-t / 0.004)
    elif k == 'surdo':
        f = p['f'] * (1 + 0.25 * np.exp(-t / 0.02))
        x = np.sin(phase_of(f)) * np.exp(-t / p['dec']) + 0.25 * bp(noise(n, rng), 200, 2000) * np.exp(-t / 0.01)
        x += 0.3 * np.sin(phase_of(f * 2.3)) * np.exp(-t / (p['dec'] * 0.3))
    else:
        raise ValueError(k)
    x = lp(x, 6000 + 10000 * v)
    return down(hp(x, 30))


# ---- The synthesized sources ---------------------------------------------------------------------------------


def jitter(rng, base, spread):
    return {k: (v * (1 + rng.uniform(-spread, spread)) if isinstance(v, float) else v) for k, v in base.items()}


KICK_FAMILIES = {
    # name: (count, base parameters)
    'deep': (6, dict(len=0.6, f=50.0, sweep=230.0, tp=0.012, sweep2=55.0, tp2=0.05, hold=0.02, dec=0.16, drive=1.6, click=0.25, clickf=2600.0, lp=7000.0)),
    'punch': (6, dict(len=0.55, f=54.0, sweep=300.0, tp=0.01, sweep2=70.0, tp2=0.045, hold=0.025, dec=0.14, drive=2.6, click=0.45, clickf=3300.0, nclick=0.003, lp=9000.0)),
    'bigroom': (5, dict(len=0.75, f=47.0, sweep=420.0, tp=0.009, sweep2=95.0, tp2=0.04, hold=0.035, dec=0.15, drive=5.0, click=0.5, tok=0.35, lp=8500.0, subg=0.55)),
    'techno': (6, dict(len=0.85, f=46.0, sweep=260.0, tp=0.011, sweep2=60.0, tp2=0.06, hold=0.03, dec=0.24, drive=4.0, click=0.3, rumble=0.35, lp=6000.0)),
    'hard': (5, dict(len=0.9, f=52.0, sweep=520.0, tp=0.008, sweep2=180.0, tp2=0.09, hold=0.06, dec=0.22, drive=11.0, click=0.45, tok=0.6, tokdec=0.12, lp=7500.0, bias=0.15)),
    'trance': (5, dict(len=0.5, f=55.0, sweep=360.0, tp=0.008, sweep2=60.0, tp2=0.035, hold=0.02, dec=0.12, drive=2.2, click=0.6, clickf=3800.0, lp=11000.0)),
    'dnb': (5, dict(len=0.4, f=60.0, sweep=330.0, tp=0.007, sweep2=80.0, tp2=0.03, hold=0.015, dec=0.09, drive=2.0, click=0.55, clickf=3500.0, lp=10000.0)),
    '808': (6, dict(len=1.6, f=44.0, sweep=110.0, tp=0.012, sweep2=6.0, tp2=0.15, hold=0.05, dec=0.6, drive=1.2, click=0.15, lp=4500.0, subg=0.5, bias=0.1)),
    'trap': (5, dict(len=0.45, f=58.0, sweep=280.0, tp=0.008, sweep2=60.0, tp2=0.03, hold=0.015, dec=0.1, drive=3.0, click=0.5, lp=9500.0)),
    'lofi': (4, dict(len=0.5, f=55.0, sweep=180.0, tp=0.015, sweep2=40.0, tp2=0.05, hold=0.02, dec=0.13, drive=2.4, click=0.15, lp=3200.0)),
    'acoustic': (6, dict(len=0.55, f=58.0, sweep=90.0, tp=0.01, sweep2=30.0, tp2=0.04, hold=0.008, dec=0.12, drive=0.8, click=0.55, clickf=2200.0, nclick=0.004, shell=0.5, shellf=95.0, lp=7500.0, subg=0.2)),
    'electro': (5, dict(len=0.5, f=52.0, sweep=280.0, tp=0.01, sweep2=40.0, tp2=0.04, hold=0.02, dec=0.15, drive=2.0, click=0.3, fm=2.5, lp=8000.0)),
    'dubstep': (4, dict(len=0.6, f=50.0, sweep=380.0, tp=0.008, sweep2=90.0, tp2=0.05, hold=0.03, dec=0.18, drive=4.5, click=0.6, tok=0.25, lp=9500.0)),
    'future': (4, dict(len=0.45, f=57.0, sweep=300.0, tp=0.008, sweep2=50.0, tp2=0.03, hold=0.02, dec=0.11, drive=1.5, click=0.4, lp=12000.0)),
    'synthwave': (4, dict(len=0.6, f=53.0, sweep=200.0, tp=0.012, sweep2=50.0, tp2=0.05, hold=0.025, dec=0.17, drive=1.4, click=0.35, nclick=0.004, lp=6500.0, rumble=0.12)),
    'industrial': (4, dict(len=0.7, f=48.0, sweep=400.0, tp=0.01, sweep2=120.0, tp2=0.06, hold=0.04, dec=0.2, drive=14.0, click=0.6, tok=0.5, lp=6000.0, bias=0.25)),
}

SNARE_FAMILIES = {
    'acoustic': (7, dict(len=0.55, tone=200.0, bdec=0.11, wdec=0.13, drive=0.8, bodyg=1.0, wireg=0.85, crackg=0.6, rim=0.6, rimf=930.0, room=0.12, comp=0.3)),
    'fat': (5, dict(len=0.7, tone=185.0, bdec=0.16, wdec=0.18, drive=1.2, bodyg=1.1, wireg=0.7, crackg=0.5, rim=0.4, room=0.2, comp=0.5, ir='room')),
    'tight': (5, dict(len=0.4, tone=240.0, bdec=0.07, wdec=0.08, drive=1.0, bodyg=0.9, wireg=0.8, crackg=0.8, rim=0.7, rimf=1100.0, room=0.08, comp=0.4)),
    '909': (5, dict(len=0.45, tone=190.0, modes=(1.0, 1.74), mgains=(1.0, 0.6), bdec=0.08, wdec=0.11, whp=2200.0, wlp=11000.0, drive=1.5, bodyg=0.9, wireg=1.0, crackg=0.4, comp=0.3)),
    '808': (5, dict(len=0.35, tone=235.0, modes=(1.0, 2.1), mgains=(1.0, 0.7), bdec=0.06, wdec=0.07, whp=3000.0, wlp=12000.0, drive=0.6, bodyg=1.0, wireg=0.7, crackg=0.2)),
    'trap': (5, dict(len=0.4, tone=230.0, bdec=0.06, wdec=0.075, whp=2400.0, drive=2.0, bodyg=0.9, wireg=0.9, crackg=0.8, comp=0.6, room=0.12, ir='plate')),
    'dnb': (5, dict(len=0.35, tone=260.0, bdec=0.06, wdec=0.07, drive=2.2, bodyg=1.0, wireg=0.8, crackg=1.0, rim=0.8, rimf=1250.0, comp=0.7, room=0.06)),
    'dubstep': (5, dict(len=0.75, tone=195.0, bdec=0.14, wdec=0.16, drive=2.6, bodyg=1.1, wireg=0.9, crackg=0.8, comp=0.8, room=0.3, ir='plate', etone=0.3, etf=210.0)),
    'house': (5, dict(len=0.4, tone=210.0, modes=(1.0, 1.7), mgains=(1.0, 0.5), bdec=0.07, wdec=0.1, whp=2600.0, drive=1.2, bodyg=0.8, wireg=1.0, crackg=0.5, comp=0.3)),
    'techno': (4, dict(len=0.45, tone=205.0, bdec=0.06, wdec=0.14, whp=3000.0, wlp=8000.0, drive=2.4, bodyg=0.6, wireg=1.1, crackg=0.6, comp=0.5, room=0.2, ir='room')),
    'lofi': (4, dict(len=0.45, tone=190.0, bdec=0.09, wdec=0.11, wlp=5000.0, drive=1.8, bodyg=1.0, wireg=0.8, crackg=0.3, comp=0.6)),
    'electro': (4, dict(len=0.4, tone=220.0, modes=(1.0, 1.5), mgains=(1.0, 0.8), bdec=0.05, wdec=0.09, drive=1.6, bodyg=0.7, wireg=0.9, crackg=0.5, etone=0.6, etf=330.0, etdec=0.04)),
    'big': (4, dict(len=0.9, tone=180.0, bdec=0.18, wdec=0.22, drive=1.6, bodyg=1.0, wireg=0.9, crackg=0.7, comp=0.7, room=0.45, ir='hall')),
    'brush': (4, dict(len=0.45, tone=210.0, bdec=0.05, wdec=0.16, whp=1500.0, wlp=7000.0, drive=0.3, bodyg=0.35, wireg=1.2, crackg=0.05, cdec=0.01)),
    'piccolo': (3, dict(len=0.35, tone=300.0, bdec=0.06, wdec=0.09, drive=0.9, bodyg=0.9, wireg=0.9, crackg=0.9, rim=0.9, rimf=1400.0, room=0.1)),
}

CLAP_FAMILIES = {
    'tight': (5, dict(len=0.4, bursts=3, spacing=0.007, decay=0.09, center=1500.0, air=0.3)),
    'classic': (6, dict(len=0.6, bursts=4, spacing=0.0095, decay=0.15, center=1300.0, air=0.35)),
    'big': (5, dict(len=0.9, bursts=5, spacing=0.011, decay=0.25, center=1150.0, air=0.4, real=0.6, room=0.25)),
    'real': (5, dict(len=0.7, bursts=4, spacing=0.009, decay=0.14, center=1400.0, air=0.3, real=1.0, room=0.12)),
    'snappy': (4, dict(len=0.45, bursts=4, spacing=0.006, decay=0.1, center=1900.0, air=0.5, room=0.1, ir='plate')),
}

HAT_FAMILIES = {
    'classic': (5, dict(base=380.0, noise=0.3, bp=7500.0, hp=6500.0, cdec=0.045, pdec=0.06, odec=0.42)),
    'bright': (4, dict(base=470.0, noise=0.4, bp=9000.0, hp=8000.0, cdec=0.03, pdec=0.05, odec=0.35)),
    'dark': (4, dict(base=330.0, noise=0.25, bp=6000.0, hp=5000.0, cdec=0.06, pdec=0.08, odec=0.6)),
    'noisy': (4, dict(base=420.0, noise=0.75, bp=7000.0, hp=7000.0, cdec=0.04, pdec=0.06, odec=0.5)),
    'metal': (4, dict(base=520.0, noise=0.12, bp=8000.0, hp=6000.0, cdec=0.05, pdec=0.07, odec=0.7)),
    'lofi': (3, dict(base=360.0, noise=0.5, bp=5500.0, hp=4500.0, cdec=0.05, pdec=0.07, odec=0.45)),
}

CYMBAL_KINDS = {
    'crash': (5, dict(len=3.0, base=320.0, noise=0.6, dec=0.9, hp=2200.0, swell=0.5)),
    'crash-dark': (3, dict(len=3.4, base=260.0, noise=0.5, dec=1.1, hp=1600.0, swell=0.6)),
    'ride': (4, dict(len=2.8, base=410.0, noise=0.25, dec=0.9, hp=2600.0, bell=0.35, bellf=880.0)),
    'cup': (3, dict(len=2.0, base=450.0, noise=0.1, dec=0.7, hp=2000.0, bell=1.0, bellf=1050.0)),
    'china': (3, dict(len=2.2, base=300.0, noise=0.6, dec=0.6, hp=1500.0, trash=0.6)),
    'splash': (3, dict(len=1.3, base=480.0, noise=0.6, dec=0.35, hp=3000.0)),
    'e-crash': (3, dict(len=2.4, base=360.0, noise=0.85, dec=0.7, hp=3500.0)),
}

TOM_FAMILIES = {
    'acoustic': dict(len=1.1, sweep=0.25, tp=0.03, dec=0.32, m2=0.3, stick=0.35, shell=0.2),
    'studio': dict(len=0.9, sweep=0.18, tp=0.025, dec=0.24, m2=0.25, stick=0.45, shell=0.15, drive=1.2),
    'big': dict(len=1.4, sweep=0.3, tp=0.04, dec=0.45, m2=0.35, stick=0.3, shell=0.25, drive=1.5),
    'electronic': dict(len=0.9, sweep=1.2, tp=0.04, dec=0.25, m2=0.0, stick=0.1, shell=0.35),
    '808': dict(len=1.0, sweep=0.35, tp=0.05, dec=0.3, m2=0.0, stick=0.05, shell=0.0),
    '909': dict(len=0.8, sweep=0.5, tp=0.02, dec=0.22, m2=0.15, stick=0.25, shell=0.4, drive=1.0),
    'jazz': dict(len=1.0, sweep=0.12, tp=0.02, dec=0.36, m2=0.45, stick=0.3, shell=0.12),
}
TOM_PITCHES = {'lo': 82.0, 'mid': 118.0, 'hi': 165.0}

PERC = {
    'syn-cowbell': dict(kind='cowbell', len=0.5, f=545.0, dec=0.12),
    'syn-cowbell-hi': dict(kind='cowbell', len=0.4, f=800.0, dec=0.08),
    'syn-conga-hi': dict(kind='tone', len=0.4, f=370.0, sweep=0.15, dec=0.12, click=0.2),
    'syn-conga-mid': dict(kind='tone', len=0.45, f=260.0, sweep=0.15, dec=0.14, click=0.2),
    'syn-conga-lo': dict(kind='tone', len=0.5, f=185.0, sweep=0.15, dec=0.16, click=0.2),
    'syn-bongo-hi': dict(kind='tone', len=0.3, f=520.0, sweep=0.2, dec=0.07, click=0.3, m2=0.2),
    'syn-bongo-lo': dict(kind='tone', len=0.35, f=390.0, sweep=0.2, dec=0.09, click=0.3, m2=0.2),
    'syn-timbale-hi': dict(kind='tone', len=0.6, f=640.0, sweep=0.05, dec=0.18, click=0.5, m2=0.5, r2=1.52),
    'syn-timbale-lo': dict(kind='tone', len=0.7, f=460.0, sweep=0.05, dec=0.22, click=0.5, m2=0.5, r2=1.52),
    'syn-claves': dict(kind='tone', len=0.25, f=2500.0, sweep=0.0, dec=0.035, click=0.05),
    'syn-rim': dict(kind='tone', len=0.15, f=1700.0, sweep=0.1, dec=0.012, click=0.6, m2=0.5, r2=2.3),
    'syn-woodblock-hi': dict(kind='tone', len=0.2, f=1150.0, sweep=0.05, dec=0.03, click=0.2, m2=0.3),
    'syn-woodblock-lo': dict(kind='tone', len=0.22, f=820.0, sweep=0.05, dec=0.035, click=0.2, m2=0.3),
    'syn-agogo-hi': dict(kind='tone', len=0.6, f=1050.0, sweep=0.0, dec=0.18, click=0.1, m2=0.4, r2=2.6),
    'syn-agogo-lo': dict(kind='tone', len=0.6, f=780.0, sweep=0.0, dec=0.2, click=0.1, m2=0.4, r2=2.6),
    'syn-maracas': dict(kind='noise', len=0.12, lo=5000.0, hi=14000.0, dec=0.025, a=0.004),
    'syn-shaker': dict(kind='noise', len=0.2, lo=4000.0, hi=12000.0, dec=0.05, a=0.015),
    'syn-cabasa': dict(kind='noise', len=0.18, lo=6000.0, hi=15000.0, dec=0.04, a=0.008),
    'syn-tambourine': dict(kind='noise', len=0.4, lo=6000.0, hi=16000.0, dec=0.09, a=0.001),
    'syn-zap': dict(kind='zap', len=0.3, f=2500.0, tp=0.02, f1=120.0, dec=0.08),
    'syn-zap-lo': dict(kind='zap', len=0.4, f=1200.0, tp=0.04, f1=60.0, dec=0.12),
    'syn-hiq': dict(kind='zap', len=0.12, f=3000.0, tp=0.006, f1=900.0, dec=0.025),
    'syn-click': dict(kind='click', len=0.05, f=4000.0, dec=0.002),
    'syn-seq-lo': dict(kind='click', len=0.06, f=1000.0, dec=0.008),
    'syn-seq-hi': dict(kind='click', len=0.06, f=2000.0, dec=0.008),
    'syn-snap': dict(kind='snap', len=0.12),
    'syn-surdo': dict(kind='surdo', len=1.2, f=62.0, dec=0.35),
    'syn-surdo-mute': dict(kind='surdo', len=0.3, f=64.0, dec=0.06),
    'syn-triangle': dict(kind='tone', len=2.0, f=4100.0, sweep=0.0, dec=0.8, click=0.02, m2=0.6, r2=1.73),
    'syn-triangle-mute': dict(kind='tone', len=0.25, f=4100.0, sweep=0.0, dec=0.04, click=0.02, m2=0.6, r2=1.73),
}


def synth_jobs():
    """Every synthesized source: (id, class, builder, params, strengths)."""
    jobs = []
    seed = np.random.default_rng(20261208)
    for fam, (count, base) in KICK_FAMILIES.items():
        for i in range(count):
            p = jitter(seed, base, 0.16)
            if fam == '808':
                p['f'] = 440 * 2 ** ((29 + i * 1.3 - 69) / 12)  # tuned 808s from F0 up
            jobs.append((f'syn-kick-{fam}-{i + 1}', 'kick', 'kick', p, STRENGTHS))
    for fam, (count, base) in SNARE_FAMILIES.items():
        for i in range(count):
            p = jitter(seed, base, 0.18)
            jobs.append((f'syn-snare-{fam}-{i + 1}', 'snare', 'snare', p, STRENGTHS))
    for fam, (count, base) in CLAP_FAMILIES.items():
        for i in range(count):
            p = jitter(seed, base, 0.2)
            jobs.append((f'syn-clap-{fam}-{i + 1}', 'clap', 'clap', p, STRENGTHS))
    for fam, (count, base) in HAT_FAMILIES.items():
        for i in range(count):
            p = jitter(seed, base, 0.15)
            for kind in ('closed', 'pedal', 'open'):
                jobs.append((f'syn-hat-{fam}-{i + 1}-{kind}', 'hat', 'hat-' + kind, p, STRENGTHS if kind != 'open' else (0.35, 0.7, 1.0)))
    for kind, (count, base) in CYMBAL_KINDS.items():
        for i in range(count):
            p = jitter(seed, base, 0.12)
            jobs.append((f'syn-cym-{kind}-{i + 1}', 'cymbal', 'cymbal', p, (0.35, 0.7, 1.0)))
    for fam, base in TOM_FAMILIES.items():
        for name, f in TOM_PITCHES.items():
            p = dict(base, f=f)
            jobs.append((f'syn-tom-{fam}-{name}', 'tom', 'tom', p, (0.35, 0.7, 1.0)))
    for pid, p in PERC.items():
        jobs.append((pid, 'perc', 'perc', p, (0.4, 1.0)))
    return jobs


BUILD = {'kick': kick, 'snare': snare, 'clap': clap, 'cymbal': cymbal, 'tom': tom, 'perc': perc,
         'hat-closed': lambda p, v, r: hat(p, v, r, 'closed'), 'hat-pedal': lambda p, v, r: hat(p, v, r, 'pedal'),
         'hat-open': lambda p, v, r: hat(p, v, r, 'open')}


def render_synth(job):
    sid, cls, builder, p, strengths = job
    layers = []
    for li, v in enumerate(strengths):
        files = []
        for r in range(RR):
            seed = int(hashlib.sha256(f'{sid}/{li}/{r}'.encode()).hexdigest()[:8], 16)
            x = BUILD[builder](p, v, np.random.default_rng(seed))
            x = finish(np.asarray(x, dtype=np.float64).reshape(-1), cap=p.get('len'), floor_db=-62)
            files.append(write(f'{sid}-{li}-{r}', x))
        layers.append(dict(v=v, files=files))
    return sid, dict(cls=cls, layers=layers, origin='lumora')


def render_recorded(item):
    sid, vels = item
    layers = []
    paths = []
    for li, (v, files) in enumerate(vels):
        out = []
        for r, f in enumerate(files):
            x, path = fetch(f)
            paths.append(path)
            slow = sid in ('rec-mark-tree', 'rec-guiro-long', 'rec-whistle-long', 'rec-ratchet')
            cap = 4.0 if sid.startswith(('rec-crash', 'rec-clash', 'rec-gong')) else 2.5
            out.append(write(f'{sid}-{li}-{r}', finish(x, floor_db=-60, cap=cap, fade=0.08, slow_onset=slow)))
        layers.append(dict(v=v, files=out))
    return sid, dict(cls='recorded', layers=layers, origin='vcsl', sources=paths)


def write(name, x):
    """The master (16-bit WAV) and the app's MP3; returns the file name (without extension)."""
    pcm = np.clip(np.round(x * 32767), -32768, 32767).astype('<i2')
    wav = os.path.join(HQ, name + '.wav')
    sf.write(wav, pcm, SR, subtype='PCM_16')
    mp3 = os.path.join(OUT, name + '.mp3')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, '-fflags', '+bitexact', '-flags:a', '+bitexact',
                    '-c:a', 'libmp3lame', '-q:a', '2', '-ac', '1', mp3], check=True)
    return name


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(HQ, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith('.mp3'):
            os.remove(os.path.join(OUT, f))
    jobs = synth_jobs()
    rec = list(RECORDED.items())
    pool = {}
    with ProcessPoolExecutor(max_workers=int(os.environ.get('KITS_WORKERS', os.cpu_count() or 2))) as ex:
        for sid, entry in ex.map(render_recorded, rec, chunksize=1):
            pool[sid] = entry
        for sid, entry in ex.map(render_synth, jobs, chunksize=2):
            pool[sid] = entry
    for sid, e in pool.items():
        for l in e['layers']:
            l['frames'] = [sf.info(os.path.join(HQ, f + '.wav')).frames for f in l['files']]
    size = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT) if f.endswith('.mp3'))
    with open(POOL_JSON, 'w') as f:
        json.dump(dict(sampleRate=SR, bytes=size, sources=pool), f, indent=0)
    n = sum(len(l['files']) for e in pool.values() for l in e['layers'])
    print(f'{len(pool)} sources, {n} files, {size / 1e6:.1f} MB of MP3')


if __name__ == '__main__':
    sys.exit(main())
