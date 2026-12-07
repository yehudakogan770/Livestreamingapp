// Test event reports from the Lumora team's own account go to the team's
// database (supabase/update-12-test-reports.sql) as well as to Documents, so
// they can be read straight away. Nobody else's tests are ever sent: only a
// Lumora team account sends, and the database refuses anyone else.

import { isInsideLumora } from '../engine/client';

let team = false;
/** Whether the signed-in account is the Lumora team's (set by the control window). */
export function setTeamAccount(on: boolean): void {
  team = on;
}

export interface TeamReport {
  name: string;
  version: string;
  kind: 'finished' | 'cut_short';
  markdown: string;
  json: string;
  log: string;
}

/** Keeps the end of a long text (the end is where a crash shows). */
const tail = (s: string, max: number) => (s.length > max ? s.slice(s.length - max) : s);

/** Sends it when the Lumora team's account is signed in; true when sent. */
export async function sendTeamReport(r: TeamReport): Promise<boolean> {
  if (!team || !isInsideLumora()) return false;
  try {
    const { supabase } = await import('../auth/auth');
    const { error } = await supabase()
      .from('test_reports')
      .insert({
        name: r.name.slice(0, 200),
        version: r.version.slice(0, 40),
        kind: r.kind,
        markdown: r.markdown.slice(0, 600_000),
        // A report too big for the table keeps its Markdown and log only.
        json: r.json.length <= 4_000_000 ? r.json : '',
        log: tail(r.log, 300_000),
      });
    return !error;
  } catch {
    return false;
  }
}
