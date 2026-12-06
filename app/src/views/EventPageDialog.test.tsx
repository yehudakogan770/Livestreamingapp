import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DemoClient, type EngineClient } from '../engine/client';
import type { EventPage } from '../broadcast/eventPage';

const api = vi.hoisted(() => ({
  loadMyPages: vi.fn<() => Promise<EventPage[]>>(),
  savePage: vi.fn<(p: EventPage) => Promise<string>>(),
  deletePage: vi.fn<(slug: string) => Promise<void>>(),
}));
vi.mock('../broadcast/eventPage', async (orig) => ({ ...(await orig<typeof import('../broadcast/eventPage')>()), ...api }));

const { EventPageDialog } = await import('./EventPageDialog');

type Destinations = Awaited<ReturnType<EngineClient['captureSettings']>>['destinations'];

async function setup(signedIn = true, youtube = '') {
  const demo = new DemoClient();
  const show = (await demo.getShow()).show;
  const named = { ...show, event: { ...show.event, name: 'Spring Gala' } };
  const destinations = (youtube ? [{ account: { provider: 'youtube', broadcastId: youtube, settings: {}, thumbnail: '' } }] : []) as unknown as Destinations;
  const client = Object.assign(Object.create(demo) as EngineClient, {
    captureSettings: async () => ({ ...(await demo.captureSettings()), destinations }),
  });
  await act(async () => {
    render(<EventPageDialog show={named} client={client} signedIn={signedIn} onClose={() => {}} />);
  });
}

describe('Event web page', () => {
  it('asks to sign in first (nothing is sent)', async () => {
    api.loadMyPages.mockClear();
    await setup(false);
    expect(screen.getByText(/Sign in to Lumora to make an event page/)).toBeInTheDocument();
    expect(api.loadMyPages).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('starts from the event and the YouTube broadcast, publishes, then shares the link', async () => {
    api.loadMyPages.mockResolvedValue([]);
    api.savePage.mockImplementation(async (p) => p.slug);
    await setup(true, 'dQw4w9WgXcQ');
    expect(screen.getByLabelText('Link name')).toHaveValue('spring-gala');
    expect(screen.getByDisplayValue('dQw4w9WgXcQ')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Publish' })));
    expect(api.savePage).toHaveBeenCalledWith(expect.objectContaining({ slug: 'spring-gala', title: 'Spring Gala', video: 'dQw4w9WgXcQ' }));
    expect(screen.getByRole('link', { name: 'https://lumoraproduction.com/spring-gala' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy code for your website' })).toBeInTheDocument();
    expect(screen.getByLabelText('Link name')).toBeDisabled();
  });

  it('won’t publish a bad link name or video, and shows the database’s message', async () => {
    api.loadMyPages.mockResolvedValue([]);
    api.savePage.mockRejectedValue(new Error('That link name is taken. Try another.'));
    await setup();
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'ab' } });
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'my-gala' } });
    fireEvent.change(screen.getByPlaceholderText('Link or video id'), { target: { value: 'https://vimeo.com/1' } });
    expect(screen.getByText('Paste a YouTube link or video id.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Link or video id'), { target: { value: '' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Publish' })));
    expect(screen.getByText('That link name is taken. Try another.')).toBeInTheDocument();
  });

  it('opens this event’s page when it has one', async () => {
    api.loadMyPages.mockResolvedValue([
      { slug: 'gala-30', title: 'Spring Gala', subtitle: 'Main hall', starts_at: null, video: '', message: '', look: {}, live: false },
    ]);
    await setup();
    expect(screen.getByLabelText('Link name')).toHaveValue('gala-30');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
  });

  it('says so when offline', async () => {
    api.loadMyPages.mockRejectedValue(new Error('Lumora can’t reach the internet right now. Try again when it’s connected.'));
    await setup();
    expect(screen.getByText(/can’t reach the internet/)).toBeInTheDocument();
  });
});
