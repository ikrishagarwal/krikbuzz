import { useEffect, useState } from 'react';
import { applyStreamDelivery, type MatchSnapshot, type StreamEvent } from '@krikbuzz/shared';

export function useMatch() {
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let watchdog: ReturnType<typeof setInterval>;
    let socket: WebSocket | undefined;
    let current: MatchSnapshot | null = null;
    let failures = 0;
    let lastMessage = Date.now();
    const controller = new AbortController();
    const publish = () => {
      if (!disposed) { setSnapshot(current); setLastSynced(new Date()); }
    };
    const reconnect = () => {
      if (disposed) return;
      setError('Connection interrupted. Reconnecting…');
      const delay = Math.min(30000, 500 * 2 ** Math.min(failures++, 6)) * (0.75 + Math.random() * 0.5);
      timer = setTimeout(() => { void connect(); }, delay);
    };
    async function connect() {
      if (disposed) return;
      try {
        // REST recovery also refreshes predictions and leaderboard after reconnect.
        const response = await fetch('/api/matches/demo', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]) });
        if (!response.ok) throw new Error('Match unavailable');
        current = await response.json() as MatchSnapshot;
        if (disposed) return;
        publish();
        socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws?matchId=demo&since=${current.match.seq}`);
        lastMessage = Date.now();
        socket.onmessage = message => {
          if (disposed) return;
          lastMessage = Date.now();
          try {
            const event = JSON.parse(String(message.data)) as StreamEvent;
            if (event.type === 'resync_required') { socket?.close(); return; }
            if (event.type === 'ball' && current) { current = applyStreamDelivery(current, event.delivery); publish(); }
            if (event.type === 'ready') {
              if (event.seq !== current?.match.seq) { socket?.close(); return; }
              failures = 0; setError(null); setRevision(value => value + 1);
            }
            if (event.type === 'prediction_window' || event.type === 'leaderboard') setRevision(value => value + 1);
          } catch { socket?.close(); }
        };
        socket.onclose = reconnect;
        socket.onerror = () => socket?.close();
      } catch { reconnect(); }
    }
    void connect();
    watchdog = setInterval(() => { if (socket && Date.now() - lastMessage > 45000) socket.close(); }, 5000);
    const online = () => setAttempt(value => value + 1);
    const offline = () => { setError('You’re offline. Reconnect to get the latest score.'); socket?.close(); };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      disposed = true; clearTimeout(timer); clearInterval(watchdog); controller.abort();
      if (socket) { socket.onclose = null; socket.close(); }
      window.removeEventListener('online', online); window.removeEventListener('offline', offline);
    };
  }, [attempt]);
  return { snapshot, error, lastSynced, revision, retry: () => setAttempt(value => value + 1) };
}
