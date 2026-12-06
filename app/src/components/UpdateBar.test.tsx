import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const install = vi.fn(() => Promise.resolve());
let sending = { recording: null as unknown, streaming: null as unknown };
vi.mock('@tauri-apps/plugin-updater', () => ({ check: () => Promise.resolve({ version: '9.9.9', downloadAndInstall: install }) }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: () => Promise.resolve() }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: () => Promise.resolve('1.0.0') }));
let previous: string | null = '0.1.252';
const calls: string[] = [];
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string) => {
    calls.push(cmd);
    if (cmd === 'capture_status') return Promise.resolve(sending);
    if (cmd === 'update_previous_find') return Promise.resolve(previous);
    if (cmd === 'update_previous_install') return new Promise(() => {});
    return Promise.reject(new Error(cmd));
  },
}));

const { UpdateBar, checkForUpdates, goBackAVersion } = await import('./UpdateBar');

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  install.mockClear();
  calls.length = 0;
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

async function offered() {
  render(<UpdateBar />);
  await act(async () => checkForUpdates());
  return screen.findByRole('button', { name: 'Update now' });
}

test('an update never starts while the stream runs (it would close Lumora on air)', async () => {
  sending = { recording: null, streaming: { session: 1 } };
  fireEvent.click(await offered());
  expect(await screen.findByText(/Stop the stream and the recording first/)).toBeInTheDocument();
  expect(install).not.toHaveBeenCalled();
});

test('with nothing going out, Update now installs', async () => {
  sending = { recording: null, streaming: null };
  fireEvent.click(await offered());
  await vi.waitFor(() => expect(install).toHaveBeenCalled());
});

test('a broken update can be undone: Lumora offers the version before and installs it', async () => {
  sending = { recording: null, streaming: null };
  previous = '0.1.252';
  render(<UpdateBar />);
  await act(async () => goBackAVersion());
  fireEvent.click(await screen.findByRole('button', { name: 'Go back to 0.1.252' }));
  expect(await screen.findByText(/Going back to 0.1.252/)).toBeInTheDocument();
  expect(calls).toContain('update_previous_install');
});

test('going back never happens on air, and says so when there is nothing earlier', async () => {
  sending = { recording: { session: 2 }, streaming: null };
  render(<UpdateBar />);
  await act(async () => goBackAVersion());
  fireEvent.click(await screen.findByRole('button', { name: 'Go back to 0.1.252' }));
  expect(await screen.findByText(/Stop the stream and the recording first/)).toBeInTheDocument();
  expect(calls).not.toContain('update_previous_install');
  previous = null;
  await act(async () => goBackAVersion());
  expect(await screen.findByText('There is no earlier version to go back to.')).toBeInTheDocument();
});

test('Lumora Studio has no going back from this bar (its app has no such command)', async () => {
  render(<UpdateBar product="Lumora Studio" />);
  await act(async () => goBackAVersion());
  expect(calls).not.toContain('update_previous_find');
});
