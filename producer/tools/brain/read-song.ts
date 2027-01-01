// Reads a song file the way the app does and prints what it heard (for
// checking the song reader on real music):
//   node --experimental-transform-types --no-warnings --import ./producer/tools/brain/ts-loader.mjs producer/tools/brain/read-song.ts <file>
// Needs ffmpeg to decode.
import { execFileSync } from 'node:child_process';
import { ANALYSIS_RATE, analyzeSong, ROLES } from '../../src/brain/sounds/songAnalysis.ts';
import { matchGenre, songChords } from '../../src/brain/fromSong.ts';

const file = process.argv[2];
if (!file) throw new Error('usage: read-song.ts <file>');
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(ANALYSIS_RATE), '-'], { maxBuffer: 1 << 30 });
const samples = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
const t = performance.now();
const a = await analyzeSong(samples.slice());
console.log(`read ${(samples.length / ANALYSIS_RATE).toFixed(1)} s in ${((performance.now() - t) / 1000).toFixed(2)} s`);
console.log('bpm', a.bpm, a.tempoCandidates, 'key', a.key);
console.log('first beats', a.beats.slice(0, 4).map((b) => b.toFixed(3)), 'bar starts at beat', a.barStarts[0]);
console.log('chords', songChords(a).map((c) => c || '-').join(' | '));
console.log('sections', a.sections.map((s) => `${s.kind}@${s.start}+${s.bars} e${s.energy.toFixed(2)}${s.drums ? ' drums' : ''}`).join(', '));
for (const r of ROLES) console.log(r.padEnd(8), a.drums.steps[r].map((v) => (v ? 'x' : '.')).join(''));
console.log('swing', a.drums.swing, 'bass', a.bass.steps.join(''), a.bass.interval.join(','));
console.log('character', a.character, matchGenre(a));
a.sections.forEach((s, i) => console.log(s.kind, s.start, 'kick', a.sectionDrums[i]!.steps.kick.map((v) => (v ? 'x' : '.')).join(''), 'clap', a.sectionDrums[i]!.steps.clap.map((v) => (v ? 'x' : '.')).join(''), 'hat', a.sectionDrums[i]!.steps.hat.map((v) => (v ? 'x' : '.')).join('')));
