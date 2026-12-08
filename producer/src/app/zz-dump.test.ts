import { it } from 'vitest';
import { styleFromGenre } from './starter';
import { barTicks } from '../model';
it('dump', () => {
  for (const [g, secs] of [['pop', ['fillC', 'introA', 'endingA', 'break']], ['swing', ['mainB']], ['salsa', ['mainB']]] as const) {
    const s = styleFromGenre(g);
    const bar = barTicks(s);
    for (const id of secs) {
      const sec = s.sections[id]!;
      console.log(`== ${g} ${id} (${sec.bars} bars)`);
      for (const t of s.tracks) {
        const ns = sec.notes[t.id] ?? [];
        console.log(t.part.padEnd(8), ns.slice(0, 40).map((n) => `${n.pitch}@${(n.start / bar).toFixed(2)}:${n.velocity}`).join(' '));
      }
    }
  }
});
