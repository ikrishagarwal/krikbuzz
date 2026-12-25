import { useState, type FormEvent } from 'react';
import { disablePush } from './Features';
import type { AuthState } from './useAuth';

export function Account({ auth }: { auth: AuthState }) {
  const [signup, setSignup] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auth.client) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const credentials = { email: String(fields.get('email')), password: String(fields.get('password')) };
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(`/api/auth/${signup ? 'signup' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...credentials, ...(signup ? { name: String(fields.get('name')) } : {}) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? 'Sign in failed');
      const established = await auth.client.auth.setSession({
        access_token: result.token,
        refresh_token: result.refresh_token,
      });
      if (established.error) throw established.error;
      setMessage('Signed in.');
      form.reset();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sign in failed');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      if (
        auth.session &&
        'PushManager' in window &&
        (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())
      ) {
        await disablePush(auth.session.access_token);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not disable notifications.');
      return;
    }
    const result = await auth.client?.auth.signOut();
    setMessage(result?.error?.message ?? 'Signed out.');
  }

  return (
    <section className="programme-panel" aria-label="Account">
      <div className="panel-header">
        <h3>Your account</h3>
        <span className="panel-meta">{auth.session ? 'Signed in' : 'Guest'}</span>
      </div>
      {auth.session ? (
        <div className="account-row">
          <p>{auth.profile ? `${auth.profile.name} · ${auth.profile.role}` : 'Loading profile…'}</p>
          <button
            type="button"
            className="btn-secondary"
            disabled={!navigator.onLine}
            onClick={() => {
              void logout();
            }}
          >
            Log out
          </button>
        </div>
      ) : (
        <>
          <p className="muted">Sign in to predict the next over. Match viewing is open to everyone.</p>
          {auth.client && (
            <>
              <form
                aria-describedby={message || auth.error ? 'account-status' : undefined}
                className="account-form"
                onSubmit={event => {
                  void submit(event);
                }}
              >
                {signup && (
                  <label>
                    Display name
                    <input name="name" required maxLength={80} autoComplete="nickname" />
                  </label>
                )}
                <label>
                  Email
                  <input name="email" type="email" required autoComplete="email" />
                </label>
                <label>
                  Password
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={signup ? 'new-password' : 'current-password'}
                  />
                </label>
                <button type="submit" className="btn-primary" disabled={busy || !navigator.onLine}>
                  {busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}
                </button>
              </form>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setSignup(!signup);
                  setMessage('');
                }}
              >
                {signup ? 'Already registered? Log in' : 'Create an account'}
              </button>
            </>
          )}
        </>
      )}
      {(message || auth.error) && (
        <p id="account-status" className="status-note" role="status">
          {message || auth.error}
        </p>
      )}
    </section>
  );
}
