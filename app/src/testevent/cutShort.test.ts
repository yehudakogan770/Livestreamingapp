import { describe, expect, it } from 'vitest';
import { cutShortMarkdown, parseJournal } from './cutShort';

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
