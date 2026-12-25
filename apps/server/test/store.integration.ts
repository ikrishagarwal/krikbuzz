import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { WebSocket } from 'ws';
import type { StreamEvent } from '@krikbuzz/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrate } from '../src/migrations.js';
import { PostgresMatchStore } from '../src/store.js';
import { initialMatch } from '../src/engine.js';
import { metrics as realtimeMetrics } from '../src/metrics.js';
import { createApp } from '../src/app.js';
import { renderCommentary } from '../src/commentary.js';

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString || new URL(connectionString).pathname !== '/krikbuzz_test') {
  throw new Error('Set TEST_DATABASE_URL to a disposable database named krikbuzz_test. These tests clear its match and auth tables.');
}
const pool = new pg.Pool({ connectionString, max: 10 });
const store = new PostgresMatchStore(pool);
const migrations = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));

beforeAll(async () => {
  await pool.query(await readFile(fileURLToPath(new URL('../../../scripts/local-auth.sql', import.meta.url)), 'utf8'));
  await migrate(pool, migrations);
  await migrate(pool, migrations); // Migration history makes re-runs safe.
});
beforeEach(async () => {
  await pool.query('TRUNCATE public.balls, public.matches, public.profiles, auth.users CASCADE');
  await store.seed();
});
afterEach(async () => { await store.flushBackground(); });
afterAll(async () => { await pool.end(); });

describe('database match pipeline', () => {
  test('seeding is idempotent and does not reset a running match', async () => {
    await store.tick();
    await store.seed();
    expect((await store.snapshot()).match.seq).toBe(1);
  });
  test('concurrent producers append only one ball and respect the persisted interval', async () => {
    const other = new PostgresMatchStore(pool);
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => i % 2 ? store.tick() : other.tick()));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.tick()).toBeNull();
    const snapshot = await store.snapshot();
    expect(snapshot.match.seq).toBe(1);
    expect(snapshot.recentDeliveries).toHaveLength(1);
    expect(snapshot.recentDeliveries[0]!.scoreAfter).toMatchObject({ runs: snapshot.match.scorecards[0].runs });
  });
  test('releases the transaction lock after a tick', async () => {
    await store.tick();
    const result = await pool.query('SELECT pg_try_advisory_xact_lock(20261221, 2) AS acquired');
    expect(result.rows[0].acquired).toBe(true);
  });
  test('rolls back the ball when updating match state fails', async () => {
    await pool.query(`CREATE FUNCTION public.reject_test_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected failure'; END $$`);
    await pool.query('CREATE TRIGGER reject_test_update BEFORE UPDATE ON public.matches FOR EACH ROW EXECUTE FUNCTION public.reject_test_update()');
    try {
      await expect(store.tick()).rejects.toThrow('injected failure');
      expect((await store.snapshot()).match.seq).toBe(0);
      expect(Number((await pool.query('SELECT count(*) FROM public.balls')).rows[0].count)).toBe(0);
    } finally {
      await pool.query('DROP TRIGGER reject_test_update ON public.matches');
      await pool.query('DROP FUNCTION public.reject_test_update()');
    }
    expect((await store.tick())!.seq).toBe(1);
  });
  test('new database connections resume persisted state after restart', async () => {
    await store.tick();
    await pool.query("UPDATE public.matches SET next_ball_at = now() - interval '1 second'");
    const restartedPool = new pg.Pool({ connectionString });
    try {
      const restarted = new PostgresMatchStore(restartedPool);
      await restarted.seed();
      expect((await restarted.tick())!.seq).toBe(2);
      expect((await restarted.snapshot()).recentDeliveries.map(ball => ball.seq)).toEqual([1, 2]);
    } finally { await restartedPool.end(); }
  });
  test('new loops retain globally sequenced history', async () => {
    const completed = initialMatch(30, 2);
    completed.status = 'completed';
    await pool.query("UPDATE public.matches SET state = $1, seq = 30, loop_id = 2 WHERE id = 'demo'", [JSON.stringify(completed)]);
    const ball = await store.tick();
    expect(ball).toMatchObject({ seq: 31, loopId: 3 });
    expect((await store.snapshot()).match).toMatchObject({ seq: 31, loopId: 3 });
  });
  test('snapshots contain the last 12 deliveries in chronological order', async () => {
    for (let i = 0; i < 15; i++) {
      await pool.query("UPDATE public.matches SET next_ball_at = now() - interval '1 second'");
      await store.tick();
    }
    const snapshot = await store.snapshot();
    expect(snapshot.match.seq).toBe(15);
    expect(snapshot.recentDeliveries.map(ball => ball.seq)).toEqual(Array.from({ length: 12 }, (_, i) => i + 4));
  });
  test('real database snapshot is served by the API', async () => {
    await store.tick();
    const app = createApp({ store });
    try {
      expect((await app.inject('/api/ready')).statusCode).toBe(200);
      expect((await app.inject('/api/matches/demo')).json().match.seq).toBe(1);
    } finally { await app.close(); }
  });
});

describe('profile and public data policies', () => {
  const user = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';

  beforeEach(async () => {
    await pool.query(`INSERT INTO auth.users (id, raw_user_meta_data) VALUES
      ($1, '{"name":"A fan","role":"admin"}'), ($2, '{"name":"Another fan"}')`, [user, other]);
  });

  test('signup metadata cannot grant admin privileges', async () => {
    expect((await pool.query('SELECT role FROM public.profiles WHERE user_id = $1', [user])).rows[0].role).toBe('fan');
  });
  test('a fan can read and rename only their own profile', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
      expect((await client.query('SELECT user_id FROM public.profiles')).rows).toEqual([{ user_id: user }]);
      expect((await client.query("UPDATE public.profiles SET name = 'New name' WHERE user_id = $1", [user])).rowCount).toBe(1);
      expect((await client.query("UPDATE public.profiles SET name = 'Changed' WHERE user_id = $1", [other])).rowCount).toBe(0);
      await client.query('ROLLBACK');
    } finally { client.release(); }
  });
  test('a fan cannot update their role', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user]);
      await expect(client.query("UPDATE public.profiles SET role = 'admin' WHERE user_id = $1", [user])).rejects.toThrow('permission denied');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  test('clients cannot alter migration history', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE authenticated');
      await expect(client.query('DELETE FROM public.schema_migrations')).rejects.toThrow('permission denied');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  test('anonymous users can read match data but cannot write it or read profiles', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      expect((await client.query('SELECT id FROM public.matches')).rows).toEqual([{ id: 'demo' }]);
      expect((await client.query('SELECT seq FROM public.balls')).rows).toEqual([]);
      await expect(client.query('SELECT * FROM public.profiles')).rejects.toThrow('permission denied');
      await client.query('ROLLBACK');
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      await expect(client.query("UPDATE public.matches SET seq = 100 WHERE id = 'demo'")).rejects.toThrow('permission denied');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});

describe('predictions and ordered publication', () => {
  const user = '00000000-0000-0000-0000-000000000011';
  const other = '00000000-0000-0000-0000-000000000012';
  const dot = { runsBat: 0, extras: 0, extraType: 'none', wicket: null } as const;
  const choice = { loopId: 1, innings: 1, over: 2, bucket: '0-5' } as const;
  async function setState(state: ReturnType<typeof initialMatch>) {
    await pool.query("UPDATE public.matches SET state = $1, seq = $2, loop_id = $3 WHERE id = 'demo'", [JSON.stringify(state), state.seq, state.loopId]);
  }
  beforeEach(async () => {
    await pool.query(`INSERT INTO auth.users (id, raw_user_meta_data) VALUES
      ($1, '{"name":"Zed"}'), ($2, '{"name":"Amy"}')`, [user, other]);
    const started = initialMatch(); started.scorecards[0].legalBalls = 1; await setState(started);
  });
  test('duplicate submissions are serialized and direct client writes are prohibited', async () => {
    const results = await Promise.allSettled([store.predict(user, choice), store.predict(user, choice)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason.statusCode).toBe(409);
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query('SET LOCAL ROLE authenticated');
      await expect(client.query(`INSERT INTO public.predictions (user_id, match_id, loop_id, innings, "over", bucket)
        VALUES ($1, 'demo', 1, 1, 3, '0-5')`, [user])).rejects.toThrow('permission denied');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  test.each(['wide', 'no_ball'] as const)('first %s closes window without advancing legal balls', async extraType => {
    const state = initialMatch(); state.scorecards[0].legalBalls = 6;
    await setState(state);
    expect((await store.window()).over).toBe(2);
    await store.simulate({ ...dot, extras: 1, extraType });
    expect((await store.window()).over).toBe(3);
    await expect(store.predict(user, choice)).rejects.toMatchObject({ statusCode: 409 });
  });
  test('submission racing first delivery is accepted before the row lock or rejected after it', async () => {
    const state = initialMatch(); state.scorecards[0].legalBalls = 6; await setState(state);
    const results = await Promise.allSettled([
      store.predict(user, choice), store.simulate({ ...dot, extras: 1, extraType: 'wide' }),
    ]);
    expect(results[1]!.status).toBe('fulfilled');
    if (results[0]!.status === 'rejected') expect(results[0]!.reason.statusCode).toBe(409);
    expect((await store.predictions(user)).length).toBe(results[0]!.status === 'fulfilled' ? 1 : 0);
    await expect(store.predict(other, choice)).rejects.toMatchObject({ statusCode: 409 });
  });
  test.each([5, 6, 10, 11])('settles %i runs with boundaries, extras, and stable awards', async runs => {
    await store.predict(user, { ...choice, bucket: runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+' });
    const state = initialMatch(); state.scorecards[0].legalBalls = 6; await setState(state);
    await store.simulate({ ...dot, extras: 1, extraType: 'wide' });
    let remaining = runs - 1;
    for (let i = 0; i < 6; i++) {
      const runsBat = Math.min(6, remaining); remaining -= runsBat;
      await store.simulate({ ...dot, runsBat });
    }
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
    await store.simulate(dot);
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
    expect((await store.leaderboard()).entries[0]).toMatchObject({ name: 'Zed', points: 10 });
  });
  test('settles a partial final over and voids the unstarted next over', async () => {
    await store.predict(user, choice);
    const state = initialMatch(); state.scorecards[0].legalBalls = 6; state.scorecards[0].wickets = 9;
    await setState(state);
    await store.simulate({ ...dot, extras: 1, extraType: 'wide' });
    await store.predict(other, { ...choice, over: 3 });
    await store.simulate({ ...dot, wicket: 'caught' });
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
    expect((await store.predictions(other))[0]).toMatchObject({ status: 'void', points: 0 });
  });
  test('settles a chase ending on an illegal delivery', async () => {
    const state = initialMatch(); state.innings = 2; state.target = 1; state.scorecards[1].legalBalls = 6;
    await setState(state);
    await store.predict(user, { ...choice, innings: 2 });
    await store.simulate({ ...dot, extras: 1, extraType: 'wide' });
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
    expect(await store.window()).toMatchObject({ open: true, loopId: 2, innings: 1, over: 1 });
  });
  test('loop scores are isolated and historical predictions are retained', async () => {
    await store.predict(user, choice);
    const state = initialMatch(); state.status = 'completed'; await setState(state);
    await store.simulate(dot);
    expect((await store.predictions(user))).toEqual([]);
    expect((await store.leaderboard()).entries).toEqual([]);
    await store.predict(user, { ...choice, loopId: 2 });
    const next = (await store.snapshot()).match; next.status = 'completed'; await setState(next);
    await store.simulate(dot);
    expect((await pool.query('SELECT loop_id FROM public.predictions')).rows).toEqual([{ loop_id: 1 }, { loop_id: 2 }]);
  });
  test('leaderboard breaks ties by name then ID and limits results to ten', async () => {
    await store.predict(user, choice); await store.predict(other, choice);
    expect((await store.leaderboard()).entries.map(entry => entry.name)).toEqual(['Amy', 'Zed']);
    await pool.query("UPDATE public.profiles SET name = 'Same'");
    expect((await store.leaderboard()).entries.map(entry => entry.userId)).toEqual([user, other]);
  });
  test('limits leaderboard output to ten participants', async () => {
    for (let i = 20; i < 32; i++) {
      const id = `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`;
      await pool.query('INSERT INTO auth.users (id) VALUES ($1)', [id]);
      await store.predict(id, choice);
    }
    expect((await store.leaderboard()).entries).toHaveLength(10);
  });
  test('repeated settlement cannot replace an existing award', async () => {
    await store.predict(user, choice);
    const state = initialMatch(); state.scorecards[0].legalBalls = 11; await setState(state);
    const delivery = (await store.simulate(dot))!;
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
    await pool.query('UPDATE public.balls SET runs_bat = 6, extras = 6');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await store['settlePredictions'](client, (await store.snapshot()).match, delivery);
      await client.query('COMMIT');
    } finally { client.release(); }
    expect((await store.predictions(user))[0]).toMatchObject({ status: 'settled', points: 10 });
  });
  test('50 clients receive 30 committed deliveries in order and ten recover from their cursors', async () => {
    const previousProbe = process.env.ACK_PROBE_ENABLED; process.env.ACK_PROBE_ENABLED = 'true';
    realtimeMetrics.ackSamples = 0; realtimeMetrics.ackMaxMs = 0; realtimeMetrics.ackOverOneSecond = 0;
    const published = new Map<number, number>();
    const samples: number[] = [];
    const stop = store.subscribe(ball => published.set(ball.seq, performance.now()));
    const app = createApp({ store });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address() as { port: number };
    const clients: WebSocket[] = [];
    const seen = Array.from({ length: 50 }, () => [] as number[]);
    const connect = (i: number, since: number) => new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${address.port}/ws?matchId=demo&since=${since}&ack=1`);
      clients[i] = ws; ws.on('error', reject);
      let replaying = true;
      ws.on('message', data => {
        const event = JSON.parse(String(data)) as StreamEvent;
        if (event.type === 'ready') { replaying = false; resolve(); }
        if (event.type === 'resync_required') reject(new Error('Unexpected cursor loss'));
        if (event.type === 'ball') {
          seen[i]!.push(event.delivery.seq);
          if (!replaying) { samples.push(performance.now() - published.get(event.delivery.seq)!); ws.send(JSON.stringify({ type: 'ack', seq: event.seq })); }
        }
      });
    });
    try {
      await Promise.all(seen.map((_, i) => connect(i, 0)));
      for (let seq = 1; seq <= 30; seq++) {
        if (seq === 11) await Promise.all(clients.slice(0, 10).map(ws => new Promise<void>(resolve => { ws.once('close', () => resolve()); ws.close(); })));
        expect((await store.simulate(dot))!.seq).toBe(seq);
        await expect.poll(() => seen.slice(seq >= 11 && seq <= 15 ? 10 : 0).every(events => events.at(-1) === seq)).toBe(true);
        if (seq === 15) await Promise.all(seen.slice(0, 10).map((events, i) => connect(i, events.at(-1)!)));
      }
      const expected = Array.from({ length: 30 }, (_, i) => i + 1);
      for (const events of seen) expect(events).toEqual(expected);
      samples.sort((a, b) => a - b);
      expect(samples).toHaveLength(1450);
      expect(samples.every(value => Number.isFinite(value) && value >= 0 && value < 1000)).toBe(true);
      await expect.poll(() => realtimeMetrics.ackSamples).toBe(1450);
      expect(realtimeMetrics.ackOverOneSecond).toBe(0); expect(realtimeMetrics.ackMaxMs).toBeLessThan(1000);
      const metrics = {
        beforeCommitAcknowledgement: { samples: realtimeMetrics.ackSamples, maxMs: realtimeMetrics.ackMaxMs, allUnderOneSecond: true },
        clients: 50, deliveries: 30, recoveredClients: 10, recoveredDeliveries: 50,
        samples: samples.length, median: samples[Math.floor(samples.length / 2)],
        p95: samples[Math.ceil(samples.length * 0.95) - 1], max: samples.at(-1),
        timing: 'store post-commit publication observer to active-client receipt; replay excluded',
      };
      await mkdir('test-results', { recursive: true });
      await writeFile('test-results/realtime-local.json', JSON.stringify(metrics, null, 2) + '\n');
      console.info('LOCAL_POST_COMMIT_PUBLICATION_LATENCY_MS', JSON.stringify(metrics));
    } finally { if (previousProbe === undefined) delete process.env.ACK_PROBE_ENABLED; else process.env.ACK_PROBE_ENABLED = previousProbe; stop(); for (const ws of clients) ws.terminate(); await app.close(); }
  }, 30000);
  test('publishes after commit, manual delivery resets deadline, and replay survives restart', async () => {
    const seen: number[] = [];
    const checks: Promise<unknown>[] = [];
    const unsubscribe = store.subscribe(ball => {
      seen.push(ball.seq);
      checks.push(pool.query('SELECT seq FROM public.matches').then(result => expect(Number(result.rows[0].seq)).toBeGreaterThanOrEqual(ball.seq)));
    });
    try {
      const deliveries = await Promise.all([store.simulate(dot), store.simulate(dot)]);
      await Promise.all(checks);
      expect(seen).toEqual([1, 2]); expect(deliveries.map(d => d!.seq)).toEqual([1, 2]);
      expect(await store.tick()).toBeNull();
      const restarted = new PostgresMatchStore(pool);
      expect((await restarted.replay(0)).deliveries.map(ball => ball.seq)).toEqual([1, 2]);
    } finally { unsubscribe(); }
  });
  test('prediction API validates input, authenticates, returns conflicts, and exposes public resources', async () => {
    const app = createApp({ store, auth: { getUser: async token => token === 'valid' ? user : null } });
    const headers = { authorization: 'Bearer valid' };
    try {
      expect((await app.inject('/api/matches/demo/prediction-window')).json()).toMatchObject({ open: true, over: 2 });
      expect((await app.inject('/api/matches/demo/leaderboard')).statusCode).toBe(200);
      expect((await app.inject('/api/matches/demo/predictions/me')).statusCode).toBe(401);
      expect((await app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers, payload: {} })).statusCode).toBe(422);
      expect((await app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers, payload: choice })).statusCode).toBe(201);
      expect((await app.inject({ method: 'POST', url: '/api/matches/demo/predictions', headers, payload: choice })).statusCode).toBe(409);
      expect((await app.inject({ url: '/api/matches/demo/predictions/me', headers })).json()).toHaveLength(1);
    } finally { await app.close(); }
  });
});

describe('chat, grounded Ask, commentary, and summaries', () => {
  const user = '00000000-0000-0000-0000-000000000071';
  const dot = { runsBat: 0, extras: 0, extraType: 'none', wicket: null } as const;
  test('chat publishes only committed rows, caps history, survives loops, and denies client writes', async () => {
    await pool.query('INSERT INTO auth.users (id) VALUES ($1)', [user]);
    const profile = (await store.profile(user))!;
    const checks: Promise<unknown>[] = [];
    const stop = store.subscribeSupplementary(event => {
      if (event.type === 'chat') checks.push(pool.query('SELECT id FROM public.chat_messages WHERE id = $1', [event.message.id]).then(r => expect(r.rowCount).toBe(1)));
    });
    try { await store.postChat(profile, 'A match to follow'); await Promise.all(checks); } finally { stop(); }
    await pool.query(`INSERT INTO public.chat_messages (match_id, user_id, name, text)
      SELECT 'demo', $1, 'fan', 'message ' || n FROM generate_series(1, 501) n`, [user]);
    await store.postChat(profile, 'latest');
    expect((await store.chat())).toHaveLength(50);
    expect((await store.chat()).at(-1)!.text).toBe('latest');
    expect(Number((await pool.query('SELECT count(*) FROM public.chat_messages')).rows[0].count)).toBe(500);
    const state = initialMatch(); state.status = 'completed';
    await pool.query("UPDATE public.matches SET state = $1 WHERE id = 'demo'", [JSON.stringify(state)]);
    await store.simulate(dot); await store.flushBackground();
    expect((await store.chat())).toHaveLength(50);
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query('SET LOCAL ROLE authenticated');
      await expect(client.query("INSERT INTO public.chat_messages (match_id, user_id, name, text) VALUES ('demo', $1, 'x', 'x')", [user])).rejects.toThrow('permission denied');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  test('local commentary persists, existing entries survive recovery, and events follow the ball', async () => {
    const events: string[] = [];
    const stopBall = store.subscribe(() => events.push('ball'));
    const stopExtra = store.subscribeSupplementary(event => events.push(event.type));
    try {
      const delivery = (await store.simulate(dot))!; await store.flushBackground();
      expect(events).toEqual(['ball', 'commentary']);
      expect((await store.commentary())[0]!.text).toBe(renderCommentary(delivery));
      expect((await pool.query('SELECT commentary FROM public.balls WHERE seq = $1', [delivery.seq])).rows[0].commentary).toBe(renderCommentary(delivery));
      await pool.query("UPDATE public.balls SET commentary = 'Existing commentary' WHERE seq = $1", [delivery.seq]);
      await store.recoverEnrichment();
      expect((await store.commentary())[0]!.text).toBe('Existing commentary');
      await pool.query('UPDATE public.balls SET commentary = NULL');
      await new PostgresMatchStore(pool).recoverEnrichment();
      expect((await store.commentary())).toHaveLength(1);
      expect((await store.commentary())[0]!.text).toBe(renderCommentary(delivery));
      expect(events).toEqual(['ball', 'commentary']);
    } finally { stopBall(); stopExtra(); }
  });
  test('queue overflow and recovery use the same local commentary without provider calls', async () => {
    const { ai } = await import('../src/ai.js');
    const generate = vi.spyOn(ai, 'generate');
    let release!: () => void;
    try {
      const normal = (await store.simulate(dot))!;
      await store.flushBackground();
      store['background'].enqueue(() => new Promise<void>(resolve => { release = resolve; }));
      for (let i = 0; i < 64; i++) expect(store['background'].enqueue(async () => {})).toBe(true);
      const overflow = (await store.simulate(dot))!;
      await Promise.all(store['fallbacks']);
      expect((await store.commentary()).map(line => line.text)).toEqual([renderCommentary(normal), renderCommentary(overflow)]);
      await pool.query('UPDATE public.balls SET commentary = NULL WHERE seq = $1', [overflow.seq]);
      await store.recoverEnrichment();
      expect((await store.commentary()).map(line => line.text)).toEqual([renderCommentary(normal), renderCommentary(overflow)]);
      expect(generate).not.toHaveBeenCalled();
    } finally { release?.(); await store.flushBackground(); generate.mockRestore(); }
  });
  test('Ask snapshot includes extras and summaries are idempotent, recoverable, and retained across loops', async () => {
    await store.simulate({ ...dot, extraType: 'wide', extras: 1 });
    for (let n = 0; n < 6; n++) await store.simulate({ ...dot, runsBat: 4 });
    await store.flushBackground();
    expect(await store.ask('last 1 completed over')).toMatchObject({ loopId: 1, seq: 7, status: 'answered' });
    expect((await store.ask('last 1 completed over')).text).toContain('25 runs');
    for (let n = 0; n < 10; n++) await store.simulate({ ...dot, wicket: 'bowled' });
    await store.flushBackground();
    expect((await store.summaries())).toHaveLength(1);
    expect((await store.summaries())[0]!.facts).toMatchObject({ runs: 25, wickets: 10, boundaries: 6, leadingBatter: { name: 'Aarav Shah', runs: 24 } });
    await store.recoverEnrichment(); expect((await store.summaries())).toHaveLength(1);
    await pool.query('DELETE FROM public.innings_summaries');
    await new PostgresMatchStore(pool).recoverEnrichment(); expect((await store.summaries())).toHaveLength(1);
    for (let n = 0; n < 10; n++) await store.simulate({ ...dot, wicket: 'bowled' });
    await store.flushBackground(); expect((await store.summaries())).toHaveLength(2);
    await store.simulate(dot); await store.flushBackground(); expect((await store.summaries())).toHaveLength(0);
    const next = (await store.snapshot()).match; next.status = 'completed';
    await pool.query("UPDATE public.matches SET state = $1 WHERE id = 'demo'", [JSON.stringify(next)]);
    await store.simulate(dot); await store.flushBackground();
    expect((await pool.query('SELECT * FROM public.innings_summaries')).rows).toHaveLength(2);
  });
  test('clients cannot insert summaries and Ask enforces auth, length, and ten-per-minute limit', async () => {
    await pool.query('INSERT INTO auth.users (id) VALUES ($1)', [user]);
    const app = createApp({ store, auth: { getUser: async () => user } });
    try {
      expect((await app.inject({ method: 'POST', url: '/api/matches/demo/ask', payload: { question: 'score' } })).statusCode).toBe(401);
      const send = (question: string) => app.inject({ method: 'POST', url: '/api/matches/demo/ask', headers: { authorization: 'Bearer valid' }, payload: { question } });
      expect((await send('x'.repeat(301))).statusCode).toBe(422);
      for (let n = 0; n < 9; n++) expect((await send('score')).statusCode).toBe(200);
      expect((await send('score')).statusCode).toBe(429);
      const client = await pool.connect();
      try {
        await client.query('BEGIN'); await client.query('SET LOCAL ROLE anon');
        await expect(client.query("INSERT INTO public.innings_summaries VALUES ('demo', 1, 1, '{}', 'fake', '[]')")).rejects.toThrow('permission denied');
      } finally { await client.query('ROLLBACK'); client.release(); }
    } finally { await app.close(); }
  });
});

test('scoring and local commentary progress while Ask hangs and Ask keeps its original snapshot', async () => {
  const { ai } = await import('../src/ai.js');
  await store.simulate({ runsBat: 4, extras: 0, extraType: 'none', wicket: null });
  await store.simulate({ runsBat: 0, extras: 1, extraType: 'wide', wicket: null });
  await store.flushBackground();
  let resolveIntent!: (value: { intent: string; player: string; overs: number; innings: number }) => void;
  let started!: () => void;
  const startedAsk = new Promise<void>(resolve => { started = resolve; });
  const generate = vi.spyOn(ai, 'generate').mockImplementationOnce(() => {
    started();
    return new Promise(resolve => { resolveIntent = resolve; });
  });
  const answer = store.ask('Please tell me the scoreboard');
  try {
    await startedAsk;
    const begin = performance.now();
    const delivery = (await store.simulate({ runsBat: 6, extras: 0, extraType: 'none', wicket: null }))!;
    await store.flushBackground();
    expect((await store.snapshot()).match.seq).toBe(3);
    expect((await store.commentary()).map(line => line.seq)).toEqual([1, 2, 3]);
    expect((await store.commentary()).at(-1)!.text).toBe(renderCommentary(delivery));
    expect(performance.now() - begin).toBeLessThan(500);
    expect(generate).toHaveBeenCalledTimes(1);
    resolveIntent({ intent: 'score', player: '', overs: 3, innings: 1 });
    expect(await answer).toMatchObject({ loopId: 1, seq: 2, text: 'Innings 1: 5/0 in 0.1 overs, including 1 extras.' });
  } finally {
    resolveIntent?.({ intent: 'score', player: '', overs: 3, innings: 1 });
    await answer;
    generate.mockRestore();
    await store.flushBackground();
  }
});

test('replays more than 4096 persisted deliveries across loops in pages of 500 after restart', async () => {
  const { advanceMatch } = await import('../src/engine.js');
  let state = initialMatch();
  const deliveries = [];
  for (let i = 0; i < 5100; i++) { const next = advanceMatch(state); state = next.state; deliveries.push(next.delivery); }
  await pool.query(`INSERT INTO public.balls (match_id,seq,loop_id,innings,"over",ball,batter,bowler,runs_bat,extras,extra_type,wicket,legal,score_after,delivery)
    SELECT 'demo',(d->>'seq')::bigint,(d->>'loopId')::int,(d->>'innings')::int,(d->>'over')::int,(d->>'ball')::int,
      d->>'batter',d->>'bowler',(d->>'runsBat')::int,(d->>'extras')::int,d->>'extraType',d->>'wicket',(d->>'legal')::boolean,d->'scoreAfter',d
    FROM jsonb_array_elements($1::jsonb) d`, [JSON.stringify(deliveries)]);
  await pool.query("UPDATE public.matches SET state=$1,seq=$2,loop_id=$3 WHERE id='demo'", [JSON.stringify(state),state.seq,state.loopId]);
  const restarted = new PostgresMatchStore(pool);
  const recovered: number[] = [];
  let cursor = 0;
  while (cursor < state.seq) {
    const page = await restarted.replay(cursor);
    expect(page.oldest).toBe(1); expect(page.deliveries.length).toBeLessThanOrEqual(500);
    recovered.push(...page.deliveries.map(d => d.seq)); cursor = recovered.at(-1)!;
  }
  expect(recovered).toEqual(deliveries.map(d => d.seq)); expect(state.loopId).toBeGreaterThan(2);
});

test('forward migration recalculates all nine settled buckets and preserves pending/void predictions', async () => {
  const user = '00000000-0000-0000-0000-000000000091';
  await pool.query('INSERT INTO auth.users(id) VALUES($1)',[user]);
  const dot = { runsBat:0,extras:0,extraType:'none',wicket:null } as const;
  for (const runs of [4,8,12]) {
    let remaining = runs;
    for (let i=0;i<6;i++) { const runsBat = Math.min(6,remaining); remaining-=runsBat; await store.simulate({...dot,runsBat}); }
  }
  await store.flushBackground();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('ALTER TABLE public.predictions DROP CONSTRAINT predictions_points_check');
    await client.query('ALTER TABLE public.predictions ADD CONSTRAINT predictions_points_check CHECK (points IN (0,1))');
    const buckets = ['0-5','6-10','11+'];
    for (let i=0;i<3;i++) {
      const id = `00000000-0000-0000-0000-${String(92+i).padStart(12,'0')}`;
      await client.query('INSERT INTO auth.users(id) VALUES($1)',[id]);
      for (let over=1;over<=3;over++) await client.query(`INSERT INTO public.predictions(user_id,match_id,loop_id,innings,"over",bucket,status,points) VALUES($1,'demo',1,1,$2,$3,'settled',1)`,[id,over,buckets[i]]);
    }
    await client.query(`INSERT INTO public.predictions(user_id,match_id,loop_id,innings,"over",bucket,status,points)
      VALUES($1,'demo',1,1,4,'0-5','pending',0),($1,'demo',1,1,5,'0-5','void',0)`,[user]);
    await client.query(await readFile(`${migrations}/007_scoring_history.sql`,'utf8'));
    const rows = await client.query('SELECT points FROM public.predictions WHERE status=\'settled\' ORDER BY user_id,"over"');
    expect(rows.rows.map(r=>r.points)).toEqual([10,3,0,3,10,3,0,3,10]);
    expect((await client.query('SELECT status,points FROM public.predictions WHERE user_id=$1 ORDER BY "over"',[user])).rows).toEqual([{status:'pending',points:0},{status:'void',points:0}]);
  } finally { await client.query('ROLLBACK'); client.release(); }
});

test('wicket jobs commit atomically with the delivery and deduplicate retries', async () => {
  const user='00000000-0000-0000-0000-000000000099';
  await pool.query('INSERT INTO auth.users(id) VALUES($1)',[user]);
  await pool.query(`INSERT INTO public.push_subscriptions(user_id,match_id,endpoint,subscription) VALUES($1,'demo','https://fcm.googleapis.com/fcm/send/test','{}')`,[user]);
  await pool.query(`CREATE FUNCTION public.reject_wicket_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'wicket rollback test'; END $$`);
  await pool.query('CREATE TRIGGER reject_wicket_update BEFORE UPDATE ON public.matches FOR EACH ROW EXECUTE FUNCTION public.reject_wicket_update()');
  const input={runsBat:0,extras:0,extraType:'none',wicket:'caught'} as const;
  try {
    await expect(store.simulate(input)).rejects.toThrow('wicket rollback test');
    expect((await pool.query('SELECT * FROM public.push_outbox')).rowCount).toBe(0);
    expect((await pool.query('SELECT * FROM public.balls')).rowCount).toBe(0);
  } finally {
    await pool.query('DROP TRIGGER reject_wicket_update ON public.matches');
    await pool.query('DROP FUNCTION public.reject_wicket_update()');
  }
  const ball=(await store.simulate(input))!;
  expect((await pool.query('SELECT * FROM public.push_outbox')).rows[0].payload.tag).toBe('demo:1');
  const client=await pool.connect();
  try { await store.push.enqueue(client,ball); } finally {client.release();}
  expect((await pool.query('SELECT * FROM public.push_outbox')).rowCount).toBe(1);
});

test('first-over predictions survive the completed-to-next-loop boundary and lock on its first delivery', async () => {
  const user='00000000-0000-0000-0000-000000000097';
  await pool.query('INSERT INTO auth.users(id) VALUES($1)',[user]);
  const completed=initialMatch(); completed.status='completed';
  await pool.query("UPDATE public.matches SET state=$1,status='completed' WHERE id='demo'",[JSON.stringify(completed)]);
  expect(await store.window()).toMatchObject({loopId:2,innings:1,over:1,open:true});
  expect(await store.predict(user,{innings:1,over:1,bucket:'0-5'})).toMatchObject({loopId:2,over:1,status:'pending'});
  expect(await store.predictions(user)).toHaveLength(1);
  const wide={runsBat:0,extras:1,extraType:'wide',wicket:null} as const;
  await store.simulate(wide);
  await expect(store.predict(user,{innings:1,over:1,bucket:'0-5'})).rejects.toMatchObject({statusCode:409});
  expect(await store.window()).toMatchObject({loopId:2,over:2});
  for(let i=0;i<6;i++)await store.simulate({runsBat:0,extras:0,extraType:'none',wicket:null});
  expect((await store.predictions(user))[0]).toMatchObject({loopId:2,over:1,status:'settled',points:10});
});
