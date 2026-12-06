import { describe, expect, it } from 'vitest';
import { DemoClient } from './client';
import { busyAdvice, BUSY_AFTER_MS, CALM_AFTER_MS, isLean, LEAN_KEY, LoadGuard, onLean, setLean } from './loadGuard';

describe('the load guard', () => {
  it('lightens only after the computer struggles for a while, and comes back after a calm stretch', () => {
    const g = new LoadGuard();
    // A short hiccup is ignored.
    expect(g.sample(0.5, 0)).toBe(false);
    expect(g.sample(1, 1000)).toBe(false);
    expect(g.sample(0.5, 2000)).toBe(false);
    expect(g.sample(0.5, 2000 + BUSY_AFTER_MS)).toBe(true);
    expect(g.lean).toBe(true);
    // Better but not smooth yet: stays light.
    expect(g.sample(0.9, 10_000)).toBe(false);
    expect(g.sample(0.9, 40_000)).toBe(false);
    // Smooth, but one bad second starts the wait again.
    g.sample(1, 50_000);
    g.sample(0.85, 60_000);
    expect(g.sample(1, 61_000)).toBe(false);
    expect(g.sample(1, 61_000 + CALM_AFTER_MS - 1000)).toBe(false);
    expect(g.sample(1, 61_000 + CALM_AFTER_MS)).toBe(true);
    expect(g.lean).toBe(false);
  });

  it('tells the other windows and the listeners', () => {
    const heard: boolean[] = [];
    const stop = onLean((l) => heard.push(l));
    setLean(true);
    expect(isLean()).toBe(true);
    expect(localStorage.getItem(LEAN_KEY)).toBe('1');
    setLean(false);
    expect(localStorage.getItem(LEAN_KEY)).toBeNull();
    stop();
    expect(heard).toEqual([true, false]);
  });

  it('names the heaviest inputs for the crew', async () => {
    const show = (await new DemoClient().getShow()).show;
    const cam = {
      id: 'c1',
      name: 'Stage cam',
      kind: { type: 'camera', deviceId: 'x' },
      background: { mode: 'blur' },
      autoFrame: { enabled: true },
    } as unknown as (typeof show.sources)[0];
    const advice = busyAdvice({ ...show, sources: [cam] });
    expect(advice.fix).toContain('Stage cam (background removal, auto-framing)');
    expect(busyAdvice({ ...show, sources: [] }).fix).toContain('remove inputs you don’t need');
  });
});
