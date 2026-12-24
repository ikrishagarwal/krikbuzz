import { expect, test, vi } from 'vitest';
import { createApp } from './app.js';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';

test('ps.md contracts accept exact bodies and expose required fields', async () => {
  const first = applyDelivery(initialMatch(), { runsBat: 4, extras: 0, extraType: 'none', wicket: null });
  const predict = vi.fn(async (_user, input) => ({ ...input, loopId: 1, userId: 'fan', matchId: 'demo', status: 'pending' as const, points: 0 }));
  const app = createApp({ auth: { getUser: async () => 'fan' }, store: {
    ready: async () => {}, snapshot: async () => ({ match: first.state, recentDeliveries: [first.delivery], updatedAt: '' }),
    profile: async () => ({ userId: 'fan', name: 'Fan', role: 'fan' }), predict,
    replay: async since => ({ oldest: 1, seq: 1, deliveries: since === 0 ? [first.delivery] : [] }),
    ask: async () => ({ answer: 'Aarav Shah is the top scorer with 4 runs.', text: 'Aarav Shah is the top scorer with 4 runs.', status: 'answered', seq: 1, loopId: 1, innings: 1 }),
  } });
  const headers = { authorization: 'Bearer valid' };
  try {
    expect((await app.inject('/api/health')).json()).toEqual({ status: 'ok' });
    expect((await app.inject('/api/matches')).json()).toEqual({ matches: [first.state] });
    expect((await app.inject('/api/matches/demo/balls?since=0')).json()).toEqual({ balls: [first.delivery] });
    expect((await app.inject('/api/matches/unknown/balls?since=0')).statusCode).toBe(404);
    for (const cursor of ['', '-1', '1.1', '9007199254740992', 'abc', '2']) expect((await app.inject(`/api/matches/demo/balls?since=${cursor}`)).statusCode).toBe(422);
    const payload = { innings: 1, over: 1, bucket: '0-5' };
    expect((await app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers, payload })).statusCode).toBe(201);
    expect(predict).toHaveBeenCalledWith('fan', payload);
    expect((await app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers, payload: { ...payload, role: 'admin' } })).statusCode).toBe(422);
    const answer = await app.inject({ method: 'POST', url: '/api/matches/demo/ask', headers, payload: { question: 'Who is the top scorer?' } });
    expect(answer.json().answer).toBe(answer.json().text);
  } finally { await app.close(); }
});
