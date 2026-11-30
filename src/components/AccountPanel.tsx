import {useEffect, useState} from 'react';
import {ArrowRight, CircleHelp, KeyRound, X} from 'lucide-react';
import {signInWithPopup} from 'firebase/auth';
import {apiFetch, setSessionToken} from '../lib/api';
import {auth, googleAuthProvider} from '../lib/firebase';
import type {SetupStatus, SignedInUser} from '../types/portal';

export type AccountPanelMode = 'signin' | 'join' | 'forgot' | 'setup' | 'student-setup' | 'reset';

interface AccountPanelProps {
  mode: AccountPanelMode;
  resetToken?: string;
  setupStatus: SetupStatus | null;
  close: () => void;
  onAuthenticated: (user: SignedInUser) => void;
  onSetupCompleted: () => void;
}

export default function AccountPanel({
  mode: initialMode,
  resetToken = '',
  setupStatus,
  close,
  onAuthenticated,
  onSetupCompleted,
}: AccountPanelProps) {
  const [mode, setMode] = useState<AccountPanelMode>(initialMode);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setStatus('');
  }, [initialMode]);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formElement = e.currentTarget;
    const form = new FormData(formElement);
    setStatus('');
    setBusy(true);

    try {
      if (mode === 'join') {
        const res = await apiFetch<{
          ok: boolean;
          message?: string;
          token?: string;
          user?: SignedInUser;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            name: form.get('name'),
            email: form.get('email'),
            password: form.get('password'),
            goal: '',
          }),
        });
        if (res.user) {
          if (res.token) setSessionToken(res.token);
          onSetupCompleted();
          onAuthenticated(res.user);
          return;
        }
        setStatus(res.message || 'Check your email to continue.');
        formElement.reset();
      } else if (mode === 'signin') {
        const res = await apiFetch<{user: SignedInUser; token?: string}>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: form.get('email'),
            password: form.get('password'),
          }),
        });
        if (res.token) setSessionToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'forgot') {
        const res = await apiFetch<{ok: boolean; message?: string}>('/api/auth/forgot-password', {
          method: 'POST',
          body: JSON.stringify({email: form.get('email')}),
        });
        setStatus(res.message || 'Check your email for reset instructions.');
        formElement.reset();
      } else if (mode === 'reset') {
        const res = await apiFetch<{ok: boolean; message?: string}>('/api/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify({
            token: form.get('token') || resetToken,
            password: form.get('password'),
          }),
        });
        setStatus(res.message || 'Password updated. You can now sign in.');
        setTimeout(() => setMode('signin'), 1200);
      } else if (mode === 'setup') {
        const setupKey = String(form.get('setupKey') || '');
        const headers: Record<string, string> = {};
        if (setupKey) headers['x-setup-key'] = setupKey;

        const res = await apiFetch<{ok: boolean; user: SignedInUser; token?: string}>(
          '/api/setup/administrator',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              name: form.get('name'),
              email: form.get('email'),
              password: form.get('password'),
            }),
          },
        );
        if (res.token) setSessionToken(res.token);
        onSetupCompleted();
        onAuthenticated(res.user);
      } else if (mode === 'student-setup') {
        const res = await apiFetch<{ok: boolean; user: SignedInUser; token?: string}>(
          '/api/setup/student',
          {
            method: 'POST',
            body: JSON.stringify({
              name: form.get('name'),
              email: form.get('email'),
              password: form.get('password'),
            }),
          },
        );
        if (res.token) setSessionToken(res.token);
        onSetupCompleted();
        onAuthenticated(res.user);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'The request could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogleSignIn() {
    setStatus('');
    setBusy(true);
    try {
      const cred = await signInWithPopup(auth, googleAuthProvider);
      const idToken = await cred.user.getIdToken();
      setSessionToken(idToken);
      const res = await apiFetch<{user: SignedInUser}>('/api/auth/firebase', {
        method: 'POST',
        body: JSON.stringify({idToken}),
      });
      onSetupCompleted();
      onAuthenticated(res.user);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Google sign-in could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  const heading =
    mode === 'join'
      ? 'Start with a hello.'
      : mode === 'forgot'
        ? 'Reset your password.'
        : mode === 'reset'
          ? 'Choose a new password.'
          : mode === 'setup'
            ? 'Claim first administrator.'
            : mode === 'student-setup'
              ? 'Open first student space.'
              : 'Welcome back.';

  const subtitle =
    mode === 'join'
      ? setupStatus?.needsFirstStudent && !setupStatus.mailerConfigured
        ? 'No email server is configured yet — the first student account gets immediate access without email verification.'
        : 'Tell us about yourself and what you would like to work towards.'
      : mode === 'forgot'
        ? 'Enter the email address for your account and we will send a reset link.'
        : mode === 'reset'
          ? 'Enter a new password of at least 12 characters.'
          : mode === 'setup'
            ? 'Create the initial administrator account to open your school workspace. This locks automatically once claimed.'
            : mode === 'student-setup'
              ? 'Create the first student account without email verification to explore the student dashboard.'
              : 'Sign in to access your classes, schedule, and school space.';

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section className="account-panel" role="dialog" aria-modal="true" aria-labelledby="panel-heading">
        <button className="close-button" onClick={close} aria-label="Close">
          <X size={20} />
        </button>
        <span className="eyebrow">THE ENGLISH ROOM</span>
        <h2 id="panel-heading">{heading}</h2>
        <p>{subtitle}</p>

        {setupStatus?.needsAdminSetup && mode !== 'setup' && (
          <div className="setup-callout">
            <div>
              <strong>Initial setup required</strong>
              <span>No administrator exists yet. Claim the first admin workspace account.</span>
            </div>
            <button
              type="button"
              className="setup-callout-btn"
              onClick={() => {
                setMode('setup');
                setStatus('');
              }}
            >
              <KeyRound size={13} /> Setup admin
            </button>
          </div>
        )}

        {setupStatus?.needsFirstStudent && mode !== 'student-setup' && mode !== 'setup' && (
          <div className="setup-callout">
            <div>
              <strong>First student access</strong>
              <span>Open the first student account without email verification.</span>
            </div>
            <button
              type="button"
              className="setup-callout-btn"
              onClick={() => {
                setMode('student-setup');
                setStatus('');
              }}
            >
              <KeyRound size={13} /> First student
            </button>
          </div>
        )}

        {(mode === 'signin' || mode === 'join') && (
          <div className="oauth-stack">
            <button
              type="button"
              className="google-signin-btn"
              disabled={busy}
              onClick={() => void handleGoogleSignIn()}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>Continue with Google</span>
            </button>
            <div className="oauth-divider">
              <span>or use email</span>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {(mode === 'join' || mode === 'setup' || mode === 'student-setup') && (
            <label>
              Your name
              <input
                name="name"
                autoComplete="name"
                required
                maxLength={100}
                placeholder="How should we address you?"
              />
            </label>
          )}

          {mode !== 'reset' && (
            <label>
              Email address
              <input
                name="email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                placeholder="you@example.com"
              />
            </label>
          )}

          {mode === 'reset' && (
            <label>
              Reset token
              <input
                name="token"
                defaultValue={resetToken}
                required
                placeholder="Paste your reset token"
              />
            </label>
          )}

          {mode !== 'forgot' && (
            <label>
              {mode === 'reset' ? 'New password' : 'Password'}
              <input
                name="password"
                type="password"
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                required
                minLength={mode === 'setup' ? 16 : mode === 'signin' ? 1 : 12}
                maxLength={128}
                placeholder={
                  mode === 'setup'
                    ? 'At least 16 characters'
                    : mode === 'signin'
                      ? 'Your password'
                      : 'At least 12 characters'
                }
              />
            </label>
          )}

          {mode === 'setup' && setupStatus?.requiresSetupKey && (
            <label>
              Setup key
              <input
                name="setupKey"
                type="password"
                required
                placeholder="Configured BOOTSTRAP_KEY secret"
              />
            </label>
          )}

          <button className="primary-button panel-submit" type="submit" disabled={busy}>
            <span>
              {busy
                ? 'Working…'
                : mode === 'join'
                  ? setupStatus?.needsFirstStudent && !setupStatus.mailerConfigured
                    ? 'Create first student'
                    : 'Send an enquiry'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : mode === 'reset'
                      ? 'Update password'
                      : mode === 'setup'
                        ? 'Create administrator'
                        : mode === 'student-setup'
                          ? 'Open student space'
                          : 'Sign in'}
            </span>
            <ArrowRight size={16} />
          </button>
        </form>

        {status && (
          <p className="form-status" role="status">
            {status}
          </p>
        )}

        <div className="panel-links">
          {mode === 'signin' && (
            <>
              <button
                type="button"
                className="panel-link-btn"
                onClick={() => {
                  setMode('forgot');
                  setStatus('');
                }}
              >
                Forgot password?
              </button>
              <button
                type="button"
                className="panel-link-btn"
                onClick={() => {
                  setMode('join');
                  setStatus('');
                }}
              >
                New student? Join us
              </button>
            </>
          )}
          {(mode === 'forgot' ||
            mode === 'setup' ||
            mode === 'student-setup' ||
            mode === 'reset' ||
            mode === 'join') && (
            <button
              type="button"
              className="panel-link-btn"
              onClick={() => {
                setMode('signin');
                setStatus('');
              }}
            >
              Back to sign in
            </button>
          )}
        </div>

        <span className="panel-note">
          <CircleHelp size={14} />{' '}
          {mode === 'join'
            ? setupStatus?.needsFirstStudent && !setupStatus.mailerConfigured
              ? 'First student access skips email verification automatically.'
              : setupStatus && !setupStatus.mailerConfigured
                ? 'Email verification is not configured yet; an admin can also create your account directly.'
                : 'Your registration is reviewed before access is granted.'
            : mode === 'setup'
              ? 'One-time setup for the first administrator.'
              : mode === 'student-setup'
                ? 'One-time direct access for the first student account without email verification.'
                : 'Need help? Contact your teacher or administrator.'}
        </span>
      </section>
    </div>
  );
}
