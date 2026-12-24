import { metrics } from './metrics.js';
import { createApp } from './app.js';
import { fileURLToPath } from 'node:url';
import { createPool } from './database.js';
import { PostgresMatchStore } from './store.js';
import { startSimulator } from './simulator.js';

const pool = process.env.DATABASE_URL ? createPool(process.env.DATABASE_URL) : undefined;
const store = pool ? new PostgresMatchStore(pool) : undefined;
const app = createApp({
  store,
  staticRoot: process.env.NODE_ENV === 'production'
    ? fileURLToPath(new URL('../../web/dist/', import.meta.url)) : undefined,
});
pool?.on('error', () => app.log.error('Idle database connection failed; requests will retry.'));
let stopSimulator: (() => Promise<void>) | undefined;
if (store) {
  await store.seed();
  store.startEnrichment();
  store.push.start();
  if (process.env.SIMULATOR_ENABLED !== 'false') {
    stopSimulator = startSimulator(() => store.tick(), () => { metrics.deliveryFailures++; app.log.error('Simulator database tick failed; retrying.'); });
  }
} else {
  app.log.warn('DATABASE_URL is missing. Health is available; match endpoints return 503.');
}
app.addHook('onClose', async () => { await stopSimulator?.(); await store?.push.stop(); await store?.flushBackground(); await pool?.end(); });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: process.env.HOST ?? '0.0.0.0' });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close(); });
}
