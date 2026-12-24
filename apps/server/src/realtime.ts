import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import type { Delivery, StreamEvent } from '@krikbuzz/shared';
import { metrics, acknowledge } from './metrics.js';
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
      let overflow = false;
      const liveProbeSequences = new Set<number>();
      const probe = process.env.ACK_PROBE_ENABLED === 'true' && url.searchParams.get('ack') === '1';
      const send = (event: StreamEvent) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        if (ws.bufferedAmount > 256 * 1024) { metrics.disconnectedClients++; ws.terminate(); return; }
        ws.send(JSON.stringify(event));
      };
      const ball = (delivery: Delivery) => {
        if (delivery.seq <= cursor) return;
        if (delivery.seq !== cursor + 1) { send({ type: 'resync_required' }); ws.close(); return; }
        cursor = delivery.seq;
        if (probe && !replaying) { liveProbeSequences.add(delivery.seq); if (liveProbeSequences.size > 100) liveProbeSequences.delete(liveProbeSequences.values().next().value!); }
        send({ type: 'ball', seq: delivery.seq, delivery });
        send({ type: 'prediction_window', loopId: delivery.loopId, seq: delivery.seq });
        send({ type: 'leaderboard', loopId: delivery.loopId, seq: delivery.seq });
      };
      // Subscribe synchronously before the first history read.
      const unsubscribe = store.subscribe!(delivery => {
        if (replaying) {
          if (buffer.length >= 4096) { buffer = []; overflow = true; }
          else if (!overflow) buffer.push(delivery);
        } else ball(delivery);
      });
      const unsubscribeSupplementary = store.subscribeSupplementary?.(event => send(event));
      const heartbeat = setInterval(() => {
        if (!alive) { ws.terminate(); return; }
        alive = false; ws.ping(); send({ type: 'heartbeat' });
      }, 15000);
      heartbeat.unref();
      ws.on('message', raw => {
        if (!probe) return;
        try { const event = JSON.parse(String(raw)); if (event.type === 'ack' && Number.isSafeInteger(event.seq) && liveProbeSequences.delete(event.seq)) acknowledge(ws, event.seq); } catch { /* Ignore invalid probes. */ }
      });
      ws.on('pong', () => { alive = true; });
      ws.on('error', () => ws.terminate());
      ws.on('close', () => { clearInterval(heartbeat); unsubscribe(); unsubscribeSupplementary?.(); buffer = []; });
      void (async () => {
        const started = performance.now();
        const recover = async (highWater?: number) => {
          let page = await store.replay!(cursor);
          const target = highWater ?? page.seq;
          if (cursor > page.seq || cursor < page.oldest - 1) throw new Error('Unavailable cursor');
          while (cursor < target && ws.readyState === WebSocket.OPEN) {
            const before = cursor;
            for (const delivery of page.deliveries) if (delivery.seq <= target) ball(delivery);
            if (before === cursor) throw new Error('Incomplete history');
            if (cursor < target) page = await store.replay!(cursor);
          }
        };
        await recover();
        // If the bounded live buffer overflowed, persisted history remains authoritative.
        while (overflow && ws.readyState === WebSocket.OPEN) { overflow = false; buffer = []; await recover(); }
        if (ws.readyState !== WebSocket.OPEN) return;
        for (const delivery of buffer.sort((a, b) => a.seq - b.seq)) ball(delivery);
        buffer = []; replaying = false;
        metrics.replayRecoveryMs = performance.now() - started;
        send({ type: 'ready', seq: cursor });
      })().catch(() => { send({ type: 'resync_required' }); ws.close(); });
    });
  });
  return async () => {
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>(resolve => wss.close(() => resolve()));
  };
}
