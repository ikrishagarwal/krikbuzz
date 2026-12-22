import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import type { Delivery, StreamEvent } from '@krikbuzz/shared';
import type { MatchStore } from './store.js';

export function attachRealtime(server: Server, store?: MatchStore) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const raw = url.searchParams.get('since');
    if (url.pathname !== '/ws' || url.searchParams.get('matchId') !== 'demo' ||
        raw === null || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || !store?.replay || !store.subscribe) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); return;
    }
    wss.handleUpgrade(request, socket, head, ws => {
      let cursor = Number(raw);
      let replaying = true;
      let alive = true;
      let buffer: Delivery[] = [];
      const send = (event: StreamEvent) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > 256 * 1024) { ws.terminate(); return; }
        ws.send(JSON.stringify(event));
      };
      const ball = (delivery: Delivery) => {
        if (delivery.seq <= cursor) return;
        if (delivery.seq !== cursor + 1) { send({ type: 'resync_required' }); ws.close(); return; }
        cursor = delivery.seq;
        send({ type: 'ball', delivery });
        send({ type: 'prediction_window', loopId: delivery.loopId, seq: delivery.seq });
        send({ type: 'leaderboard', loopId: delivery.loopId, seq: delivery.seq });
      };
      // Subscribe synchronously before the first history read.
      const unsubscribe = store.subscribe!(delivery => {
        if (replaying) {
          if (buffer.length >= 4096) { send({ type: 'resync_required' }); ws.terminate(); }
          else buffer.push(delivery);
        } else ball(delivery);
      });
      const unsubscribeSupplementary = store.subscribeSupplementary?.(event => send(event));
      const heartbeat = setInterval(() => {
        if (!alive) { ws.terminate(); return; }
        alive = false; ws.ping(); send({ type: 'heartbeat' });
      }, 15000);
      heartbeat.unref();
      ws.on('pong', () => { alive = true; });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => { clearInterval(heartbeat); unsubscribe(); unsubscribeSupplementary?.(); buffer = []; });
      void store.replay!(cursor).then(history => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (cursor > history.seq || cursor < history.oldest - 1 || history.deliveries.length > 4096) {
          send({ type: 'resync_required' }); ws.close(); return;
        }
        for (const delivery of history.deliveries) ball(delivery);
        for (const delivery of buffer.sort((a, b) => a.seq - b.seq)) ball(delivery);
        buffer = []; replaying = false;
        send({ type: 'ready', seq: cursor });
      }).catch(() => { send({ type: 'resync_required' }); ws.close(); });
    });
  });
  return async () => {
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
  };
}
