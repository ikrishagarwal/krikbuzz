import { expect, test } from 'vitest';
import { SlidingWindow, plainText, wordListAllows } from './community.js';
test('rolling limiter reserves attempts synchronously and expires at boundary', () => {
  let now = 0; const limiter = new SlidingWindow(5, 10000, () => now);
  expect(Array.from({ length: 6 }, () => limiter.take('a'))).toEqual([0, 0, 0, 0, 0, 10]);
  expect(limiter.take('b')).toBe(0); now = 10000; expect(limiter.take('a')).toBe(0);
});
test('normalizes text before word-list moderation and enforces plain text length', () => {
  expect(wordListAllows(plainText('ｆｕｃｋ', 500)!)).toBe(false);
  expect(plainText('a'.repeat(501), 500)).toBeNull();
  expect(plainText('hi\u0000', 500)).toBeNull();
  expect(plainText(' hello ', 500)).toBe('hello');
});

import { createApp } from './app.js';
import { initialMatch } from './engine.js';
import { moderationAi } from './ai.js';
import { vi } from 'vitest';
const profile = { userId: 'fan', name: 'Trusted fan', role: 'fan' as const };
test('chat authenticates, counts rejected attempts concurrently, and only persists approved text', async () => {
  const approved = vi.spyOn(moderationAi, 'generate').mockResolvedValue({ allowed: true });
  const postChat = vi.fn(async (_profile, text) => ({ id: '1', matchId: 'demo', userId: 'fan', name: 'Trusted fan', text, createdAt: '' }));
  const app = createApp({ auth: { getUser: async token => token === 'valid' ? 'fan' : null }, store: {
    ready: async () => {}, snapshot: async () => ({ match: initialMatch(), recentDeliveries: [], updatedAt: '' }), profile: async () => profile, postChat,
  } });
  const send = (text: string, authenticated = true) => app.inject({ method: 'POST', url: '/api/matches/demo/chat', headers: authenticated ? { authorization: 'Bearer valid' } : {}, payload: { text, name: 'Impostor' } });
  try {
    expect((await send('hello', false)).statusCode).toBe(401);
    const results = await Promise.all(['hello', 'fuck', 'hi', '', 'welcome', 'sixth'].map(text => send(text)));
    expect(results.map(r => r.statusCode)).toEqual([201, 422, 201, 422, 201, 429]);
    expect(results[5]!.headers['retry-after']).toBeDefined();
    expect(postChat).toHaveBeenCalledTimes(3); expect(postChat.mock.calls[0]![0]).toEqual(profile);
  } finally { approved.mockRestore(); await app.close(); }
});
test('moderation rejects abuse and fails closed when providers are unavailable', async () => {
  const generate = vi.spyOn(moderationAi, 'generate').mockResolvedValueOnce({ allowed: false }).mockResolvedValueOnce(null);
  const postChat = vi.fn(async (_profile, text) => ({ id: '1', matchId: 'demo', userId: 'fan', name: 'Trusted fan', text, createdAt: '' }));
  const app = createApp({ auth: { getUser: async () => 'fan' }, store: { ready: async () => {}, snapshot: async () => ({ match: initialMatch(), recentDeliveries: [], updatedAt: '' }), profile: async () => profile, postChat } });
  try {
    const send = () => app.inject({ method: 'POST', url: '/api/matches/demo/chat', headers: { authorization: 'Bearer valid' }, payload: { text: 'hello' } });
    expect((await send()).statusCode).toBe(422); expect(postChat).not.toHaveBeenCalled();
    expect((await send()).statusCode).toBe(503); expect(postChat).not.toHaveBeenCalled();
  } finally { generate.mockRestore(); await app.close(); }
});
