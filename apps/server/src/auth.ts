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
