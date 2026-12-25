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
    const input: DeliveryInput = {
      runsBat: Number(fields.get('runsBat')),
      extras: Number(fields.get('extras')),
      extraType: fields.get('extraType') as DeliveryInput['extraType'],
      wicket: (fields.get('wicket') || null) as DeliveryInput['wicket'],
    };
    setBusy(true);
    try {
      const response = await fetch('/api/matches/demo/simulate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.session?.access_token}`,
        },
        body: JSON.stringify(input),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setMessage(`Delivery ${data.seq} committed.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Simulation failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="programme-panel admin-panel" aria-label="Admin simulation">
      <div className="panel-header">
        <h3>Admin simulation</h3>
        <span className="panel-meta">Manual delivery</span>
      </div>
      <form
        className="account-form"
        onSubmit={event => {
          void simulate(event);
        }}
      >
        <label>
          Bat runs
          <input name="runsBat" type="number" min="0" max="6" defaultValue="0" required />
        </label>
        <label>
          Extras
          <input name="extras" type="number" min="0" max="6" defaultValue="0" required />
        </label>
        <label>
          Extra type
          <select name="extraType">
            {['none', 'wide', 'no_ball', 'bye', 'leg_bye'].map(type => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        <label>
          Wicket
          <select name="wicket">
            <option value="">None</option>
            {['bowled', 'caught', 'run_out'].map(type => (
              <option key={type}>{type}</option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn-primary" disabled={busy || !navigator.onLine}>
          {busy ? 'Submitting…' : 'Simulate delivery'}
        </button>
      </form>
      <p className="status-note" role="status">
        {message}
      </p>
    </section>
  );
}
