import { expect, test } from 'vitest';
import { defaultCountdown, emptyShow } from './client';
import { demoApply } from './demo';
import { drawMonitorWords, monitorModel, monitorMoving } from './monitorWords';
import { defaultPesukim, glossesOf, monitorPesukim, wordsOf } from './pesukim';
import type { Show } from './types/Show';

/** A context that records the words written, and measures 10 px a character. */
function recorder() {
  const words: string[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get: (t, k) => {
      if (k === 'fillText') return (text: string) => words.push(text);
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      return k in t ? t[k as string] : () => {};
    },
    set: (t, k, v) => {
      t[k as string] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, words };
}

function show(): Show {
  let s = emptyShow();
  s = demoApply(
    s,
    { type: 'addSource', source: { id: 'cd', name: 'Countdown', kind: { type: 'countdown', background: '#000000', timer: defaultCountdown() } } },
    0,
  );
  s.monitor.message = 'Two minutes';
  s.monitor.messageOn = true;
  s.monitor.showClock = true;
  s.monitor.showTimer = true;
  return s;
}

test('the monitor shows the message, the clock and the countdown, as MonitorScreen', () => {
  const s = show();
  const m = monitorModel(s, 1_000_000);
  expect(m.message).toBe('Two minutes');
  expect(m.clock?.time).toBeTruthy();
  expect(m.timer?.tag).toBe('COUNTDOWN · WAITING');
  expect(m.timer?.paused).toBe(true);
  expect(m.flash).toBe(false);
  expect(m.dark).toBe(0);
  for (const layout of ['full', 'stack', 'split'] as const) {
    s.monitor.layout = layout;
    const { ctx, words } = recorder();
    drawMonitorWords(ctx, 1920, 1080, s, 1_000_000);
    expect(words).toEqual(expect.arrayContaining(['Two minutes', 'TIME', 'COUNTDOWN · WAITING']));
  }
});

test('a long message is made smaller to fit, flashing and PANIC show, the prompter rolls', () => {
  const s = show();
  s.monitor.message = 'word '.repeat(200).trim();
  const { ctx, words } = recorder();
  drawMonitorWords(ctx, 1920, 1080, s, 1_000_000);
  // Wrapped over many lines, none wider than the screen.
  expect(words.filter((w) => w.startsWith('word')).length).toBeGreaterThan(3);
  expect(words.every((w) => w.length * 10 <= 1920)).toBe(true);
  s.screens.monitor.flashAt = 1_000_000;
  expect(monitorModel(s, 1_000_050).flash).toBe(true);
  expect(monitorMoving(s, 1_000_050)).toBe(true);
  s.panic = true;
  s.panicChangedAt = 0;
  expect(monitorModel(s, 1_000_000).dark).toBeCloseTo(0.6);
  s.monitor.prompter = { ...s.monitor.prompter, on: true, script: 'Hello\nWorld', since: 1_000_000, speed: 5 };
  expect(monitorMoving(s, 2_000_000)).toBe(true);
  const r = recorder();
  drawMonitorWords(r.ctx, 1920, 1080, s, 1_000_000);
  expect(r.words).toEqual(expect.arrayContaining(['Hello', 'World', '▶']));
});

test('the 12 Pesukim on air show on the monitor: the word, how it sounds and what it means', () => {
  const s = show();
  s.monitor.messageOn = false;
  const pk = defaultPesukim();
  const p0 = pk.pesukim[0]!;
  p0.child = 'Dovid';
  s.sources.push({ id: 'pk', name: '12 Pesukim', kind: { type: 'pesukim', ...pk } } as never);
  // Not on air yet: nothing.
  expect(monitorModel(s, 1_000_000).message).toBe(null);
  s.screens.live.program = 'pk';
  const m = monitorModel(s, 1_000_000);
  const first = monitorPesukim(s)!;
  expect(m.message).toBe(wordsOf(p0.text)[0]);
  expect(m.nextTag).toBe('PASUK 1 · Dovid');
  expect(m.nextLines).toContain(wordsOf(p0.translit)[0]);
  // How it sounds, never the translation (the stage doesn't need it).
  expect(first.under).toBe(wordsOf(p0.translit)[0]);
  expect(first.under).not.toContain(glossesOf(p0.english)[0]);
  const { ctx, words } = recorder();
  drawMonitorWords(ctx, 1920, 1080, s, 1_000_000);
  expect(words).toEqual(expect.arrayContaining([m.message, 'PASUK 1 · Dovid']));
  // As a bar over the Live Screen too; the operator's message still comes first.
  s.screens.live.program = null;
  s.overlays[0] = { ...s.overlays[0]!, sourceId: 'pk', on: true, screens: ['live'] };
  expect(monitorModel(s, 1_000_000).message).toBe(m.message);
  s.monitor.messageOn = true;
  expect(monitorModel(s, 1_000_000).message).toBe('Two minutes');
  expect(monitorModel(s, 1_000_000).nextTag).toBe('NEXT');
});

test('a video on air shows how long it has left on the monitor (not when it loops or is turned off)', () => {
  const s = show();
  s.monitor.messageOn = false;
  s.sources.push({
    id: 'v',
    name: 'Opening film',
    looping: false,
    kind: { type: 'video', path: 'a.mp4', durationS: 95, playback: { playing: true, posS: 0, at: 1_000_000 } },
  } as never);
  expect(monitorModel(s, 1_000_000).video).toBe(null);
  s.screens.live.program = 'v';
  const m = monitorModel(s, 1_010_000);
  expect(m.video).toMatchObject({ text: '1:25', tag: 'VIDEO LEFT', urgent: false });
  expect(monitorModel(s, 1_085_000).video?.urgent).toBe(true);
  for (const layout of ['full', 'stack', 'split'] as const) {
    s.monitor.layout = layout;
    const { ctx, words } = recorder();
    drawMonitorWords(ctx, 1920, 1080, s, 1_010_000);
    expect(words).toEqual(expect.arrayContaining(['VIDEO LEFT', '1:25']));
  }
  (s.sources.at(-1) as { looping: boolean }).looping = true;
  expect(monitorModel(s, 1_010_000).video).toBe(null);
  (s.sources.at(-1) as { looping: boolean }).looping = false;
  s.monitor.showVideo = false;
  expect(monitorModel(s, 1_010_000).video).toBe(null);
});
