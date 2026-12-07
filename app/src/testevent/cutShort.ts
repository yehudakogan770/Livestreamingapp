// A test the app crashed in (or was closed during) leaves its journal on disk.
// At the next start it becomes a short report: how far the test got, what the
// computer looked like just before, and the app's own log from that run.

import type { EarlierPart, Resume, TestOptions } from './plan';
import type { Sample, StepRecord } from './verdict';

export interface TestJournal {
  kind: 'lumora-test-journal';
  name: string;
  startedAt: number;
  writtenAt: number;
  current: string;
  plannedMs: number;
  steps: StepRecord[];
  samples: Sample[];
  problems: { title?: string; detail?: string; expected?: boolean }[];
  captureFailures: string[];
  console: string[];
  screenFile: string | null;
  /** What it takes to carry the test on (left out by older versions). */
  options?: TestOptions;
  resume?: Resume;
}

/** Reads a journal, or null when it is not one (a half-written or foreign file). */
export function parseJournal(json: string): TestJournal | null {
  try {
    const j = JSON.parse(json) as Partial<TestJournal>;
    if (j?.kind !== 'lumora-test-journal' || typeof j.startedAt !== 'number') return null;
    return {
      kind: 'lumora-test-journal',
      name: typeof j.name === 'string' && j.name ? j.name : 'Lumora test report',
      startedAt: j.startedAt,
      writtenAt: typeof j.writtenAt === 'number' ? j.writtenAt : j.startedAt,
      current: typeof j.current === 'string' ? j.current : '',
      plannedMs: typeof j.plannedMs === 'number' ? j.plannedMs : 0,
      steps: Array.isArray(j.steps) ? j.steps : [],
      samples: Array.isArray(j.samples) ? j.samples : [],
      problems: Array.isArray(j.problems) ? j.problems : [],
      captureFailures: Array.isArray(j.captureFailures) ? j.captureFailures : [],
      console: Array.isArray(j.console) ? j.console : [],
      screenFile: typeof j.screenFile === 'string' ? j.screenFile : null,
      ...(j.options && typeof j.options === 'object' && typeof j.options.length === 'string' ? { options: j.options } : {}),
      ...(j.resume && typeof j.resume.endsAt === 'number' && Array.isArray(j.resume.parts) ? { resume: j.resume } : {}),
    };
  } catch {
    return null;
  }
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
};
const num = (v: number | null | undefined, unit = '') => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v * 10) / 10}${unit}` : '–');

/** The most memory any of these samples used, and when. */
function peak(samples: Sample[], of: (s: Sample) => number | null | undefined) {
  let best: Sample | null = null;
  for (const s of samples) {
    const v = of(s);
    if (typeof v === 'number' && (!best || v > (of(best) ?? -Infinity))) best = s;
  }
  return best;
}

/** Why Lumora stopped, from its own log (the last thing it said about it), or null. */
export function whyStopped(log: string): string | null {
  const lines = log.split(/\r?\n/).filter((l) => /lumora: .*(stopped|crashed|exception|starting again|not responding|panicked)/i.test(l));
  const line = lines.find((l) => /in window|exception|panicked/i.test(l)) ?? lines.at(-1);
  if (!line) return null;
  return line
    .replace(/^.*?lumora: /, '')
    .replace(/, \d+ ms since 1970$/, '')
    .slice(0, 240);
}

/** This run, as the next run of a test that carries on sees it. */
export function earlierPart(j: TestJournal, log: string): EarlierPart {
  return {
    name: `${j.name} (cut short)`,
    startedAt: j.startedAt,
    endedAt: j.writtenAt,
    doing: j.current,
    steps: j.steps.length,
    failed: j.steps
      .filter((s) => !s.ok && s.ms > 0)
      .map((s) => `${s.label}: ${s.error ?? 'did not pass'}`)
      .slice(-30),
    why: whyStopped(log),
  };
}

export function cutShortMarkdown(j: TestJournal, log: string): string {
  const ran = j.writtenAt - j.startedAt;
  const first = j.samples[0];
  const last = j.samples.at(-1);
  const failed = j.steps.filter((s) => !s.ok && s.ms > 0);
  const lines: string[] = [];
  lines.push(`# ${j.name} (cut short)`, '');
  lines.push(
    `The test stopped without finishing: Lumora closed or crashed about ${clock(ran)} in` +
      (j.plannedMs ? ` (of about ${clock(j.plannedMs)} planned)` : '') +
      `. The last thing it was doing: **${j.current || 'unknown'}**.`,
    '',
  );
  lines.push(`- Started: ${new Date(j.startedAt).toLocaleString('en-US')}`);
  lines.push(`- Last saved: ${new Date(j.writtenAt).toLocaleString('en-US')}`);
  if (j.screenFile) lines.push(`- Screen recording (plays up to the crash): ${j.screenFile}`);
  lines.push('');

  if (first && last) {
    const mem = (s: Sample) => s.appMemMb;
    const heap = (s: Sample) => s.jsHeapMb;
    const pm = peak(j.samples, mem);
    const ph = peak(j.samples, heap);
    lines.push('## Just before it stopped', '');
    lines.push('| | At the start | Last reading | Highest |', '|---|---|---|---|');
    lines.push(
      `| Lumora memory | ${num(first.appMemMb, ' MB')} | ${num(last.appMemMb, ' MB')} | ${pm ? `${num(pm.appMemMb, ' MB')} at ${clock(pm.t)}` : '–'} |`,
    );
    lines.push(
      `| Window script memory | ${num(first.jsHeapMb, ' MB')} | ${num(last.jsHeapMb, ' MB')} | ${ph ? `${num(ph.jsHeapMb, ' MB')} at ${clock(ph.t)}` : '–'} |`,
    );
    lines.push(`| Computer memory used | ${num(first.memUsedMb, ' MB')} | ${num(last.memUsedMb, ' MB')} | |`);
    lines.push(`| Processor | ${num(first.cpu, '%')} | ${num(last.cpu, '%')} | |`);
    lines.push(`| Frames a second | ${num(first.fps)} | ${num(last.fps)} | |`);
    lines.push(`| Recording speed | ${num(first.recSpeed, '×')} | ${num(last.recSpeed, '×')} | |`);
    lines.push('');
  }

  if (failed.length || j.problems.some((x) => !x.expected) || j.captureFailures.length) {
    lines.push('## What went wrong before it stopped', '');
    for (const s of failed.slice(-20)) lines.push(`- ${clock(s.at)} ${s.label}: ${s.error ?? 'did not pass'}`);
    for (const p of j.problems.filter((x) => !x.expected).slice(-20)) lines.push(`- Notice: ${p.title ?? ''}${p.detail ? ` – ${p.detail}` : ''}`);
    for (const f of j.captureFailures.slice(-20)) lines.push(`- ${f}`);
    lines.push('');
  }

  lines.push('## The last steps', '');
  for (const s of j.steps.slice(-25))
    lines.push(`- ${clock(s.at)} ${s.label}${s.round ? ` (round ${s.round + 1})` : ''}: ${s.ms ? (s.ok ? 'passed' : 'did not pass') : 'running'}`);
  lines.push('');

  if (j.samples.length) {
    lines.push('## Readings, last 2 minutes', '', '| Time | Memory | Script memory | Processor | Frames a second |', '|---|---|---|---|---|');
    for (const s of j.samples.slice(-120).filter((_, i, a) => i % 5 === 0 || i === a.length - 1))
      lines.push(`| ${clock(s.t)} | ${num(s.appMemMb, ' MB')} | ${num(s.jsHeapMb, ' MB')} | ${num(s.cpu, '%')} | ${num(s.fps)} |`);
    lines.push('');
  }

  if (j.console.length) lines.push('## Window messages', '', '```', ...j.console.slice(-40), '```', '');
  lines.push('## Lumora log from that run', '', '```', log.trim() || '(nothing was written)', '```', '');
  return lines.join('\n');
}
