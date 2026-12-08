// Signing in to sync the beat library across devices (optional: without it,
// everything stays on this device). A compact button showing how syncing
// stands, and the sheet it opens: sign in, make an account, the two-step
// code, and once signed in the account, the last sync, Sync now, Sign out.

import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { MIN_PASSWORD } from '../../../app/src/auth/password';
import { db, signIn, signOut, signUp, syncNow, twoStepDone, useCloud, verifyCode, type CloudState } from '../store/cloud';
import './account.css';

const TwoStepSetup = lazy(() => import('../../../app/src/auth/TwoStep').then((m) => ({ default: m.TwoStepSetup })));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the button says. */
export function cloudLabel(c: CloudState): string {
  switch (c.status) {
    case 'off':
      return 'Sign in to sync';
    case 'signing-in':
      return c.need === 'code' ? 'Enter your code' : c.need === 'setup' ? 'Finish signing in' : 'Signing in…';
    case 'syncing':
      return 'Syncing…';
    case 'synced':
      return 'Synced';
    case 'offline':
      return 'Offline — saved on this device';
    case 'error':
      return 'Not synced';
  }
}

/** "Just now", "5 minutes ago", "Today at 3:04 PM", or the date. */
export function whenSynced(t: number | undefined, now = Date.now()): string {
  if (!t) return 'Not yet';
  const ago = Math.max(0, now - t);
  if (ago < 60_000) return 'Just now';
  if (ago < 3_600_000) {
    const m = Math.round(ago / 60_000);
    return `${m} minute${m === 1 ? '' : 's'} ago`;
  }
  const d = new Date(t);
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === new Date(now).toDateString()) return `Today at ${time}`;
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })} at ${time}`;
}

/** The sync button for a top bar or the library header. */
export function AccountButton({ className = '' }: { className?: string }) {
  const cloud = useCloud();
  const [open, setOpen] = useState(false);
  const label = cloudLabel(cloud);
  return (
    <>
      <button
        type="button"
        className={`btn btn--ghost acct-btn ${className}`.trim()}
        data-state={cloud.status}
        title={cloud.status === 'error' && cloud.message ? cloud.message : cloud.email ? `${label} (${cloud.email})` : label}
        onClick={() => setOpen(true)}
      >
        <i className="acct-btn__dot" aria-hidden="true" />
        <span className="acct-btn__label">{label}</span>
      </button>
      {open && <AccountSheet onClose={() => setOpen(false)} />}
    </>
  );
}

/** The account sheet: signing in, or the signed-in account and its syncing. */
export function AccountSheet({ onClose }: { onClose: () => void }) {
  const cloud = useCloud();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const signedIn = cloud.status !== 'off' && !(cloud.status === 'signing-in' && !cloud.need);
  return (
    <div className="scrim acct-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog acct" role="dialog" aria-modal="true" aria-label="Account and syncing">
        {cloud.need === 'code' ? <CodeStep /> : cloud.need === 'setup' ? <SetupStep cloud={cloud} /> : signedIn ? <Signed cloud={cloud} /> : <SignInForm />}
        <div className="dialog__foot">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function SignInForm() {
  const [mode, setMode] = useState<'in' | 'new'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNote('');
    const go =
      mode === 'in'
        ? signIn(email, password)
        : signUp(email, password, name).then((inNow) => {
            if (!inNow) {
              setNote('Account made. Check your email and click the link to confirm it, then sign in here.');
              setMode('in');
            }
          });
    go.catch((err: unknown) => setError(message(err))).finally(() => setBusy(false));
  };
  return (
    <form className="acct__form" onSubmit={submit}>
      <h2>{mode === 'in' ? 'Sync your beats' : 'Make a Lumora account'}</h2>
      <p>
        {mode === 'in'
          ? 'Sign in with your Lumora account and your beats show up on your phone, tablet and computer. Without signing in, they stay on this device.'
          : 'One account for every Lumora app. Your beats sync as soon as you are in.'}
      </p>
      {mode === 'new' && (
        <label className="field">
          <span>Your name</span>
          <input className="input" autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label className="field">
        <span>Email</span>
        <input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="field">
        <span>Password</span>
        <input
          className="input"
          type="password"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          minLength={mode === 'in' ? undefined : MIN_PASSWORD}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {mode === 'new' && <p className="acct__small">At least {MIN_PASSWORD} characters, with letters and numbers.</p>}
      {error && (
        <p className="acct__error" role="alert">
          {error}
        </p>
      )}
      {note && <p className="acct__note">{note}</p>}
      <button type="submit" className="btn btn--primary acct__go" disabled={busy}>
        {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create my account'}
      </button>
      <p className="acct__small">
        {mode === 'in' ? 'No account yet? ' : 'Already have an account? '}
        <button
          type="button"
          className="acct__link"
          onClick={() => {
            setMode(mode === 'in' ? 'new' : 'in');
            setError('');
            setNote('');
          }}
        >
          {mode === 'in' ? 'Create an account' : 'Sign in'}
        </button>
      </p>
      <p className="acct__small">
        Synced beats are kept on your account, where the Lumora team can see them. {mode === 'new' ? 'By creating an account, you agree to the ' : ''}
        <a href="../terms.html" target="_blank" rel="noopener">
          Terms of Use
        </a>{' '}
        and{' '}
        <a href="../privacy.html" target="_blank" rel="noopener">
          Privacy Policy
        </a>
        .
      </p>
    </form>
  );
}

function CodeStep() {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    verifyCode(code)
      .catch((err: unknown) => {
        setError(message(err));
        setCode('');
      })
      .finally(() => setBusy(false));
  };
  return (
    <form className="acct__form" onSubmit={go}>
      <h2>Two-step sign-in</h2>
      <p>Open the authenticator app on your phone and type the 6-digit code for Lumora.</p>
      <label className="field">
        <span>6-digit code</span>
        <input
          className="input acct__code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 -]*"
          maxLength={9}
          placeholder="123 456"
          autoFocus
          required
        />
      </label>
      {error && (
        <p className="acct__error" role="alert">
          {error}
        </p>
      )}
      <div className="acct__row">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
      <p className="acct__small">Lost your phone? Ask the Lumora team to turn off two-step sign-in for your account.</p>
    </form>
  );
}

function SetupStep({ cloud }: { cloud: CloudState }) {
  return (
    <div className="acct__form">
      <h2>Set up two-step sign-in</h2>
      <p>The Lumora team asks this account to use two-step sign-in: a 6-digit code from an authenticator app on your phone, each time you sign in.</p>
      <Suspense fallback={<p>One moment…</p>}>
        <TwoStepSetup db={db()} issuer="Lumora Producer" onDone={() => void twoStepDone()} />
      </Suspense>
      <div className="acct__row">
        <button type="button" className="btn btn--ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
      {cloud.email && <p className="acct__small">Signed in as {cloud.email}.</p>}
    </div>
  );
}

function Signed({ cloud }: { cloud: CloudState }) {
  // The "5 minutes ago" moves on while the sheet is open.
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => setNow(Date.now()), [cloud.lastSync]);
  const [busy, setBusy] = useState(false);
  return (
    <div className="acct__form">
      <h2>Your beats, on every device</h2>
      <p>Everything you make here shows up wherever you sign in with this account. Signing out keeps your beats on this device.</p>
      <dl className="acct__facts">
        <dt>Account</dt>
        <dd>{cloud.email || 'Signed in'}</dd>
        <dt>Last synced</dt>
        <dd>{whenSynced(cloud.lastSync, now)}</dd>
        <dt>Now</dt>
        <dd data-state={cloud.status}>
          <i className="acct-btn__dot" aria-hidden="true" /> {cloudLabel(cloud)}
        </dd>
      </dl>
      {cloud.status === 'error' && cloud.message && (
        <p className="acct__error" role="alert">
          {cloud.message}
        </p>
      )}
      <div className="acct__row">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy || cloud.status === 'syncing'}
          onClick={() => {
            setBusy(true);
            void syncNow().finally(() => setBusy(false));
          }}
        >
          {cloud.status === 'syncing' ? 'Syncing…' : 'Sync now'}
        </button>
        <button type="button" className="btn btn--ghost" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </div>
  );
}
