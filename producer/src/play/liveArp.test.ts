import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ARP, type ArpSettings } from '../theory/arp';
import { LiveArp, type ArpClock } from './liveArp';

/** A live arpeggiator on a fake audio clock: 120 BPM (a tick is 1/960 s), steps logged. */
function rig(settings: Partial<ArpSettings>, clock: ArpClock | null = null) {
  let now = 10;
  let s: ArpSettings | null = { ...DEFAULT_ARP, on: true, ...settings };
  const played: { pitch: number; at: number; dur: number; velocity: number }[] = [];
  const arp = new LiveArp({
    now: () => now,
    settings: () => s,
    clock: () => clock,
    tickSec: () => 60 / 120 / 480,
    play: (pitch, velocity, at, dur) => played.push({ pitch, at, dur, velocity }),
  });
  const advance = (sec: number) => {
    for (let t = 0; t < sec; t += 0.02) {
      now += 0.02;
      vi.advanceTimersByTime(20);
    }
  };
  return {
    arp,
    played,
    advance,
    set: (p: Partial<ArpSettings> | null) => {
      s = p ? { ...s!, ...p } : null;
    },
    now: () => now,
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('live arpeggiator', () => {
  it('runs free from the first key at the style’s tempo', () => {
    const r = rig({ rate: '1/16', gate: 0.5 });
    r.arp.down(60, 100);
    r.arp.down(64, 90);
    r.advance(0.5);
    // 1/16 at 120 BPM: 0.125 s a step, the first one at once.
    const starts = r.played.map((p) => +(p.at - 10).toFixed(3));
    expect(starts.slice(0, 4)).toEqual([0, 0.125, 0.25, 0.375]);
    expect(r.played.slice(0, 4).map((p) => p.pitch)).toEqual([60, 64, 60, 64]);
    expect(r.played[0]!.dur).toBeCloseTo(0.0625, 6);
    expect(r.played[1]!.velocity).toBe(90);
  });

  it('stops when every key is let go, and keeps playing with Latch', () => {
    const r = rig({ rate: '1/8' });
    r.arp.down(60, 100);
    r.advance(0.3);
    r.arp.up(60);
    const n = r.played.length;
    r.advance(1);
    expect(r.played.length).toBeLessThanOrEqual(n + 1);
    expect(r.arp.running()).toBe(false);

    const l = rig({ rate: '1/8', latch: true });
    l.arp.down(60, 100);
    l.arp.down(67, 100);
    l.arp.up(60);
    l.arp.up(67);
    l.advance(1);
    expect(l.played.length).toBeGreaterThanOrEqual(4);
    expect(l.arp.keys()).toEqual([60, 67]);
    // A new chord after letting go takes the old one's place.
    l.arp.down(62, 100);
    expect(l.arp.keys()).toEqual([62]);
    l.set({ latch: false });
    l.arp.up(62);
    l.arp.unlatch();
    expect(l.arp.keys()).toEqual([]);
  });

  it('locks to the style’s beat while it plays', () => {
    // Tick 0 was heard at 9.9 s: 1/8 steps fall at 9.9 + k × 0.25.
    const r = rig({ rate: '1/8' }, { origin: 9.9, tickSec: 60 / 120 / 480 });
    r.arp.down(60, 100);
    r.advance(0.6);
    expect(r.played.map((p) => +p.at.toFixed(3)).slice(0, 3)).toEqual([10.15, 10.4, 10.65]);
  });

  it('starts a step just missed at once instead of waiting a whole step', () => {
    const r = rig({ rate: '1/4' }, { origin: 9.98, tickSec: 60 / 120 / 480 });
    r.arp.down(60, 100);
    expect(r.played[0]!.at).toBe(10);
  });

  it('swings every second step', () => {
    const r = rig({ rate: '1/16', swing: 66 });
    r.arp.down(60, 100);
    r.advance(0.6);
    const starts = r.played.map((p) => +(p.at - 10).toFixed(3));
    expect(starts.slice(0, 4)).toEqual([0, 0.165, 0.25, 0.415]);
  });

  it('stops when the arpeggiator is turned off', () => {
    const r = rig({ rate: '1/16' });
    r.arp.down(60, 100);
    r.advance(0.2);
    r.set(null);
    r.advance(0.1);
    const n = r.played.length;
    r.advance(0.5);
    expect(r.played.length).toBe(n);
    expect(r.arp.running()).toBe(false);
  });
});
