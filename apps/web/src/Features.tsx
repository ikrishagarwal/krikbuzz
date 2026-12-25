import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import type { AuthState } from './useAuth';

export const bonusEnabled = import.meta.env.VITE_BONUS_FEATURES !== 'false';

export async function disablePush(token: string) {
  const response = await fetch('/api/matches/demo/push-subscriptions', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) throw new Error('Could not disable notifications. Please try again before logging out.');
  const registration = await navigator.serviceWorker?.getRegistration();
  await (await registration?.pushManager?.getSubscription())?.unsubscribe();
}

export function Features({ auth }: { auth: AuthState }) {
  const [update, setUpdate] = useState<(() => void) | null>(null);
  const [status, setStatus] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  useEffect(() => {
    const apply = registerSW({
      onNeedRefresh: () =>
        setUpdate(() => () => {
          navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
          void apply(true);
        }),
    });
    const connectivity = () => setOnline(navigator.onLine);
    window.addEventListener('online', connectivity);
    window.addEventListener('offline', connectivity);
    return () => {
      window.removeEventListener('online', connectivity);
      window.removeEventListener('offline', connectivity);
    };
  }, []);

  useEffect(() => {
    if (!supported) return;
    let disposed = false;
    void navigator.serviceWorker.getRegistration().then(async r => {
      const subscription = await r?.pushManager.getSubscription();
      if (!disposed) setEnabled(!!subscription && !!auth.session);
    });
    return () => {
      disposed = true;
    };
  }, [supported, auth.session]);

  async function toggle() {
    if (!auth.session) return;
    setBusy(true);
    try {
      if (enabled) {
        await disablePush(auth.session.access_token);
        setEnabled(false);
        setStatus('Wicket notifications disabled.');
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setStatus('Notifications denied. Change your browser permission settings to enable them.');
        return;
      }
      const config = (await fetch('/api/push/config').then(r => r.json())) as { publicKey: string };
      if (!config.publicKey) throw new Error('Wicket notifications are not configured.');
      const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Install or reload the app to enable notifications.')), 7000),
        ),
      ]);
      const decoded = atob(config.publicKey.replace(/-/g, '+').replace(/_/g, '/'));
      const key = Uint8Array.from(decoded, c => c.charCodeAt(0));
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
      const response = await fetch('/api/matches/demo/push-subscriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription),
      });
      if (!response.ok) {
        await subscription.unsubscribe();
        throw new Error('Could not enable wicket notifications.');
      }
      setEnabled(true);
      setStatus('Wicket notifications enabled.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Notifications unavailable.');
    } finally {
      setBusy(false);
    }
  }

  if (!bonusEnabled) {
    return update ? (
      <p className="status-note" role="status">
        A new version is ready. <button type="button" onClick={update}>Update and reload</button>
      </p>
    ) : null;
  }

  return (
    <section className="programme-panel" aria-label="App and notifications">
      {update && (
        <p className="status-note" role="status">
          A new version is ready. Reload to apply it.{' '}
          <button type="button" className="inline-retry" onClick={update}>
            Update and reload
          </button>
        </p>
      )}
      <div className="panel-header">
        <h3>Wicket notifications</h3>
        <span className="panel-meta">{enabled ? 'Active' : 'Off'}</span>
      </div>
      {!supported ? (
        <p className="muted">This browser does not support push notifications.</p>
      ) : (
        <>
          <p className="muted">Receive a notification when a wicket falls. Sign in to enable.</p>
          <button
            type="button"
            className="btn-secondary"
            disabled={!auth.session || !online || busy}
            onClick={() => void toggle()}
          >
            {enabled ? 'Disable wicket notifications' : 'Enable wicket notifications'}
          </button>
          {Notification.permission === 'denied' && (
            <p className="muted">Notification permission is denied in browser settings.</p>
          )}
        </>
      )}
      {status && (
        <p className="status-note" role="status">
          {status}
        </p>
      )}
    </section>
  );
}
