import { useState, type FormEvent } from 'react';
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
    setBusy(true); setMessage('');
    try {
      const result = signup
        ? await auth.client.auth.signUp({ ...credentials, options: { data: { name: String(fields.get('name')) } } })
        : await auth.client.auth.signInWithPassword(credentials);
      if (result.error) throw result.error;
      setMessage(signup && !result.data.session ? 'Check your email to confirm your account before signing in.' : 'Signed in.');
      form.reset();
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Sign in failed'); }
    finally { setBusy(false); }
  }
  async function logout() {
    const result = await auth.client?.auth.signOut();
    setMessage(result?.error?.message ?? 'Signed out.');
  }
  return <section className="community-panel" aria-label="Account">
    <h2>Your account</h2>
    {auth.session ? <div className="account-row"><p>{auth.profile ? `${auth.profile.name} · ${auth.profile.role}` : 'Loading profile…'}</p>
      <button type="button" onClick={() => { void logout(); }}>Log out</button></div>
      : <><p>Sign in to predict the next over. Match viewing is open to everyone.</p>
        {auth.client && <><form aria-describedby={message || auth.error ? 'account-status' : undefined} className="account-form" onSubmit={event => { void submit(event); }}>
          {signup && <label>Display name<input name="name" required maxLength={80} autoComplete="nickname" /></label>}
          <label>Email<input name="email" type="email" required autoComplete="email" /></label>
          <label>Password<input name="password" type="password" required minLength={8} maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
          <button disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
        </form><button type="button" onClick={() => { setSignup(!signup); setMessage(''); }}>{signup ? 'Already registered? Log in' : 'Create an account'}</button></>}
      </>}
    {(message || auth.error) && <p id="account-status" role="status">{message || auth.error}</p>}
  </section>;
}
