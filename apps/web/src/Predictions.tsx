import { useEffect, useState } from 'react';
import { PREDICTION_BUCKETS, type Leaderboard, type Prediction, type PredictionBucket, type PredictionWindow } from '@krikbuzz/shared';
import type { AuthState } from './useAuth';

export function Predictions({ auth, revision, loopId }: { auth: AuthState; revision: number; loopId: number }) {
  const [window, setWindow] = useState<PredictionWindow | null>(null);
  const [leaderboard, setLeaderboard] = useState<Leaderboard | null>(null);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [message, setMessage] = useState('');
  const [requests, setRequests] = useState<Record<string, { loading: boolean; error: string }>>({
    'prediction-window': { loading: true, error: '' },
    leaderboard: { loading: true, error: '' },
    'predictions/me': { loading: true, error: '' },
  });
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const token = auth.session?.access_token;

  useEffect(() => {
    const controller = new AbortController();
    async function get<T,>(path: string, accept: (value: T) => void) {
      setRequests(previous => ({ ...previous, [path]: { loading: true, error: '' } }));
      try {
        const response = await fetch(`/api/matches/demo/${path}`, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) throw new Error('Unavailable');
        const data = (await response.json()) as T;
        if (!controller.signal.aborted) {
          accept(data);
          setRequests(previous => ({ ...previous, [path]: { loading: false, error: '' } }));
        }
      } catch {
        if (!controller.signal.aborted) {
          setRequests(previous => ({ ...previous, [path]: { loading: false, error: 'Could not refresh. Try again.' } }));
        }
      }
    }
    void get<PredictionWindow>('prediction-window', setWindow);
    void get<Leaderboard>('leaderboard', setLeaderboard);
    if (token) void get<Prediction[]>('predictions/me', setPredictions);
    else {
      setPredictions([]);
      setRequests(previous => ({ ...previous, 'predictions/me': { loading: false, error: '' } }));
    }
    return () => controller.abort();
  }, [revision, token, refresh, loopId]);

  const selected = predictions.find(
    p => p.loopId === window?.loopId && p.innings === window?.innings && p.over === window?.over,
  );

  async function submit(bucket: PredictionBucket) {
    if (!window || !token) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/matches/demo/predictions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ loopId: window.loopId, innings: window.innings, over: window.over, bucket }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setMessage(`Prediction submitted: ${bucket.replace('-', '–')} runs. Your choice is locked.`);
      setPredictions(previous => [...previous, data as Prediction]);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Submission failed');
    } finally {
      setBusy(false);
      setRefresh(value => value + 1);
    }
  }

  const windowState = requests['prediction-window']!;
  const mineState = requests['predictions/me']!;
  const boardState = requests.leaderboard!;
  const windowOpen =
    window?.open &&
    (window.loopId === loopId || window.loopId === loopId + 1) &&
    !windowState.error &&
    !windowState.loading;
  const available = windowOpen && !mineState.error && !mineState.loading;

  return (
    <div className="workspace-section">
      <div className="section-bar">
        <h2>Predictions &amp; Leaderboard</h2>
        <span className="panel-meta">Loop {loopId}</span>
      </div>
      <div className="prediction-grid">
        <section className="programme-panel" aria-label="Next over predictions">
          <div className="panel-header">
            <h3>Predict the next over</h3>
            <span className={`window-chip ${windowOpen ? 'open' : 'closed'}`}>
              {windowOpen ? 'Open' : 'Closed'}
            </span>
          </div>
          <p className="panel-copy">
            Choose the total runs, including extras. An exact prediction earns 10 points; an adjacent bucket earns 3.
          </p>
          {window && windowOpen ? (
            <p className="window-meta">
              {window.loopId > loopId ? `Next loop ${window.loopId} · ` : ''}Innings {window.innings} · Over {window.over} ·{' '}
              {selected ? 'Choice locked' : 'Open until its first delivery'}
            </p>
          ) : (
            <p className="window-meta">
              {windowState.loading
                ? 'Loading prediction window…'
                : windowState.error
                  ? 'Prediction window unavailable'
                  : 'Predictions closed'}
            </p>
          )}
          {token && mineState.loading && <p className="muted">Loading your predictions…</p>}
          {!auth.session && <p className="muted">Log in to submit your prediction.</p>}
          <div className="prediction-choices">
            {PREDICTION_BUCKETS.map(bucket => (
              <button
                key={bucket}
                type="button"
                className="prediction-cell"
                disabled={!navigator.onLine || !available || !auth.profile || Boolean(selected) || busy}
                aria-pressed={selected?.bucket === bucket}
                onClick={() => {
                  void submit(bucket);
                }}
              >
                {bucket.replace('-', '–')} runs
              </button>
            ))}
          </div>
          {message && (
            <p className="status-note" role="status">
              {message}
            </p>
          )}
          {(windowState.error || mineState.error) && (
            <p className="form-error" role="alert">
              {windowState.error || mineState.error}{' '}
              <button type="button" className="inline-retry" onClick={() => setRefresh(value => value + 1)}>
                Retry predictions
              </button>
            </p>
          )}
          {token && predictions.length > 0 && (
            <div className="prediction-history-wrap">
              <h4>Your predictions this loop</h4>
              <ul className="prediction-history">
                {predictions
                  .filter(p => p.loopId === loopId)
                  .map(p => (
                    <li key={`${p.innings}-${p.over}`}>
                      <span>
                        Innings {p.innings}, over {p.over}: {p.bucket.replace('-', '–')} runs
                      </span>
                      <strong>
                        {p.status === 'pending'
                          ? 'Locked, awaiting result'
                          : p.status === 'void'
                            ? 'Void, over never began'
                            : `${p.points} point${p.points === 1 ? '' : 's'}`}
                      </strong>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </section>

        <section className="programme-panel" aria-label="Leaderboard">
          <div className="panel-header">
            <h3>Leaderboard</h3>
            <span className="panel-meta">Loop {loopId} · Top ten</span>
          </div>
          {boardState.error && (
            <p className="form-error" role="alert">
              Leaderboard unavailable.{' '}
              <button type="button" className="inline-retry" onClick={() => setRefresh(value => value + 1)}>
                Retry leaderboard
              </button>
            </p>
          )}
          {leaderboard?.loopId === loopId && leaderboard.entries.length > 0 ? (
            <ol className="leaderboard">
              {leaderboard.entries.map(entry => (
                <li key={entry.userId}>
                  <span>{entry.name}</span>
                  <strong>
                    {entry.points} pt{entry.points === 1 ? '' : 's'}
                  </strong>
                </li>
              ))}
            </ol>
          ) : boardState.loading ? (
            <p className="muted">Loading leaderboard…</p>
          ) : !boardState.error ? (
            <p className="muted">No predictions yet. Make the first call.</p>
          ) : null}
          <p className="muted leaderboard-note">Ties are ordered by display name, then user ID.</p>
        </section>
      </div>
    </div>
  );
}
