import { attachRealtime } from './realtime.js';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import type { HealthResponse } from '@krikbuzz/shared';
import type { MatchStore } from './store.js';

export function createApp(options: { store?: MatchStore; staticRoot?: string } = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const closeRealtime = attachRealtime(app.server, options.store);
  app.addHook('preClose', closeRealtime);
  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok', service: 'krikbuzz-live',
  }));
  app.get('/api/ready', async (_request, reply) => {
    try {
      if (!options.store) throw new Error('Database not configured');
      await options.store.ready();
      return { status: 'ready' };
    } catch {
      return reply.code(503).send({ status: 'unavailable', message: 'Match database is unavailable.' });
    }
  });
  app.get('/api/matches/demo', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      if (!options.store) throw new Error('Database not configured');
      return await options.store.snapshot();
    } catch {
      return reply.code(503).send({ message: 'Match is unavailable. Please try again.' });
    }
  });
  if (options.staticRoot) {
    app.register(fastifyStatic, { root: options.staticRoot, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api') || request.url.startsWith('/assets/') || request.url.startsWith('/ws')) {
        return reply.code(404).send({ message: 'Not found' });
      }
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  }
  return app;
}
