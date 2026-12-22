import type { Pool, PoolClient } from 'pg';
import type { Delivery, MatchSnapshot, MatchState } from '@krikbuzz/shared';
import { advanceMatch, initialMatch } from './engine.js';

export interface MatchStore {
  ready(): Promise<void>;
  snapshot(): Promise<MatchSnapshot>;
}

export class PostgresMatchStore implements MatchStore {
  constructor(private readonly pool: Pool) {}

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

  async tick(): Promise<Delivery | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const lock = await client.query('SELECT pg_try_advisory_xact_lock(20261221, 2) AS acquired');
      if (!lock.rows[0].acquired) { await client.query('ROLLBACK'); return null; }
      const result = await client.query(`SELECT state, next_ball_at <= clock_timestamp() AS due
        FROM public.matches WHERE id = 'demo' FOR UPDATE`);
      if (!result.rowCount) throw new Error('Demo match is not seeded');
      if (!result.rows[0].due) { await client.query('ROLLBACK'); return null; }
      const { state, delivery } = advanceMatch(result.rows[0].state as MatchState);
      await this.saveDelivery(client, delivery);
      await client.query(`UPDATE public.matches SET state = $1, seq = $2, loop_id = $3, status = $4,
        next_ball_at = clock_timestamp() + interval '2.5 seconds', updated_at = clock_timestamp()
        WHERE id = 'demo'`, [JSON.stringify(state), state.seq, state.loopId, state.status]);
      // Keep current and previous loop. The global sequence remains in matches.
      if (state.deliveryIndex === 1 && state.loopId > 2) {
        await client.query("DELETE FROM public.balls WHERE match_id = 'demo' AND loop_id < $1", [state.loopId - 1]);
      }
      await client.query('COMMIT');
      return delivery;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  private async saveDelivery(client: PoolClient, delivery: Delivery) {
    await client.query(`INSERT INTO public.balls
      (match_id, seq, loop_id, innings, "over", ball, batter, bowler, runs_bat, extras, extra_type, wicket, legal, score_after)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`, [
      delivery.matchId, delivery.seq, delivery.loopId, delivery.innings, delivery.over, delivery.ball,
      delivery.batter, delivery.bowler, delivery.runsBat, delivery.extras, delivery.extraType,
      delivery.wicket, delivery.legal, JSON.stringify(delivery.scoreAfter),
    ]);
  }
}
