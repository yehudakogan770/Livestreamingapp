# Decodes the app's own recorded sounds (docs/producer-samples) into one
# cache file for the stem splitter's training mixes (make_mixes.py).
#
#   python3 producer/tools/brain/stems/decode_samples.py <cache-dir>
#
# Needs ffmpeg. Each kept note is at most 3.5 s, stereo, 44.1 kHz, float16.

import json
import os
import subprocess
import sys
from multiprocessing import Pool

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLES = os.path.normpath(os.path.join(HERE, '../../../../docs/producer-samples'))
RATE = 44100
MAX_S = 3.5

BASS = ('s-bass-', 's-pro-bass-', 's-var-bass-', 's-edm-dark-bass', 's-edm-reese', 's-edm-808', 's-lead-bass', 's-contrabass')
VOCAL = ('s-choir-aah', 's-voice-ooh', 's-synth-voice', 's-lead-vox', 's-var-choir-mixed', 's-var-choir-pad')
DRUMLIKE = ('s-taiko', 's-concert-bass-drum', 's-melodic-tom', 's-synth-drum', 's-808-tom', 's-agogo', 's-woodblock', 's-castanets', 's-reverse-cymbal')
NOISE_FX = ('s-seashore', 's-applause', 's-fx-rain')
SKIP = ('s-bird', 's-telephone', 's-helicopter', 's-gunshot', 's-breath', 's-fret-noise')


def stem_of(sid: str, kind: str) -> str:
    if kind == 'drums' or sid.startswith(DRUMLIKE):
        return 'drums'
    if sid.startswith(BASS):
        return 'bass'
    if sid.startswith(VOCAL):
        return 'vocals'
    if sid.startswith(SKIP):
        return ''
    return 'other'


def decode(path: str) -> np.ndarray:
    out = subprocess.run(
        ['ffmpeg', '-v', 'error', '-i', path, '-t', str(MAX_S), '-f', 'f32le', '-ac', '2', '-ar', str(RATE), '-'],
        capture_output=True,
        check=True,
    ).stdout
    a = np.frombuffer(out, dtype=np.float32).reshape(-1, 2)
    return a.astype(np.float16)


def job(item):
    try:
        return item, decode(os.path.join(SAMPLES, item['file']))
    except Exception:
        return item, None


def main():
    out_dir = sys.argv[1]
    items = []
    seen = set()
    for name in ['manifest', 'pro-manifest', 'var-manifest', 'edm-manifest', 'edm-kits-manifest']:
        m = json.load(open(os.path.join(SAMPLES, name + '.json')))
        for s in m['sounds']:
            stem = stem_of(s['id'], s['kind'])
            if not stem:
                continue
            zones = s['zones']
            if s['kind'] != 'drums' and len(zones) > 10:
                zones = [zones[int((i + 0.5) * len(zones) / 10)] for i in range(10)]
            for z in zones:
                layers = z['layers']
                pick = [layers[-1]] + ([layers[len(layers) // 2]] if len(layers) > 2 else [])
                for l in pick:
                    key = (s['id'], l['file'])
                    if key in seen:
                        continue
                    seen.add(key)
                    loop = l.get('loop')
                    items.append({'sound': s['id'], 'kind': s['kind'], 'stem': stem, 'root': z['root'], 'vel': l['vel'], 'file': l['file'], 'loop': loop})
    for f in sorted(os.listdir(os.path.join(SAMPLES, 'kit-pool'))):
        if f.endswith('.mp3'):
            items.append({'sound': 'pool', 'kind': 'pool', 'stem': 'drums', 'root': 0, 'vel': 120, 'file': 'kit-pool/' + f, 'loop': None})
    print(len(items), 'files')
    with Pool(4) as p:
        res = p.map(job, items, chunksize=16)
    meta = []
    kept = []
    off = 0
    for i, (item, a) in enumerate(res):
        if a is None or len(a) < 256:
            continue
        item.update(key=f'a{i}', off=off, len=len(a))
        off += len(a)
        kept.append(a)
        meta.append(item)
    # One flat array (read without loading it all: make_mixes.py maps it).
    np.save(os.path.join(out_dir, 'flat.npy'), np.concatenate(kept))
    json.dump(meta, open(os.path.join(out_dir, 'flat.json'), 'w'))
    print(len(meta), 'kept')


if __name__ == '__main__':
    main()
