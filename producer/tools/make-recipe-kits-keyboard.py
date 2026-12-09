#!/usr/bin/env python3
"""Lumora's recipe drum kits for the keyboard: WAV files for Yamaha Expansion Manager.

    python3 producer/tools/make-recipe-kits-keyboard.py            # every kit, in packs of at most BUDGET
    python3 producer/tools/make-recipe-kits-keyboard.py --size     # only measure, write nothing

Renders every key 13-91 of the kits of docs/producer-samples/recipe-kits.json with the reference renderer
(kit_dsp.py, from the lossless masters, as make-recipe-kits.py checks them) into 44.1 kHz 16-bit mono WAV
files with `smpl` (root key) and `inst` (key and velocity range) chunks, one folder per kit, and zips them
in packs with a README (keys, names, velocity ranges) and the credits:

    producer/tools/out/lumora-recipe-kits-for-keyboard-1.zip, -2.zip ...

Velocity layers: three on the kicks, snares, clap and hi-hats (1-62, 63-102, 103-127), two on the side
stick, rim shots, soft kick and snare and the toms (1-95, 96-127), one elsewhere (the keyboard scales the
level by velocity; the layers change the sound). Tails are cut where they fall under -60 dB (and at the
class's longest), with a fade.

A pack has to share the keyboard's expansion memory (about 1 GB on a PSR-SX720) with other packs, so each
takes at most BUDGET bytes of wave data: the EDM kits first, then the others, whole categories together
where they fit, in as few packs as hold them all. The keyboard loads one pack at a time.
"""

import importlib.util
import json
import os
import shutil
import sys
import zipfile
import zlib
from concurrent.futures import ProcessPoolExecutor

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kit_dsp as D  # noqa: E402


def _module(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(HERE, file))
    m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m
    spec.loader.exec_module(m)
    return m


M = _module('make_recipe_kits', 'make-recipe-kits.py')
E = _module('make_edm', 'make-edm.py')

ROOT = M.ROOT
SR = D.SR
OUT = os.path.join(ROOT, 'producer', 'tools', 'out')
ZIP = os.path.join(OUT, 'lumora-recipe-kits-for-keyboard-{n}.zip')
WORK = os.path.join(OUT, 'recipe-kits-keyboard')
CREDITS = os.path.join(HERE, 'RECIPE-KITS-CREDITS.md')
GM_LICENSE = os.path.join(OUT, 'hq', 'LICENSE.txt')
# Wave data the pack may take on the keyboard (bytes of 16-bit samples)
BUDGET = int(os.environ.get('KITS_KEYBOARD_BUDGET', 480e6))

KEYS = list(range(13, 92))
LAYERS3 = {35, 36, 38, 39, 40, 42, 44, 46}
LAYERS2 = {17, 18, 24, 37, 41, 43, 45, 47, 48, 50}
# (velocity rendered, lowest, highest)
V3 = ((40, 1, 62), (85, 63, 102), (120, 103, 127))
V2 = ((70, 1, 95), (120, 96, 127))
V1 = ((110, 1, 127),)
# Longest a wave may be (s): cymbals and effects ring longer
CAP = {'cymbal': 2.8, 'fx': 2.5, 'kick': 1.4, 'tom': 1.3, 'perc': 0.8}
CAP_DEFAULT = 1.0

KIT_FILE = json.load(open(M.OUT_JSON))


# The keys' names in the README, as the app shows them (audio/kits/yamahaMap.ts yamahaKeyName)
KEY_NAMES = {
    13: 'Surdo mute', 14: 'Surdo open', 15: 'Hi Q', 16: 'Whip slap', 17: 'Snare soft', 18: 'Open rim shot',
    19: 'Castanet', 20: 'Brush tap', 21: 'Brush swirl', 22: 'Brush slap', 23: 'Brush tap swirl',
    24: 'Kick soft', 25: 'Snare roll', 26: 'Finger snap', 27: 'High Q', 28: 'Slap', 29: 'Scratch push',
    30: 'Scratch pull', 31: 'Sticks', 32: 'Square click', 33: 'Metronome click', 34: 'Metronome bell',
    35: 'Kick 2', 36: 'Kick', 37: 'Side stick', 38: 'Snare', 39: 'Clap', 40: 'Snare 2', 41: 'Low floor tom',
    42: 'Closed hat', 43: 'High floor tom', 44: 'Pedal hat', 45: 'Low tom', 46: 'Open hat',
    47: 'Low-mid tom', 48: 'High-mid tom', 49: 'Crash', 50: 'High tom', 51: 'Ride', 52: 'China cymbal',
    53: 'Ride bell', 54: 'Tambourine', 55: 'Splash', 56: 'Cowbell', 57: 'Crash 2', 58: 'Vibraslap',
    59: 'Ride 2', 60: 'Bongo high', 61: 'Bongo low', 62: 'Conga mute', 63: 'Conga high', 64: 'Conga low',
    65: 'Timbale high', 66: 'Timbale low', 67: 'Agogo high', 68: 'Agogo low', 69: 'Cabasa', 70: 'Maracas',
    71: 'Whistle short', 72: 'Whistle long', 73: 'Guiro short', 74: 'Guiro long', 75: 'Claves',
    76: 'Wood block high', 77: 'Wood block low', 78: 'Cuica mute', 79: 'Cuica open', 80: 'Triangle mute',
    81: 'Triangle open', 82: 'Shaker', 83: 'Jingle bell', 84: 'Bell tree', 85: 'Downlifter', 86: 'Impact',
    87: 'Reverse cymbal', 88: 'Laser', 89: 'Scratch', 90: 'Air horn', 91: 'Applause',
}


def layers_of(key):
    return V3 if key in LAYERS3 else V2 if key in LAYERS2 else V1


def key_name(key):
    return KEY_NAMES.get(key, f'Key {key}')


def trim(y, cls):
    """Cut the tail where it stays under -60 dB of the peak (and at the class's longest), with a 10 ms fade."""
    pk = float(np.abs(y).max()) + 1e-12
    above = np.nonzero(np.abs(y) > pk * 1e-3)[0]
    end = int(above[-1]) + round(0.005 * SR) if len(above) else len(y)
    end = min(len(y), end, round(CAP.get(cls, CAP_DEFAULT) * SR))
    y = y[:max(end, round(0.02 * SR))].copy()
    f = min(len(y), round(0.01 * SR))
    y[len(y) - f:] *= 0.5 + 0.5 * np.cos(np.pi * (np.arange(f) + 1) / f)
    return y


def to_pcm16(y, seed):
    """16-bit with TPDF dither."""
    rng = np.random.default_rng(seed)
    d = (rng.random(len(y)) - rng.random(len(y))) / 32768
    return np.clip(np.round((y + d) * 32767), -32768, 32767).astype('<i2').reshape(-1, 1)


def folder_of(name):
    return name.replace('/', '-').replace('&', 'and').replace(':', '')


def job_kit(item):
    """Render one kit's waves into WORK/<folder>; returns (kit id, folder, [(file, key, vlo, vhi)], bytes)."""
    kid, name = item
    folder = folder_of(name)
    d = os.path.join(WORK, folder)
    os.makedirs(d, exist_ok=True)
    rows = []
    total = 0
    keys = KIT_FILE['kits'][kid]
    for key in KEYS:
        r = KIT_FILE['recipes'][keys[str(key)]]
        cls = M.CLASS.get(key, 'perc')
        for vel, lo, hi in layers_of(key):
            y = trim(D.render(r, vel / 127, 0, KIT_FILE['sources'], M.load), cls)
            pcm = to_pcm16(y, zlib.crc32(f'{kid}:{key}:{vel}'.encode()))
            fname = f'{key:03d}-{E.note_name(key)}-v{vel:03d}.wav'
            data = E.wav_bytes(pcm, key, key, key, lo, hi)
            with open(os.path.join(d, fname), 'wb') as f:
                f.write(data)
            rows.append((fname, key, lo, hi))
            total += pcm.nbytes
    return kid, folder, rows, total


README = """Lumora Producer drum kits for the keyboard
==========================================

Pack {n} of {packs}: {count} drum kits ({cats}) in the Yamaha drum kit layout, one folder per kit: 44.1 kHz 16-bit mono WAV files, one
per key and velocity layer, named <MIDI note>-<note>-v<velocity>.wav (middle C, MIDI note 60, is C3 as
on Yamaha keyboards). Each file carries its key and velocity range in an `inst` chunk and its root in a
`smpl` chunk; the ranges are also listed below. Every key from C#-1 (13) to G5 (91) has a sound: the
Yamaha keys below the General MIDI map (13-24: surdo, Hi Q, whip, soft snare, open rim shot, castanet,
brushes, soft kick), the General MIDI map (25-81) and the percussion above it (82-91), so styles play
the right drum on every key.

How to load them: in Yamaha Expansion Manager, make a new Drum voice for a kit (based on the preset kit
named after the kit's folder below), then drag the kit's WAV files onto it; the key and velocity ranges
come with the files. Alternate groups as on Yamaha's kits: hi-hats 42/44/46, whistles 71/72, guiros
73/74, cuicas 78/79, triangles 80/81, scratches 29/30, surdos 13/14 (set "Alternate group" on those keys),
and Key Off on 72, 74, 78 and 79.

Wave data: {mb:.0f} MB (about that much of the keyboard's expansion memory).

Free to use for anything: Lumora's own designs and public-domain (CC0) recordings, plus files of the
General MIDI kits under the MIT license (LICENSE.txt); see RECIPE-KITS-CREDITS.md.

"""

PRESET = {0: 'Standard Kit 1', 8: 'Room Kit', 16: 'Rock Kit', 24: 'Electro Kit', 25: 'Analog Kit', 27: 'Dance Kit',
          32: 'Jazz Kit', 40: 'Brush Kit', 48: 'Symphony Kit'}


def split(kits, sizes):
    """Packs of at most BUDGET bytes: the EDM kits first, then the others, a category kept in one pack where
    it fits (a pack is closed when the next category doesn't fit it)."""
    order = [k for k in kits if k[2] or 'edm' in k[4]] + [k for k in kits if not (k[2] or 'edm' in k[4])]
    cats = []
    for k in order:
        if not cats or cats[-1][0][1] != k[1]:
            cats.append([])
        cats[-1].append(k)
    packs, used = [[]], 0
    for cat in sorted(cats, key=lambda c: order.index(c[0])):
        size = sum(sizes[k[0]] for k in cat)
        if used + size > BUDGET and packs[-1]:
            packs.append([])
            used = 0
        for k in cat:
            if used + sizes[k[0]] > BUDGET and packs[-1]:
                packs.append([])
                used = 0
            packs[-1].append(k)
            used += sizes[k[0]]
    return packs


def main():
    measure_only = '--size' in sys.argv[1:]
    listing = []
    for kid, name, cat, how in M.kit_list():
        edm, prog, _ = M.CATEGORIES[cat]
        listing.append((kid, cat, edm, how, M.TAGS[cat] + (['edm'] if edm or how == 'edm' else []), name, prog))
    shutil.rmtree(WORK, ignore_errors=True)
    os.makedirs(WORK, exist_ok=True)
    workers = int(os.environ.get('KITS_WORKERS', os.cpu_count() or 2))
    with ProcessPoolExecutor(max_workers=workers) as ex:
        done = {kid: (folder, rows, size) for kid, folder, rows, size in ex.map(job_kit, [(k[0], k[5]) for k in listing], chunksize=2)}
    sizes = {kid: v[2] for kid, v in done.items()}
    total = sum(sizes.values())
    print(f'all {len(listing)} kits: {total / 1e6:.0f} MB of wave data (budget {BUDGET / 1e6:.0f} MB)')
    packs = split(listing, sizes)
    for n, pack in enumerate(packs, 1):
        mb = sum(sizes[k[0]] for k in pack) / 1e6
        print(f'pack {n}: {len(pack)} kits, {mb:.0f} MB ({sum(1 for k in pack if k[2] or "edm" in k[4])} EDM)')
    if measure_only:
        return
    for old in os.listdir(OUT):
        if old.startswith('lumora-recipe-kits-for-keyboard'):
            os.remove(os.path.join(OUT, old))
    for n, pack in enumerate(packs, 1):
        cats = ', '.join(dict.fromkeys(k[1] for k in pack))
        text = [README.format(n=n, packs=len(packs), count=len(pack), cats=cats, mb=sum(sizes[k[0]] for k in pack) / 1e6)]
        zp = ZIP.format(n=n)
        with zipfile.ZipFile(zp + '.part', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
            z.write(CREDITS, 'RECIPE-KITS-CREDITS.md')
            if os.path.exists(GM_LICENSE):
                z.write(GM_LICENSE, 'LICENSE.txt')
            for kid, cat, edm, how, tags, name, prog in pack:
                folder, rows, size = done[kid]
                text.append(f'\n{folder}  ({cat}; based on {PRESET.get(prog, "Standard Kit 1")}, bank MSB 127 LSB 0 program {prog + 1})\n')
                for fname, key, lo, hi in rows:
                    z.write(os.path.join(WORK, folder, fname), f'{folder}/{fname}')
                    text.append(f'  {fname}  {key_name(key)}  velocity {lo}-{hi}\n')
            z.writestr('README.txt', ''.join(text))
        os.replace(zp + '.part', zp)
        print(f'wrote {zp} ({os.path.getsize(zp) / 1e6:.0f} MB zipped)')
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == '__main__':
    main()
