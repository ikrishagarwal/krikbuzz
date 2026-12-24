import { expect, test, vi } from 'vitest';
const sdk = vi.hoisted(() => ({ signup: vi.fn(), login: vi.fn(), clients: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: (...args: unknown[]) => {
  sdk.clients(...args); return { auth: { signUp: sdk.signup, signInWithPassword: sdk.login } };
} }));
import { createApp } from './app.js';
import { initialMatch } from '@krikbuzz/shared';
test('credential endpoints create request-isolated sessions and load stored role', async () => {
  const session = { access_token: 'token', refresh_token: 'refresh', expires_at: 2000000000, expires_in: 3600 };
  const result = { data: { session, user: { id: 'fan', email: 'fan@example.com' } }, error: null };
  sdk.signup.mockResolvedValue(result); sdk.login.mockResolvedValue(result);
  const app = createApp({ config: { supabaseUrl: 'https://auth.example.com', supabasePublishableKey: 'public' }, auth: { getUser: async () => 'fan' }, store: {
    ready: async () => {}, snapshot: async () => ({ match: initialMatch(), recentDeliveries: [], updatedAt: '' }),
    profile: async () => ({ userId: 'fan', name: 'Fan', role: 'fan' }),
  } });
  try {
    const credentials = { email: 'fan@example.com', password: 'password-123' };
    const signup = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { ...credentials, name: 'Fan', role: 'admin' } });
    expect(signup.json()).toEqual({ token: 'token', refresh_token: 'refresh', expires_at: 2000000000, expires_in: 3600, user: { id: 'fan', email: credentials.email, name: 'Fan', role: 'fan' } });
    expect(sdk.signup).toHaveBeenCalledWith({ ...credentials, options: { data: { name: 'Fan' } } });
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials });
    expect(login.json().token).toBe('token'); expect(sdk.clients).toHaveBeenCalledTimes(2);
    expect(sdk.clients.mock.calls[0]![2]).toEqual({ auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    sdk.signup.mockResolvedValueOnce({ data: { ...result.data, session: null }, error: null });
    expect((await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { ...credentials, name: 'Fan' } })).statusCode).toBe(503);
    sdk.login.mockResolvedValueOnce({ data: {}, error: { message: 'secret provider response' } });
    const rejected = await app.inject({ method: 'POST', url: '/api/auth/login', payload: credentials });
    expect(rejected.statusCode).toBe(401); expect(rejected.body).not.toContain('secret');
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} })).statusCode).toBe(422);
  } finally { await app.close(); }
});
