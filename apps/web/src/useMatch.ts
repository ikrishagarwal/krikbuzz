import { useEffect, useState } from 'react';
import { applyStreamDelivery, mergeResources, type ChatMessage, type Commentary, type InningsSummary, type MatchSnapshot, type StreamEvent } from '@krikbuzz/shared';

export function useMatch() {
  const [resources, setResources] = useState<{ chat: ChatMessage[]; commentary: Commentary[]; summaries: InningsSummary[] }>({ chat: [], commentary: [], summaries: [] });
  const [resourceError, setResourceError] = useState('');
  const [resourceLoading, setResourceLoading] = useState(true);
  const [resourceAttempt, setResourceAttempt] = useState(0);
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
    async function refreshResources() {
      const loop = current?.match.loopId;
      if (!loop) return;
      setResourceLoading(true);
      try {
        const values = await Promise.all(['chat', 'commentary', 'summaries'].map(async name => {
          const response = await fetch(`/api/matches/demo/${name}`, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]) });
          if (!response.ok) throw new Error('Supplementary resources unavailable');
          const data: unknown = await response.json();
          if (!Array.isArray(data)) throw new Error('Invalid resource response');
          return data;
        }));
        if (disposed || current?.match.loopId !== loop) return;
        setResources(previous => ({ chat: mergeResources(previous.chat, values[0] as ChatMessage[]).sort((a, b) => Number(BigInt(a.id) - BigInt(b.id))).slice(-50),
          commentary: mergeResources(previous.commentary, values[1] as Commentary[], loop).sort((a, b) => a.seq - b.seq).slice(-50),
          summaries: mergeResources(previous.summaries, values[2] as InningsSummary[], loop).sort((a, b) => a.innings - b.innings) }));
        setResourceError('');
      } catch { if (!disposed) setResourceError('Match conversation could not refresh. Try again.'); }
      finally { if (!disposed) setResourceLoading(false); }
    }
    const publish = () => {
      if (!disposed) {
        setSnapshot(current); setLastSynced(new Date());
        const loopId = current?.match.loopId;
        if (loopId) setResources(previous => ({ ...previous,
          commentary: previous.commentary.filter(item => item.loopId === loopId),
          summaries: previous.summaries.filter(item => item.loopId === loopId) }));
      }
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
            if (event.type === 'ball' && current) {
              const loop = current.match.loopId;
              current = applyStreamDelivery(current, event.delivery); publish();
              if (current.match.loopId !== loop) {
                const nextLoop = current.match.loopId;
                setResources(previous => ({ ...previous, commentary: previous.commentary.filter(item => item.loopId === nextLoop), summaries: previous.summaries.filter(item => item.loopId === nextLoop) }));
                void refreshResources();
              }
            }
            if (event.type === 'chat') setResources(previous => ({ ...previous, chat: mergeResources(previous.chat, [event.message]).sort((a, b) => Number(BigInt(a.id) - BigInt(b.id))).slice(-50) }));
            if (event.type === 'commentary' && event.commentary.loopId === current?.match.loopId) setResources(previous => ({ ...previous, commentary: mergeResources(previous.commentary, [event.commentary], event.commentary.loopId).sort((a, b) => a.seq - b.seq).slice(-50) }));
            if (event.type === 'summary' && event.summary.loopId === current?.match.loopId) setResources(previous => ({ ...previous, summaries: mergeResources(previous.summaries, [event.summary], event.summary.loopId).sort((a, b) => a.innings - b.innings) }));
            if (event.type === 'ready') {
              if (event.seq !== current?.match.seq) { socket?.close(); return; }
              failures = 0; setError(null); setRevision(value => value + 1); void refreshResources();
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
  }, [attempt, resourceAttempt]);
  return { resources, resourceError, resourceLoading, refreshResources: () => setResourceAttempt(value => value + 1), snapshot, error, lastSynced, revision, retry: () => setAttempt(value => value + 1) };
}
