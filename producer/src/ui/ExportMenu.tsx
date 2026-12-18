// "Save as": the style for the keyboard, MIDI, the sound as a WAV or MP3 file
// (the mix, or each part on its own in a .zip), or a backup copy of the project.

import { useEffect, useRef, useState } from 'react';
import { KEYBOARDS } from '../model';
import { getState, toast } from '../store/state';
import {
  download,
  fileName,
  keyboardFileNotes,
  renderMp3,
  renderStems,
  renderWav,
  saveMidi,
  saveProject,
  saveSty,
  sectionsOf,
  stemsFileName,
} from '../app/files';

export function ExportMenu({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [anchor, onClose]);
  const style = getState().style;
  if (!style) return null;
  const r = anchor?.getBoundingClientRect();
  const empty = sectionsOf(style).length === 0;
  // What the keyboard plays differently (glides, layered keys).
  const differs = keyboardFileNotes(style);
  // "On the keyboard: glides play as plain notes, …; layered drum keys play their main sound."
  const onKeyboard = `On the keyboard: ${differs.map((n) => n.charAt(0).toLowerCase() + n.slice(1).replace(/\.$/, '')).join('; ')}.`;
  const run = (fn: () => void | Promise<void>) => async () => {
    try {
      setBusy(true);
      await fn();
      onClose();
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') toast('Canceled.');
      else toast(e instanceof Error ? e.message : 'That could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div ref={ref} className="menu" role="menu" style={{ top: (r?.bottom ?? 46) + 4, right: Math.max(8, window.innerWidth - (r?.right ?? 0)) }}>
      <button
        role="menuitem"
        disabled={empty || busy}
        onClick={run(() => {
          saveSty(style);
          if (differs.length) toast(`Saved. ${onKeyboard}`);
        })}
      >
        Style for my keyboard (.sty)
        <span>
          For the {KEYBOARDS[style.keyboard]}: copy it to a USB stick and open it under Style on the keyboard.
          {differs.length > 0 && ` ${onKeyboard}`}
        </span>
      </button>
      <button role="menuitem" disabled={empty || busy} onClick={run(() => saveMidi(style, 'all'))}>
        MIDI file (.mid)
        <span>Every section one after another, for other music apps.</span>
      </button>
      <button
        role="menuitem"
        disabled={empty || busy}
        onClick={run(async () => {
          const blob = await renderWav(style, sectionsOf(style), 2);
          download(blob, fileName(style, '.wav'), 'audio/wav');
        })}
      >
        Sound file (.wav)
        <span>Every section, each Main twice, in high quality (48 kHz, 24-bit).</span>
      </button>
      {([320, 192] as const).map((kbps) => (
        <button
          key={kbps}
          role="menuitem"
          disabled={empty || busy}
          onClick={run(async () => {
            const blob = await renderMp3(style, sectionsOf(style), 2, kbps);
            download(blob, fileName(style, '.mp3'), 'audio/mpeg');
          })}
        >
          MP3 file, {kbps} kbps (.mp3)
          <span>
            {kbps === 320 ? 'Every section, each Main twice, at the best MP3 quality.' : 'Every section, each Main twice, in a smaller file, quick to send.'}
          </span>
        </button>
      ))}
      <button
        role="menuitem"
        disabled={empty || busy}
        onClick={run(async () => {
          const zip = await renderStems(style, sectionsOf(style), 2);
          download(zip, stemsFileName(style), 'application/zip');
        })}
      >
        Each part as its own file (.zip)
        <span>A WAV file for every part, plus the full mix, all lined up to drop into any music app.</span>
      </button>
      <button role="menuitem" disabled={busy} onClick={run(() => saveProject(style))}>
        Backup copy (.lumbeat)
        <span>Everything about this style (its song's recordings too), to keep or open on another device.</span>
      </button>
    </div>
  );
}
