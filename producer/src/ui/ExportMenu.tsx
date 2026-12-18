// "Save as": the style for the keyboard, MIDI, the sound as a WAV or MP3 file
// (the mix, or each part on its own in a .zip), or a backup copy of the project.

import { useEffect, useRef, useState } from 'react';
import { KEYBOARDS, type Style } from '../model';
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
import { saveVersion } from '../store/history';
import { openDialog } from './dialogs';

/** One way to save the style out, for the menu and the command search. */
export interface ExportItem {
  id: string;
  /** In the menu. */
  label: string;
  /** In the command search ("Save as MIDI file"). */
  command: string;
  hint: string;
  /** Needs a section with notes. */
  needsNotes: boolean;
  run: () => void | Promise<void>;
}

export function exportItems(style: Style): ExportItem[] {
  // What the keyboard plays differently (glides, layered keys).
  const differs = keyboardFileNotes(style);
  // "On the keyboard: glides play as plain notes, …; layered drum keys play their main sound."
  const onKeyboard = `On the keyboard: ${differs.map((n) => n.charAt(0).toLowerCase() + n.slice(1).replace(/\.$/, '')).join('; ')}.`;
  return [
    {
      id: 'sty',
      label: 'Style for my keyboard (.sty)',
      command: 'Save as a style for my keyboard (.sty)',
      hint: `For the ${KEYBOARDS[style.keyboard]}: copy it to a USB stick and open it under Style on the keyboard.${differs.length > 0 ? ` ${onKeyboard}` : ''}`,
      needsNotes: true,
      run: () => {
        saveSty(style);
        if (differs.length) toast(`Saved. ${onKeyboard}`);
      },
    },
    {
      id: 'midi',
      label: 'MIDI file (.mid)',
      command: 'Save as a MIDI file (.mid)',
      hint: 'Every section one after another, for other music apps.',
      needsNotes: true,
      run: () => saveMidi(style, 'all'),
    },
    {
      id: 'wav',
      label: 'Sound file (.wav)',
      command: 'Save as a sound file (.wav)',
      hint: 'Every section, each Main twice, in high quality (48 kHz, 24-bit).',
      needsNotes: true,
      run: async () => {
        const blob = await renderWav(style, sectionsOf(style), 2);
        download(blob, fileName(style, '.wav'), 'audio/wav');
      },
    },
    ...([320, 192] as const).map(
      (kbps): ExportItem => ({
        id: `mp3-${kbps}`,
        label: `MP3 file, ${kbps} kbps (.mp3)`,
        command: `Save as an MP3 file, ${kbps} kbps`,
        hint: kbps === 320 ? 'Every section, each Main twice, at the best MP3 quality.' : 'Every section, each Main twice, in a smaller file, quick to send.',
        needsNotes: true,
        run: async () => {
          const blob = await renderMp3(style, sectionsOf(style), 2, kbps);
          download(blob, fileName(style, '.mp3'), 'audio/mpeg');
        },
      }),
    ),
    {
      id: 'stems',
      label: 'Each part as its own file (.zip)',
      command: 'Save each part as its own file (.zip)',
      hint: 'A WAV file for every part, plus the full mix, all lined up to drop into any music app.',
      needsNotes: true,
      run: async () => {
        const zip = await renderStems(style, sectionsOf(style), 2);
        download(zip, stemsFileName(style), 'application/zip');
      },
    },
    {
      id: 'project',
      label: 'Backup copy (.lumbeat)',
      command: 'Save a backup copy (.lumbeat)',
      hint: "Everything about this style (its song's recordings too), to keep or open on another device.",
      needsNotes: false,
      run: () => saveProject(style),
    },
  ];
}

/** Save the style out one way; afterwards this version is kept in History. */
export async function runExport(item: ExportItem): Promise<boolean> {
  try {
    await item.run();
    void saveVersion(true);
    return true;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') toast('Canceled.');
    else toast(e instanceof Error ? e.message : 'That could not be saved.');
    return false;
  }
}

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
  return (
    <div
      ref={ref}
      className="menu"
      role="menu"
      style={{ top: (r?.bottom ?? 46) + 4, right: Math.max(8, window.innerWidth - (r?.right ?? 0)), maxHeight: window.innerHeight - (r?.bottom ?? 46) - 12 }}
    >
      {exportItems(style).map((item) => (
        <button
          key={item.id}
          role="menuitem"
          disabled={(item.needsNotes && empty) || busy}
          onClick={async () => {
            setBusy(true);
            const ok = await runExport(item);
            setBusy(false);
            if (ok) onClose();
          }}
        >
          {item.label}
          <span>{item.hint}</span>
        </button>
      ))}
      <button
        role="menuitem"
        disabled={busy}
        onClick={() => {
          onClose();
          openDialog({ kind: 'sheet' });
        }}
      >
        Sheet music…
        <span>Any part as notation, with the chords: print it, save a PDF, or save MusicXML for notation apps.</span>
      </button>
    </div>
  );
}
