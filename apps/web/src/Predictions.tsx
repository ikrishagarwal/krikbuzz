import { useEffect, useState } from 'react';
import { PREDICTION_BUCKETS, type Leaderboard, type Prediction, type PredictionBucket, type PredictionWindow } from '@krikbuzz/shared';
import type { AuthState } from './useAuth';

export function Predictions({ auth, revision, loopId }: { auth: AuthState; revision: number; loopId: number }) {
  const [window, setWindow] = useState<PredictionWindow | null>(null);
  const [leaderboard, setLeaderboard] = useState<Leaderboard | null>(null);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [message, setMessage] = useState('');
  const [requests, setRequests] = useState<Record<string, { loading: boolean; error: string }>>({
    'prediction-window': { loading: true, error: '' }, leaderboard: { loading: true, error: '' }, 'predictions/me': { loading: true, error: '' },
  });
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const token = auth.session?.access_token;
  useEffect(() => {
    const controller = new AbortController();
    async function get<T,>(path: string, accept: (value: T) => void) {
      setRequests(previous => ({ ...previous, [path]: { loading: true, error: '' } }));
      try {
        const response = await fetch(`/api/matches/demo/${path}`, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
          headers: token ? { Authorization: `Bearer ${token}` } : {} });
        if (!response.ok) throw new Error('Unavailable');
        const data = await response.json() as T;
        if (!controller.signal.aborted) {
          accept(data); setRequests(previous => ({ ...previous, [path]: { loading: false, error: '' } }));
        }
      } catch {
        if (!controller.signal.aborted) setRequests(previous => ({ ...previous, [path]: { loading: false, error: 'Could not refresh. Try again.' } }));
      }
    }
    void get<PredictionWindow>('prediction-window', setWindow);
    void get<Leaderboard>('leaderboard', setLeaderboard);
    if (token) void get<Prediction[]>('predictions/me', setPredictions);
    else { setPredictions([]); setRequests(previous => ({ ...previous, 'predictions/me': { loading: false, error: '' } })); }
    return () => controller.abort();
  }, [revision, token, refresh, loopId]);
  const selected = predictions.find(p => p.loopId === window?.loopId && p.innings === window?.innings && p.over === window?.over);
  async function submit(bucket: PredictionBucket) {
    if (!window || !token) return;
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/matches/demo/predictions', { method: 'POST', headers: {
        'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ loopId: window.loopId, innings: window.innings, over: window.over, bucket }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setMessage(`Prediction submitted: ${bucket.replace('-', '–')} runs. Your choice is locked.`);
      setPredictions(previous => [...previous, data as Prediction]);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Submission failed'); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }
  const windowState = requests['prediction-window']!;
  const mineState = requests['predictions/me']!;
  const boardState = requests.leaderboard!;
  const windowOpen = window?.open && (window.loopId === loopId || window.loopId === loopId + 1) && !windowState.error && !windowState.loading;
  const available = windowOpen && !mineState.error && !mineState.loading;
  return <div className="prediction-grid">
    <section className="community-panel" aria-label="Next over predictions"><h2>Predict the next over</h2>
      <p>Choose the total runs, including extras. An exact prediction earns 10 points; an adjacent bucket earns 3.</p>
      {window && windowOpen ? <p>{window.loopId > loopId ? `Next loop ${window.loopId} · ` : ''}Innings {window.innings} · Over {window.over} · {selected ? 'Choice locked' : 'Open until its first delivery'}</p>
        : <p>{windowState.loading ? 'Loading prediction window…' : windowState.error ? 'Prediction window unavailable' : 'Predictions closed'}</p>}
      {token && mineState.loading && <p>Loading your predictions…</p>}
      {!auth.session && <p>Log in to submit your prediction.</p>}
      <div className="prediction-choices">{PREDICTION_BUCKETS.map(bucket => <button key={bucket} type="button"
        disabled={!navigator.onLine || !available || !auth.profile || Boolean(selected) || busy}
        aria-pressed={selected?.bucket === bucket} onClick={() => { void submit(bucket); }}>{bucket.replace('-', '–')} runs</button>)}</div>
      {message && <p role="status">{message}</p>}
      {(windowState.error || mineState.error) && <p role="alert">{windowState.error || mineState.error} <button onClick={() => setRefresh(value => value + 1)}>Retry predictions</button></p>}
      {token && predictions.length > 0 && <><h3>Your predictions this loop</h3><ul className="prediction-history">
        {predictions.filter(p => p.loopId === loopId).map(p => <li key={`${p.innings}-${p.over}`}>
          Innings {p.innings}, over {p.over}: {p.bucket.replace('-', '–')} runs · {p.status === 'pending' ? 'Locked, awaiting result' : p.status === 'void' ? 'Void, over never began' : `${p.points} point${p.points === 1 ? '' : 's'}`}
        </li>)}
      </ul></>}
    </section>
    <section className="community-panel" aria-label="Leaderboard"><h2>Leaderboard</h2><p>Loop {loopId} · Top ten</p>
      {boardState.error && <p role="alert">Leaderboard unavailable. <button onClick={() => setRefresh(value => value + 1)}>Retry leaderboard</button></p>}
      {leaderboard?.loopId === loopId && leaderboard.entries.length > 0 ? <ol className="leaderboard">
        {leaderboard.entries.map(entry => <li key={entry.userId}><span>{entry.name}</span><strong>{entry.points} pt{entry.points === 1 ? '' : 's'}</strong></li>)}
      </ol> : boardState.loading ? <p>Loading leaderboard…</p> : !boardState.error ? <p>No predictions yet. Make the first call.</p> : null}
      <p className="muted">Ties are ordered by display name, then user ID.</p>
    </section>
  </div>;
}
