import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import type { AuthState } from './useAuth';
export function Features({ auth: _auth }: { auth: AuthState }) {
  const [update, setUpdate] = useState<(() => void) | null>(null);
  useEffect(() => {
    const apply = registerSW({ onNeedRefresh: () => setUpdate(() => () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      void apply(true);
    }) });
  }, []);
  return update ? <p role="status">A new version is ready. <button onClick={update}>Update and reload</button></p> : null;
}
