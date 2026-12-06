import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DemoClient, emptyShow } from '../engine/client';
import { demoApply } from '../engine/demo';
import { SoundEngine } from './soundEngine';

// A pretend Web Audio: every node accepts connections, every setting is kept.
function thing(): unknown {
  const t: Record<string | symbol, unknown> = {};
  return new Proxy(
    Object.assign(() => {}, t),
    {
      get: (o, k) => (k in o ? (o as unknown as Record<string | symbol, unknown>)[k] : ((o as unknown as Record<string | symbol, unknown>)[k] = thing())),
    },
  );
}
class FakeAudioContext {
  state = 'running';
  currentTime = 0;
  destination = thing();
  resume = () => Promise.resolve();
  close = () => Promise.resolve();
  constructor() {
    return new Proxy(this, { get: (o, k) => (k in o ? (o as unknown as Record<string | symbol, unknown>)[k] : () => thing()) });
  }
}

class Track extends EventTarget {
  stop = vi.fn();
  unplug() {
    this.dispatchEvent(new Event('ended'));
  }
}

let tracks: Track[];
let refuse = false;
beforeEach(() => {
  vi.useFakeTimers();
  tracks = [];
  refuse = false;
  vi.stubGlobal('AudioContext', FakeAudioContext);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(() => {
        if (refuse) return Promise.reject(new DOMException('gone', 'NotFoundError'));
        const t = new Track();
        tracks.push(t);
        return Promise.resolve({ getTracks: () => [t], getAudioTracks: () => [t] });
      }),
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

test('a microphone that drops out comes back by itself', async () => {
  const show = demoApply(emptyShow(), { type: 'addSource', source: { id: 'mic', name: 'Mic', kind: { type: 'microphone', deviceId: 'm', label: 'Mic' } } }, 0);
  const sound = new SoundEngine(new DemoClient());
  sound.setShow(show);
  await vi.advanceTimersByTimeAsync(100);
  expect(tracks).toHaveLength(1);
  // A USB hiccup: gone, and not back straight away.
  refuse = true;
  tracks[0]!.unplug();
  expect(sound.problems.has('mic')).toBe(true);
  await vi.advanceTimersByTimeAsync(7000);
  expect(sound.problems.has('mic')).toBe(true);
  // Plugged back in: heard again within a few seconds, with nobody touching anything.
  refuse = false;
  await vi.advanceTimersByTimeAsync(4000);
  expect(tracks).toHaveLength(2);
  expect(sound.problems.has('mic')).toBe(false);
  sound.dispose();
});

test('this computer’s sound comes from the app, never from a microphone', async () => {
  const show = demoApply(
    emptyShow(),
    {
      type: 'addSource',
      source: { id: 'pc', name: 'Computer sound', kind: { type: 'microphone', deviceId: 'lumora:computer', label: 'This computer’s sound' } },
    },
    0,
  );
  const sound = new SoundEngine(new DemoClient());
  sound.setShow(show);
  await vi.advanceTimersByTimeAsync(100);
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  expect(sound.problems.has('pc')).toBe(false);
  // Never retried as a microphone that dropped out.
  await vi.advanceTimersByTimeAsync(10_000);
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  sound.dispose();
});

test('a video’s sound player let go of (the file changed) never marks the new one “no sound”', async () => {
  const players: (EventTarget & { src: string; onerror: (() => void) | null })[] = [];
  vi.stubGlobal(
    'Audio',
    class extends EventTarget {
      src = '';
      onerror: (() => void) | null = null;
      crossOrigin = '';
      preload = '';
      constructor() {
        super();
        players.push(this);
      }
      pause() {}
      play() {
        return Promise.resolve();
      }
    },
  );
  const add = (path: string) =>
    demoApply(
      emptyShow(),
      { type: 'addSource', source: { id: 'v', name: 'Video', kind: { type: 'video', path, durationS: 10, playback: { playing: false, posS: 0, at: 0 } } } },
      0,
    );
  const sound = new SoundEngine(new DemoClient());
  sound.setShow(add('a.mp4'));
  await vi.advanceTimersByTimeAsync(100);
  const first = players[0]!;
  const late = first.onerror;
  sound.setShow(add('b.mp4'));
  await vi.advanceTimersByTimeAsync(100);
  expect(players.length).toBeGreaterThan(1);
  // The old player's error (its source cleared) arrives late.
  late?.();
  expect(sound.problems.has('v')).toBe(false);
  // The new one's own error still counts.
  players.at(-1)!.onerror?.();
  expect(sound.problems.has('v')).toBe(true);
  sound.dispose();
});

test('a microphone Windows does not allow is told apart from one that is missing', async () => {
  const show = demoApply(emptyShow(), { type: 'addSource', source: { id: 'mic', name: 'Mic', kind: { type: 'microphone', deviceId: 'm', label: 'Mic' } } }, 0);
  (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementationOnce(() =>
    Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
  );
  const sound = new SoundEngine(new DemoClient());
  sound.setShow(show);
  await vi.advanceTimersByTimeAsync(0);
  expect(sound.problems.has('mic')).toBe(true);
  expect(sound.blocked.has('mic')).toBe(true);
  // Allowed in Windows' settings: tried again by itself, and it opens.
  await vi.advanceTimersByTimeAsync(4000);
  expect(sound.problems.has('mic')).toBe(false);
  expect(sound.blocked.has('mic')).toBe(false);
  sound.dispose();
});

test('a file that can’t be played says why, with the player’s own detail', async () => {
  const { mediaErrorText } = await import('./soundEngine');
  expect(mediaErrorText({ code: 4, message: 'DEMUXER_ERROR_NO_SUPPORTED_STREAMS' })).toBe(
    'The file’s format can’t be played here (DEMUXER_ERROR_NO_SUPPORTED_STREAMS)',
  );
  expect(mediaErrorText({ code: 2 })).toBe('The file could not be read');
});
