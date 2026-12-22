import { expect, test } from 'vitest';
import { createApp } from './app.js';
import { initialMatch } from './engine.js';

test('process health is available without database credentials', async () => {
  const app = createApp();
  try {
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok', service: 'krikbuzz-live' });
  } finally { await app.close(); }
});

test('readiness and match respond 503 when database is not configured', async () => {
  const app = createApp();
  try {
    expect((await app.inject('/api/ready')).statusCode).toBe(503);
    expect((await app.inject('/api/matches/demo')).statusCode).toBe(503);
  } finally { await app.close(); }
});

test('snapshot is returned without caching when database is ready', async () => {
  const snapshot = { match: initialMatch(), recentDeliveries: [], updatedAt: new Date().toISOString() };
  const app = createApp({ store: { ready: async () => {}, snapshot: async () => snapshot } });
  try {
    expect((await app.inject('/api/ready')).statusCode).toBe(200);
    const response = await app.inject('/api/matches/demo');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual(snapshot);
    expect((await app.inject('/api/matches/unknown')).statusCode).toBe(404);
  } finally { await app.close(); }
});

test('database failures do not expose internal error details', async () => {
  const fail = async (): Promise<never> => { throw new Error('private database detail'); };
  const app = createApp({ store: { ready: fail, snapshot: fail } });
  try {
    for (const url of ['/api/ready', '/api/matches/demo']) {
      const response = await app.inject(url);
      expect(response.statusCode).toBe(503);
      expect(response.body).not.toContain('private');
    }
    expect((await app.inject('/api/health')).statusCode).toBe(200);
  } finally { await app.close(); }
});
