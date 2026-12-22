import type { Pool, PoolClient } from 'pg';
import type { Delivery, MatchSnapshot, MatchState, Replay, DeliveryInput, Profile } from '@krikbuzz/shared';
import { advanceMatch, initialMatch, applyDelivery } from './engine.js';

export interface MatchStore {
  ready(): Promise<void>;
  snapshot(): Promise<MatchSnapshot>;
  replay?(since: number): Promise<Replay>;
  profile?(userId: string): Promise<Profile | null>;
  simulate?(input: DeliveryInput): Promise<Delivery | null>;
  subscribe?(listener: (delivery: Delivery) => void): () => void;
}

export class PostgresMatchStore implements MatchStore {
  private listeners = new Set<(delivery: Delivery) => void>();
  private pending: Promise<unknown> = Promise.resolve();
  constructor(private readonly pool: Pool) {}

  subscribe(listener: (delivery: Delivery) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async replay(since: number): Promise<Replay> {
    const result = await this.pool.query(`SELECT seq,
      coalesce((SELECT min(seq) FROM public.balls WHERE match_id = m.id), m.seq + 1) AS oldest,
      coalesce((SELECT jsonb_agg(b.delivery ORDER BY b.seq) FROM (
        SELECT seq, delivery FROM public.balls WHERE match_id = m.id AND seq > $1 ORDER BY seq LIMIT 4097
      ) b), '[]'::jsonb) AS deliveries FROM public.matches m WHERE id = 'demo'`, [since]);
    if (!result.rowCount) throw new Error('Demo match is not seeded');
    const row = result.rows[0];
    return { seq: Number(row.seq), oldest: Number(row.oldest), deliveries: row.deliveries };
  }

  async profile(userId: string): Promise<Profile | null> {
    const result = await this.pool.query('SELECT user_id AS "userId", name, role FROM public.profiles WHERE user_id = $1', [userId]);
    return result.rows[0] ?? null;
  }

  simulate(input: DeliveryInput): Promise<Delivery | null> {
    const work = this.pending.then(() => this.advance(input));
    this.pending = work.catch(() => undefined);
    return work;
  }

  tick(): Promise<Delivery | null> {
    const work = this.pending.then(() => this.advance());
    this.pending = work.catch(() => undefined);
    return work;
  }

  async seed() {
    const state = initialMatch();
    await this.pool.query(`INSERT INTO public.matches (id, teams, status, loop_id, seq, state)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
    [state.matchId, JSON.stringify(state.teams), state.status, state.loopId, state.seq, JSON.stringify(state)]);
  }

  async ready() {
    const result = await this.pool.query("SELECT id FROM public.matches WHERE id = 'demo'");
    if (!result.rowCount) throw new Error('Demo match is not seeded');
  }

  async snapshot(): Promise<MatchSnapshot> {
    // One statement gives state and deliveries the same MVCC snapshot.
    const result = await this.pool.query(`SELECT m.state, m.updated_at,
      coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.seq) FROM (
        SELECT * FROM public.balls WHERE match_id = m.id AND loop_id = m.loop_id
        ORDER BY seq DESC LIMIT 12
      ) b), '[]'::jsonb) AS recent
      FROM public.matches m WHERE m.id = 'demo'`);
    if (!result.rowCount) throw new Error('Demo match is not seeded');
    const row = result.rows[0];
    return {
      match: row.state as MatchState,
      updatedAt: (row.updated_at as Date).toISOString(),
      recentDeliveries: row.recent.map((ball: Record<string, unknown>): Delivery => ({
        matchId: ball.match_id as string, seq: Number(ball.seq), loopId: ball.loop_id as number,
        innings: ball.innings as 1 | 2, over: ball.over as number, ball: ball.ball as number,
        batter: ball.batter as string, bowler: ball.bowler as string,
        runsBat: ball.runs_bat as number, extras: ball.extras as number,
        extraType: ball.extra_type as Delivery['extraType'], wicket: ball.wicket as Delivery['wicket'],
        legal: ball.legal as boolean, scoreAfter: ball.score_after as Delivery['scoreAfter'],
      })),
    };
  }

  private async advance(input?: DeliveryInput): Promise<Delivery | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const lock = await client.query('SELECT pg_try_advisory_xact_lock(20261221, 2) AS acquired');
      if (!lock.rows[0].acquired) { await client.query('ROLLBACK'); return null; }
      const result = await client.query(`SELECT state, next_ball_at <= clock_timestamp() AS due
        FROM public.matches WHERE id = 'demo' FOR UPDATE`);
      if (!result.rowCount) throw new Error('Demo match is not seeded');
      if (!input && !result.rows[0].due) { await client.query('ROLLBACK'); return null; }
      const previous = result.rows[0].state as MatchState;
      const current = previous.status === 'completed' ? initialMatch(previous.seq, previous.loopId + 1) : previous;
      let next;
      try { next = input ? applyDelivery(current, input) : advanceMatch(previous); }
      catch { throw Object.assign(new Error('Unsupported delivery input'), { statusCode: 422 }); }
      const { state, delivery } = next;
      await this.saveDelivery(client, delivery);
      await client.query(`UPDATE public.matches SET state = $1, seq = $2, loop_id = $3, status = $4,
        next_ball_at = clock_timestamp() + interval '2.5 seconds', updated_at = clock_timestamp()
        WHERE id = 'demo'`, [JSON.stringify(state), state.seq, state.loopId, state.status]);
      // Keep current and previous loop. The global sequence remains in matches.
      if (state.deliveryIndex === 1 && state.loopId > 2) {
        await client.query("DELETE FROM public.balls WHERE match_id = 'demo' AND loop_id < $1", [state.loopId - 1]);
      }
      await client.query('COMMIT');
      for (const listener of this.listeners) {
        try { listener(delivery); } catch { /* A subscriber cannot roll back a committed ball. */ }
      }
      return delivery;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  private async saveDelivery(client: PoolClient, delivery: Delivery) {
    await client.query(`INSERT INTO public.balls
      (match_id, seq, loop_id, innings, "over", ball, batter, bowler, runs_bat, extras, extra_type, wicket, legal, score_after, delivery)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`, [
      delivery.matchId, delivery.seq, delivery.loopId, delivery.innings, delivery.over, delivery.ball,
      delivery.batter, delivery.bowler, delivery.runsBat, delivery.extras, delivery.extraType,
      delivery.wicket, delivery.legal, JSON.stringify(delivery.scoreAfter), JSON.stringify(delivery),
    ]);
  }
}
