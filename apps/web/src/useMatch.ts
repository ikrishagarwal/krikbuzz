import { loadScore, saveScore } from './offline';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isMatchSnapshot, applyStreamDelivery, mergeResources, type ChatMessage, type Commentary, type InningsSummary, type MatchSnapshot, type StreamEvent } from '@krikbuzz/shared';

type Resources = { chat: ChatMessage[]; commentary: Commentary[]; summaries: InningsSummary[] };
export type ResourceName = keyof Resources;
type RequestState = { loading: boolean; error: string };
export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';
const names: ResourceName[] = ['chat', 'commentary', 'summaries'];
const initialRequests = Object.fromEntries(names.map(name => [name, { loading: true, error: '' }])) as Record<ResourceName, RequestState>;

export function useMatch() {
  const [resources, setResources] = useState<Resources>({ chat: [], commentary: [], summaries: [] });
  const [requests, setRequests] = useState(initialRequests);
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null);
  const [connection, setConnection] = useState<ConnectionState>('connecting');
  const [error, setError] = useState<string | null>(null);
  const [lastSynced, setLastSynced] = useState<Date | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  const current = useRef<MatchSnapshot | null>(null);
  const pending = useRef<Partial<Record<ResourceName, AbortController>>>({});
  const mergeChat = useCallback((messages: ChatMessage[]) => {
    setResources(previous => ({ ...previous, chat: mergeResources(previous.chat, messages)
      .sort((a, b) => a.id === b.id ? 0 : BigInt(a.id) < BigInt(b.id) ? -1 : 1).slice(-50) }));
  }, []);
  const refreshResources = useCallback((only?: ResourceName) => {
    const loop = current.current?.match.loopId;
    if (!loop) return;
    for (const name of only ? [only] : names) {
      pending.current[name]?.abort();
      const controller = new AbortController();
      pending.current[name] = controller;
      setRequests(previous => ({ ...previous, [name]: { loading: true, error: '' } }));
      void (async () => {
        try {
          const response = await fetch(`/api/matches/demo/${name}`, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]) });
          if (!response.ok) throw new Error('Resource unavailable');
          const data: unknown = await response.json();
          if (!Array.isArray(data)) throw new Error('Invalid resource response');
          if (controller.signal.aborted || current.current?.match.loopId !== loop) return;
          if (name === 'chat') mergeChat(data as ChatMessage[]);
          if (name === 'commentary') setResources(previous => ({ ...previous, commentary: mergeResources(previous.commentary, data as Commentary[], loop).sort((a, b) => a.seq - b.seq).slice(-50) }));
          if (name === 'summaries') setResources(previous => ({ ...previous, summaries: mergeResources(previous.summaries, data as InningsSummary[], loop).sort((a, b) => a.innings - b.innings) }));
          setRequests(previous => ({ ...previous, [name]: { loading: false, error: '' } }));
        } catch {
          if (!controller.signal.aborted && current.current?.match.loopId === loop) setRequests(previous => ({ ...previous, [name]: { loading: false, error: `${name === 'chat' ? 'Chat' : name === 'commentary' ? 'Commentary' : 'Summaries'} could not refresh. Try again.` } }));
        }
      })();
    }
  }, [mergeChat]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;
    let failures = 0;
    let lastMessage = Date.now();
    const controller = new AbortController();
    const publish = () => {
      if (disposed) return;
      const receivedAt = new Date().toISOString();
      setSnapshot(current.current); setLastSynced(new Date(receivedAt));
      if (current.current) void saveScore(current.current, receivedAt);
      const loopId = current.current?.match.loopId;
      if (loopId) setResources(previous => ({ ...previous,
        commentary: previous.commentary.filter(item => item.loopId === loopId),
        summaries: previous.summaries.filter(item => item.loopId === loopId) }));
    };
    const reconnect = () => {
      if (disposed) return;
      if (!navigator.onLine) { setConnection('offline'); setError('You’re offline. Reconnect to get the latest score.'); return; }
      setConnection('reconnecting'); setError('Connection interrupted. Reconnecting…');
      clearTimeout(timer);
      const delay = Math.min(30000, 500 * 2 ** Math.min(failures++, 6)) * (0.75 + Math.random() * 0.5);
      timer = setTimeout(() => { void connect(); }, delay);
    };
    async function connect() {
      if (disposed) return;
      if (!navigator.onLine) { reconnect(); return; }
      setConnection(current.current ? 'reconnecting' : 'connecting');
      try {
        if (!current.current) {
          const response = await fetch('/api/matches/demo', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]) });
          if (!response.ok) throw new Error('Match unavailable');
          const next = await response.json() as MatchSnapshot;
          if (!isMatchSnapshot(next)) throw new Error('Invalid snapshot');
          if (disposed) return;
          current.current = next; publish();
        }
        socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/ws?matchId=demo&since=${current.current.match.seq}`);
        lastMessage = Date.now();
        socket.onmessage = message => {
          if (disposed) return;
          lastMessage = Date.now();
          try {
            const event = JSON.parse(String(message.data)) as StreamEvent;
            if (event.type === 'resync_required') { current.current = null; socket?.close(); return; }
            if (event.type === 'ball' && current.current) {
              if (event.seq !== event.delivery.seq) throw new Error('Invalid event sequence');
              const loop = current.current.match.loopId;
              current.current = applyStreamDelivery(current.current, event.delivery); publish();
              if (current.current.match.loopId !== loop) refreshResources();
            }
            if (event.type === 'chat') mergeChat([event.message]);
            if (event.type === 'commentary' && event.commentary.loopId === current.current?.match.loopId) setResources(previous => ({ ...previous, commentary: mergeResources(previous.commentary, [event.commentary], event.commentary.loopId).sort((a, b) => a.seq - b.seq).slice(-50) }));
            if (event.type === 'summary' && event.summary.loopId === current.current?.match.loopId) setResources(previous => ({ ...previous, summaries: mergeResources(previous.summaries, [event.summary], event.summary.loopId).sort((a, b) => a.innings - b.innings) }));
            if (event.type === 'ready') {
              if (event.seq !== current.current?.match.seq) { current.current = null; socket?.close(); return; }
              failures = 0; setConnection('live'); setError(null); setRevision(value => value + 1); refreshResources();
            }
            if (event.type === 'prediction_window' || event.type === 'leaderboard') setRevision(value => value + 1);
          } catch { current.current = null; socket?.close(); }
        };
        socket.onclose = reconnect;
        socket.onerror = () => socket?.close();
      } catch { reconnect(); }
    }
    void (async () => {
      if (!current.current) {
        const saved = await loadScore();
        if (disposed) return;
        if (saved) { current.current = saved.snapshot; setSnapshot(saved.snapshot); setLastSynced(new Date(saved.receivedAt)); }
      }
      await connect();
    })();
    const watchdog = setInterval(() => { if (socket && Date.now() - lastMessage > 45000) socket.close(); }, 5000);
    const online = () => setAttempt(value => value + 1);
    const offline = () => { clearTimeout(timer); setConnection('offline'); setError('You’re offline. Reconnect to get the latest score.'); if (socket) { socket.onclose = null; socket.close(); } };
    window.addEventListener('online', online); window.addEventListener('offline', offline);
    return () => {
      disposed = true; clearTimeout(timer); clearInterval(watchdog); controller.abort();
      for (const request of Object.values(pending.current)) request?.abort();
      if (socket) { socket.onclose = null; socket.close(); }
      window.removeEventListener('online', online); window.removeEventListener('offline', offline);
    };
  }, [attempt, refreshResources, mergeChat]);
  return { resources, requests, refreshResources, mergeChat, snapshot, connection, error, lastSynced, revision, retry: () => setAttempt(value => value + 1) };
}
