// Runs the automatic highlight picker while instant replay keeps the last
// minute: it listens to the Stream mix's loudness and the live chat, and keeps
// each moment in the highlights reel a few seconds after it happens (so the
// reaction is in it too).

import { useEffect, useRef, useState } from 'react';
import { useSound } from '../audio/SoundContext';
import { chat } from '../engine/chat';
import { AFTER_S, BEFORE_S, HighlightPicker, type Moment } from './autoHighlights';

const KEY = 'lumora.autoHighlights';
const EVERY_MS = 500;

/** Whether the operator switched automatic highlights on (remembered on this computer). */
export function useAutoHighlightsSetting(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  const set = (v: boolean) => {
    setOn(v);
    try {
      localStorage.setItem(KEY, v ? '1' : '0');
    } catch {
      // Not remembered; it still works for this session.
    }
  };
  return [on, set];
}

/** Watches the show while `on`; `keep` saves the last `seconds` as a highlight. */
export function useAutoHighlights(on: boolean, keep: (seconds: number, m: Moment) => void): void {
  const sound = useSound();
  const keepRef = useRef(keep);
  keepRef.current = keep;
  useEffect(() => {
    const meter = sound?.loudness;
    if (!on || !meter) return;
    const picker = new HighlightPicker();
    // Messages already counted (the chat keeps its last few hundred).
    let seen = new Set(chat.state.messages.map((m) => m.id));
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const tick = setInterval(() => {
      const now = Date.now();
      const all = chat.state.messages;
      const fresh = all.filter((m) => !seen.has(m.id));
      seen = new Set(all.map((m) => m.id));
      const support = fresh.find((m) => m.badge)?.badge;
      const moment = picker.push({ at: now, momentary: meter.momentary, chat: fresh.length, support });
      if (!moment) return;
      // Kept a few seconds later, so the reaction is in it too.
      const wait = Math.max(0, moment.at + AFTER_S * 1000 - now);
      const t = setTimeout(() => {
        timers.delete(t);
        // From the build-up to now (instant replay holds a minute).
        const after = Math.max(AFTER_S, (now - moment.at) / 1000);
        keepRef.current(Math.min(55, Math.round(BEFORE_S + after)), moment);
      }, wait);
      timers.add(t);
    }, EVERY_MS);
    return () => {
      clearInterval(tick);
      for (const t of timers) clearTimeout(t);
    };
  }, [on, sound]);
}
