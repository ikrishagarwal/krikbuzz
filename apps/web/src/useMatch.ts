import { useEffect, useState } from 'react';
import type { MatchSnapshot } from '@krikbuzz/shared';

export function useMatch() {
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    async function refresh() {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      try {
        const response = await fetch('/api/matches/demo', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Match unavailable');
        const next: MatchSnapshot = await response.json();
        if (!disposed) { setSnapshot(next); setError(null); setLastSynced(new Date()); }
      } catch {
        if (!disposed) setError(navigator.onLine
          ? 'We couldn’t update the match. Trying again shortly.'
          : 'You’re offline. Reconnect to get the latest score.');
      } finally {
        clearTimeout(timeout);
        if (!disposed) timer = setTimeout(() => { void refresh(); }, 2500);
      }
    }
    void refresh();
    const online = () => setAttempt(value => value + 1);
    const offline = () => setError('You’re offline. Reconnect to get the latest score.');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      disposed = true; clearTimeout(timer); controller?.abort();
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [attempt]);

  return { snapshot, error, lastSynced, retry: () => setAttempt(value => value + 1) };
}
