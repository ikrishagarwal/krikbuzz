import { useState, type FormEvent } from 'react';
import type { DeliveryInput } from '@krikbuzz/shared';
import type { AuthState } from './useAuth';

export function Admin({ auth }: { auth: AuthState }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (auth.profile?.role !== 'admin') return null;
  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const input: DeliveryInput = { runsBat: Number(fields.get('runsBat')), extras: Number(fields.get('extras')),
      extraType: fields.get('extraType') as DeliveryInput['extraType'], wicket: (fields.get('wicket') || null) as DeliveryInput['wicket'] };
    setBusy(true);
    try {
      const response = await fetch('/api/matches/demo/simulate', { method: 'POST', headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${auth.session?.access_token}` }, body: JSON.stringify(input) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setMessage(`Delivery ${data.seq} committed.`);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Simulation failed'); }
    finally { setBusy(false); }
  }
  return <section className="community-panel" aria-label="Admin simulation"><h2>Admin simulation</h2>
    <form className="account-form" onSubmit={event => { void simulate(event); }}>
      <label>Bat runs<input name="runsBat" type="number" min="0" max="6" defaultValue="0" required /></label>
      <label>Extras<input name="extras" type="number" min="0" max="6" defaultValue="0" required /></label>
      <label>Extra type<select name="extraType">{['none', 'wide', 'no_ball', 'bye', 'leg_bye'].map(type => <option key={type}>{type}</option>)}</select></label>
      <label>Wicket<select name="wicket"><option value="">None</option>{['bowled', 'caught', 'run_out'].map(type => <option key={type}>{type}</option>)}</select></label>
      <button disabled={busy || !navigator.onLine}>{busy ? 'Submitting…' : 'Simulate delivery'}</button>
    </form><p role="status">{message}</p></section>;
}
