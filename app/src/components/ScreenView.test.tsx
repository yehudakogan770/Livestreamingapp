import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DemoClient } from '../engine/client';
import type { Show } from '../engine/types/Show';
import { HOLD_MAX_MS, ProgramView } from './ScreenView';

// Videos in the test page never load by themselves: each one's state is set here.
let ready = 0;
beforeEach(() => {
  ready = 0;
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => ready);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function twoVideos(): Promise<{ client: DemoClient; show: Show }> {
  const client = new DemoClient();
  for (const id of ['a', 'b'])
    await client.dispatch({
      type: 'addSource',
      source: { id, name: id, kind: { type: 'video', path: `${id}.mp4`, durationS: 10, playback: { playing: false, posS: 0, at: 0 } } },
    });
  await client.dispatch({ type: 'cutTo', screen: 'live', sourceId: 'a' });
  return { client, show: (await client.getShow()).show };
}

const shown = (el: HTMLElement) => [...el.querySelectorAll('[data-layer]')].map((l) => `${l.getAttribute('data-layer')}${l.hasAttribute('data-held') ? '(held)' : ''}`);

test('a cut to a video still opening keeps the last picture up until its first frame, never a flash of black', async () => {
  const { client, show } = await twoVideos();
  const { container, rerender } = render(<ProgramView show={show} screen="live" client={client} />);
  expect(shown(container)).toEqual(['a']);
  const before = container.querySelector('[data-layer="a"] video');
  await client.dispatch({ type: 'cutTo', screen: 'live', sourceId: 'b' });
  rerender(<ProgramView show={(await client.getShow()).show} screen="live" client={client} />);
  // The last picture stays (the same video, so it still has its frame), under the new one.
  expect(shown(container)).toEqual(['a(held)', 'b']);
  expect(container.querySelector('[data-layer="a"] video')).toBe(before);
  // The new one has its first frame: the held one goes.
  ready = 2;
  await act(async () => await new Promise((r) => setTimeout(r, 50)));
  expect(shown(container)).toEqual(['b']);
});

test('the last picture is held no longer than a moment when the new one never loads', async () => {
  const { client, show } = await twoVideos();
  const { container, rerender } = render(<ProgramView show={show} screen="live" client={client} />);
  await client.dispatch({ type: 'cutTo', screen: 'live', sourceId: 'b' });
  rerender(<ProgramView show={(await client.getShow()).show} screen="live" client={client} />);
  expect(shown(container)).toEqual(['a(held)', 'b']);
  await act(async () => await new Promise((r) => setTimeout(r, HOLD_MAX_MS + 150)));
  expect(shown(container)).toEqual(['b']);
});
