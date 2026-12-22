import { expect, test } from 'vitest';
import { createApp } from './app.js';
import { initialMatch, type Profile } from '@krikbuzz/shared';

test('protected routes reject invalid credentials and authorize from stored roles only', async () => {
  let profile: Profile = { userId: 'fan', name: 'Fan', role: 'fan' };
  let simulations = 0;
  const app = createApp({
    config: { supabaseUrl: '', supabasePublishableKey: '' },
    auth: { getUser: async token => token === 'valid' ? 'fan' : null },
    store: { ready: async () => {}, snapshot: async () => ({ match: initialMatch(), recentDeliveries: [], updatedAt: '' }),
      profile: async () => profile, simulate: async () => { simulations++; return null; } },
  });
  const payload = { runsBat: 4, extras: 0, extraType: 'none', wicket: null };
  const request = (token?: string, body: Record<string, unknown> = payload) => app.inject({ method: 'POST', url: '/api/matches/demo/simulate', payload: body,
    headers: token ? { authorization: `Bearer ${token}` } : {} });
  try {
    expect((await request()).statusCode).toBe(401);
    expect((await request('invalid')).statusCode).toBe(401);
    expect((await request('expired')).statusCode).toBe(401);
    expect((await request('valid')).statusCode).toBe(403);
    expect(simulations).toBe(0);
    expect((await app.inject({ url: '/api/me', headers: { authorization: 'Bearer valid' } })).json()).toEqual(profile);
    profile = { ...profile, role: 'admin' };
    expect((await request('valid', {})).statusCode).toBe(422);
    expect((await request('valid')).statusCode).toBe(409);
    expect(simulations).toBe(1);
    expect((await app.inject('/api/config')).json()).toEqual({ supabaseUrl: '', supabasePublishableKey: '' });
    expect((await app.inject('/api/matches/demo')).statusCode).toBe(200);
  } finally { await app.close(); }
});
test('Auth provider errors fail closed', async () => {
  const app = createApp({ auth: { getUser: async () => { throw new Error('provider down'); } } });
  try { expect((await app.inject({ url: '/api/me', headers: { authorization: 'Bearer valid' } })).statusCode).toBe(401); }
  finally { await app.close(); }
});
