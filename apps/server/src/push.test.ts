import { expect, test, vi, afterEach } from 'vitest';
import type { Pool } from 'pg';
import * as webpush from 'web-push';
vi.mock('web-push', () => ({ sendNotification: vi.fn() }));
import { PushService, validateSubscription } from './push.js';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/opaque', keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } };
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
test('accepts supported public HTTPS push providers and rejects unsafe destinations', () => {
  expect(validateSubscription(subscription)).toBe(true);
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://fcm.googleapis.com.evil.test/x', 'https://user:pass@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x']) expect(validateSubscription({ ...subscription, endpoint })).toBe(false);
  expect(validateSubscription({ ...subscription, keys: { auth: 'x' } })).toBe(false);
});
test('only wickets enqueue durable jobs using the scoring transaction', async () => {
  const service = new PushService({} as Pool); const client = { query: vi.fn() };
  const ball = applyDelivery(initialMatch(), { runsBat: 0, extras: 0, extraType: 'none', wicket: 'caught' }).delivery;
  await service.enqueue(client as never, { ...ball, wicket: null }); expect(client.query).not.toHaveBeenCalled();
  await service.enqueue(client as never, ball);
  expect(client.query.mock.calls[0]![0]).toContain('ON CONFLICT DO NOTHING');
  expect(JSON.parse(client.query.mock.calls[0]![1][1]).tag).toBe('demo:1');
});
test.each([404,410,429,503])('expired destinations removed and transient status %s retried with bounded backoff', async status => {
  vi.stubEnv('VAPID_PUBLIC_KEY', 'public'); vi.stubEnv('VAPID_PRIVATE_KEY', 'private'); vi.stubEnv('VAPID_SUBJECT','mailto:demo@example.com');
  vi.spyOn(webpush, 'sendNotification').mockRejectedValue({ statusCode: status });
  const job = { match_id: 'demo', seq: 1, subscription_id: 2, subscription, payload: { tag: 'demo:1' }, expires_at: new Date(Date.now()+60000), attempts: 20 };
  const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [job] }).mockResolvedValue({ rows: [] });
  await new PushService({ query } as unknown as Pool).drain();
  expect(query.mock.calls[0]![0]).toContain('expires_at <= now()');
  expect(query.mock.calls[2]![0]).toContain(status === 404 || status === 410 ? 'DELETE FROM public.push_subscriptions' : 'attempts = attempts + 1');
  if (status === 429 || status === 503) expect(query.mock.calls[2]![1][3]).toBe(120);
});

test('subscriptions enforce ownership and removal is scoped to the authenticated user', async () => {
  vi.stubEnv('VAPID_PUBLIC_KEY','public'); vi.stubEnv('VAPID_PRIVATE_KEY','private'); vi.stubEnv('VAPID_SUBJECT','mailto:demo@example.com');
  const query = vi.fn().mockResolvedValueOnce({rowCount:0}).mockResolvedValueOnce({rowCount:1}).mockResolvedValue({rowCount:1});
  const push = new PushService({query} as unknown as Pool);
  await expect(push.subscribe('other-user',subscription)).rejects.toMatchObject({statusCode:409});
  expect(query.mock.calls[0]![0]).toContain('push_subscriptions.user_id = EXCLUDED.user_id');
  expect(await push.subscribe('owner',subscription)).toEqual({subscribed:true});
  await push.unsubscribe('owner',subscription.endpoint);
  expect(query.mock.calls[2]![1]).toEqual(['owner',subscription.endpoint]);
});
