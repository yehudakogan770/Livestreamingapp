import { test } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { FX_LIST, renderFx } from './fx/fxCatalog';
import { encodeWav } from '../formats/wav';
test('x', () => {
  const dir = '/tmp/claude-0/-home-user/42a24883-e17c-5317-a009-63e6c418b430/scratchpad/fx';
  mkdirSync(dir, { recursive: true });
  let tot = 0;
  for (const d of FX_LIST) {
    const t0 = performance.now();
    const x = renderFx(d, 128);
    const ms = performance.now() - t0; tot += ms;
    let rms = 0; let nan = 0;
    for (const v of x[0]) { rms += v * v; if (!Number.isFinite(v)) nan++; }
    console.log(d.id.padEnd(28), (x[0].length / 44100).toFixed(2), 's', ms.toFixed(0), 'ms rms', (10 * Math.log10(rms / x[0].length)).toFixed(1), nan);
    writeFileSync(`${dir}/${d.id}.wav`, encodeWav(x, 44100, 16));
  }
  console.log('total', tot.toFixed(0), FX_LIST.length);
}, 300000);
