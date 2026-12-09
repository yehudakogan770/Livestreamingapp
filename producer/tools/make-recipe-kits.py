#!/usr/bin/env python3
"""Lumora's 200 drum kits in the Yamaha format, as recipes over a compact source pool.

    python3 producer/tools/make-kit-pool.py        # the source pool (once; see that script)
    python3 producer/tools/make-recipe-kits.py     # the kits, their checks and the app's files

Every kit has the full Yamaha drum key layout (keys 13-91 with Yamaha's names, alternate groups and Key
Off, plus Lumora's effects keys 93-100), a sound on every key, velocity that changes the sound (four or
five source strengths and recipe-driven filter, drive, transient, decay and room on every key, round
robins on kicks, snares, claps and hi-hats), and a keyboard program (bank MSB 127, LSB 0) of the
nearest preset kit of a Yamaha keyboard.

A kit is a recipe for each key over the sources of the pool (producer/tools/kit_dsp.py renders one, as the
app does in producer/src/audio/kits/recipeDsp.ts), so the whole library costs only the pool on disk.
The kits of the EDM kits pack (make-edm-kits.py), the Studio kits (make-pro.py) and the Variations kits
(make-variations.py) are among the 200: their keys play their own files through a recipe, and the keys
they lack are filled from the pool.

The script levels every key against the class it belongs to (kicks with kicks, hats with hats, as the
other kits of the app), checks every rendered sound (no clipping, DC, clicks, silence, NaN), checks
velocity (brightness and attack rise with velocity, smoothly; round robins differ) and that the kits are
all different (a distance between the kick, snare, clap and hi-hat of every two kits), and writes:

    docs/producer-samples/recipe-kits.json           the kits: sources, recipes, keys (the app reads it)
    producer/src/audio/kits/recipeKits.gen.ts        the list of kits for the app (ids, names, groups)
    producer/src/audio/kits/recipeParity.gen.json    reference renders for the app's renderer test
    producer/tools/out/recipe-kits-report.json       the numbers of the checks
"""

import hashlib
import importlib.util
import json
import math
import os
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kit_dsp as D  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(HERE))
SAMPLES = os.path.join(ROOT, 'docs', 'producer-samples')
HQ = os.path.join(ROOT, 'producer', 'tools', 'out', 'hq')
POOL_JSON = os.path.join(ROOT, 'producer', 'tools', 'out', 'kit-pool.json')
OUT_JSON = os.path.join(SAMPLES, 'recipe-kits.json')
GEN_TS = os.path.join(ROOT, 'producer', 'src', 'audio', 'kits', 'recipeKits.gen.ts')
PARITY = os.path.join(ROOT, 'producer', 'src', 'audio', 'kits', 'recipeParity.gen.json')
REPORT = os.path.join(ROOT, 'producer', 'tools', 'out', 'recipe-kits-report.json')
CHECKS = os.path.join(ROOT, 'producer', 'src', 'audio', 'kits', 'recipeChecks.gen.json')
SR = D.SR

# ---- The key layout (the same as producer/src/audio/kits/yamahaMap.ts) -------------------------------------

KEYS = list(range(13, 92)) + list(range(93, 101))
CORE5 = {24, 35, 36, 17, 18, 37, 38, 40, 39, 42, 44, 46}  # five velocity zones and two round robins in the app
ZONES5 = (0.16, 0.44, 0.65, 0.83, 0.96)
ZONES3 = (0.35, 0.65, 0.9)

ROLE = {13: 'surdo-mute', 14: 'surdo-open', 15: 'hiq', 16: 'whip', 17: 'snare-soft', 18: 'open-rim', 19: 'castanet',
        20: 'brush-tap', 21: 'brush-swirl', 22: 'brush-slap', 23: 'brush-tap-swirl', 24: 'kick-soft', 25: 'snare-roll',
        26: 'snap', 27: 'high-q', 28: 'slap', 29: 'scratch-push', 30: 'scratch-pull', 31: 'sticks', 32: 'square-click',
        33: 'metro-click', 34: 'metro-bell', 35: 'kick2', 36: 'kick', 37: 'side-stick', 38: 'snare', 39: 'clap',
        40: 'snare2', 41: 'tom', 42: 'hat-closed', 43: 'tom', 44: 'hat-pedal', 45: 'tom', 46: 'hat-open', 47: 'tom',
        48: 'tom', 49: 'crash1', 50: 'tom', 51: 'ride1', 52: 'china', 53: 'cup', 55: 'splash', 57: 'crash2', 59: 'ride2'}
CLASS = {}
for k in KEYS:
    r = ROLE.get(k, 'perc')
    CLASS[k] = ('kick' if r in ('kick', 'kick2', 'kick-soft') else 'snare' if r in ('snare', 'snare2', 'snare-soft', 'open-rim') else
                'clap' if r == 'clap' else 'hat' if r.startswith('hat') else 'tom' if r == 'tom' else
                'cymbal' if r in ('crash1', 'crash2', 'ride1', 'ride2', 'china', 'cup', 'splash') else 'fx' if k >= 85 else 'perc')

# ---- Sources ---------------------------------------------------------------------------------------------------

POOL = json.load(open(POOL_JSON))['sources']
MANIFESTS = {}
for name in ('manifest.json', 'pro-manifest.json', 'edm-kits-manifest.json', 'var-manifest.json'):
    p = os.path.join(SAMPLES, name)
    if os.path.exists(p):
        MANIFESTS[name] = {s['id']: s for s in json.load(open(p))['sounds']}
MASTERS = {}
for m in MANIFESTS.values():
    for s in m.values():
        for z in s['zones']:
            for l in z['layers']:
                if l.get('master'):
                    MASTERS[l['file']] = os.path.join(HQ, l['master'])


def ref_layers(pack, sound, key):
    """A key of a kit (or a note of a sound) of an existing pack, as pool layers."""
    s = MANIFESTS[pack][sound]
    for z in s['zones']:
        if z['lo'] <= key <= z['hi']:
            out = []
            for l in z['layers']:
                out.append(dict(v=round(l['vel'] / 127, 3), f=[l['file']], p=key - z['root']))
            return out
    return None


class Sources:
    """The sources a set of kits uses, in order (the kit file's list)."""

    def __init__(self):
        self.list = []
        self.index = {}

    def pool(self, sid):
        if sid not in self.index:
            e = POOL[sid]
            self.index[sid] = len(self.list)
            self.list.append(dict(id=sid, layers=[dict(v=l['v'], f=[f'kit-pool/{f}.mp3' for f in l['files']]) for l in e['layers']]))
        return self.index[sid]

    def ref(self, pack, sound, key):
        sid = f'{pack}:{sound}:{key}'
        if sid not in self.index:
            layers = ref_layers(pack, sound, key)
            if not layers:
                return None
            self.index[sid] = len(self.list)
            self.list.append(dict(id=sid, layers=layers))
        return self.index[sid]

    def get(self, spec):
        """'pool-id' or ('pack', 'sound', key)."""
        return self.pool(spec) if isinstance(spec, str) else self.ref(*spec)


SRC = Sources()
_CACHE = {}


def load(f):
    """A file's samples (the lossless master when there is one, else the MP3), trimmed as the app does."""
    if f in _CACHE:
        return _CACHE[f]
    if f.startswith('kit-pool/'):
        path = os.path.join(HQ, 'kit-pool', f[len('kit-pool/'):-4] + '.wav')
    else:
        path = MASTERS.get(f)
    if path and os.path.exists(path):
        x, sr = sf.read(path, always_2d=True, dtype='float64')
        x = x.mean(axis=1)
    else:
        raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', os.path.join(SAMPLES, f), '-f', 'f32le', '-ac', '1', '-ar', str(SR), '-'],
                             check=True, capture_output=True).stdout
        x = np.frombuffer(raw, dtype='<f4').astype(np.float64)
    x = D.trim_start(x.astype(np.float32).astype(np.float64))
    _CACHE[f] = x
    return x


# ---- Kits: categories, names, programs ----------------------------------------------------------------------------

# Category: (EDM?, keyboard program (0-based; MSB 127 LSB 0), number of kits)
CATEGORIES = {
    'Standard': (False, 0, 8), 'Room': (False, 8, 6), 'Rock': (False, 16, 6), 'Pop': (False, 0, 5), 'Funk': (False, 0, 4),
    'Jazz': (False, 32, 5), 'Brush': (False, 40, 4), 'Vintage': (False, 8, 4), 'Studio': (False, 0, 5), 'Live': (False, 8, 4),
    'R&B': (False, 25, 4), 'Hip-Hop': (False, 25, 6), 'Lo-fi': (False, 25, 4), 'Latin': (False, 0, 5), 'Afro': (False, 0, 3),
    'World & Arabic': (False, 0, 4), 'Orchestral': (False, 48, 2), 'Cinematic': (False, 48, 4),
    'Analog 808': (True, 25, 6), 'Analog 909': (True, 24, 6), 'Electronic': (True, 24, 6), 'Dance': (True, 27, 6),
    'House': (True, 27, 12), 'Techno': (True, 24, 10), 'Trance': (True, 27, 8), 'Dubstep': (True, 24, 8),
    'Drum & Bass': (True, 24, 8), 'Trap': (True, 25, 8), 'Breakbeat': (True, 24, 5), 'Hardstyle': (True, 27, 5),
    'Future Bass': (True, 27, 6), 'Synthwave': (True, 24, 5), 'Industrial': (True, 24, 4), 'Big Room': (True, 27, 5),
    'Electro': (True, 24, 5), 'Garage': (True, 27, 4),
}
assert sum(c[2] for c in CATEGORIES.values()) == 200

# Kits that already exist (their ids stay): (id, name, category, how).
#   'edm'  - a kit of the EDM kits pack: its own files on its keys, the rest filled
#   'pro'/'var' - Studio and Variations kits, the same way
#   'new'  - an earlier General MIDI kit (its id and name stay), now designed anew from the pool
EXISTING = [
    ('s-kit-standard', 'Standard Kit', 'Standard', 'edm'),
    ('s-kit-standard1', 'Standard Kit 2', 'Standard', 'new'), ('s-kit-standard2', 'Standard Kit 3', 'Standard', 'new'),
    ('s-kit-standard3', 'Standard Kit 4', 'Standard', 'new'), ('s-kit-standard5', 'Standard Kit 5', 'Standard', 'new'),
    ('s-kit-standard6', 'Standard Kit 6', 'Standard', 'new'),
    ('s-kit-room', 'Room Kit', 'Room', 'new'), ('s-kit-room1', 'Room Kit 2', 'Room', 'new'), ('s-kit-room3', 'Room Kit 3', 'Room', 'new'),
    ('s-kit-room4', 'Room Kit 4', 'Room', 'new'), ('s-kit-room5', 'Room Kit 5', 'Room', 'new'), ('s-kit-room6', 'Room Kit 6', 'Room', 'new'),
    ('s-kit-power', 'Power Kit', 'Rock', 'new'), ('s-kit-power1', 'Power Kit 2', 'Rock', 'new'), ('s-kit-power2', 'Power Kit 3', 'Rock', 'new'),
    ('s-kit-power3', 'Power Kit 4', 'Rock', 'new'),
    ('s-kit-jazz', 'Jazz Kit', 'Jazz', 'new'), ('s-kit-jazz1', 'Jazz Kit 2', 'Jazz', 'new'), ('s-kit-jazz2', 'Jazz Kit 3', 'Jazz', 'new'),
    ('s-kit-jazz3', 'Jazz Kit 4', 'Jazz', 'new'),
    ('s-kit-brush', 'Brush Kit', 'Brush', 'new'), ('s-kit-brush1', 'Brush Kit 2', 'Brush', 'new'), ('s-kit-brush2', 'Brush Kit 3', 'Brush', 'new'),
    ('s-pro-kit-brush', 'Studio Brush Kit', 'Brush', 'pro'),
    ('s-pro-kit', 'Studio Kit', 'Studio', 'pro'),
    ('s-pro-kit-darbuka', 'Darbuka Kit', 'World & Arabic', 'pro'),
    ('s-var-kit-pop', 'Pop Kit', 'Pop', 'var'), ('s-var-kit-ballad', 'Ballad Kit', 'Pop', 'var'),
    ('s-var-kit-latin', 'Latin Kit', 'Latin', 'var'), ('s-var-kit-party', 'Party Kit', 'World & Arabic', 'var'),
    ('s-kit-orchestra', 'Orchestra Kit', 'Orchestral', 'new'),
    ('s-kit-electronic', 'Electronic Kit', 'Electronic', 'new'),
    ('s-kit-808', 'TR-808 Kit', 'Analog 808', 'new'),
    ('s-kit-analog-808', 'Analog 808 Kit', 'Analog 808', 'edm'), ('s-kit-analog-909', 'Analog 909 Kit', 'Analog 909', 'edm'),
    ('s-kit-edm', 'EDM Kit', 'Dance', 'edm'), ('s-kit-trap', 'Trap Kit', 'Trap', 'edm'), ('s-kit-trap-modern', 'Modern Trap Kit', 'Trap', 'edm'),
    ('s-kit-bigroom', 'Big Room Kit', 'Big Room', 'edm'), ('s-kit-prog-house', 'Progressive House Kit', 'House', 'edm'),
    ('s-kit-future-house', 'Future House Kit', 'House', 'edm'), ('s-kit-deep-house', 'Deep House Kit', 'House', 'edm'),
    ('s-kit-tech-house', 'Tech House Kit', 'House', 'edm'), ('s-kit-bass-house', 'Bass House Kit', 'House', 'edm'),
    ('s-kit-techno', 'Techno Kit', 'Techno', 'edm'), ('s-kit-melodic-techno', 'Melodic Techno Kit', 'Techno', 'edm'),
    ('s-kit-trance', 'Trance Kit', 'Trance', 'edm'), ('s-kit-dubstep', 'Dubstep Kit', 'Dubstep', 'edm'), ('s-kit-riddim', 'Riddim Kit', 'Dubstep', 'edm'),
    ('s-kit-dnb', 'Drum & Bass Kit', 'Drum & Bass', 'edm'), ('s-kit-future-bass', 'Future Bass Kit', 'Future Bass', 'edm'),
    ('s-kit-hardstyle', 'Hardstyle Kit', 'Hardstyle', 'edm'), ('s-kit-electro-house', 'Electro House Kit', 'Electro', 'edm'),
    ('s-kit-moombahton', 'Moombahton Kit', 'Latin', 'edm'), ('s-kit-garage', 'UK Garage Kit', 'Garage', 'edm'),
    ('s-kit-afro-house', 'Afro House Kit', 'Afro', 'edm'), ('s-kit-lofi', 'Lo-fi Chill Kit', 'Lo-fi', 'edm'),
]

# Names of the new kits, by category (Yamaha-style: a character and "Kit").
NAMES = {
    'Standard': ['Classic Kit', 'Natural Kit'],
    'Room': [],
    'Rock': ['Arena Rock Kit', 'Hard Rock Kit'],
    'Pop': ['Modern Pop Kit', 'Bright Pop Kit', 'Ballad Pop Kit'],
    'Funk': ['Funk Kit', 'Tight Funk Kit', 'Soul Funk Kit', 'Fusion Kit'],
    'Jazz': ['Bebop Kit'],
    'Brush': [],
    'Vintage': ['Vintage Kit', 'Sixties Kit', 'Seventies Kit', 'Northern Soul Kit'],
    'Studio': ['Studio Kit 2', 'Session Kit', 'Big Studio Kit'],
    'Live': ['Live Kit', 'Stage Kit', 'Club Live Kit'],
    'R&B': ['R&B Kit', 'Neo Soul Kit', 'Slow Jam Kit', 'Modern R&B Kit'],
    'Hip-Hop': ['Hip-Hop Kit', 'Boom Bap Kit', 'Old School Kit', 'West Coast Kit', 'Dusty Break Kit', 'Drill Kit'],
    'Lo-fi': ['Lo-fi Kit', 'Tape Kit', 'Vinyl Kit'],
    'Latin': ['Reggaeton Kit', 'Salsa Kit', 'Dembow Kit'],
    'Afro': ['Afrobeats Kit', 'Amapiano Kit'],
    'World & Arabic': ['Arabic Kit', 'Frame Drum Kit'],
    'Orchestral': ['Symphony Kit'],
    'Cinematic': ['Cinematic Kit', 'Epic Kit', 'Trailer Kit'],
    'Analog 808': ['808 Boom Kit', '808 Deep Kit', '808 Bright Kit', '808 Tight Kit'],
    'Analog 909': ['909 Punch Kit', '909 Warehouse Kit', '909 Dirty Kit', '909 Crisp Kit', '909 Deep Kit'],
    'Electronic': ['Electronic Kit 2', 'Digital Kit', 'Modular Kit', 'Glitch Kit', 'Minimal Kit'],
    'Dance': ['Dance Kit', 'Club Kit', 'Festival Kit', 'Pop Dance Kit', 'Nu Disco Kit'],
    'House': ['House Kit', 'Classic House Kit', 'Funky House Kit', 'Soulful House Kit', 'Jackin House Kit', 'Organic House Kit', 'Disco House Kit'],
    'Techno': ['Techno Kit 2', 'Peak Techno Kit', 'Hard Techno Kit', 'Detroit Kit', 'Dub Techno Kit', 'Acid Kit', 'Minimal Techno Kit', 'Raw Techno Kit'],
    'Trance': ['Uplifting Trance Kit', 'Psy Trance Kit', 'Progressive Trance Kit', 'Tech Trance Kit', 'Vocal Trance Kit', 'Goa Kit', 'Hard Trance Kit'],
    'Dubstep': ['Brostep Kit', 'Deep Dubstep Kit', 'Melodic Dubstep Kit', 'Tearout Kit', 'Halftime Kit', 'Heavy Bass Kit'],
    'Drum & Bass': ['Liquid Kit', 'Neurofunk Kit', 'Jungle Kit', 'Jump Up Kit', 'Rollers Kit', 'Atmospheric DnB Kit', 'Dancefloor DnB Kit'],
    'Trap': ['Hard Trap Kit', 'Festival Trap Kit', 'Dark Trap Kit', 'Melodic Trap Kit', 'Phonk Kit', 'Rage Kit'],
    'Breakbeat': ['Breakbeat Kit', 'Big Beat Kit', 'Nu Skool Breaks Kit', 'Funky Breaks Kit', 'Electro Breaks Kit'],
    'Hardstyle': ['Rawstyle Kit', 'Euphoric Kit', 'Hardcore Kit', 'Hard Dance Kit'],
    'Future Bass': ['Kawaii Kit', 'Chill Future Kit', 'Future Pop Kit', 'Wave Kit', 'Color Bass Kit'],
    'Synthwave': ['Synthwave Kit', 'Retrowave Kit', 'Darksynth Kit', 'Outrun Kit', 'Eighties Kit'],
    'Industrial': ['Industrial Kit', 'EBM Kit', 'Noise Kit', 'Metal Machine Kit'],
    'Big Room': ['Mainstage Kit', 'Big Drop Kit', 'Stadium Kit', 'Anthem Kit'],
    'Electro': ['Electro Kit', 'Complextro Kit', 'Fidget Kit', 'Dirty Electro Kit'],
    'Garage': ['Speed Garage Kit', '2-Step Kit', 'Future Garage Kit'],
}

TAGS = {
    'Standard': ['acoustic', 'pop', 'rock'], 'Room': ['acoustic', 'room', 'live'], 'Rock': ['rock', 'big', 'power'], 'Pop': ['pop', 'acoustic'],
    'Funk': ['funk', 'tight', 'soul'], 'Jazz': ['jazz', 'swing'], 'Brush': ['brushes', 'jazz', 'ballad'], 'Vintage': ['vintage', 'retro', 'warm'],
    'Studio': ['studio', 'acoustic', 'real'], 'Live': ['live', 'stage', 'acoustic'], 'R&B': ['r&b', 'soul', 'urban'],
    'Hip-Hop': ['hip hop', 'urban', 'beats'], 'Lo-fi': ['lo-fi', 'chill', 'beats'], 'Latin': ['latin', 'reggaeton', 'salsa'],
    'Afro': ['afro', 'afrobeats', 'percussion'], 'World & Arabic': ['world', 'arabic', 'middle eastern', 'percussion'],
    'Orchestral': ['orchestra', 'concert', 'timpani'], 'Cinematic': ['cinematic', 'epic', 'trailer'],
    'Analog 808': ['808', 'analog', 'drum machine'], 'Analog 909': ['909', 'analog', 'drum machine'], 'Electronic': ['electronic', 'synth'],
    'Dance': ['dance', 'club'], 'House': ['house', 'club'], 'Techno': ['techno', 'warehouse'], 'Trance': ['trance', 'uplifting'],
    'Dubstep': ['dubstep', 'bass music'], 'Drum & Bass': ['drum & bass', 'dnb', 'jungle'], 'Trap': ['trap', '808', 'hip hop'],
    'Breakbeat': ['breakbeat', 'breaks'], 'Hardstyle': ['hardstyle', 'hard dance'], 'Future Bass': ['future bass', 'pop'],
    'Synthwave': ['synthwave', 'retro', '80s'], 'Industrial': ['industrial', 'distorted'], 'Big Room': ['big room', 'festival'],
    'Electro': ['electro', 'electro house'], 'Garage': ['uk garage', 'garage', '2-step'],
}


def kit_list():
    """The 200 kits: (id, name, category, how), in category order."""
    out = []
    used = set()
    for cat, (edm, prog, count) in CATEGORIES.items():
        mine = [e for e in EXISTING if e[2] == cat]
        names = list(NAMES[cat])
        n = 0
        while len(mine) < count:
            if names:
                name = names.pop(0)
            else:
                n += 1
                name = f'{cat} Kit {n + 1}'
                while name in {m[1] for m in mine} or name in {e[1] for e in EXISTING}:
                    n += 1
                    name = f'{cat} Kit {n + 1}'
            base = 's-rk-' + ''.join(c if c.isalnum() else '-' for c in name.lower().replace(' kit', '').replace('&', 'and')).strip('-')
            while '--' in base:
                base = base.replace('--', '-')
            mine.append((base, name, cat, 'new'))
        out += mine
    ids = [k[0] for k in out]
    names = [k[1] for k in out]
    assert len(ids) == len(set(ids)) == 200, (len(ids), len(set(ids)))
    assert len(names) == len(set(names)), [n for n in names if names.count(n) > 1]
    return out


# ---- Designs -------------------------------------------------------------------------------------------------------


def fam(prefix, n):
    return [f'{prefix}-{i}' for i in range(1, n + 1)]


SYN_KICKS = {f: fam(f'syn-kick-{f}', n) for f, n in (('deep', 6), ('punch', 6), ('bigroom', 5), ('techno', 6), ('hard', 5), ('trance', 5), ('dnb', 5), ('808', 6),
                                                      ('trap', 5), ('lofi', 4), ('acoustic', 6), ('electro', 5), ('dubstep', 4), ('future', 4), ('synthwave', 4), ('industrial', 4))}
SYN_SNARES = {f: fam(f'syn-snare-{f}', n) for f, n in (('acoustic', 7), ('fat', 5), ('tight', 5), ('909', 5), ('808', 5), ('trap', 5), ('dnb', 5), ('dubstep', 5),
                                                       ('house', 5), ('techno', 4), ('lofi', 4), ('electro', 4), ('big', 4), ('brush', 4), ('piccolo', 3))}
SYN_CLAPS = {f: fam(f'syn-clap-{f}', n) for f, n in (('tight', 5), ('classic', 6), ('big', 5), ('real', 5), ('snappy', 4))}
SYN_HATS = {f: fam(f'syn-hat-{f}', n) for f, n in (('classic', 5), ('bright', 4), ('dark', 4), ('noisy', 4), ('metal', 4), ('lofi', 3))}
REC_SNARES = ['rec-snare-modern1', 'rec-snare-modern2', 'rec-snare-modern3', 'rec-snare-rope-hi', 'rec-snare-rope-low', 'rec-snare-modern1-off']
PRO = 'pro-manifest.json'
EDMK = 'edm-kits-manifest.json'
GM = 'manifest.json'
VAR = 'var-manifest.json'

# What each category's kits are made of: kicks, snares (each a list of choices; a choice may layer two sources),
# claps, hats ('rec', 'pro' or a synth family), toms, cymbals, percussion, processing ranges.
ACOUSTIC = dict(kicks=['rec-kick-studio', (PRO, 's-pro-kit', 36), (PRO, 's-pro-kit', 35), (PRO, 's-pro-kit-brush', 36)] + SYN_KICKS['acoustic'],
                kick_layer=SYN_KICKS['acoustic'] + ['rec-kick-studio'],
                snares=REC_SNARES + [(PRO, 's-pro-kit', 38), (PRO, 's-pro-kit', 40)] + SYN_SNARES['acoustic'] + SYN_SNARES['fat'] + SYN_SNARES['tight'] + SYN_SNARES['piccolo'],
                snare_layer=SYN_SNARES['acoustic'] + SYN_SNARES['fat'] + REC_SNARES[:3],
                claps=['rec-hand-clap', 'rec-group-clap'] + SYN_CLAPS['real'], hats=['rec', 'pro', 'rec', 'classic', 'dark'],
                toms=['rec', 'pro', 'acoustic', 'studio', 'jazz'], cym=['rec-a', 'pro', 'rec-b', 'gm'], perc=['vcsl', 'pro', 'gm'],
                drive=(0.0, 0.6), room=(0.15, 0.4), bright=(9000, 16000), kdecay=(0.0, 0.0), electronic=False)
ELECTRO = dict(perc=['electronic', 'edmshared', 'electronic'], cym=['syn-0', 'syn-1', 'syn-2', 'edm', 'rec-a'], room=(0.0, 0.15),
               bright=(12000, 18000), drive=(0.3, 1.5), electronic=True, kick_layer=[], snare_layer=[])


def design(cat):
    """The materials of a category."""
    S, K, C, H = SYN_SNARES, SYN_KICKS, SYN_CLAPS, SYN_HATS
    if cat in ('Standard', 'Room', 'Rock', 'Pop', 'Funk', 'Studio', 'Live', 'Vintage'):
        d = dict(ACOUSTIC)
        if cat == 'Room':
            d.update(room=(0.35, 0.6))
        if cat == 'Rock':
            d.update(snares=REC_SNARES[:3] + S['fat'] + S['big'] + [(PRO, 's-pro-kit', 38)], drive=(0.4, 1.2), room=(0.3, 0.55))
        if cat == 'Funk':
            d.update(snares=S['tight'] + S['piccolo'] + REC_SNARES[:3], room=(0.05, 0.2))
        if cat == 'Vintage':
            d.update(bright=(5000, 8000), drive=(0.4, 1.0), snares=REC_SNARES + S['lofi'], hats=['rec', 'dark', 'lofi'])
        return d
    if cat in ('Jazz', 'Brush'):
        d = dict(ACOUSTIC)
        d.update(kicks=['rec-kick-studio', 'rec-kick-concert', (PRO, 's-pro-kit-brush', 36)] + K['acoustic'], toms=['jazz', 'rec', 'pro'],
                 snares=(S['brush'] + ['rec-snare-rope-hi', 'rec-snare-rope-low', (PRO, 's-pro-kit-brush', 38)]) if cat == 'Brush' else REC_SNARES + S['piccolo'] + S['tight'],
                 cym=['rec-a', 'rec-b', 'pro'], room=(0.2, 0.45), drive=(0.0, 0.2))
        return d
    if cat in ('Orchestral', 'Cinematic'):
        d = dict(ACOUSTIC)
        d.update(kicks=['rec-kick-concert'] + K['techno'][:3] + K['deep'][:2], snares=['rec-snare-rope-low', 'rec-snare-rope-hi'] + S['big'] + S['fat'],
                 cym=['rec-clash', 'rec-a', 'rec-b'], toms=['big', 'rec', 'acoustic'], room=(0.45, 0.8), drive=(0.2, 1.0))
        return d
    if cat in ('Latin', 'Afro', 'World & Arabic'):
        d = dict(ACOUSTIC)
        d.update(kicks=['rec-kick-studio', 'rec-cajon'] + K['deep'] + K['acoustic'], snares=['rec-cajon-slap', 'rec-darbuka-tek'] + REC_SNARES + S['tight'] + S['house'],
                 perc=['vcsl'], room=(0.1, 0.3))
        if cat == 'Latin':
            d.update(kicks=K['trap'] + K['deep'] + ['rec-kick-studio'], snares=S['trap'] + S['house'] + ['rec-snare-modern3'], claps=C['tight'] + C['real'])
        return d
    e = dict(ELECTRO)
    pick = {
        'R&B': (K['deep'] + K['808'] + K['lofi'], S['trap'] + S['lofi'] + S['808'], C['tight'] + C['snappy'], ['classic', 'dark', 'lofi'], ['808', 'electronic']),
        'Hip-Hop': (K['trap'] + K['lofi'] + K['808'] + K['punch'], S['lofi'] + S['fat'] + S['trap'] + REC_SNARES[:3], C['real'] + C['tight'], ['lofi', 'classic', 'rec'], ['808', 'acoustic']),
        'Lo-fi': (K['lofi'] + K['deep'] + ['rec-kick-studio'], S['lofi'] + REC_SNARES[:2], C['real'], ['lofi', 'dark'], ['808', 'jazz']),
        'Analog 808': (K['808'], S['808'], C['classic'] + C['tight'], ['classic', 'metal', 'bright'], ['808']),
        'Analog 909': (K['punch'] + K['deep'], S['909'], C['classic'] + C['snappy'], ['noisy', 'classic', 'bright'], ['909']),
        'Electronic': (K['electro'] + K['future'] + K['punch'], S['electro'] + S['909'] + S['tight'], C['snappy'] + C['tight'], ['metal', 'bright', 'classic'], ['electronic', '909']),
        'Dance': (K['punch'] + K['bigroom'] + K['trance'], S['house'] + S['909'] + S['dubstep'], C['big'] + C['classic'], ['classic', 'bright', 'noisy'], ['909', 'electronic']),
        'House': (K['deep'] + K['punch'], S['house'] + S['909'] + S['tight'], C['classic'] + C['real'] + C['snappy'], ['noisy', 'classic', 'bright', 'rec'], ['909', '808']),
        'Techno': (K['techno'] + K['industrial'] + K['punch'], S['techno'] + S['909'], C['classic'] + C['tight'], ['noisy', 'metal', 'dark'], ['909', 'electronic']),
        'Trance': (K['trance'] + K['punch'] + K['bigroom'], S['house'] + S['909'] + S['big'], C['big'] + C['classic'], ['bright', 'classic', 'noisy'], ['electronic', '909']),
        'Dubstep': (K['dubstep'] + K['punch'] + K['bigroom'], S['dubstep'] + S['big'] + S['fat'], C['big'] + C['real'], ['metal', 'bright', 'classic'], ['big', 'electronic']),
        'Drum & Bass': (K['dnb'] + K['punch'] + K['acoustic'], S['dnb'] + S['tight'] + S['piccolo'] + REC_SNARES[:3], C['tight'] + C['snappy'], ['bright', 'rec', 'classic'], ['studio', 'electronic']),
        'Trap': (K['trap'] + K['808'], S['trap'] + S['808'] + S['lofi'], C['tight'] + C['snappy'] + C['real'], ['bright', 'classic', 'metal'], ['808']),
        'Breakbeat': (K['acoustic'] + K['punch'] + ['rec-kick-studio'], REC_SNARES + S['fat'] + S['tight'], C['real'] + C['big'], ['rec', 'classic', 'noisy'], ['studio', 'acoustic']),
        'Hardstyle': (K['hard'] + K['industrial'], S['big'] + S['dubstep'] + S['house'], C['big'] + C['classic'], ['bright', 'noisy', 'metal'], ['electronic', 'big']),
        'Future Bass': (K['future'] + K['punch'] + K['trap'], S['trap'] + S['dubstep'] + S['house'], C['big'] + C['snappy'], ['bright', 'classic', 'metal'], ['electronic', '808']),
        'Synthwave': (K['synthwave'] + K['punch'] + K['electro'], S['big'] + S['electro'] + S['909'], C['big'] + C['classic'], ['classic', 'dark', 'metal'], ['electronic', 'big']),
        'Industrial': (K['industrial'] + K['techno'] + K['hard'], S['techno'] + S['dubstep'] + S['big'], C['tight'] + C['classic'], ['metal', 'noisy', 'dark'], ['909', 'big']),
        'Big Room': (K['bigroom'] + K['hard'] + K['punch'], S['dubstep'] + S['big'] + S['house'], C['big'] + C['classic'], ['bright', 'classic', 'noisy'], ['electronic', 'big']),
        'Electro': (K['electro'] + K['punch'] + K['bigroom'], S['electro'] + S['house'] + S['909'], C['snappy'] + C['classic'], ['metal', 'bright', 'noisy'], ['electronic', '909']),
        'Garage': (K['deep'] + K['trap'] + K['punch'], S['house'] + S['trap'] + S['tight'], C['snappy'] + C['real'], ['classic', 'bright', 'rec'], ['808', '909']),
    }[cat]
    e.update(kicks=pick[0], snares=pick[1], claps=pick[2], hats=pick[3], toms=pick[4])
    if cat in ('R&B', 'Hip-Hop', 'Lo-fi', 'Breakbeat'):
        e.update(perc=['vcsl', 'electronic', 'edmshared'], cym=['rec-a', 'syn-0', 'pro', 'edm'], room=(0.05, 0.25))
    if cat in ('Lo-fi',):
        e.update(bright=(4500, 7500), drive=(0.6, 1.4))
    if cat in ('Hardstyle', 'Industrial'):
        e.update(drive=(1.5, 3.5))
    if cat in ('Trance', 'Dance', 'Big Room', 'Future Bass', 'Synthwave'):
        e.update(room=(0.1, 0.3))
    if cat == 'Synthwave':
        e.update(room=(0.35, 0.6))
    return e


# ---- Shared sets: percussion, cymbals, effects -------------------------------------------------------------------

def R(spec, **kw):
    """A one-source recipe (the most common), with defaults for velocity: darker and softer when soft."""
    r = dict(l=[[SRC.get(spec), 0.0, kw.pop('semis', 0.0), 0.0, 0.0]], lp=kw.pop('lp', 16000), lv=kw.pop('lv', 0.8), tv=kw.pop('tv', 0.4), n=kw.pop('n', 2.0))
    r.update(kw)
    if r['l'][0][0] is None:
        raise KeyError(spec)
    return r


def perc_set(name):
    """Keys 13-16, 19, 26-34, 54, 56, 58, 60-84 of a percussion set."""
    e = 'electronic' in name
    s = {}
    if name in ('vcsl', 'electronic'):
        V = {54: 'rec-tambourine', 56: 'rec-cowbell', 60: 'rec-bongo-hi', 61: 'rec-bongo-lo', 62: 'rec-conga-mute', 63: 'rec-conga-hi', 64: 'rec-conga-lo',
             67: 'rec-agogo-hi', 68: 'rec-agogo-lo', 69: 'rec-cabasa', 70: 'rec-shaker', 75: 'rec-claves', 76: 'rec-woodblock-hi', 77: 'rec-woodblock-lo',
             80: 'rec-triangle-mute', 81: 'rec-triangle-open', 82: 'rec-shaker-large'}
        if e:
            V.update({54: 'syn-tambourine', 56: 'syn-cowbell', 60: 'syn-bongo-hi', 61: 'syn-bongo-lo', 62: 'syn-conga-hi', 63: 'syn-conga-mid', 64: 'syn-conga-lo',
                      67: 'syn-agogo-hi', 68: 'syn-agogo-lo', 69: 'syn-cabasa', 70: 'syn-maracas', 75: 'syn-claves', 76: 'syn-woodblock-hi', 77: 'syn-woodblock-lo',
                      80: 'syn-triangle-mute', 81: 'syn-triangle', 82: 'syn-shaker'})
        for k, sid in V.items():
            s[k] = R(sid, n=2.5 if k == 81 else 1.2, d=0.08 if k == 62 and e else 0)
        s[65] = R('syn-timbale-hi' if e else (EDMK, 's-kit-standard', 65), n=1.2)
        s[66] = R('syn-timbale-lo' if e else (EDMK, 's-kit-standard', 66), n=1.4)
    elif name == 'pro':
        for k in (54, 56, 60, 61, 62, 63, 64, 67, 68, 69, 70, 75, 76, 77, 80, 81, 82):
            s[k] = R((PRO, 's-pro-kit', k), n=2.5)
        s[65] = R((EDMK, 's-kit-standard', 65), n=1.2)
        s[66] = R((EDMK, 's-kit-standard', 66), n=1.4)
    elif name == 'gm':
        for k in (54, 56, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 75, 76, 77, 80, 81, 82):
            s[k] = R((GM, 's-kit-room1', k), n=2.5)
    elif name == 'edmshared':
        for k in (54, 56, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 75, 76, 77, 80, 81, 82):
            s[k] = R((EDMK, 's-kit-techno', k), n=2.5)
    # Keys every set shares (natural recordings; electronic sets get the synthesized ones where they exist)
    s[58] = R('rec-vibraslap', n=2.0)
    s[71] = R('rec-whistle-short', n=0.8)
    s[72] = R('rec-whistle-long', n=2.0, h=0.0)
    s[73] = R('rec-guiro-short', n=0.8)
    s[74] = R('rec-guiro-long', n=2.0)
    s[78] = R((EDMK, 's-kit-standard', 78), n=1.0)
    s[79] = R((EDMK, 's-kit-standard', 79), n=1.5)
    s[83] = R('rec-sleighbells', n=2.0)
    s[84] = R('rec-mark-tree', n=4.0, lv=0.4, tv=0.0)
    s[13] = R('syn-surdo-mute' if e else 'rec-kick-concert', semis=0 if e else 9, n=0.6, d=0 if e else 0.07, lp=9000)
    s[14] = R('syn-surdo' if e else 'rec-kick-concert', semis=0 if e else 7, n=1.6, lp=9000)
    s[15] = R('syn-hiq', n=0.3)
    s[16] = R('rec-slapstick', n=0.6)
    s[19] = R(('manifest.json', 's-castanets', 72), n=0.6)
    s[26] = R('syn-snap' if e else 'rec-hand-clap', semis=0 if e else 6, n=0.5, d=0 if e else 0.05, hp=600)
    s[27] = R('syn-hiq' if e else (GM, 's-kit-room1', 27), semis=-3 if e else 0, n=0.4)
    s[28] = R('rec-slapstick' if not e else (GM, 's-kit-room1', 28), semis=3 if not e else 0, n=0.6)
    s[29] = R((GM, 's-kit-room1', 29), n=0.6)
    s[30] = R((GM, 's-kit-room1', 30), n=0.6)
    s[31] = R('rec-sticks', n=0.6)
    s[32] = R('syn-click' if e else (GM, 's-kit-room1', 32), n=0.3)
    s[33] = R((GM, 's-kit-room1', 33), n=0.4)
    s[34] = R((GM, 's-kit-room1', 34), n=0.8)
    return s


def fx_set():
    """Keys 85-91 and 93-100: the effects of the EDM kits pack, applause on 91 (as Yamaha's effect kits)."""
    s = {}
    for k in (85, 86, 87, 88, 90, 93, 94, 95, 96, 97, 98, 99, 100):
        s[k] = R((EDMK, 's-kit-edm', k), n=10.0, lv=0.3, tv=0.0)
    s[89] = R((GM, 's-kit-room1', 29), semis=-2, n=1.0)
    s[91] = R((GM, 's-applause', 60), n=4.0, lv=0.3, tv=0.0)
    return s


def cym_set(name, rng):
    """Keys 49, 51, 52, 53, 55, 57, 59 of a cymbal set."""
    c = {}
    if name in ('rec-a', 'rec-b'):
        a, b = ('rec-crash-a', 'rec-crash-b') if name == 'rec-a' else ('rec-crash-b', 'rec-crash-a')
        c[49] = R(a, n=4.0, lv=1.0)
        c[57] = R(b, semis=1.0, n=4.0, lv=1.0)
        c[51] = R('rec-ride-stick-a' if name == 'rec-a' else 'rec-ride-stick-b', n=3.0, lv=0.6)
        c[59] = R('rec-ride-stick-b' if name == 'rec-a' else 'rec-ride-stick-a', semis=-1.0, n=3.0, lv=0.6)
        c[53] = R('rec-ride-bell-a' if name == 'rec-a' else 'rec-ride-bell-b', n=3.0, lv=0.5)
        c[52] = R('rec-clash-short', semis=-2.0, n=2.5, eq=[600, 4.0, 1.2])
        c[55] = R(b, semis=6.0, n=1.5, d=0.45)
    elif name == 'rec-clash':
        c[49] = R('rec-clash', n=4.0, lv=1.0)
        c[57] = R('rec-crash-a', n=4.0, lv=1.0)
        c[51] = R('rec-ride-stick-b', n=3.0)
        c[59] = R('rec-ride-stick-a', n=3.0)
        c[53] = R('rec-ride-bell-b', n=3.0)
        c[52] = R('rec-gong', semis=5.0, n=4.0)
        c[55] = R('rec-finger-cymbal', n=2.5)
    elif name in ('pro', 'gm', 'edm'):
        pk, snd = {'pro': (PRO, 's-pro-kit'), 'gm': (GM, 's-kit-room1'), 'edm': (EDMK, 's-kit-techno')}[name]
        for k in (49, 51, 52, 53, 55, 57, 59):
            c[k] = R((pk, snd, k), n=4.0, lv=0.8)
    else:
        i = int(name.split('-')[1])
        c[49] = R(f'syn-cym-crash-{1 + i % 5}', n=3.0, lv=1.0)
        c[57] = R(f'syn-cym-crash-dark-{1 + i % 3}', n=3.4, lv=1.0)
        c[51] = R(f'syn-cym-ride-{1 + i % 4}', n=2.8)
        c[59] = R(f'syn-cym-ride-{1 + (i + 1) % 4}', semis=-1.0, n=2.8)
        c[53] = R(f'syn-cym-cup-{1 + i % 3}', n=2.0)
        c[52] = R(f'syn-cym-china-{1 + i % 3}', n=2.2)
        c[55] = R(f'syn-cym-splash-{1 + i % 3}', n=1.3)
        if i % 2:
            c[49] = R(f'syn-cym-e-crash-{1 + i % 3}', n=2.4, lv=1.0)
    return c


# ---- One kit -------------------------------------------------------------------------------------------------------


def u(rng, lo, hi):
    return float(rng.uniform(lo, hi))


def core_kick(spec, layer, rng, d, electronic, tight=False):
    l = [[SRC.get(spec), 0.0, round(u(rng, -1.0, 1.0), 2), 0.0, 0.0]]
    if layer:
        l.append([SRC.get(layer), round(u(rng, -12, -7), 1), round(u(rng, -1.5, 1.5), 2), 0.0, 0.3])
    # A beater click that only comes in on hard hits
    l.append([SRC.get('syn-click'), round(u(rng, -26, -18), 1), round(u(rng, -5, 2), 2), 0.0, 2.5])
    r = dict(l=l, hp=round(u(rng, 24, 34)), lp=round(u(rng, 9000, 16000)), lv=1.1, eq=[round(u(rng, 55, 90)), round(u(rng, 0.5, 3.0), 1), 1.0],
             dr=round(u(rng, *d['drive']) * (0.6 if not electronic else 1.0), 2), dv=round(u(rng, 0.2, 0.8), 2), tr=round(u(rng, 0.0, 0.4), 2),
             tv=round(u(rng, 0.6, 1.2), 2), pv=round(u(rng, 0.2, 0.6), 2), n=1.8, cp=round(u(rng, 0.1, 0.4), 2))
    if tight:
        r.update(d=round(u(rng, 0.09, 0.16), 3), h=0.02, tr=r['tr'] + 0.3, n=0.6)
    elif not electronic:
        r.update(rm=round(u(rng, *d['room']) * 0.4, 2), rv=0.8, rs=round(u(rng, 0.2, 0.6), 2))
    return r


def core_snare(spec, layer, rng, d, electronic, variant=0):
    l = [[SRC.get(spec), 0.0, round(u(rng, -1.2, 1.2), 2), 0.0, 0.0]]
    if layer:
        l.append([SRC.get(layer), round(u(rng, -12, -6), 1), round(u(rng, -1.5, 1.5), 2), 0.0, 0.5])
    tone = u(rng, 180, 250)
    r = dict(l=l, hp=round(u(rng, 70, 120)), lp=round(u(rng, *d['bright'])), lv=1.3, eq=[round(tone), round(u(rng, 0.5, 3.5), 1), 1.4],
             dr=round(u(rng, *d['drive']), 2), dv=round(u(rng, 0.3, 1.0), 2), tr=round(u(rng, 0.0, 0.3), 2), tv=round(u(rng, 0.8, 1.4), 2),
             dk=round(u(rng, 0.3, 0.6), 2), pv=round(u(rng, 0.3, 0.7), 2), n=1.6, cp=round(u(rng, 0.1, 0.5), 2),
             rm=round(u(rng, *d['room']), 2), rv=round(u(rng, 0.6, 1.0), 2), rs=round(u(rng, 0.2, 0.9), 2))
    if variant:
        r.update(d=round(u(rng, 0.12, 0.25), 3), h=0.01, tr=r['tr'] + 0.25, n=0.8)
    return r


def tom_set(name, rng, d):
    """Keys 41, 43, 45, 47, 48, 50: tuned in steps (a kit's own tuning and spread)."""
    base = u(rng, -3, 3)
    step = u(rng, 2.0, 3.5)
    t = {}
    order = (41, 43, 45, 47, 48, 50)
    for i, k in enumerate(order):
        pos = (i - 2.5) * step + base
        if name == 'rec':
            src, rel = ('rec-tom-lo', pos + 4) if i < 3 else ('rec-tom-hi', pos - 3)
        elif name == 'pro':
            src, rel = (PRO, 's-pro-kit', k), base * 0.5
        else:
            src = f'syn-tom-{name}-' + ('lo' if i < 2 else 'mid' if i < 4 else 'hi')
            rel = pos - {'lo': -7.0, 'mid': 0.0, 'hi': 6.0}['lo' if i < 2 else 'mid' if i < 4 else 'hi']
        t[k] = R(src, semis=round(max(-8, min(8, rel)), 2), n=2.0, lv=1.0, tv=0.8, dk=0.4, rm=round(u(rng, *d['room']) * 0.6, 2), rv=0.6)
    return t


def hat_set(name, rng, d, electronic):
    semis = round(u(rng, -2, 2), 2)
    lp = round(u(rng, 11000, 17000))
    h = {}
    if name == 'rec':
        srcs = {42: 'rec-hat-closed', 44: 'rec-hat-pedal', 46: 'rec-hat-open'}
    elif name == 'pro':
        srcs = {k: (PRO, 's-pro-kit', k) for k in (42, 44, 46)}
    else:
        i = 1 + int(rng.integers(0, len(SYN_HATS[name])))
        srcs = {42: f'syn-hat-{name}-{i}-closed', 44: f'syn-hat-{name}-{i}-pedal', 46: f'syn-hat-{name}-{i}-open'}
    for k, s in srcs.items():
        r = R(s, semis=semis, lp=lp, lv=1.2, tr=round(u(rng, 0.0, 0.3), 2), tv=round(u(rng, 0.5, 1.0), 2), hp=round(u(rng, 250, 600)), n=0.6 if k != 46 else 2.5)
        if k == 42:
            r.update(d=round(u(rng, 0.03, 0.09), 3), h=0.005, dk=0.5)
        h[k] = r
    return h, (name, srcs[42])


def brush_set(spec):
    """Keys 20-23: brush tap, swirl, slap, tap swirl."""
    return {20: R(spec, n=0.5, d=0.09, h=0.01), 21: R(spec, n=1.0, a=60.0, d=0.25, h=0.1, semis=-2, lp=7000),
            22: R(spec, n=0.6, tr=0.4, semis=1), 23: R(spec, n=0.8, a=15.0, d=0.2, h=0.03, lp=9000)}


# The velocity tilt of each class: [shelf Hz, dB per unit of velocity] (hard hits brighter, soft darker).
HS = {'kick': [2500, 9.0], 'snare': [2500, 10.0], 'clap': [2500, 9.0], 'hat': [6500, 7.0], 'tom': [2500, 9.0], 'cymbal': [5000, 7.0], 'perc': [3000, 7.0]}
# The attack edge of each class (the band over 2 kHz of a hit's first milliseconds, more on hard hits).
AT = {'kick': 1.0, 'snare': 1.2, 'clap': 1.0, 'hat': 0.8, 'tom': 1.0, 'cymbal': 0.6, 'perc': 0.8}

PERC_SETS = {}
FX_SET = None
CYM_SETS = {}


def shared(kind, name, rng=None):
    global FX_SET
    if kind == 'perc':
        if name not in PERC_SETS:
            PERC_SETS[name] = perc_set(name)
        return PERC_SETS[name]
    if kind == 'cym':
        if name not in CYM_SETS:
            CYM_SETS[name] = cym_set(name, np.random.default_rng(7))
        return CYM_SETS[name]
    if FX_SET is None:
        FX_SET = fx_set()
    return FX_SET


def from_pack(pack, sound, keys):
    """Keys of an existing kit through identity recipes (velocity still shapes them)."""
    out = {}
    for k in keys:
        if ref_layers(pack, sound, k):
            c = CLASS.get(k, 'perc')
            out[k] = R((pack, sound, k), n=6.0 if c in ('cymbal', 'fx') or k in (84,) else 2.5,
                       lv=0.9 if c in ('kick', 'snare', 'clap', 'hat') else 0.6, tv=0.6 if c in ('kick', 'snare', 'clap', 'hat') else 0.3)
    return out


# Kits of a pack whose core is another kit's (the Variations pack's Party Kit shares the Latin Kit's): they get
# their own kick, snares, clap and hi-hats.
OWN_CORE = {'s-var-kit-party': {17, 18, 24, 35, 36, 37, 38, 39, 40, 42, 44, 46}}


def make_kit(kid, cat, how, index, rng, taken):
    """Every key of kit `kid`: {key: recipe}, and its core (for the distinctness check)."""
    d = design(cat)
    electronic = d['electronic']
    keys = {}
    core = {}
    if how in ('edm', 'pro', 'var'):
        pack = {'edm': EDMK, 'pro': PRO, 'var': VAR}[how]
        skip = {84}  # 84 is the bell tree on Yamaha kits
        if kid in OWN_CORE:
            skip |= OWN_CORE[kid]
        keys.update(from_pack(pack, kid, [k for k in KEYS if k not in skip]))
    # The core: kick, snare, clap, hats (new kits, or keys an existing kit lacks)
    choices = d['kicks']
    for attempt in range(400):
        ks = choices[(index + attempt * 7) % len(choices)]
        ss = d['snares'][(index * 3 + attempt * 5 + attempt // len(choices)) % len(d['snares'])]
        if (str(ks), str(ss)) not in taken or how != 'new':
            break
    taken.add((str(ks), str(ss)))
    klayer = d['kick_layer'][int(rng.integers(0, len(d['kick_layer'])))] if d['kick_layer'] and rng.random() < 0.6 else None
    slayer = d['snare_layer'][int(rng.integers(0, len(d['snare_layer'])))] if d['snare_layer'] and rng.random() < 0.6 else None
    if electronic and rng.random() < 0.5:
        slayer = d['claps'][int(rng.integers(0, len(d['claps'])))]
    k2 = choices[(index + 3) % len(choices)]
    s2 = d['snares'][(index * 3 + 2) % len(d['snares'])]
    new = {36: core_kick(ks, klayer, rng, d, electronic), 35: core_kick(k2, None, rng, d, electronic, tight=True),
           38: core_snare(ss, slayer, rng, d, electronic), 40: core_snare(s2, None, rng, d, electronic, variant=1)}
    new[24] = dict(new[36], lp=1800, lv=0.5, tr=-0.3, tv=0.2, g=-4.0)
    new[17] = dict(new[38], lp=4500, lv=0.6, tr=-0.2, tv=0.3, dr=0.0, dv=0.0)
    rim = SRC.get('rec-snare-rim3' if not electronic else 'syn-rim')
    new[18] = dict(new[38], l=new[38]['l'][:1] + [[rim, -4.0, 0.0, 0.0, 0.8]], eq=[950, 4.0, 2.0])
    cl = d['claps'][(index * 5 + int(rng.integers(0, 3))) % len(d['claps'])]
    new[39] = R(cl, semis=round(u(rng, -1.5, 1.5), 2), lp=round(u(rng, 9000, 15000)), lv=1.2, tr=round(u(rng, 0.0, 0.3), 2), tv=round(u(rng, 0.6, 1.1), 2),
                dk=0.5, n=1.5, rm=round(u(rng, *d['room']), 2), rv=0.8, rs=round(u(rng, 0.3, 0.9), 2), hp=round(u(rng, 150, 400)))
    side = 'syn-rim' if electronic else ('rec-side-stick' if rng.random() < 0.6 else (PRO, 's-pro-kit', 37))
    new[37] = R(side, semis=round(u(rng, -1.5, 1.5), 2), n=0.8, lv=1.0, tv=0.8)
    new[25] = R('rec-snare-roll' if not electronic else (EDMK, 's-kit-techno', 25), n=6.0, lv=0.8, tv=0.0)
    hats, hcore = hat_set(d['hats'][index % len(d['hats'])], rng, d, electronic)
    new.update(hats)
    new.update(tom_set(d['toms'][index % len(d['toms'])], rng, d))
    new.update(brush_set(SYN_SNARES['brush'][index % 4]))
    new.update(shared('cym', d['cym'][index % len(d['cym'])]))
    new.update(shared('perc', d['perc'][index % len(d['perc'])]))
    new.update(shared('fx', None))
    for k in KEYS:
        if k not in keys:
            keys[k] = new[k]
    for k in KEYS:
        c = CLASS[k]
        if c != 'fx' and 'hs' not in keys[k] and k not in (84, 25):
            keys[k] = dict(keys[k], hs=HS[c])
        if c != 'fx' and 'at' not in keys[k] and k not in (84, 25):
            keys[k] = dict(keys[k], at=AT[c])
    missing = [k for k in KEYS if k not in keys]
    assert not missing, (kid, missing)
    return keys


# ---- Rendering, leveling and checks ----------------------------------------------------------------------------------


def rkey(r):
    return hashlib.sha256(json.dumps(r, sort_keys=True).encode()).hexdigest()[:16]


def render(r, v, rr=0):
    return D.render(r, v, rr, SRC.list, load)


def loudness(y):
    """Short-term loudness of a hit: the highest RMS of a 50 ms window in the first half second (dBFS)."""
    y = y[: int(0.5 * SR)]
    w = int(0.05 * SR)
    if len(y) < w:
        y = np.pad(y, (0, w - len(y)))
    c = np.cumsum(np.concatenate([[0], y * y]))
    rms = np.sqrt((c[w:] - c[:-w]) / w)
    return 20 * math.log10(float(rms.max()) + 1e-12)


def centroid(y):
    """Brightness: the spectral centroid of the hit's first 200 ms (Hz), through a window that keeps the attack
    whole and fades out over the second half."""
    y = y[: int(0.2 * SR)]
    m = len(y)
    w = np.ones(m)
    h = m // 2
    w[h:] = 0.5 + 0.5 * np.cos(np.pi * np.arange(m - h) / max(1, m - h))
    n = 1 << int(math.ceil(math.log2(max(m, 256))))
    X = np.abs(np.fft.rfft(y * w, n))
    f = np.fft.rfftfreq(n, 1 / SR)
    return float((X * f).sum() / (X.sum() + 1e-12))


def sharpness(y):
    """Attack sharpness: how fast the first 10 ms of the hit move from its onset (the first sample at a tenth of
    its peak), the RMS of the change between samples over the RMS of the samples, as a frequency (Hz): a
    crack, a click, a hard stick high; a soft round hit low."""
    head = np.abs(y[: int(0.2 * SR)])
    on = int(np.argmax(head >= 0.1 * float(head.max()))) if len(head) else 0
    x = y[on: on + int(0.01 * SR) + 1]
    d = np.diff(x)
    return float(math.sqrt(float((d * d).mean())) / (math.sqrt(float((x * x).mean())) + 1e-12) * SR / (2 * math.pi))


# Keys whose attack doesn't change with velocity on a real instrument: the metronome's click and bell and the
# square click (pure tones), the whistles, the snare roll, the effects, and sounds that swell in (a brush swirl,
# a guiro: attack >= 10 ms).
STEADY_ATTACK = {25, 32, 33, 34, 71, 72}


def has_attack(r, keys=()):
    return r.get('a', 0) < 10 and not (set(keys) & STEADY_ATTACK) and not any(CLASS.get(k) == 'fx' for k in keys)


def checks(y):
    """Problems of a rendered sound."""
    bad = []
    if not np.all(np.isfinite(y)):
        return ['nan']
    pk = float(np.abs(y).max())
    if pk >= 10 ** (-0.5 / 20):
        bad.append(f'peak {20 * math.log10(pk):.2f} dBFS')
    if pk < 10 ** (-60 / 20):
        bad.append('silent')
    if abs(float(y.mean())) > 0.02 * pk:
        bad.append('dc')
    if abs(float(y[-1])) > 1e-3 * pk + 1e-6:
        bad.append('click at end')
    if abs(float(y[0])) > 0.3 * pk:
        bad.append('click at start')
    return bad


def job_measure(item):
    """Loudness and peak of a recipe (no level set) at velocity 0.3, 1 and the app's zones, both round robins."""
    h, r, zones = item
    r = dict(r, g=0.0, vc=0.0)
    out = {}
    for v in sorted(set(zones) | {0.3, 1.0}):
        ys = [render(r, v, rr) for rr in (0, 1)]
        out[v] = (loudness(ys[0]), max(float(np.abs(y).max()) for y in ys))
    return h, out


def job_check(item):
    """Every check of a recipe at the app's zones and round robins."""
    h, r, zones = item
    probs = []
    for v in zones:
        for rr in (0, 1):
            p = checks(render(r, v, rr))
            if p:
                probs.append((v, rr, p))
    return h, probs


VEL_TEST = (20, 50, 80, 110, 127)


def vel_curves(r):
    """Brightness and attack of recipe r at velocities 20/50/80/110/127 (the two round robins averaged)."""
    r = dict(r, n=min(r['n'], 0.4))
    c, s = [], []
    for v in VEL_TEST:
        ys = [render(r, v / 127, rr) for rr in (0, 1)]
        c.append(sum(centroid(y) for y in ys) / 2)
        s.append(sum(sharpness(y) for y in ys) / 2)
    return c, s


def rising(xs, tol):
    return all(b >= a * tol for a, b in zip(xs, xs[1:]))


def job_voice(item):
    """Velocity voicing: when a recipe's brightness or attack does not rise with velocity all the way (a source
    whose hard layer is darker than the one below it, a drive that rounds a hard hit), steepen its velocity
    shelf and filter (brightness) or its attack edge (attack) until both rise. Returns the changed fields."""
    h, r, attack = item
    ch = {}
    for _ in range(8):
        c, s = vel_curves(dict(r, **ch))
        okc, oks = rising(c, 1.005), not attack or rising(s, 1.005)
        if okc and oks:
            break
        if not okc:
            hs = ch.get('hs', r.get('hs'))
            if hs:
                ch['hs'] = [hs[0], round(min(16.0, hs[1] * 1.2 + 0.5), 2)]
            if not r.get('lp'):
                ch['lp'] = 18000
            ch['lv'] = round(min(2.6, ch.get('lv', r.get('lv', 0)) + 0.3), 2)
        if not oks:
            ch['at'] = round(min(4.0, ch.get('at', r.get('at', 0)) + 0.6), 2)
            if ch.get('dv', r.get('dv', 0)) > 0.2:
                ch['dv'] = round(ch.get('dv', r.get('dv', 0)) * 0.6, 2)
    if (ch.get('hs') or r.get('hs')) and not rising(vel_curves(dict(r, **ch))[0], 1.005):
        ch['hc'] = shelf_curve(dict(r, **ch))
    if attack and not rising(vel_curves(dict(r, **ch))[1], 1.005):
        ch['ae'] = attack_curve(dict(r, **ch))
        # The edge only goes so far on a key whose top is already bright: its shelf curve takes the rest
        if not rising(vel_curves(dict(r, **ch))[1], 1.005):
            ch['hc'] = own_curve(dict(r, **ch), 'hc', sharpness, 1.0, 12.0)
            if not rising(vel_curves(dict(r, **ch))[0], 1.005):
                ch['hc'] = shelf_curve(dict(r, **ch))
    return h, ch


# Velocities a key's own curves are checked at: the curve's points and the test velocities (20/50/80/110/127)
CURVE_V = sorted({i / 10 for i in range(1, 11)} | {v / 127 for v in VEL_TEST})


def raise_curve(c, v, step, cap):
    """Raise curve c (points at velocities 0.1 ... 1) around velocity v by `step` (shared by its two points; a
    negative step lowers it), within -cap ... cap."""
    x = min(max(v * 10 - 1, 0.0), 9.0)
    i = min(int(math.floor(x)), 8)
    f = x - i
    c[i] = round(min(cap, max(-cap, c[i] + step * (1 - f))), 3)
    c[i + 1] = round(min(cap, max(-cap, c[i + 1] + step * f)), 3)
    # A velocity curve only rises: a raise lifts the points above it, a cut lowers the points below it
    if step > 0:
        for j in range(1, len(c)):
            c[j] = max(c[j], c[j - 1])
    else:
        for j in range(len(c) - 2, -1, -1):
            c[j] = min(c[j], c[j + 1])


def own_curve(r, field, measure, step, cap):
    """A key's own velocity curve (field 'hc': shelf dB, 'ae': attack edge) where its recordings need it: where
    the measure (brightness or attack) falls between two velocities, raised at the higher one, or lowered at the
    lower one once the raise is at its cap, until it rises all the way."""
    c = list(r.get(field) or [0.0] * 10)
    short = dict(r, n=min(r['n'], 0.4))
    for _ in range(40):
        m = [sum(measure(render(dict(short, **{field: c}), v, rr)) for rr in (0, 1)) / 2 for v in CURVE_V]
        changed = False
        best, at = m[0], CURVE_V[0]
        for v, x in zip(CURVE_V[1:], m[1:]):
            if x < best * 1.01:
                before = list(c)
                raise_curve(c, v, step, cap)
                if c == before:
                    raise_curve(c, at, -step, cap)
                changed = changed or c != before
            if x > best:
                best, at = x, v
        if not changed:
            break
    return c


def shelf_curve(r):
    return own_curve(r, 'hc', centroid, 1.0, 12.0)


def attack_curve(r):
    return own_curve(r, 'ae', sharpness, 0.3, 5.0)


def job_velocity(item):
    """Brightness and attack at velocities 20/50/80/110/127, and how different two hits at the same velocity are."""
    h, r, attack = item
    c, s = vel_curves(r)
    ys = [render(r, v / 127) for v in VEL_TEST]
    l = [loudness(y) + 20 * math.log10((v / 127) ** 1.5) for y, v in zip(ys, VEL_TEST)]
    a, b = render(r, 0.8, 0), render(r, 0.8, 1)
    m = min(len(a), len(b), int(0.3 * SR))
    corr = float(np.corrcoef(a[:m], b[:m])[0, 1]) if m > 10 else 1.0
    diff = float(np.sqrt(((a[:m] - b[:m]) ** 2).sum() / ((a[:m] ** 2).sum() + 1e-12)))
    return h, dict(centroid=c, sharp=s, loud=l, rrCorr=corr, rrDiff=diff, attack=attack)


BANDS = np.geomspace(30, 16000, 25)


def features(y):
    """A sound's fingerprint: energy in 24 log bands (first 300 ms, dB), its decay and its attack."""
    y = y[: int(0.4 * SR)]
    n = 16384
    X = np.abs(np.fft.rfft(np.pad(y, (0, max(0, n - len(y))))[:n])) ** 2
    f = np.fft.rfftfreq(n, 1 / SR)
    e = np.array([X[(f >= a) & (f < b)].sum() for a, b in zip(BANDS[:-1], BANDS[1:])]) + 1e-12
    e = 10 * np.log10(e / e.sum())
    env = np.abs(y)
    pk = env.max() + 1e-12
    t20 = np.nonzero(env > pk * 0.1)[0]
    decay = (t20[-1] / SR) if len(t20) else 0.0
    return np.concatenate([np.maximum(e, -60) / 6.0, [decay * 20, sharpness(y)]])


def job_features(item):
    kid, rs = item
    return kid, np.concatenate([features(render(r, 0.8)) for r in rs])


def main():
    kits = kit_list()
    taken = set()
    rng = np.random.default_rng(1208)
    defs = {}
    counts = {}
    for kid, name, cat, how in kits:
        i = counts.get(cat, 0)
        counts[cat] = i + 1
        seed = int(hashlib.sha256(kid.encode()).hexdigest()[:8], 16)
        defs[kid] = make_kit(kid, cat, how, i + list(CATEGORIES).index(cat) * 3, np.random.default_rng(seed), taken)
    # Unique recipes (keys shared between kits render once)
    uniq = {}
    for kid, keys in defs.items():
        for k, r in keys.items():
            uniq.setdefault(rkey(r), (r, CLASS[k], ZONES5 if k in CORE5 else ZONES3))
    print(f'{len(kits)} kits, {len(uniq)} unique recipes, {len(SRC.list)} sources')
    workers = int(os.environ.get('KITS_WORKERS', os.cpu_count() or 2))
    keys_of = {}
    for kid, keys in defs.items():
        for k, r in keys.items():
            keys_of.setdefault(rkey(r), set()).add(k)
    # Velocity voicing of every key but the effects (their velocity sets only the level)
    with ProcessPoolExecutor(max_workers=workers) as ex:
        voiced = {h: ch for h, ch in ex.map(job_voice, [(h, r, has_attack(r, keys_of[h])) for h, (r, c, z) in uniq.items() if c != 'fx' and r.get('hs')], chunksize=8) if ch}
    print(f'voiced {len(voiced)} recipes')
    for kid, keys in defs.items():
        for k in keys:
            ch = voiced.get(rkey(keys[k]))
            if ch:
                keys[k] = dict(keys[k], **ch)
    uniq = {}
    for kid, keys in defs.items():
        for k, r in keys.items():
            uniq.setdefault(rkey(r), (r, CLASS[k], ZONES5 if k in CORE5 else ZONES3))
    with ProcessPoolExecutor(max_workers=workers) as ex:
        meas = dict(ex.map(job_measure, [(h, r, z) for h, (r, c, z) in uniq.items()], chunksize=16))
    # Level matching: each class to the loudness of the app's other kits (the EDM kits pack and the Studio kit, measured the same way)
    target = {}
    ref_ids = [kid for kid, _, _, how in kits if how in ('edm', 'pro')]
    for c in set(CLASS.values()):
        vals = [meas[rkey(defs[kid][k])][1.0][0] for kid in ref_ids for k in defs[kid] if CLASS[k] == c
                and SRC.list[defs[kid][k]['l'][0][0]]['id'].split(':')[1:2] == [kid]]
        target[c] = float(np.median(vals)) if vals else None
    for c, dflt in {'kick': -9.0, 'snare': -10.0, 'clap': -14.0, 'hat': -19.0, 'tom': -14.0, 'cymbal': -21.0, 'perc': -17.0, 'fx': -18.0}.items():
        target[c] = target.get(c) or dflt
    level = {}
    for h, (r, c, z) in uniq.items():
        m = meas[h]
        # The sound itself is about as loud soft as hard (3 dB less at velocity 0.3): the engine scales the level by velocity.
        vc = 0.0 if c == 'fx' else min(20.0, max(0.0, (m[1.0][0] - 3.0 - m[0.3][0]) / 0.7))
        g = target[c] - m[1.0][0]
        # Never past -1 dBFS at any velocity
        worst = max(pk * 10 ** (vc * (1 - v) / 20) for v, (_, pk) in m.items())
        g = min(g, 20 * math.log10(10 ** (-1.2 / 20) / (worst + 1e-12)))
        level[h] = (round(g, 2), round(vc, 2))
    for kid, keys in defs.items():
        for k in keys:
            r = keys[k]
            g, vc = level[rkey(r)]
            keys[k] = dict(r, g=g, vc=vc)
    # Checks after leveling
    uniq = {}
    for kid, keys in defs.items():
        for k, r in keys.items():
            uniq.setdefault(rkey(r), (r, CLASS[k], ZONES5 if k in CORE5 else ZONES3))
    with ProcessPoolExecutor(max_workers=workers) as ex:
        problems = {h: p for h, p in ex.map(job_check, [(h, r, z) for h, (r, c, z) in uniq.items()], chunksize=16) if p}
        vel_items = {}
        vel_keys = {}
        for kid, keys in defs.items():
            for k in KEYS:
                if CLASS[k] != 'fx' and keys[k].get('hs'):
                    vel_items.setdefault(rkey(keys[k]), keys[k])
                    vel_keys.setdefault(rkey(keys[k]), set()).add(k)
        vel = dict(ex.map(job_velocity, [(h, r, has_attack(r, vel_keys[h])) for h, r in vel_items.items()], chunksize=8))
        feats = dict(ex.map(job_features, [(kid, [defs[kid][k] for k in (36, 38, 39, 42)]) for kid in defs], chunksize=4))
    # Distinctness: z-scored fingerprints, every pair
    ids = list(defs)
    F = np.stack([feats[k] for k in ids])
    F = (F - F.mean(axis=0)) / (F.std(axis=0) + 1e-9)
    dist = np.sqrt(((F[:, None, :] - F[None, :, :]) ** 2).sum(axis=2) / F.shape[1])
    np.fill_diagonal(dist, np.inf)
    i, j = np.unravel_index(int(np.argmin(dist)), dist.shape)
    near = sorted(((float(dist[a, b]), ids[a], ids[b]) for a in range(len(ids)) for b in range(a + 1, len(ids))))[:10]
    pairs = {(rkey(defs[k][36]), rkey(defs[k][38])) for k in ids}
    # Velocity: monotonic brightness and attack, smooth steps, round robins differ
    mono_c = sum(rising(m['centroid'], 1.0) for m in vel.values())
    attacked = [m for m in vel.values() if m['attack']]
    mono_s = sum(rising(m['sharp'], 1.0) for m in attacked)
    near_c = sum(rising(m['centroid'], 0.98) for m in vel.values())
    near_s = sum(rising(m['sharp'], 0.98) for m in attacked)
    jumps = max(max(abs(b - a) for a, b in zip(m['loud'], m['loud'][1:])) for m in vel.values())
    rrc = [m['rrCorr'] for m in vel.values()]
    cstep = max(max(b / a for a, b in zip(m['centroid'], m['centroid'][1:])) for m in vel.values())
    bad_c = [h for h, m in vel.items() if not rising(m['centroid'], 1.0)]
    bad_s = [h for h, m in vel.items() if m['attack'] and not rising(m['sharp'], 1.0)]
    lstep = max(max(b - a for a, b in zip(m['loud'], m['loud'][1:])) for m in vel.values())
    lback = min(min(b - a for a, b in zip(m['loud'], m['loud'][1:])) for m in vel.values())
    report = dict(kits=len(ids), recipes=len(uniq), sources=len(SRC.list), targets=target, problems=len(problems),
                  problemExamples=list(problems.items())[:12], distinct=dict(minDistance=float(dist[i, j]), pair=[ids[i], ids[j]],
                  medianNearest=float(np.median(dist.min(axis=1))), nearest=near, uniqueKickSnarePairs=len(pairs)),
                  velocity=dict(keys=len(vel), attackKeys=len(attacked), centroidMonotonic=mono_c, attackMonotonic=mono_s,
                                centroidWithin2pct=near_c, attackWithin2pct=near_s, maxLoudnessStepDb=jumps,
                                playedLoudnessStepDb=[lback, lstep], rrDiffMin=float(min(m['rrDiff'] for m in vel.values())),
                                rrDiffMedian=float(np.median([m['rrDiff'] for m in vel.values()])),
                                maxCentroidStepRatio=cstep, rrCorrMedian=float(np.median(rrc)), rrCorrMax=float(max(rrc)),
                                centroidFails=[(h, vel[h]['centroid']) for h in bad_c[:8]], attackFails=[(h, vel[h]['sharp']) for h in bad_s[:8]]),
                  perCategory={c: sum(1 for k in kits if k[2] == c) for c in CATEGORIES},
                  edmKits=sum(1 for k in kits if CATEGORIES[k[2]][0] or k[3] == 'edm'))
    os.makedirs(os.path.dirname(REPORT), exist_ok=True)
    json.dump(dict(report, velocityDetail={h: m for h, m in list(vel.items())[:40]}), open(REPORT, 'w'), indent=1)
    print(json.dumps(report, indent=1)[:4000])
    write_outputs(kits, defs, dist, ids)
    write_checks(report)


def write_checks(report):
    """The numbers of the checks on the real sources, for the app's tests (recipeKits.test.ts)."""
    v = report['velocity']
    d = report['distinct']
    out = dict(version=json.load(open(OUT_JSON))['version'], kits=report['kits'], recipes=report['recipes'], problems=report['problems'],
               minDistance=round(d['minDistance'], 4), closestPair=d['pair'], medianNearest=round(d['medianNearest'], 4),
               uniqueKickSnarePairs=d['uniqueKickSnarePairs'], velocityKeys=v['keys'], brightnessRises=v['centroidMonotonic'],
               attackKeys=v['attackKeys'], attackRises=v['attackMonotonic'], brightnessWithin2pct=v['centroidWithin2pct'],
               attackWithin2pct=v['attackWithin2pct'], maxBrightnessStep=round(v['maxCentroidStepRatio'], 3),
               roundRobinCorrelationMedian=round(v['rrCorrMedian'], 4), roundRobinDifferenceMin=round(v['rrDiffMin'], 4))
    json.dump(out, open(CHECKS, 'w'), indent=1)
    open(CHECKS, 'a').write('\n')


def write_outputs(kits, defs, dist, ids):
    # Recipes, deduplicated; sources in their order
    recipes = []
    rindex = {}
    kit_keys = {}
    for kid, keys in defs.items():
        row = {}
        for k in KEYS:
            h = rkey(keys[k])
            if h not in rindex:
                rindex[h] = len(recipes)
                recipes.append(keys[k])
            row[str(k)] = rindex[h]
        kit_keys[kid] = row
    body = dict(format=1, sampleRate=SR, sources=[dict(layers=s['layers']) for s in SRC.list], recipes=recipes, kits=kit_keys)
    version = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:12]
    body = dict(body, version=version)
    with open(OUT_JSON, 'w') as f:
        json.dump(body, f, separators=(',', ':'))
    # The app's list of kits
    lines = ['// Generated by producer/tools/make-recipe-kits.py: do not edit. The 200 kits of the recipe kit library', '// (recipes in docs/producer-samples/recipe-kits.json).', '',
             "import type { RecipeKitInfo } from './recipeKits';", '', f"export const RECIPE_KITS_VERSION = '{version}';", '',
             '/** [id, name, category, keyboard program (bank MSB 127, LSB 0), tags]. */', 'export const RECIPE_KIT_LIST: RecipeKitInfo[] = [']
    for kid, name, cat, how in kits:
        edm, prog, _ = CATEGORIES[cat]
        tags = list(TAGS[cat]) + (['edm'] if edm or how == 'edm' else [])
        lines.append(f'  [{json.dumps(kid)}, {json.dumps(name)}, {json.dumps(cat)}, {prog}, {json.dumps(tags)}],')
    lines += ['];', '', '/** The kit categories, in the order of the list (the EDM ones flagged). */', 'export const RECIPE_KIT_CATEGORIES: [string, boolean][] = [']
    for cat, (edm, _, _) in CATEGORIES.items():
        lines.append(f'  [{json.dumps(cat)}, {str(edm).lower()}],')
    lines += ['];', '']
    open(GEN_TS, 'w').write('\n'.join(lines))
    # Reference renders for the app's renderer test: a few recipes on short synthetic sources (no files needed)
    parity(recipes)
    size = os.path.getsize(OUT_JSON)
    print(f'wrote {OUT_JSON} ({size / 1e3:.0f} kB, {len(recipes)} recipes), {GEN_TS}')


def parity(recipes):
    """Renders of real recipes over deterministic test sources (the same in TypeScript), at a few velocities."""
    def test_source(i, n):
        t = np.arange(n) / SR
        state = (i + 1) * 2654435761 % 4294967296
        noise = np.empty(n)
        for k in range(n):
            state = (1664525 * state + 1013904223) % 4294967296
            noise[k] = state / 4294967296 * 2 - 1
        x = np.sin(2 * np.pi * (60 + 40 * i) * t) * np.exp(-t / (0.05 + 0.03 * i)) + 0.4 * noise * np.exp(-t / 0.02)
        return (x * 0.8).astype(np.float32).astype(np.float64)
    files = {}
    srcs = []
    for i in range(3):
        layers = []
        for li, v in enumerate((0.3, 0.7, 1.0)):
            f = f'test/{i}-{li}'
            files[f] = (i * 3 + li, 6000 + 2000 * li)
            layers.append(dict(v=v, f=[f, f + 'b'], p=0))
            files[f + 'b'] = (i * 3 + li + 20, 6000 + 2000 * li)
        srcs.append(dict(layers=layers))
    cache = {f: D.trim_start(test_source(*args)) for f, args in files.items()}
    picks = [r for r in recipes if r.get('rm') and r.get('cp')][:3] + [r for r in recipes if r.get('d') and r.get('dr')][:3] + [r for r in recipes if len(r['l']) >= 2][:3]
    cases = []
    for n, r in enumerate(picks):
        r = dict(r, l=[[i % 3, g, s, dl, vs] for i, (_, g, s, dl, vs) in enumerate(r['l'])], n=min(r['n'], 0.4))
        for v, rr in ((0.2, 0), (0.45, 2), (0.65, 1), (1.0, 0)):
            y = D.render(r, v, rr, srcs, lambda f: cache[f])
            cases.append(dict(recipe=r, v=v, rr=rr, length=len(y), every=7, samples=[round(float(x), 7) for x in y[::7]]))
    json.dump(dict(sources=srcs, files={f: list(a) for f, a in files.items()}, cases=cases), open(PARITY, 'w'), separators=(',', ':'))


if __name__ == '__main__':
    if sys.argv[1:] == ['--parity']:
        parity(json.load(open(OUT_JSON))['recipes'])
    elif sys.argv[1:] == ['--checks']:
        write_checks(json.load(open(REPORT)))
    else:
        main()
