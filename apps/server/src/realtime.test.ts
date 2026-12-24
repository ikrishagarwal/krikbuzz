import { expect, test, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { createApp } from './app.js';
import { applyDelivery, initialMatch, type Delivery, type Replay } from '@krikbuzz/shared';

const input = { runsBat: 1, extras: 0, extraType: 'none', wicket: null } as const;
test('subscribes before replay, deduplicates concurrent publication, and fans out to 50 clients', async () => {
  let state = initialMatch();
  const history: Delivery[] = [];
  const listeners = new Set<(ball: Delivery) => void>();
  const emit = () => {
    const next = applyDelivery(state, input); state = next.state; history.push(next.delivery);
    for (const listener of listeners) listener(next.delivery);
  };
  let concurrent = true;
  const store = {
    ready: async () => {},
    snapshot: async () => ({ match: state, recentDeliveries: history, updatedAt: '' }),
    subscribe: (listener: (ball: Delivery) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    replay: async (since: number): Promise<Replay> => {
      if (concurrent) { concurrent = false; emit(); }
      return { seq: state.seq, oldest: 1, deliveries: history.filter(ball => ball.seq > since) };
    },
  };
  const app = createApp({ store });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  const clients: WebSocket[] = [];
  const messages: { type: string; delivery?: Delivery }[][] = [];
  try {
    await Promise.all(Array.from({ length: 50 }, (_, i) => new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=0`);
      clients.push(ws); messages[i] = [];
      ws.on('error', reject);
      ws.on('message', data => {
        const event = JSON.parse(String(data)); messages[i]!.push(event);
        if (event.type === 'ready') resolve();
      });
    })));
    for (const events of messages) expect(events.filter(event => event.type === 'ball').map(event => event.delivery!.seq)).toEqual([1]);
    const started = performance.now();
    const received = clients.map(ws => new Promise<void>(resolve => ws.once('message', () => resolve())));
    emit(); await Promise.all(received);
    expect(performance.now() - started).toBeLessThan(1000);
    for (const events of messages) expect(events.filter(event => event.type === 'ball').map(event => event.delivery!.seq)).toEqual([1, 2]);
  } finally { for (const ws of clients) ws.terminate(); await app.close(); }
  expect(listeners.size).toBe(0);
});

test.each([{ since: '0', oldest: 4, seq: 5 }, { since: '6', oldest: 1, seq: 5 }])('requires snapshot for unavailable cursor $since', async ({ since, oldest, seq }) => {
  const app = createApp({ store: { ready: async () => {}, snapshot: async () => { throw new Error(); },
    subscribe: () => () => {}, replay: async () => ({ oldest, seq, deliveries: [] }) } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=${since}`);
  try {
    expect(await new Promise(resolve => ws.once('message', data => resolve(JSON.parse(String(data)))))).toEqual({ type: 'resync_required' });
  } finally { ws.terminate(); await app.close(); }
});

test('slow clients disconnect and release their subscription', async () => {
  const original = WebSocketServer.prototype.handleUpgrade;
  const spy = vi.spyOn(WebSocketServer.prototype, 'handleUpgrade').mockImplementation(function (this: WebSocketServer, request, socket, head, callback) {
    original.call(this, request, socket, head, (ws, ...rest) => {
      Object.defineProperty(ws, 'bufferedAmount', { get: () => 300000 });
      callback(ws, ...rest);
    });
  });
  let subscribed = 0;
  const app = createApp({ store: { ready: async () => {}, snapshot: async () => { throw new Error(); },
    subscribe: () => { subscribed++; return () => { subscribed--; }; },
    replay: async () => ({ oldest: 1, seq: 0, deliveries: [] }) } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=0`);
  try {
    await new Promise(resolve => ws.once('close', resolve));
    await vi.waitFor(() => expect(subscribed).toBe(0));
  } finally { spy.mockRestore(); ws.terminate(); await app.close(); }
});

test('recovers overflow from persisted pages across more than 4096 deliveries', async () => {
  let listener: ((ball: Delivery) => void) | undefined;
  let finish: ((history: Replay) => void) | undefined;
  const delivery = applyDelivery(initialMatch(), input).delivery;
  const history = Array.from({ length: 5100 }, (_, i) => ({ ...delivery, seq: i + 1 }));
  let first = true;
  const app = createApp({ store: { ready: async () => {}, snapshot: async () => { throw new Error(); },
    subscribe: callback => { listener = callback; return () => {}; },
    replay: async since => {
      if (first) { first = false; return new Promise(resolve => { finish = resolve; }); }
      return { oldest: 1, seq: 5100, deliveries: history.filter(d => d.seq > since).slice(0,500) };
    } } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=0`);
  const seen: number[] = [];
  try {
    const ready = new Promise<void>((resolve, reject) => ws.on('message', raw => {
      const event = JSON.parse(String(raw));
      if (event.type === 'ball') { expect(event.seq).toBe(event.delivery.seq); seen.push(event.seq); }
      if (event.type === 'ready') resolve(); if (event.type === 'resync_required') reject(new Error('Unexpected resync'));
    }));
    await new Promise(resolve => ws.once('open', resolve));
    for (const ball of history) listener!(ball);
    finish!({ oldest: 1, seq: 0, deliveries: [] });
    await ready;
    expect(seen).toEqual(history.map(d => d.seq));
  } finally { ws.terminate(); await app.close(); }
});

test('heartbeats disconnect a client that does not answer ping', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const app = createApp({ store: { ready: async () => {}, snapshot: async () => { throw new Error(); },
    subscribe: () => () => {}, replay: async () => ({ oldest: 1, seq: 0, deliveries: [] }) } });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=0`, { autoPong: false });
  try {
    await new Promise(resolve => ws.once('message', resolve));
    const closed = new Promise(resolve => ws.once('close', resolve));
    await vi.advanceTimersByTimeAsync(30000);
    await closed;
  } finally { vi.useRealTimers(); ws.terminate(); await app.close(); }
});

test('missing and malformed cursors are rejected before subscription', async () => {
  const app = createApp();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as { port: number };
  try {
    for (const query of ['matchId=demo', 'matchId=demo&since=-1', 'matchId=other&since=0']) {
      const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?${query}`);
      await new Promise<void>((resolve, reject) => {
        ws.on('unexpected-response', (_request, response) => {
          expect(response.statusCode).toBe(400); response.resume(); ws.terminate(); resolve();
        });
        ws.on('error', () => {});
        ws.on('open', () => reject(new Error('Unexpected upgrade')));
      });
    }
  } finally { await app.close(); }
});
