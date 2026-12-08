// "Save as": the style for the keyboard, MIDI, the sound as a WAV file, or a
// backup copy of the project.

import { useEffect, useRef, useState } from 'react';
import { KEYBOARDS } from '../model';
import { getState, toast } from '../store/state';
import { download, fileName, renderWav, saveMidi, saveProject, saveSty, sectionsOf } from '../app/files';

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
      <button role="menuitem" disabled={empty || busy} onClick={run(() => saveSty(style))}>
        Style for my keyboard (.sty)
        <span>For the {KEYBOARDS[style.keyboard]}: copy it to a USB stick and open it under Style on the keyboard.</span>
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
      <button role="menuitem" disabled={busy} onClick={run(() => saveProject(style))}>
        Backup copy (.lumbeat)
        <span>Everything about this style, to keep or open on another device.</span>
      </button>
    </div>
  );
}
