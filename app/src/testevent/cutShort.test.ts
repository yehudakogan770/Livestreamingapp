import { describe, expect, it } from 'vitest';
import { cutShortMarkdown, earlierPart, parseJournal, whyStopped } from './cutShort';

const sample = (t: number, mem: number) => ({
  t,
  step: 'transitions' as const,
  fps: 30,
  target: 30,
  dropped: 0,
  recSpeed: 1,
  streamSpeed: 1,
  recBytes: 0,
  streamBytes: 0,
  cpu: 20,
  memUsedMb: 8000,
  appMemMb: mem,
  jsHeapMb: 200,
  mics: {},
});

describe('a test cut short', () => {
  it('ignores files that are not a journal', () => {
    expect(parseJournal('{"kind":"x"}')).toBeNull();
    expect(parseJournal('{not json')).toBeNull();
  });

  it('says how far it got, the memory, and the log', () => {
    const j = parseJournal(
      JSON.stringify({
        kind: 'lumora-test-journal',
        name: 'Lumora test report 2026-12-07 21.58',
        startedAt: 0,
        writtenAt: 3_725_000,
        current: 'Stinger transition',
        plannedMs: 7_200_000,
        steps: [{ kind: 'transitions', label: 'Stinger transition', round: 3, at: 3_700_000, ms: 0, ok: false, notes: [] }],
        samples: [sample(1000, 900), sample(3_000_000, 4100), sample(3_720_000, 3900)],
        problems: [],
        captureFailures: [],
        console: [],
        screenFile: 'C:/x/screen.mp4',
      }),
    );
    expect(j).not.toBeNull();
    const md = cutShortMarkdown(j!, 'panicked at boom');
    expect(md).toContain('(cut short)');
    expect(md).toContain('about 1:02:05 in');
    expect(md).toContain('**Stinger transition**');
    expect(md).toContain('4100 MB at 50:00');
    expect(md).toContain('panicked at boom');
    expect(md).toContain('C:/x/screen.mp4');
  });
});

describe('carrying a test on after Lumora restarted', () => {
  it('finds why Lumora stopped in its log', () => {
    const log = [
      '12:00:01 lumora: recording started',
      '12:40:09 lumora: a window’s page process stopped in window control (crashed, exit code 0xc0000409), 1790000000000 ms since 1970',
      '12:40:10 lumora: starting again, as the WebView stopped',
    ].join('\n');
    expect(whyStopped(log)).toBe('a window’s page process stopped in window control (crashed, exit code 0xc0000409)');
    expect(whyStopped('nothing here')).toBeNull();
  });

  it('keeps the options and where the test was due to end', () => {
    const j = parseJournal(
      JSON.stringify({
        kind: 'lumora-test-journal',
        startedAt: 1,
        writtenAt: 5,
        current: 'Every transition',
        steps: [{ kind: 'cuts', label: 'Cuts', round: 0, at: 1, ms: 5, ok: false, notes: [], error: 'no picture' }],
        options: { length: 'full', devices: true, outputs: true, stream: true, userDrive: true, realDestination: null },
        resume: { startedAt: 1, endsAt: 10_800_001, parts: [] },
      }),
    )!;
    expect(j.options?.length).toBe('full');
    expect(j.resume?.endsAt).toBe(10_800_001);
    const p = earlierPart(j, '');
    expect(p).toMatchObject({ doing: 'Every transition', steps: 1, failed: ['Cuts: no picture'], why: null });
  });
});
