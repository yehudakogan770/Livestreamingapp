import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DemoClient, type EngineClient } from '../engine/client';
import { OutputsDialog } from './OutputsDialog';

async function setup(open: ('live' | 'back' | 'monitor')[]) {
  const demo = new DemoClient();
  const show = (await demo.getShow()).show;
  const toggleOutputFull = vi.fn(async () => true);
  const client = Object.assign(Object.create(demo) as EngineClient, { live: true, toggleOutputFull });
  render(<OutputsDialog show={show} client={client} open={open} act={() => {}} onClose={() => {}} onError={() => {}} />);
  return toggleOutputFull;
}

describe('Outputs', () => {
  it('offers Full screen only for an open screen shown in a window', async () => {
    const toggle = await setup(['live']);
    const buttons = screen.getAllByRole('button', { name: 'Full screen' });
    expect(buttons).toHaveLength(1);
    await act(async () => fireEvent.click(buttons[0]!));
    expect(toggle).toHaveBeenCalledWith('live');
    // It now fills the display; the same button takes it back to a window.
    expect(screen.getByRole('button', { name: 'Window' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('has no Full screen button when nothing is open', async () => {
    await setup([]);
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
  });
});
