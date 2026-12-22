import { expect, test } from 'vitest';
import { WebSocket } from 'ws';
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
