import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrate } from '../src/migrations.js';
import { PostgresMatchStore } from '../src/store.js';
import { initialMatch } from '../src/engine.js';
import { createApp } from '../src/app.js';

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
  test('new loops keep global sequence and prune only old loops', async () => {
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
