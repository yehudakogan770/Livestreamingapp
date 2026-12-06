import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EngineClient, EventFiles } from '../engine/client';

const closeApp = vi.fn();
let ask: () => void = () => {};
vi.mock('../engine/client', () => ({
  closeApp: () => closeApp(),
  watchCloseRequests: (onAsk: () => void) => {
    ask = onAsk;
    return () => {};
  },
}));

const { CloseConfirm } = await import('./CloseConfirm');

function client(current: string | null, saved: string | null) {
  return {
    watchEventFiles: (on: (f: EventFiles) => void) => {
      on({ current, recent: [] });
      return () => {};
    },
    saveEventAs: vi.fn(async () => saved),
  } as unknown as EngineClient & { saveEventAs: ReturnType<typeof vi.fn> };
}

describe('closing Lumora', () => {
  it('offers Save / Don’t save for an event that is not in a file, and saves before closing', async () => {
    closeApp.mockClear();
    const c = client(null, 'C:/Events/Gala.lumora');
    render(<CloseConfirm client={c} hasContent />);
    act(() => ask());
    expect(screen.getByText(/not saved to a file yet/)).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save and close…' })));
    expect(c.saveEventAs).toHaveBeenCalled();
    expect(closeApp).toHaveBeenCalledTimes(1);
  });

  it('stays open when the save is cancelled; Don’t save closes', async () => {
    closeApp.mockClear();
    render(<CloseConfirm client={client(null, null)} hasContent />);
    act(() => ask());
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save and close…' })));
    expect(closeApp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect(closeApp).toHaveBeenCalledTimes(1);
  });

  it('just asks to close when the event is kept in a file (or is empty)', () => {
    render(<CloseConfirm client={client('C:/Events/Gala.lumora', null)} hasContent />);
    act(() => ask());
    expect(screen.getByRole('button', { name: 'Close Lumora' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Don’t save' })).toBeNull();
  });
});
