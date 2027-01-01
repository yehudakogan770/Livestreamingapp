// The Worker that reads a clip's audio as notes (read.ts), so the page stays
// smooth. Message in: a NotesJob; out: { result } or { error }.

import { readNotes, type NotesJob } from './read';

self.onmessage = async (e: MessageEvent<NotesJob>) => {
  try {
    self.postMessage({ result: await readNotes(e.data) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
