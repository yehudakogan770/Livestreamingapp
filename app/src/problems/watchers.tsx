// Watch the parts of the app that can go wrong on their own (sound devices,
// output windows, displays, the engine) and report to the problem center.

import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isInsideLumora, type EngineClient } from '../engine/client';
import type { ScreenId } from '../engine/types/ScreenId';
import type { Show } from '../engine/types/Show';
import { useSound } from '../audio/SoundContext';
import { SCREENS } from '../components/ScreenSelector';
import { useProblemStore } from './problems';
import { isComputerSound } from '../engine/computerSound';
import { useBroadcast } from '../broadcast/BroadcastContext';
import { busyAdvice, LEAN_KEY, LoadGuard, setLean } from '../engine/loadGuard';

/** Output windows Lumora itself was asked to close (so their closing is not a problem). */
export const expectedCloses = new Set<ScreenId>();

const screenName = (id: ScreenId) => SCREENS.find((s) => s.id === id)?.name ?? id;

/** Sound: inputs that give no sound, and sound held back until the first click. */
export function SoundWatcher({ show, client }: { show: Show; client?: EngineClient }) {
  const store = useProblemStore();
  const sound = useSound();
  const me = useRef(Symbol('sound')).current;
  const latest = useRef(show);
  latest.current = show;
  useEffect(() => {
    if (!store || !sound) return;
    const check = () => {
      const s = latest.current;
      const bad = new Set(sound.problems);
      for (const src of s.sources) {
        const key = `sound:${src.id}`;
        if (bad.has(src.id) && sound.blocked.has(src.id)) {
          store.report(me, {
            key,
            level: 'error',
            title: `${src.name}: Windows is not letting Lumora use the microphone`,
            detail: 'Windows never asks programs like Lumora: one switch in its settings lets them use the microphone.',
            fix: 'In Windows: Settings → Privacy & security → Microphone, turn on “Microphone access” and “Let desktop apps access your microphone”. Lumora tries again by itself.',
            ...(client ? { action: { label: 'Open the Windows setting', run: () => void client.openPrivacySettings('microphone').catch(() => {}) } } : {}),
            sourceId: src.id,
          });
        } else if (bad.has(src.id)) {
          store.report(me, {
            key,
            level: 'error',
            title: `${src.name}: no sound`,
            detail:
              src.kind.type === 'microphone'
                ? 'The microphone could not be opened, or it was unplugged.'
                : `The sound in this file could not be played.${sound.reasons?.get(src.id) ? ` ${sound.reasons.get(src.id)}.` : ''}`,
            fix:
              src.kind.type === 'microphone'
                ? 'Check its cable and that Lumora is allowed to use it, then choose it again with + Add input.'
                : 'Check the file still exists and plays in another program.',
            sourceId: src.id,
          });
        } else store.clear(me, key);
      }
      if (sound.waitingForClick && s.sources.some((x) => x.kind.type === 'video' || x.kind.type === 'microphone')) {
        store.report(me, {
          key: 'sound:waiting',
          level: 'warning',
          title: 'Sound is waiting to start',
          detail: 'The computer only allows sound after the first click or key press in Lumora.',
          fix: 'Click anywhere in Lumora.',
        });
      } else store.clear(me, 'sound:waiting');
    };
    check();
    const id = setInterval(check, 1000);
    return () => {
      clearInterval(id);
      store.clearAll(me, 'sound:');
    };
  }, [store, sound, me]);
  return null;
}

/** Output windows that closed by themselves, and chosen displays that are not connected. */
export function OutputWatcher({ show, client, open, onOpenOutputs }: { show: Show; client: EngineClient; open: ScreenId[]; onOpenOutputs: () => void }) {
  const store = useProblemStore();
  const me = useRef(Symbol('outputs')).current;
  const before = useRef<ScreenId[]>([]);

  // An output closed with its own X was closed on purpose: not a problem.
  useEffect(() => {
    if (!isInsideLumora()) return;
    const stop = listen<ScreenId>('output-closed-by-hand', (e) => expectedCloses.add(e.payload));
    return () => void stop.then((f) => f());
  }, []);

  useEffect(() => {
    if (!store) return;
    for (const s of before.current) {
      if (!open.includes(s)) {
        if (expectedCloses.delete(s)) continue;
        store.report(me, {
          key: `output-closed:${s}`,
          level: 'error',
          title: `The ${screenName(s)} output window closed`,
          detail: 'Nothing is being shown on that screen now.',
          action: { label: 'Open it again', run: () => void client.openOutput(s).catch(() => {}) },
        });
      }
    }
    for (const s of open) store.clear(me, `output-closed:${s}`);
    before.current = open;
  }, [open, store, me, client]);

  const displays = show.settings.displays;
  useEffect(() => {
    if (!store) return;
    let alive = true;
    const check = () =>
      void client.listDisplays().then(
        (list) => {
          if (!alive) return;
          for (const s of SCREENS) {
            const want = displays[s.id];
            const key = `display:${s.id}`;
            if (want && !list.some((d) => d.id === want)) {
              store.report(me, {
                key,
                level: 'error',
                title: `The display for the ${s.name} is not connected`,
                detail: `“${want}” can't be found.`,
                fix: 'Check its cable and that it is switched on, or choose another display.',
                action: { label: 'Open Outputs', run: onOpenOutputs },
              });
            } else store.clear(me, key);
          }
        },
        () => {},
      );
    check();
    const id = setInterval(check, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [store, me, client, displays, onOpenOutputs]);

  useEffect(() => () => store?.clearAll(me, ''), [store, me]);
  return null;
}

/** "This computer's sound" inputs Windows could not take, or whose program isn't running. */
export function ComputerSoundWatcher({ show, client }: { show: Show; client: EngineClient }) {
  const store = useProblemStore();
  const me = useRef(Symbol('computer-sound')).current;
  const latest = useRef(show);
  latest.current = show;
  const any = show.sources.some((s) => s.kind.type === 'microphone' && isComputerSound(s.kind.deviceId));
  useEffect(() => {
    if (!store || !any) return;
    let alive = true;
    const check = async () => {
      const list = await client.computerSoundStatus();
      if (!alive) return;
      const s = latest.current;
      for (const src of s.sources) {
        if (src.kind.type !== 'microphone' || !isComputerSound(src.kind.deviceId)) continue;
        const key = `computer-sound:${src.id}`;
        const st = list.find((x) => x.id === src.id);
        if (st?.state === 'failed')
          store.report(me, {
            key,
            level: 'error',
            title: `${src.name}: no sound`,
            detail: st.detail ?? 'Windows stopped giving this computer’s sound.',
            fix: 'Lumora tries again every few seconds. Check the computer’s speakers or headphones are chosen in Windows’ sound settings.',
            sourceId: src.id,
          });
        else if (st?.state === 'waiting' && st.detail)
          store.report(me, {
            key,
            level: 'warning',
            title: `${src.name}: waiting for the program`,
            detail: st.detail,
            fix: 'Start the program.',
            sourceId: src.id,
          });
        else store.clear(me, key);
      }
    };
    void check();
    const id = setInterval(() => void check(), 3000);
    return () => {
      alive = false;
      clearInterval(id);
      store.clearAll(me, 'computer-sound:');
    };
  }, [store, client, me, any]);
  return null;
}

/** A finished recording that could not be copied into the copy folder. */
export function RecordingCopyWatcher() {
  const store = useProblemStore();
  const b = useBroadcast();
  const me = useRef(Symbol('recording-copy')).current;
  const copy = b?.status.copy ?? null;
  useEffect(() => {
    if (!store) return;
    if (copy?.state === 'failed')
      store.report(me, {
        key: 'recording-copy',
        level: 'warning',
        title: 'The recording was not copied',
        detail: `The copy folder: ${copy.detail ?? 'it could not be written'}.`,
        fix: 'The recording itself is safe in the recordings folder. Check the copy folder (Recording and streaming), or copy the file by hand.',
      });
    else store.clear(me, 'recording-copy');
  }, [store, me, copy?.state, copy?.detail]);
  useEffect(() => () => store?.clearAll(me, 'recording-copy'), [store, me]);
  return null;
}

/**
 * The computer can't keep up: watch the frame rate of this window and of the
 * stream picture, lighten what the audience doesn't notice, and say so.
 */
export function LoadWatcher({ show }: { show: Show }) {
  const store = useProblemStore();
  const b = useBroadcast();
  const me = useRef(Symbol('load')).current;
  const latest = useRef({ show, b });
  latest.current = { show, b };
  useEffect(() => {
    // A busy mode left over from before (Lumora closed while busy) is forgotten.
    setLean(false);
    try {
      localStorage.removeItem(LEAN_KEY);
    } catch {
      // Storage blocked: nothing was kept.
    }
    const guard = new LoadGuard();
    let frames = 0;
    // The best this window has drawn lately: screens run at 30, 60, 144…
    const recent: number[] = [];
    let raf = requestAnimationFrame(function count() {
      frames++;
      raf = requestAnimationFrame(count);
    });
    const report = () => {
      if (!store) return;
      if (!guard.lean) return store.clear(me, 'load:busy');
      store.report(me, { key: 'load:busy', level: 'warning', title: 'The computer is very busy', ...busyAdvice(latest.current.show) });
    };
    const id = setInterval(() => {
      const fps = frames;
      frames = 0;
      const ratios: number[] = [];
      // Hidden or minimized, or held still by a dialog: not a measure of how busy it is.
      if (!document.hidden && fps > 0) {
        recent.push(fps);
        if (recent.length > 60) recent.shift();
        const best = Math.max(...recent);
        if (recent.length >= 5 && best >= 20) ratios.push(fps / best);
      }
      const st = latest.current.b?.frameStats();
      if (st && st.target > 0) ratios.push(st.fps / st.target);
      if (!ratios.length) return;
      if (guard.sample(Math.min(...ratios), performance.now())) {
        setLean(guard.lean);
        report();
      }
    }, 1000);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
      setLean(false);
      store?.clearAll(me, 'load:');
    };
  }, [store, me]);
  return null;
}
