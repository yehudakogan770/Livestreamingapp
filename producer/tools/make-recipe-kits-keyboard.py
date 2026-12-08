#!/usr/bin/env python3
"""Lumora's recipe drum kits for the keyboard: WAV files for Yamaha Expansion Manager.

    python3 producer/tools/make-recipe-kits-keyboard.py            # every kit that fits (see BUDGET)
    python3 producer/tools/make-recipe-kits-keyboard.py --size     # only measure, write nothing

Renders every key 13-91 of the kits of docs/producer-samples/recipe-kits.json with the reference renderer
(kit_dsp.py, from the lossless masters, as make-recipe-kits.py checks them) into 44.1 kHz 16-bit mono WAV
files with `smpl` (root key) and `inst` (key and velocity range) chunks, one folder per kit, and zips them
with a README (keys, names, velocity ranges) and the credits:

    producer/tools/out/lumora-recipe-kits-for-keyboard.zip

Velocity layers: three on the kicks, snares, clap and hi-hats (1-62, 63-102, 103-127), two on the side
stick, rim shots, soft kick and snare and the toms (1-95, 96-127), one elsewhere (the keyboard scales the
level by velocity; the layers change the sound). Tails are cut where they fall under -60 dB, with a fade.

The pack has to share the keyboard's expansion memory (about 1 GB on a PSR-SX720) with other packs, so it
takes at most BUDGET bytes of wave data: every kit when they fit, else every EDM kit and the best of the
others (one per category first, then the rest in the library's order) until the budget is used.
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
ZIP = os.path.join(OUT, 'lumora-recipe-kits-for-keyboard.zip')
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
CAP = {'cymbal': 3.5, 'fx': 4.5}
CAP_DEFAULT = 1.6

KIT_FILE = json.load(open(M.OUT_JSON))


def layers_of(key):
    return V3 if key in LAYERS3 else V2 if key in LAYERS2 else V1


def key_name(key):
    return M.ROLE.get(key, f'key {key}').replace('-', ' ').capitalize()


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

{count} drum kits in the Yamaha drum kit layout, one folder per kit: 44.1 kHz 16-bit mono WAV files, one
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


def choose(kits, sizes):
    """Every kit if they fit the budget, else every EDM kit and the best of the others."""
    if sum(sizes.values()) <= BUDGET:
        return [k for k in kits]
    edm = [k for k in kits if k[2] or k[3] == 'edm' or 'edm' in k[4]]
    rest = [k for k in kits if k not in edm]
    firsts, others, seen = [], [], set()
    for k in rest:
        (others if k[1] in seen else firsts).append(k)
        seen.add(k[1])
    out = list(edm)
    used = sum(sizes[k[0]] for k in out)
    for k in firsts + others:
        if used + sizes[k[0]] <= BUDGET:
            out.append(k)
            used += sizes[k[0]]
    order = {k[0]: i for i, k in enumerate(kits)}
    return sorted(out, key=lambda k: order[k[0]])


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
    picked = choose(listing, sizes)
    used = sum(sizes[k[0]] for k in picked)
    print(f'pack: {len(picked)} kits, {used / 1e6:.0f} MB ({sum(1 for k in picked if k[2] or "edm" in k[4])} EDM)')
    if measure_only:
        return
    text = [README.format(count=len(picked), mb=used / 1e6)]
    with zipfile.ZipFile(ZIP + '.part', 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(CREDITS, 'RECIPE-KITS-CREDITS.md')
        if os.path.exists(GM_LICENSE):
            z.write(GM_LICENSE, 'LICENSE.txt')
        for kid, cat, edm, how, tags, name, prog in picked:
            folder, rows, size = done[kid]
            text.append(f'\n{folder}  ({cat}; based on {PRESET.get(prog, "Standard Kit 1")}, bank MSB 127 LSB 0 program {prog + 1})\n')
            for fname, key, lo, hi in rows:
                z.write(os.path.join(WORK, folder, fname), f'{folder}/{fname}')
                text.append(f'  {fname}  {key_name(key)}  velocity {lo}-{hi}\n')
        z.writestr('README.txt', ''.join(text))
    os.replace(ZIP + '.part', ZIP)
    shutil.rmtree(WORK, ignore_errors=True)
    print(f'wrote {ZIP} ({os.path.getsize(ZIP) / 1e6:.0f} MB zipped)')


if __name__ == '__main__':
    main()
