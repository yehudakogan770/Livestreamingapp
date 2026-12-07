import { describe, expect, test } from 'vitest';
import { defaultOptions } from './plan';
import { buildJson, buildMarkdown, controlRows, controlSummary, everyFive, perStep, reportName, type ReportData } from './report';
import { judge, type Measured } from './verdict';
import { goodRun, sample } from './testdata';

function data(m: Measured): ReportData {
  return {
    meta: {
      appVersion: '1.4.0',
      build: 'production',
      startedAt: Date.UTC(2026, 9, 6, 14, 5),
      finishedAt: Date.UTC(2026, 9, 6, 14, 7),
      system: { os: 'Windows 11 Pro', arch: 'x86_64', cpu: 'Intel Core i7', cores: 16, memTotalMb: 32000, ffmpeg: true },
      options: defaultOptions(),
      settings: { quality: '1080p', videoKbps: 6000, audioKbps: 160, recordMix: 'stream', iso: true, chapters: true, destinations: ['YouTube'] },
      inputs: [{ id: 'test-camera-1', kind: 'camera', name: 'Logitech BRIO' }],
      skipped: [{ what: 'Microphones', why: 'No microphone was found on this computer.' }],
    },
    measured: m,
    judged: judge(m),
  };
}

describe('the report', () => {
  test('two layers: the owner’s summary first, then the developer’s details', () => {
    const md = buildMarkdown(data(goodRun()));
    const order = [
      '**Verdict: YES**',
      '## Problems',
      '## Advice',
      '## At a glance',
      '## Output screens',
      '## Streaming',
      '## Recording',
      '# Technical details (for the developer)',
      '## App and computer',
      '## Test settings',
      '## Timeline',
      '## Measurements per step',
      '## Samples (every 5 s)',
      '## Problem center',
      '## Console errors and warnings',
      '## FFmpeg checks',
    ];
    let last = -1;
    for (const h of order) {
      const i = md.indexOf(h);
      expect(i, h).toBeGreaterThan(last);
      last = i;
    }
    expect(md).toContain('Windows 11 Pro');
    expect(md).toContain('1.4.0 (production)');
    expect(md).toContain('Microphones: No microphone was found');
  });

  test('problems are listed most serious first, each with where to look', () => {
    const m = goodRun({ extraDisplays: 0, diskMBps: 1 });
    m.outputs[0] = { ...m.outputs[0]!, inSync: false };
    const md = buildMarkdown(data(m));
    const crit = md.indexOf('CRITICAL — The recording drive is too slow');
    const prob = md.indexOf('PROBLEM — The Live Screen output was out of step with Program');
    const note = md.indexOf('NOTE — No extra screens connected');
    expect(crit).toBeGreaterThan(0);
    expect(prob).toBeGreaterThan(crit);
    expect(note).toBeGreaterThan(prob);
    expect(md).toContain('Likely cause / where to look: Output windows: app/src/views/OutputView.tsx');
    expect(md).toContain('**Verdict: NO**');
    expect(md).toContain('No extra screens connected — outputs tested as windows on the main screen.');
  });

  test('failures carry the exact error and stack', () => {
    const m = goodRun({
      steps: [
        {
          kind: 'countdown',
          label: 'Countdown to zero',
          round: 0,
          at: 61_000,
          ms: 12_000,
          ok: false,
          error: 'Timed out: the countdown',
          stack: 'Error: Timed out\n    at run (runner.ts:10:5)',
          notes: [],
        },
      ],
    });
    const md = buildMarkdown(data(m));
    expect(md).toContain('## Failures');
    expect(md).toContain('### Countdown to zero (at 01:01, round 1)');
    expect(md).toContain('at run (runner.ts:10:5)');
    expect(md).toContain('crates/engine/src/timing.rs');
  });

  test('private things never get into the report', () => {
    const m = goodRun({
      recording: { file: 'C:\\Users\\dana\\Videos\\Lumora\\Gala.mkv', probe: null, seconds: 10, error: 'x' },
      console: [
        '12:00 ERROR could not open /home/dana/secret/plan.mp4 for dana@example.com',
        '12:01 WARN rtmp://a.rtmp.youtube.com/live2/abcd-efgh-ijkl-mnop-qrst failed',
      ],
      captureFailures: ['stream (session 4): rtmp://live.twitch.tv/app/live_123456_AbCdEf failed stream_key=hunter2'],
      problems: [{ level: 'error', title: 'Could not save', detail: 'password: hunter2', at: 1 }],
    });
    const d = data(m);
    const md = buildMarkdown(d);
    const json = buildJson(d);
    for (const text of [md, json]) {
      expect(text).not.toContain('dana');
      expect(text).not.toContain('abcd-efgh');
      expect(text).not.toContain('hunter2');
      expect(text).not.toContain('live_123456');
      expect(text).not.toContain('example.com');
      expect(text).not.toMatch(/Users[\\/]/);
    }
    expect(md).toContain('Gala.mkv');
    expect(md).toContain('plan.mp4');
    expect(md).toContain('rtmp://a.rtmp.youtube.com/<hidden>');
  });

  test('the JSON twin has the same verdict, findings and per-step numbers', () => {
    const m = goodRun({ extraDisplays: 0 });
    const j = JSON.parse(buildJson(data(m)));
    expect(j.kind).toBe('lumora-test-report');
    expect(j.verdict).toBe('yes');
    expect(j.findings[0].severity).toBe('note');
    expect(j.findings[0].where).toMatch(/OutputView\.tsx/);
    expect(j.measured.perStep[0].step).toBe('cuts');
    expect(j.measured.samples).toHaveLength(120);
  });

  test('samples every five seconds, and per step', () => {
    const s = Array.from({ length: 21 }, (_, i) => sample(i * 1000, { step: i < 10 ? 'cuts' : 'background', dropped: i }));
    expect(everyFive(s).map((x) => x.t)).toEqual([0, 5000, 10_000, 15_000, 20_000]);
    const p = perStep(s);
    expect(p.map((x) => x.step)).toEqual(['cuts', 'background']);
    expect(p[0]!.dropped).toBe(9);
    expect(p[1]!.seconds).toBe(11);
  });

  test('a step that comes back every round counts only its own time and drops', () => {
    // cuts 0–4 s, background 5–9 s (20 drops), cuts again 10–14 s.
    const s = Array.from({ length: 15 }, (_, i) =>
      sample(i * 1000, { step: i >= 5 && i < 10 ? 'background' : 'cuts', dropped: i < 5 ? 0 : i < 10 ? (i - 4) * 4 : 20 }),
    );
    const p = perStep(s);
    expect(p[0]).toMatchObject({ step: 'cuts', seconds: 9, dropped: 0 });
    expect(p[1]).toMatchObject({ step: 'background', seconds: 5, dropped: 20 });
  });

  test('the file name', () => {
    expect(reportName(new Date(2026, 9, 6, 9, 5))).toBe('Lumora test report 2026-10-06 09.05');
  });
});

describe('the encoders', () => {
  test('the report says which encoder did the work, and a fallback is a problem', () => {
    const encoders = {
      recording: 'NVIDIA NVENC (h264_nvenc), constant quality',
      stream: 'NVIDIA NVENC (h264_nvenc)',
      vertical: null,
      hardware: ['h264_nvenc'],
      failed: [],
    };
    const md = buildMarkdown(data({ ...goodRun(), encoders }));
    expect(md).toContain('| Stream encoder | NVIDIA NVENC (h264_nvenc) |');
    expect(md).toContain('| Graphics-card encoders found | h264_nvenc |');
    const fell = judge({ ...goodRun(), encoders: { ...encoders, failed: ['nvenc'] } });
    expect(fell.findings.some((f) => f.area === 'Encoder' && f.severity === 'problem')).toBe(true);
    expect(judge({ ...goodRun(), encoders }).findings.some((f) => f.area === 'Encoder')).toBe(false);
  });
});

describe('the screen recording and Lumora’s own log in the report', () => {
  test('every sudden change is listed with its time and the step running then', () => {
    const md = buildMarkdown(
      data(
        goodRun({
          screen: {
            folder: 'C:\\Users\\a\\Documents\\Lumora\\Test reports\\Lumora test report 2026-10-06 14.05 screen',
            file: 'C:\\x\\screen.mp4',
            bytes: 42e6,
            startedAt: 0,
            sheetSeconds: 40,
            everySeconds: 2,
            sheets: [{ file: 'C:\\x\\sheet-01.jpg', at: 0, step: 'Switch to the test show' }],
            jumps: [{ file: 'C:\\x\\jump-001.jpg', at: 65_000, step: 'Background removal' }],
            errors: [],
          },
          rustLog: 'lumora: Record 1 stopped: disk full\n',
        }),
      ),
    );
    expect(md).toContain('## Screen recording');
    expect(md).toContain('42 MB');
    expect(md).toMatch(/\| sheet-01\.jpg \| 00:00 \| Switch to the test show \|/);
    expect(md).toMatch(/\| jump-001\.jpg \| 01:05 \| Background removal \|/);
    // The summary part (before the developer's details).
    expect(md.indexOf('## Screen recording')).toBeLessThan(md.indexOf('# Technical details'));
    expect(md).toContain('lumora: Record 1 stopped: disk full');
  });

  test('says plainly when it could not record, and when the log was empty', () => {
    const md = buildMarkdown(
      data(
        goodRun({
          screen: {
            folder: null,
            file: null,
            bytes: 0,
            startedAt: 0,
            sheetSeconds: 40,
            everySeconds: 2,
            sheets: [],
            jumps: [],
            errors: [],
            error: 'FFmpeg was not found',
          },
          rustLog: '',
        }),
      ),
    );
    expect(md).toContain('Not recorded: FFmpeg was not found');
    expect(md).toContain('Nothing was written');
  });
});

describe('every control, and a test Lumora restarted in', () => {
  const ctl = (type: string, ok: boolean | null, ms: number, round = 0, detail = 'seen') =>
    ({ type, area: 'Switching', what: `Does ${type}.`, ok, ms, detail, round }) as NonNullable<Measured['controls']>[number];

  test('each control once, every run taken together, failures first', () => {
    const c = [
      ctl('cutTo', true, 40),
      ctl('take', true, 60),
      ctl('cutTo', false, 3000, 1, 'nothing changed'),
      ctl('setPtz', null, 0, 0, 'moves a real camera'),
    ];
    const rows = controlRows(c);
    expect(rows.map((r) => [r.type, r.result])).toEqual([
      ['cutTo', 'FAIL (1 of 2)'],
      ['take', 'pass'],
      ['setPtz', 'not sent'],
    ]);
    expect(rows[0]!.detail).toBe('nothing changed');
    expect(rows[0]!.slowest).toBe('3000 ms');
    expect(controlSummary(c)).toBe('1 of 2 controls worked, 1 FAILED, 1 not sent (checked 2 times)');
  });

  test('the report has the controls section, and a failed one is a problem', () => {
    const m = goodRun({ controls: [ctl('take', true, 50), ctl('setBlank', false, 3000, 0, 'the screen did not go dark')] });
    const md = buildMarkdown(data(m));
    expect(md).toContain('## Every control, one by one');
    expect(md).toContain('1 of 2 controls worked, 1 FAILED');
    const j = judge(m);
    expect(j.verdict).toBe('no');
    expect(j.findings.some((f) => f.detail.includes('the screen did not go dark'))).toBe(true);
  });

  test('a slow control is a note only', () => {
    const j = judge(goodRun({ controls: [{ ...ctl('pollOpen', true, 2600), area: 'Audience' }] }));
    expect(j.verdict).toBe('yes');
    expect(j.findings[0]!.title).toContain('slow to answer');
  });

  test('a restart is critical, and the report covers every part', () => {
    const part = {
      name: 'Lumora test report 2026-10-06 14-05 (cut short)',
      startedAt: Date.UTC(2026, 9, 6, 13, 0),
      endedAt: Date.UTC(2026, 9, 6, 14, 0),
      doing: 'Every transition',
      steps: 140,
      failed: ['Song lyrics: the next verse did not show'],
      why: 'a window’s page process stopped in window control (crashed, exit code 0xc0000409)',
    };
    const m = goodRun({ restarts: [part] });
    const d = data(m);
    d.meta.options = { ...defaultOptions(), length: 'full', resume: { startedAt: part.startedAt, endsAt: part.startedAt + 180 * 60_000, parts: [part] } };
    const md = buildMarkdown(d);
    expect(md).toContain('Lumora started again once in the middle of this test');
    expect(md).toContain('## Earlier parts');
    expect(md).toContain('Song lyrics: the next verse did not show');
    expect(md).toContain('exit code 0xc0000409');
    expect(judge(m).verdict).toBe('no');
  });
});
