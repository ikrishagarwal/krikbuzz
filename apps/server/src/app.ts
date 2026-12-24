import { metrics } from './metrics.js';
import { moderate } from './ai.js';
import { SlidingWindow, plainText, wordListAllows } from './community.js';
import { attachRealtime } from './realtime.js';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { createAuthVerifier, authenticateCredentials, publicConfig, type AuthVerifier } from './auth.js';
import type { FastifyRequest } from 'fastify';
import { PREDICTION_BUCKETS, type PredictionBucket } from '@krikbuzz/shared';
import type { DeliveryInput, PublicConfig, HealthResponse } from '@krikbuzz/shared';
import type { MatchStore } from './store.js';

export function createApp(options: { store?: MatchStore; staticRoot?: string; auth?: AuthVerifier; config?: PublicConfig } = {}) {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error('Request failed; internal details omitted.');
    return reply.code(status).send({ message: status >= 500 ? 'Service unavailable. Please try again.' : (error as Error).message });
  });
  const config = options.config ?? publicConfig();
  const auth = options.auth ?? createAuthVerifier(config);
  for (const mode of ['signup', 'login'] as const) app.post(`/api/auth/${mode}`, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return authenticateCredentials(config, mode, request.body, options.store);
  });
  app.get('/api/matches', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store) return reply.code(503).send({ message: 'Match unavailable' });
    return { matches: [(await options.store.snapshot()).match] };
  });
  app.get<{ Params: { id: string }; Querystring: { since?: string } }>('/api/matches/:id/balls', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (request.params.id !== 'demo') return reply.code(404).send({ message: 'Match not found' });
    const raw = request.query.since;
    if (raw === undefined || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) return reply.code(422).send({ message: 'Invalid cursor' });
    if (!options.store?.replay) return reply.code(503).send({ message: 'Match unavailable' });
    let cursor = Number(raw); let highWater: number | undefined; const balls = [];
    while (true) {
      const page = await options.store.replay(cursor);
      if (cursor > page.seq || cursor < page.oldest - 1) return reply.code(422).send({ message: 'Cursor unavailable' });
      highWater ??= page.seq;
      balls.push(...page.deliveries.filter(ball => ball.seq <= highWater!)); if (!page.deliveries.length || page.deliveries.at(-1)!.seq >= highWater) break;
      cursor = page.deliveries.at(-1)!.seq;
    }
    return { balls };
  });
  app.get('/api/config', async () => config);
  async function authenticate(request: FastifyRequest) {
    const bearer = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
    let userId: string | null = null;
    if (bearer && auth) {
      try { userId = await auth.getUser(bearer); } catch { /* Fail closed. */ }
    }
    if (!userId) throw Object.assign(new Error('Sign in required'), { statusCode: 401 });
    const profile = await options.store?.profile?.(userId);
    if (!profile) throw Object.assign(new Error('Profile unavailable'), { statusCode: 403 });
    return profile;
  }
  app.get('/api/me', async (request, reply) => { reply.header('Cache-Control', 'no-store'); return authenticate(request); });
  app.get('/api/push/config', async () => ({ publicKey: options.store?.push?.publicKey ?? '' }));
  app.post('/api/matches/demo/push-subscriptions', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const profile = await authenticate(request);
    if (!options.store?.push) return reply.code(503).send({ message: 'Push unavailable' });
    return options.store.push.subscribe(profile.userId, request.body);
  });
  app.delete('/api/matches/demo/push-subscriptions', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const profile = await authenticate(request);
    if (!options.store?.push) return reply.code(503).send({ message: 'Push unavailable' });
    const endpoint = (request.body as { endpoint?: unknown } | null)?.endpoint;
    if (endpoint !== undefined && typeof endpoint !== 'string') return reply.code(422).send({ message: 'Invalid endpoint' });
    return options.store.push.unsubscribe(profile.userId, endpoint as string | undefined);
  });
  app.post('/api/matches/demo/simulate', async (request, reply) => {
    const profile = await authenticate(request);
    if (profile.role !== 'admin') return reply.code(403).send({ message: 'Admin access required' });
    const input = request.body as DeliveryInput | null;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).sort().join(',') !== 'extraType,extras,runsBat,wicket') {
      return reply.code(422).send({ message: 'Unsupported delivery input' });
    }
    if (!options.store?.simulate) return reply.code(503).send({ message: 'Match unavailable' });
    const delivery = await options.store.simulate(input);
    if (!delivery) return reply.code(409).send({ message: 'Match busy; try again' });
    return delivery;
  });
  app.get('/api/matches/demo/prediction-window', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store?.window) return reply.code(503).send({ message: 'Match unavailable' });
    return options.store.window();
  });
  app.get('/api/matches/demo/leaderboard', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store?.leaderboard) return reply.code(503).send({ message: 'Match unavailable' });
    return options.store.leaderboard();
  });
  app.get('/api/matches/demo/predictions/me', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const profile = await authenticate(request);
    if (!options.store?.predictions) return reply.code(503).send({ message: 'Match unavailable' });
    return options.store.predictions(profile.userId);
  });
  app.post('/api/matches/demo/predictions', async (request, reply) => {
    const profile = await authenticate(request);
    const input = request.body as { loopId?: number; innings: number; over: number; bucket: PredictionBucket } | null;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !['bucket,innings,over', 'bucket,innings,loopId,over'].includes(Object.keys(input).sort().join(',')) ||
        (input.loopId !== undefined && (!Number.isSafeInteger(input.loopId) || input.loopId < 1)) || ![1, 2].includes(input.innings) ||
        !Number.isInteger(input.over) || input.over < 1 || input.over > 20 || !PREDICTION_BUCKETS.includes(input.bucket)) {
      return reply.code(422).send({ message: 'Invalid prediction input' });
    }
    if (!options.store?.predict) return reply.code(503).send({ message: 'Match unavailable' });
    return reply.code(201).send(await options.store.predict(profile.userId, input));
  });
  app.get('/api/matches/demo/commentary', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store?.commentary) return reply.code(503).send({ message: 'Commentary unavailable' });
    return options.store.commentary();
  });
  app.get('/api/matches/demo/summaries', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store?.summaries) return reply.code(503).send({ message: 'Summaries unavailable' });
    return options.store.summaries();
  });
  const askLimiter = new SlidingWindow(10, 60000);
  app.post('/api/matches/demo/ask', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const profile = await authenticate(request);
    const retry = askLimiter.take(profile.userId);
    if (retry) return reply.header('Retry-After', retry).code(429).send({ message: 'Please wait before asking again.' });
    const question = plainText((request.body as { question?: unknown } | null)?.question, 300);
    if (!question) return reply.code(422).send({ message: 'Enter a question of 1–300 characters.' });
    if (!options.store?.ask) return reply.code(503).send({ message: 'Ask unavailable' });
    return options.store.ask(question);
  });
  const chatLimiter = new SlidingWindow(5, 10000);
  app.get('/api/matches/demo/chat', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!options.store?.chat) return reply.code(503).send({ message: 'Chat unavailable' });
    return options.store.chat();
  });
  app.post('/api/matches/demo/chat', async (request, reply) => {
    const profile = await authenticate(request);
    const retry = chatLimiter.take(profile.userId);
    if (retry) return reply.header('Retry-After', retry).code(429).send({ message: 'Please wait before posting again.' });
    const text = plainText((request.body as { text?: unknown } | null)?.text, 500);
    if (!text || !wordListAllows(text)) return reply.code(422).send({ message: 'Use 1–500 characters without prohibited language.' });
    const moderation = await moderate(text);
    if (moderation === 'unavailable') return reply.code(503).send({ message: 'Moderation unavailable. Your message has not been posted.' });
    if (moderation === 'rejected') return reply.code(422).send({ message: 'This message was not approved.' });
    if (!options.store?.postChat) return reply.code(503).send({ message: 'Chat unavailable' });
    return reply.code(201).send(await options.store.postChat(profile, text));
  });
  const closeRealtime = attachRealtime(app.server, options.store);
  app.addHook('preClose', closeRealtime);
  if (process.env.ACK_PROBE_ENABLED === 'true') app.get('/api/diagnostics/realtime', async () => ({ ...metrics }));
  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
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
