import { afterEach, expect, test } from 'vitest';
import { jewishToolsOn, setAdminSeesAll } from './jewishTools';

afterEach(() => setAdminSeesAll(false));

test('hidden until switched on, unless the event already uses one', () => {
  expect(jewishToolsOn({ sources: [] }, false)).toBe(false);
  expect(jewishToolsOn({ sources: [] }, true)).toBe(true);
  expect(jewishToolsOn({ sources: [{ kind: { type: 'pesukim' } }] } as never, false)).toBe(true);
});

test('the Lumora team’s (admin) account always sees them, switch or not', () => {
  setAdminSeesAll(true);
  expect(jewishToolsOn({ sources: [] }, false)).toBe(true);
  expect(jewishToolsOn(null, false)).toBe(true);
});
