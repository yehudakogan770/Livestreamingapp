import { describe, expect, it, vi } from 'vitest';
import { act as flush, fireEvent, render, screen } from '@testing-library/react';
import { DemoClient, type RemoteStatus } from '../engine/client';
import type { Source } from '../engine/types/Source';
import { unread } from '../engine/backstage';
import { GuestCard } from './GuestCard';

// The picture itself is tested elsewhere.
vi.mock('../components/SourceView', () => ({ SourceView: () => null }));

const guest = { id: 'g', name: 'Dana', kind: { type: 'guest', room: 'lumoraabc123xyz', reload: 0 } } as unknown as Source;

const base: RemoteStatus = {
  enabled: false,
  running: false,
  pin: '4821',
  port: null,
  addresses: [],
  phones: 0,
  error: null,
  internet: { on: false, phase: 'off', voteUrl: null, voteQr: null, url: null, error: null },
  backstage: [],
};
const online: RemoteStatus = {
  ...base,
  internet: { on: true, phase: 'on', voteUrl: 'https://x.trycloudflare.com/vote', voteQr: '<svg/>', url: 'https://x.trycloudflare.com', error: null },
  backstage: [{ room: 'lumoraabc123xyz', lines: [{ crew: false, text: 'Ready when you are', at: 1 }] }],
};

function withRemote(status: RemoteStatus) {
  const client = new DemoClient();
  vi.spyOn(client, 'watchRemote').mockImplementation((on) => {
    on(status);
    return () => {};
  });
  return client;
}

describe('Guest window', () => {
  it('without the internet link: the plain guest link, and a way to turn on the backstage page', async () => {
    const client = withRemote(base);
    const turnOn = vi.spyOn(client, 'setAudienceInternet').mockResolvedValue({ ...online, backstage: [] });
    render(<GuestCard source={guest} act={() => {}} client={client} onClose={() => {}} />);
    expect((screen.getByLabelText('Guest link') as HTMLInputElement).value).toContain('https://vdo.ninja/?push=lumoraabc123xyz');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on the backstage page' }));
    expect(turnOn).toHaveBeenCalledWith(true);
    await flush(async () => {});
    // Now the link is the backstage page, and the chat is open.
    expect(screen.getByLabelText('Guest link')).toHaveValue('https://x.trycloudflare.com/backstage?room=lumoraabc123xyz&label=Dana');
    expect(screen.getByLabelText('Message to Dana')).toBeInTheDocument();
  });

  it('shows the chat, sends a line, and counts the guest’s lines as read', async () => {
    const client = withRemote(online);
    const send = vi.spyOn(client, 'backstageSend').mockResolvedValue({
      ...online,
      backstage: [{ room: 'lumoraabc123xyz', lines: [...online.backstage![0]!.lines, { crew: true, text: 'You are on next', at: 2 }] }],
    });
    expect(unread(online, 'lumoraabc123xyz')).toBe(1);
    render(<GuestCard source={guest} act={() => {}} client={client} onClose={() => {}} />);
    expect(screen.getByText('Ready when you are')).toBeInTheDocument();
    expect(unread(online, 'lumoraabc123xyz')).toBe(0);
    const box = screen.getByLabelText('Message to Dana');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    fireEvent.change(box, { target: { value: 'You are on next' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(send).toHaveBeenCalledWith('lumoraabc123xyz', 'You are on next');
    await flush(async () => {});
    expect(screen.getByText('You are on next')).toBeInTheDocument();
    expect(box).toHaveValue('');
  });

  it('in the browser demo (no remote): no chat', () => {
    const client = withRemote({ ...base, backstage: undefined });
    render(<GuestCard source={guest} act={() => {}} client={client} onClose={() => {}} />);
    expect(screen.queryByLabelText('Backstage chat')).toBeNull();
  });
});
