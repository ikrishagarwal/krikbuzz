// Opt-in end-to-end test against real LOCAL Supabase Auth, never a hosted account.
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { expect, test } from 'vitest';
import { createApp } from '../src/app.js';
import { PostgresMatchStore } from '../src/store.js';

const url = process.env.SUPABASE_URL ?? '';
const key = process.env.SUPABASE_PUBLISHABLE_KEY ?? '';
const database = process.env.DATABASE_URL ?? '';
if (!url || !database || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !['localhost', '127.0.0.1'].includes(new URL(database).hostname)) {
  throw new Error('Real Auth checks require a disposable local Supabase stack.');
}
test('real signup, login, refresh, authenticated chat and Ask, fan denial, and admin simulation', async () => {
  const auth = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const pool = new pg.Pool({ connectionString: database, ssl: false });
  const store = new PostgresMatchStore(pool);
  await store.seed();
  const app = createApp({ store, config: { supabaseUrl: url, supabasePublishableKey: key } });
  let userId: string | undefined;
  try {
    const email = `release-${Date.now()}@example.com`;
    const password = `Local-${Date.now()}-Test!`;
    const signup = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email, password, name: 'Auth test', role: 'admin' } });
    expect(signup.statusCode).toBe(200);
    userId = signup.json().user.id;
    expect(signup.json().user.role).toBe('fan');
    expect(signup.json().token).toBeTruthy();
    expect((await auth.auth.setSession({ access_token: signup.json().token, refresh_token: signup.json().refresh_token })).error).toBeNull();
    await auth.auth.signOut();
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });
    expect(login.statusCode).toBe(200);
    expect((await auth.auth.setSession({ access_token: login.json().token, refresh_token: login.json().refresh_token })).error).toBeNull();
    const refresh = await auth.auth.refreshSession();
    expect(refresh.error).toBeNull();
    const headers = { authorization: `Bearer ${refresh.data.session!.access_token}` };
    expect((await app.inject({ url: '/api/me', headers })).json().role).toBe('fan');
    const chat = await app.inject({ url: '/api/matches/demo/chat', method: 'POST', headers, payload: { text: 'A fine opening spell' } });
    expect(chat.statusCode).toBe(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY ? 201 : 503);
    if (chat.statusCode === 201) {
    expect(chat.json()).toMatchObject({ userId, name: 'Auth test', text: 'A fine opening spell' });
    expect((await app.inject({ url: '/api/matches/demo/chat' })).json()).toContainEqual(chat.json());
    }
    const ask = await app.inject({ url: '/api/matches/demo/ask', method: 'POST', headers, payload: { question: 'What is the current score?' } });
    expect(ask.statusCode).toBe(200);
    expect(ask.json()).toMatchObject({ status: 'answered' });
    expect(ask.json().text).toMatch(/^Innings [12]: \d+\/\d+ in/);
    for (const resource of ['chat', 'ask']) expect((await app.inject({ url: `/api/matches/demo/${resource}`, method: 'POST', payload: {} })).statusCode).toBe(401);
    const payload = { runsBat: 0, extras: 0, extraType: 'none', wicket: null };
    expect((await app.inject({ url: '/api/matches/demo/simulate', method: 'POST', headers, payload })).statusCode).toBe(403);
    await pool.query("UPDATE public.profiles SET role = 'admin' WHERE user_id = $1", [userId]);
    expect((await app.inject({ url: '/api/matches/demo/simulate', method: 'POST', headers, payload })).statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', headers: { authorization: 'Bearer invalid' } })).statusCode).toBe(401);
    expect((await auth.auth.signOut()).error).toBeNull();
  } finally {
    if (userId) await pool.query('DELETE FROM auth.users WHERE id = $1', [userId]);
    await app.close(); await pool.end();
  }
}, 30000);
