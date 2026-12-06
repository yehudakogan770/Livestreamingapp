import { expect, test, vi } from 'vitest';
import { outputsOpenNow } from './runner';

test('only the windows open before the test count as already open', async () => {
  let tell: ((open: string[]) => void) | null = null;
  const stop = vi.fn();
  const client = {
    watchOutputs: (cb: (open: string[]) => void) => {
      tell = cb;
      return stop;
    },
  };
  const asked = outputsOpenNow(client as never);
  tell!(['back']);
  const already = await asked;
  // The test then opens its own windows: they are not "already open".
  tell!(['back', 'live', 'monitor']);
  expect([...already]).toEqual(['back']);
  expect(stop).toHaveBeenCalled();
});

test('no answer in time: nothing counts as already open', async () => {
  vi.useFakeTimers();
  const asked = outputsOpenNow({ watchOutputs: () => () => {} } as never, 500);
  await vi.advanceTimersByTimeAsync(600);
  expect((await asked).size).toBe(0);
  vi.useRealTimers();
});
