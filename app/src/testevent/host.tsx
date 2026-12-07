// Settings → Run a test event…: opened from any menu. The window itself (and
// the test runner) is loaded the first time it opens.

import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { lazyPart } from '../components/lazyPart';
import { isInsideLumora, type EngineClient } from '../engine/client';
import type { Show } from '../engine/types/Show';
import { resumeMinutes, type TestOptions } from './plan';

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
/** A test Lumora started again in the middle of: it carries on with these. */
let carryOn: TestOptions | null = null;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// ---- one zip of the test files, for help ----
let tell: ((s: string) => void) | null = null;
/** Settings → Gather test files for help…: the newest reports, the screen recording and Lumora's log in one zip on the Desktop. */
export function gatherTestFiles(): void {
  tell?.('Putting the test files together…');
  void invoke<string>('test_event_gather_files').then(
    (path) => tell?.(`Saved on your Desktop: ${path.split(/[\\/]/).pop() ?? path}`),
    (e: unknown) => tell?.(String(e)),
  );
}

/** Lives inside the control window's providers; shows the window when asked. */
export function TestEventHost({ show, client }: { show: Show; client: EngineClient }) {
  const isOpen = useSyncExternalStore(subscribe, () => open);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    tell = setNotice;
    return () => {
      tell = null;
    };
  }, []);
  useEffect(() => {
    if (!isInsideLumora()) return;
    void invoke<boolean>('test_event_restored_at_start')
      .then((r) => r && setNotice('A test event was cut short last time. Your event has been put back exactly as it was.'))
      .catch(() => {});
    // A test Lumora closed or crashed in: its report is made now, from what it saved on the way.
    void invoke<{ json: string; log: string }[]>('test_event_cut_short')
      .then(async (left) => {
        const { cutShortMarkdown, earlierPart, parseJournal } = await import('./cutShort');
        const closed = await invoke<boolean>('test_event_closed_by_person').catch(() => false);
        const { sendTeamReport } = await import('./teamReports');
        const version = await getVersion().catch(() => '');
        for (const { json, log } of left) {
          const j = parseJournal(json);
          if (!j) continue;
          const markdown = cutShortMarkdown(j, log);
          const saved = await invoke<{ markdown: string }>('test_event_save_report', {
            name: `${j.name} (cut short)`,
            markdown,
            json: JSON.stringify({ ...j, log }, null, 1),
          }).catch(() => null);
          const sent = await sendTeamReport({ name: `${j.name} (cut short)`, version, kind: 'cut_short', markdown, json: JSON.stringify({ ...j, log }), log });
          if (saved || sent) setNotice(`The last test event stopped before it finished. A report on how far it got is in Documents › Lumora › Test reports.`);
          // Lumora stopped by itself (not closed by the person): the test carries on for the time it has left.
          if (!closed && j.options && j.resume) {
            const parts = [...j.resume.parts, earlierPart(j, log)];
            const minutes = resumeMinutes(j.resume.endsAt, j.writtenAt, parts.length, Date.now());
            if (minutes) carryOn = { ...j.options, minutes, resume: { ...j.resume, parts } };
          }
        }
        if (carryOn) {
          setNotice('Lumora started again in the middle of the test event. The test is carrying on by itself.');
          setOpen(true);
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
      {isOpen && (
        <TestEventDialog
          show={show}
          client={client}
          resume={carryOn}
          onClose={() => {
            carryOn = null;
            setOpen(false);
          }}
        />
      )}
      {notice && (
        <div className="app-notice" role="status">
          {notice}
        </div>
      )}
    </>
  );
}
