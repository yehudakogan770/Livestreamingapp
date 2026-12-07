import { describe, expect, test, vi } from 'vitest';
import { DemoClient, emptyShow } from '../engine/client';
import { TEXT_TEMPLATES } from '../engine/text';
import type { Action } from '../engine/types/Action';
import type { Show } from '../engine/types/Show';
import { runSweep, SWEEP, sweepOrder, type SweepCtx } from './sweep';

vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => {}), listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));

/**
 * Requests the demo engine (app/src/engine/demo.ts) does not carry out,
 * though the Rust engine does: their checks fail on the demo, as they should.
 * - setCaptions, setSpeakerNames: demoApply has no case for them (the show
 *   stays as it was); crates/engine/src/engine.rs keeps the new settings.
 * - relinkMedia: demoApply does nothing; the Rust engine points every use of
 *   the file at the new one (crates/engine/src/media.rs `relink`).
 * No check comes back "not tried here" (NotHere) on this test show: it has a
 * video, free overlay channels and no run of show or steps running.
 */
const DEMO_GAPS: Action['type'][] = ['relinkMedia', 'setCaptions', 'setSpeakerNames'];

/** A test show like the test event's: pictures, a video, a picture file, a name title in overlay 1, a preset. */
async function testShow(): Promise<DemoClient> {
  // The demo's heartbeat (a 100 ms timer) is left out: nothing happens by itself.
  vi.useFakeTimers({ toFake: ['setInterval'] });
  const client = new DemoClient(emptyShow());
  vi.useRealTimers();
  const t = TEXT_TEMPLATES[0]!.make();
  const steps: Action[] = [
    { type: 'addSource', source: { id: 'test-pattern', name: 'Test pattern', kind: { type: 'pattern' } } },
    { type: 'addSource', source: { id: 'test-color', name: 'Color', kind: { type: 'color', color: '#0b2545' } } },
    {
      type: 'addSource',
      source: {
        id: 'test-video',
        name: 'Test video',
        looping: true,
        kind: { type: 'video', path: 'C:/test/video.mp4', durationS: 30, playback: { playing: false, posS: 0, at: 0 } },
      },
    },
    { type: 'addSource', source: { id: 'test-image', name: 'Test picture', kind: { type: 'image', path: 'C:/test/picture.png' } } },
    { type: 'addSource', source: { id: 'test-name', name: 'Name title', kind: { type: 'text', ...t, text: 'Jordan Rivera', sub: 'Test speaker' } } },
    { type: 'setOverlaySource', channel: 0, sourceId: 'test-name' },
    { type: 'updateOverlay', channel: 0, patch: { screens: ['live', 'back'] } },
    {
      type: 'addPreset',
      preset: {
        id: 'test-preset',
        name: 'Test segment',
        category: 'Test',
        screen: 'live',
        sources: ['test-pattern', 'test-color'],
        transition: { kind: 'fade', durationMs: 500 },
        loadFirst: true,
        buttons: [],
      },
    },
    { type: 'cutTo', screen: 'live', sourceId: 'test-pattern' },
    { type: 'setPreview', screen: 'live', sourceId: 'test-color' },
    { type: 'setBackFollowsLive', value: true },
    { type: 'setOverlayOn', channel: 0, value: true },
  ];
  for (const a of steps) await client.dispatch(a);
  return client;
}

/** The check's view of the demo engine; the show arrives a moment after each request, as from the real engine. */
async function ctxOver(client: DemoClient, over: Partial<SweepCtx> = {}): Promise<SweepCtx> {
  let show = (await client.getShow()).show;
  client.subscribe((snap) => setTimeout(() => (show = snap.show), 0));
  return {
    show: () => show,
    act: (a) => client.dispatch(a),
    // The demo answers at once: a short wait is plenty (the three it does not carry out wait it out).
    settle: async (ok, ms = 800) => {
      const end = performance.now() + ms;
      while (!ok(show)) {
        if (performance.now() > end) return false;
        await new Promise((r) => setTimeout(r, 2));
      }
      return true;
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    inputs: { pictures: ['test-pattern', 'test-color', 'test-image'], video: 'test-video', image: 'test-image' },
    ...over,
  };
}

/** What the rest of the test needs back as it was. */
const kept = (s: Show) => ({
  panic: s.panic,
  blank: [s.screens.live.blank, s.screens.back.blank, s.screens.monitor.blank],
  onAir: [s.screens.live.program, s.screens.live.preview, s.screens.back.program],
  paused: s.run.paused,
  running: s.run.running,
  masterVolume: s.masterVolume,
  muted: s.audio.masterMuted,
  transition: s.transition,
  backFollowsLive: s.backFollowsLive,
  autoPlayOnTake: s.settings.autoPlayOnTake,
  overlays: s.overlays.map((o) => ({ ...o, changedAt: 0 })),
  prompter: s.monitor.prompter.on,
  backup: s.event.backup.on,
  solo: s.audio.solo,
  steps: s.running.length,
  captions: s.captions,
  sources: s.sources.map((x) => x.id),
});

describe('every control, one by one', () => {
  test('every control works on the demo engine and the show is put back', async () => {
    const client = await testShow();
    const c = await ctxOver(client);
    const before = kept(c.show());
    const seen: number[] = [];
    const results = await runSweep(c, (_, i, n) => {
      seen.push(i);
      expect(n).toBe(sweepOrder().length);
    });
    expect(results).toHaveLength(Object.keys(SWEEP).length);
    expect(seen).toEqual(results.map((_, i) => i));

    const failed = results.filter((r) => r.ok === false);
    const report = failed.map((r) => `${r.type}: ${r.detail}`).join('\n');
    expect(failed.map((r) => r.type).sort(), report).toEqual([...DEMO_GAPS].sort());
    const notSent = results.filter((r) => r.ok === null);
    expect(
      notSent.every((r) => !!SWEEP[r.type].skip),
      notSent.map((r) => `${r.type}: ${r.detail}`).join('\n'),
    ).toBe(true);
    for (const r of results) {
      expect(r.ms).toBeGreaterThanOrEqual(0);
      expect(r.detail).not.toBe('');
    }

    // The check's own inputs are gone, and the show is as it was.
    await c.settle(() => false, 50);
    expect(c.show().sources.some((x) => x.id.startsWith('sweep-'))).toBe(false);
    expect(kept(c.show())).toEqual(before);
  });

  test('only these are not sent, each for a reason', () => {
    const skipped = (Object.keys(SWEEP) as Action['type'][]).filter((t) => SWEEP[t].skip).sort();
    expect(skipped).toEqual([
      'reloadGuest',
      'requestApp',
      'setAudioOutput',
      'setCameraControls',
      'setDataFile',
      'setDisplay',
      'setPtz',
      'updateBrowser',
      'updateScreenCapture',
      'updateStream',
    ]);
    for (const t of Object.keys(SWEEP) as Action['type'][]) expect(!!SWEEP[t].skip !== !!SWEEP[t].run, t).toBe(true);
  });

  test('the risky ones run last', () => {
    const order = sweepOrder();
    expect(order.slice(-3)).toEqual(['setBlank', 'fadeToBlack', 'panic']);
    expect(new Set(order).size).toBe(order.length);
  });

  test('one that fails does not stop the rest', async () => {
    const client = await testShow();
    const c = await ctxOver(client);
    const act = c.act;
    c.act = (a) => (a.type === 'cutTo' ? Promise.reject(new Error('refused for the test')) : act(a));
    const r = await runSweep(c, undefined, ['setPreview', 'cutTo', 'setTransition', 'setMasterVolume']);
    expect(r.map((x) => [x.type, x.ok])).toEqual([
      ['setPreview', true],
      ['cutTo', false],
      ['setTransition', true],
      ['setMasterVolume', true],
    ]);
    expect(r[1]!.detail).toMatch(/refused for the test/);
  });

  test('one that never answers is given up on', async () => {
    const client = await testShow();
    const c = await ctxOver(client, { limitMs: 300 });
    const act = c.act;
    c.act = (a) => (a.type === 'setMasterVolume' ? new Promise<void>(() => {}) : act(a));
    const r = await runSweep(c, undefined, ['setMasterVolume', 'setTransition']);
    const hung = r.find((x) => x.type === 'setMasterVolume')!;
    expect(hung.ok).toBe(false);
    expect(hung.detail).toMatch(/No answer within/);
    expect(hung.ms).toBeLessThan(2000);
    expect(r.find((x) => x.type === 'setTransition')?.ok).toBe(true);
    expect(c.show().sources.some((x) => x.id.startsWith('sweep-'))).toBe(false);
  });
});
