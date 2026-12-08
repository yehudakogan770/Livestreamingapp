import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CloudState } from '../store/cloud';

const cloud = vi.hoisted(() => ({
  state: { status: 'off' } as CloudState,
  signIn: vi.fn(async (_e: string, _p: string) => {}),
  signUp: vi.fn(async (_e: string, _p: string, _n: string) => false),
  verifyCode: vi.fn(async (_c: string) => {}),
  signOut: vi.fn(async () => {}),
  syncNow: vi.fn(async () => {}),
}));

vi.mock('../store/cloud', () => ({
  useCloud: () => cloud.state,
  db: () => ({}),
  twoStepDone: async () => {},
  signIn: cloud.signIn,
  signUp: cloud.signUp,
  verifyCode: cloud.verifyCode,
  signOut: cloud.signOut,
  syncNow: cloud.syncNow,
}));

import { AccountButton, AccountSheet, cloudLabel, whenSynced } from './Account';

describe('the account button and sheet', () => {
  beforeEach(() => {
    cloud.state = { status: 'off' };
    vi.clearAllMocks();
  });

  it('says how syncing stands', () => {
    expect(cloudLabel({ status: 'off' })).toBe('Sign in to sync');
    expect(cloudLabel({ status: 'synced' })).toBe('Synced');
    expect(cloudLabel({ status: 'syncing' })).toBe('Syncing…');
    expect(cloudLabel({ status: 'offline' })).toBe('Offline — saved on this device');
    expect(cloudLabel({ status: 'signing-in', need: 'code' })).toBe('Enter your code');
  });

  it('says when it last synced', () => {
    const now = new Date(2026, 11, 8, 15, 0).getTime();
    expect(whenSynced(undefined, now)).toBe('Not yet');
    expect(whenSynced(now - 10_000, now)).toBe('Just now');
    expect(whenSynced(now - 5 * 60_000, now)).toBe('5 minutes ago');
    expect(whenSynced(now - 3 * 3_600_000, now)).toBe('Today at 12:00 PM');
    expect(whenSynced(new Date(2026, 10, 2, 9, 5).getTime(), now)).toBe('Nov 2 at 9:05 AM');
  });

  it('opens the sheet and signs in', async () => {
    render(<AccountButton />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to sync' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'me@x.org' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret pass 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(cloud.signIn).toHaveBeenCalledWith('me@x.org', 'secret pass 1'));
    expect(screen.getByText(/the Lumora team can see them/)).toBeInTheDocument();
  });

  it('makes an account, and says to confirm the email', async () => {
    render(<AccountSheet onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Sam' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'sam@x.org' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long password 1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    await screen.findByText(/Check your email/);
    expect(cloud.signUp).toHaveBeenCalledWith('sam@x.org', 'long password 1', 'Sam');
  });

  it('asks for the two-step code', async () => {
    cloud.state = { status: 'signing-in', need: 'code', email: 'me@x.org' };
    render(<AccountSheet onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('6-digit code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(cloud.verifyCode).toHaveBeenCalledWith('123456'));
  });

  it('signed in: the account, the last sync, Sync now and Sign out', () => {
    cloud.state = { status: 'synced', email: 'me@x.org', lastSync: Date.now() };
    const onClose = vi.fn();
    render(<AccountSheet onClose={onClose} />);
    expect(screen.getByText('me@x.org')).toBeInTheDocument();
    expect(screen.getByText('Just now')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }));
    expect(cloud.syncNow).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(cloud.signOut).toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});
