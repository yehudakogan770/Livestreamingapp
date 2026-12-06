import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DemoClient } from '../engine/client';
import type { NewSource } from '../engine/types/NewSource';
import { AddInput } from './AddInput';

function soundDevices() {
  const device = { deviceId: 'line-1', kind: 'audioinput', label: 'USB line in', groupId: '' } as MediaDeviceInfo;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({ getTracks: () => [] })),
      enumerateDevices: vi.fn(async () => [device]),
    },
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

async function addSound(desk: boolean): Promise<NewSource> {
  soundDevices();
  const onAdd = vi.fn();
  render(<AddInput client={new DemoClient()} onAdd={onAdd} onClose={() => {}} initialKind="microphone" />);
  await act(async () => {});
  fireEvent.click(await screen.findByRole('button', { name: 'USB line in' }));
  if (desk) fireEvent.click(screen.getByRole('checkbox', { name: /sound desk/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Add/ }));
  return onAdd.mock.calls[0]![0] as NewSource;
}

describe('adding a sound input', () => {
  it('a feed from the sound desk goes to the stream and recording, never the hall speakers', async () => {
    const s = await addSound(true);
    expect(s.name).toBe('Sound desk');
    expect(s.audio).toMatchObject({ toMaster: true, toA: false, toB: true, follow: false });
  });

  it('a microphone keeps the usual sends', async () => {
    const s = await addSound(false);
    expect(s.name).toBe('USB line in');
    expect(s.audio).toBeUndefined();
  });
});
