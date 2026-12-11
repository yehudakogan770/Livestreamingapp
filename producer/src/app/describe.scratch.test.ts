import { it } from 'vitest';
import { parseBeat } from './describe';
it('prints', () => {
  for (const p of ['festival EDM 128 bpm big drop in A minor','dark trap 140 with 808','deep house groovy','uplifting trance','big room','progressive house in F# minor','future bass with vocal chops and supersaw','dubstep wobble bass aggressive','drum & bass reese 174','hardstyle anthem','tech house groovy fast','melodic techno dark emotional','afro house with marimba','reggaeton in Bm','pop happy C major','chill lofi hip hop 80','half-time house','no intro big room with build-up','Am deep house with piano and pluck','slow emotional piano ballad','something for the club with a house piano in G','salsa','I am making a beat','hard techno 140 acid','eb minor trance 138','90s house organ']) {
    const r = parseBeat(p);
    console.log(p.padEnd(45), JSON.stringify(r.brief), Object.keys(r.heard).join(','), '| unused:', r.unused.join(' '));
  }
});
