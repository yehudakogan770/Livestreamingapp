// Lumora Producer: the library (every style on this device), making a style,
// and playing live.

import { RenderProgress } from './RenderProgress';
import { JamDone } from './Jam';
import { useEffect, useState } from 'react';
import './producer.css';
import { useApp, getState, setUi, setNotes, undo, redo } from '../store/state';
import { keepForGood } from '../store/library';
import { transport } from '../play/transport';
import { computerKey, setRouting } from '../play/input';
import { Library } from './Library';
import { Make } from './Make';
import { Live } from './Live';
import { Song } from './Song';
import { Creator } from './Creator';
import { TopBar } from './TopBar';
import { updateInstaller } from '../app/platform';
// The keyboard display's look for every screen (after every other style sheet).
import './psr.css';
import { startFxSync } from '../library/fxSync';

// The EDM FX library's sounds follow the open style's tempo.
startFxSync();

export function App() {
  const { style, ui } = useApp();
  const [update, setUpdate] = useState(document.documentElement.dataset.update === '1');
  /** Installing the desktop app's update: the percent done (-1 while not known), or it failed. */
  const [updating, setUpdating] = useState<number | 'failed' | null>(null);

  // The transport always plays the style as it is now.
  useEffect(() => {
    transport.setStyle(style);
  }, [style]);

  useEffect(() => {
    void keepForGood();
    setRouting({
      track: () => {
        const s = getState();
        return s.style?.tracks.find((t) => t.id === s.ui.track) ?? null;
      },
      arranger: () => getState().ui.view === 'live' || getState().ui.panel === 'chords' || getState().ui.arranger,
      split: () => getState().ui.split,
    });
    // A recorded note goes into the part being recorded.
    transport.onRecorded = (r) => {
      const grid = getState().ui.tidy ? getState().ui.grid : 0;
      const note = grid > 0 ? { ...r.note, start: Math.round(r.note.start / grid) * grid } : r.note;
      const len = (() => {
        const s = getState().style;
        const sec = s?.sections[r.section];
        if (!s || !sec) return 0;
        return sec.bars * ((s.beatsPerBar * 480 * 4) / s.beatUnit);
      })();
      if (len > 0) note.start %= len;
      setNotes(r.section, r.track, (ns) => [...ns, note], 'rec');
    };
    // Phones: sound plays even with the ring switch on silent (as music apps
    // do), and the audio starts on the first touch, as phones require.
    const firstTouch = () => {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      try {
        if (nav.audioSession) nav.audioSession.type = 'playback';
      } catch {
        // Older browsers: nothing to set.
      }
      void transport.start();
    };
    window.addEventListener('pointerdown', firstTouch, { once: true, capture: true });
    const onUpdate = () => setUpdate(true);
    window.addEventListener('producer-update', onUpdate);
    return () => window.removeEventListener('producer-update', onUpdate);
  }, []);

  // Keys: Space plays and stops, Ctrl+Z / Ctrl+Y undo and redo, letters play notes.
  useEffect(() => {
    const typingInField = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (typingInField(e)) return;
      const s = getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (!s.style) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (transport.isPlaying()) {
          transport.stop();
          if (s.ui.rec !== 'off') setUi({ rec: 'off' });
          transport.recTrack = null;
        } else void transport.play(s.ui.section);
        return;
      }
      if (computerKey(e, true)) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (typingInField(e)) return;
      if (computerKey(e, false)) e.preventDefault();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  return (
    <div className="pr">
      {update && (
        <div className="update" role="status">
          {updating === null
            ? updateInstaller()
              ? 'A new version of Lumora Producer is ready. It installs by itself when you take a break or close the app.'
              : 'A new version of Lumora Producer is ready.'
            : updating === 'failed'
              ? "Couldn't update. Check the internet connection and try again."
              : `Updating Lumora Producer…${updating >= 0 ? ` ${updating}%` : ''} It opens again by itself.`}
          {(updating === null || updating === 'failed') && (
            <>
              <button
                className="btn btn--small btn--primary"
                onClick={() => {
                  // The desktop app: download, install and open again.
                  const install = updateInstaller();
                  if (install) {
                    setUpdating(-1);
                    install((pct) => setUpdating(pct ?? -1)).catch(() => setUpdating('failed'));
                    return;
                  }
                  void navigator.serviceWorker?.getRegistration().then((r) => {
                    r?.waiting?.postMessage({ type: 'skip-waiting' });
                    setTimeout(() => location.reload(), 300);
                  });
                }}
              >
                {updating === 'failed' ? 'Try again' : 'Update now'}
              </button>
              <button className="btn btn--small btn--ghost" onClick={() => setUpdate(false)}>
                Later
              </button>
            </>
          )}
        </div>
      )}
      {style && ui.view !== 'library' && <TopBar />}
      <main className="pr__main">
        {!style || ui.view === 'library' ? (
          <Library />
        ) : ui.view === 'live' ? (
          <Live />
        ) : ui.view === 'song' ? (
          <Song />
        ) : ui.view === 'keyboard' ? (
          <Creator />
        ) : (
          <Make />
        )}
      </main>
      <RenderProgress />
      <JamDone />
      {ui.toast && (
        <div className="toast" role="status">
          {ui.toast}
        </div>
      )}
    </div>
  );
}
