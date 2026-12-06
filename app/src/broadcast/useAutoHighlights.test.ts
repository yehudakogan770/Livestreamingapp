import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { chat } from '../engine/chat';

const meter = { momentary: -24 };
vi.mock('../audio/SoundContext', () => ({ useSound: () => ({ loudness: meter }) }));

const { useAutoHighlights } = await import('./useAutoHighlights');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  meter.momentary = -24;
});
afterEach(() => vi.useRealTimers());

it('keeps a cheer with its build-up and the reaction after it', () => {
  const keep = vi.fn();
  renderHook(() => useAutoHighlights(true, keep));
  vi.advanceTimersByTime(60_000);
  expect(keep).not.toHaveBeenCalled();
  meter.momentary = -12;
  vi.advanceTimersByTime(3000);
  meter.momentary = -24;
  // Not kept until a few seconds after the moment.
  expect(keep).not.toHaveBeenCalled();
  vi.advanceTimersByTime(5000);
  expect(keep).toHaveBeenCalledTimes(1);
  const [seconds, moment] = keep.mock.calls[0]!;
  expect(moment.kind).toBe('loud');
  expect(seconds).toBe(20);
});

it('keeps a Super Chat from the live chat', () => {
  const keep = vi.fn();
  renderHook(() => useAutoHighlights(true, keep));
  vi.advanceTimersByTime(1000);
  chat.state = { ...chat.state, messages: [{ id: 'x', platform: 'youtube', author: 'A', text: 'Great show', badge: 'Super Chat', at: Date.now() }] };
  vi.advanceTimersByTime(6000);
  expect(keep).toHaveBeenCalledTimes(1);
  expect(keep.mock.calls[0]![1]).toMatchObject({ kind: 'support', label: 'Super Chat' });
});

it('does nothing while switched off', () => {
  const keep = vi.fn();
  renderHook(() => useAutoHighlights(false, keep));
  chat.state = { ...chat.state, messages: [{ id: 'y', platform: 'twitch', author: 'B', text: 'raid', badge: 'Raid', at: Date.now() + 100 }] };
  vi.advanceTimersByTime(10_000);
  expect(keep).not.toHaveBeenCalled();
});
