// Settings → Run a test event…: opened from any menu. The window itself (and
// the test runner) is loaded the first time it opens.

import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { lazyPart } from '../components/lazyPart';
import { isInsideLumora, type EngineClient } from '../engine/client';
import type { Show } from '../engine/types/Show';

const TestEventDialog = lazyPart(() => import('./TestEvent').then((m) => m.TestEventDialog));

// ---- opening it from any menu (and from the system check's results) ----
let open = false;
const listeners = new Set<() => void>();
function setOpen(v: boolean) {
  open = v;
  for (const l of listeners) l();
}
/** Open the test event window (Settings → Run a test event…). */
export const openTestEvent = (): void => setOpen(true);
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Lives inside the control window's providers; shows the window when asked. */
export function TestEventHost({ show, client }: { show: Show; client: EngineClient }) {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!isInsideLumora()) return;
    void invoke<boolean>('test_event_restored_at_start')
      .then((r) => r && setNotice('A test event was cut short last time. Your event has been put back exactly as it was.'))
      .catch(() => {});
    // A test Lumora closed or crashed in: its report is made now, from what it saved on the way.
    void invoke<{ json: string; log: string }[]>('test_event_cut_short')
      .then(async (left) => {
        const { cutShortMarkdown, parseJournal } = await import('./cutShort');
        for (const { json, log } of left) {
          const j = parseJournal(json);
          if (!j) continue;
          const markdown = cutShortMarkdown(j, log);
          const saved = await invoke<{ markdown: string }>('test_event_save_report', {
            name: `${j.name} (cut short)`,
            markdown,
            json: JSON.stringify({ ...j, log }, null, 1),
          }).catch(() => null);
          if (saved) setNotice(`The last test event stopped before it finished. A report on how far it got is in Documents › Lumora › Test reports.`);
        }
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(t);
  }, [notice]);
  return (
    <>
      {isOpen && <TestEventDialog show={show} client={client} onClose={() => setOpen(false)} />}
      {notice && (
        <div className="app-notice" role="status">
          {notice}
        </div>
      )}
    </>
  );
}
