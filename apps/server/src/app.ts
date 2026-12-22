import Fastify from 'fastify';
import type { HealthResponse } from '@krikbuzz/shared';

export function createApp() {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok', service: 'krikbuzz-live',
  }));
  return app;
}
