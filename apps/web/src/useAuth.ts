import { useEffect, useState } from 'react';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { Profile, PublicConfig } from '@krikbuzz/shared';

export function useAuth() {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    let authClient: SupabaseClient | undefined;
    void fetch('/api/config').then(async response => {
      if (!response.ok) throw new Error('Sign in unavailable');
      const config = await response.json() as PublicConfig;
      if (disposed) return;
      if (!config.supabaseUrl || !config.supabasePublishableKey) { setError('Sign in is not configured.'); return; }
      authClient = createClient(config.supabaseUrl, config.supabasePublishableKey);
      setClient(authClient);
      const subscription = authClient.auth.onAuthStateChange((_event, next) => { if (!disposed) setSession(next); });
      unsubscribe = () => subscription.data.subscription.unsubscribe();
    }).catch(() => { if (!disposed) setError('Sign in is currently unavailable.'); });
    return () => { disposed = true; unsubscribe?.(); authClient?.auth.stopAutoRefresh(); };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setProfile(null);
    if (session) void fetch('/api/me', { headers: { Authorization: `Bearer ${session.access_token}` }, signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load your profile. Please sign in again.');
        const next = await response.json() as Profile;
        if (!controller.signal.aborted) setProfile(next);
      }).catch(error => { if (!controller.signal.aborted) setError(String(error.message)); });
    return () => controller.abort();
  }, [session]);
  return { client, session, profile, error };
}
export type AuthState = ReturnType<typeof useAuth>;
