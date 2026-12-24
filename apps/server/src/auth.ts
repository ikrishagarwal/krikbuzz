import { createClient } from '@supabase/supabase-js';
import type { PublicConfig } from '@krikbuzz/shared';

export interface AuthVerifier { getUser(token: string): Promise<string | null> }
export function publicConfig(): PublicConfig {
  return { supabaseUrl: process.env.SUPABASE_URL ?? '', supabasePublishableKey: process.env.SUPABASE_PUBLISHABLE_KEY ?? '' };
}
export function createAuthVerifier(config: PublicConfig): AuthVerifier | undefined {
  if (!config.supabaseUrl || !config.supabasePublishableKey) return;
  const client = createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { async getUser(token) {
    const { data, error } = await client.auth.getUser(token);
    return error ? null : data.user?.id ?? null;
  } };
}

export async function authenticateCredentials(config: PublicConfig, mode: 'signup' | 'login', body: unknown, store?: import('./store.js').MatchStore) {
  const input = body as { email?: unknown; password?: unknown; name?: unknown } | null;
  const fail = (message: string, statusCode: number): never => { throw Object.assign(new Error(message), { statusCode }); };
  if (!input || typeof input.email !== 'string' || input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email) ||
    typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128 ||
    (mode === 'signup' && (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 80))) return fail('Invalid credentials', 422);
  if (!config.supabaseUrl || !config.supabasePublishableKey) return fail('Auth unavailable', 503);
  // Each credential request owns its client and session; roles come exclusively from Postgres.
  const client = createClient(config.supabaseUrl, config.supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const credentials = { email: input.email, password: input.password };
  const result = mode === 'signup' ? await client.auth.signUp({ ...credentials, options: { data: { name: String(input.name).trim() } } }) : await client.auth.signInWithPassword(credentials);
  if (result.error) return fail('Authentication failed', mode === 'signup' ? 422 : 401);
  const { session, user } = result.data;
  if (!session || !user) return fail('Demo auth requires immediate-token signup; check email confirmation configuration', 503);
  const profile = await store?.profile?.(user.id);
  if (!profile) return fail('Profile unavailable', 503);
  return { token: session.access_token, refresh_token: session.refresh_token, expires_at: session.expires_at, expires_in: session.expires_in,
    user: { id: user.id, email: user.email ?? input.email, name: profile.name, role: profile.role } };
}
