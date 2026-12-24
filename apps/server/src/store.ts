import { beforeCommit, publication, metrics } from './metrics.js';
import { PushService } from './push.js';
import { buildSummary } from './summaries.js';
import type { InningsScore, InningsSummary } from '@krikbuzz/shared';
import { answerQuestion } from './ask.js';
import type { AskAnswer } from '@krikbuzz/shared';
import { BackgroundQueue } from './ai.js';
import { deliveryCommentary, generateTemplates, renderCommentary, TEMPLATE_VERSION, validTemplate } from './commentary.js';
import type { Commentary } from '@krikbuzz/shared';
import type { ChatMessage, SupplementaryEvent } from '@krikbuzz/shared';
import type { Pool, PoolClient } from 'pg';
import type { Delivery, MatchSnapshot, MatchState, Replay, DeliveryInput, Profile } from '@krikbuzz/shared';
import { predictionWindow, runsBucket, predictionPoints, type PredictionWindow, type Prediction, type PredictionBucket, type Leaderboard } from '@krikbuzz/shared';
import { advanceMatch, initialMatch, applyDelivery } from './engine.js';

export interface MatchStore {
  push?: PushService;
  summaries?(): Promise<InningsSummary[]>;
  ask?(question: string): Promise<AskAnswer>;
  commentary?(): Promise<Commentary[]>;
  chat?(): Promise<ChatMessage[]>;
  postChat?(profile: Profile, text: string): Promise<ChatMessage>;
  subscribeSupplementary?(listener: (event: SupplementaryEvent) => void): () => void;
  window?(): Promise<PredictionWindow>;
  leaderboard?(): Promise<Leaderboard>;
  predictions?(userId: string): Promise<Prediction[]>;
  predict?(userId: string, input: { loopId?: number; innings: number; over: number; bucket: PredictionBucket }): Promise<Prediction>;
  ready(): Promise<void>;
  snapshot(): Promise<MatchSnapshot>;
  replay?(since: number): Promise<Replay>;
  profile?(userId: string): Promise<Profile | null>;
  simulate?(input: DeliveryInput): Promise<Delivery | null>;
  subscribe?(listener: (delivery: Delivery) => void): () => void;
}

export class PostgresMatchStore implements MatchStore {
  async ask(question: string): Promise<AskAnswer> {
    const result = await this.pool.query(`SELECT m.state, coalesce((SELECT jsonb_agg(b.delivery ORDER BY b.seq)
      FROM public.balls b WHERE b.match_id = m.id AND b.loop_id = m.loop_id), '[]'::jsonb) AS balls
      FROM public.matches m WHERE m.id = 'demo'`);
    if (!result.rowCount) throw new Error('Demo match is not seeded');
    return answerQuestion(question, result.rows[0].state, result.rows[0].balls);
  }
  async summaries(): Promise<InningsSummary[]> {
    const result = await this.pool.query(`SELECT 'demo:' || s.loop_id || ':' || s.innings AS id, s.match_id AS "matchId",
      s.loop_id AS "loopId", s.innings, s.facts, s.text, s.highlights FROM public.innings_summaries s
      JOIN public.matches m ON m.id = s.match_id WHERE s.match_id = 'demo' AND s.loop_id = m.loop_id ORDER BY s.innings`);
    return result.rows;
  }
  private async enrichSummary(loopId: number, innings: number, score: InningsScore, fallback = false) {
    const existing = await this.pool.query("SELECT 1 FROM public.innings_summaries WHERE match_id = 'demo' AND loop_id = $1 AND innings = $2", [loopId, innings]);
    if (existing.rowCount) return;
    const summary = await buildSummary(loopId, innings, score, (fallback || process.env.AI_ENRICHMENT_ENABLED === 'false') ? { generate: async () => null } : undefined);
    const result = await this.pool.query(`INSERT INTO public.innings_summaries (match_id, loop_id, innings, facts, text, highlights)
      VALUES ('demo', $1, $2, $3, $4, $5)
      ON CONFLICT DO NOTHING RETURNING innings`, [loopId, innings, JSON.stringify(summary.facts), summary.text, JSON.stringify(summary.highlights)]);
    if (result.rowCount) this.publishSupplementary({ type: 'summary', summary });
  }
  private background = new BackgroundQueue();
  private fallbacks = new Set<Promise<void>>();
  async flushBackground() { await this.background.flush(); await Promise.all(this.fallbacks); }
  private persistFallback(task: Promise<void>) {
    const pending = task.catch(() => console.warn('Fallback persistence failed; restart recovery will retry.')).finally(() => this.fallbacks.delete(pending));
    this.fallbacks.add(pending);
  }
  async warmTemplates() {
    const cached = await this.pool.query('SELECT outcome, template FROM public.commentary_templates WHERE version = $1', [TEMPLATE_VERSION]);
    if (cached.rows.length === 5 && cached.rows.every(row => validTemplate(row.outcome, row.template))) return;
    const batch = await generateTemplates();
    if (batch) for (const [key, template] of Object.entries(batch)) {
      await this.pool.query(`INSERT INTO public.commentary_templates (version, outcome, template) VALUES ($1, $2, $3)
        ON CONFLICT (version, outcome) DO UPDATE SET template = EXCLUDED.template`, [TEMPLATE_VERSION, key, template]);
    }
  }
  async commentary(): Promise<Commentary[]> {
    const result = await this.pool.query(`SELECT 'demo:' || b.seq AS id, b.match_id AS "matchId", b.loop_id AS "loopId", b.seq::float8 AS seq, b.innings,
      b.commentary AS text FROM public.balls b JOIN public.matches m ON m.id = b.match_id
      WHERE b.match_id = 'demo' AND b.loop_id = m.loop_id AND b.commentary IS NOT NULL ORDER BY b.seq DESC LIMIT 50`);
    return result.rows.reverse();
  }
  private async enrichCommentary(delivery: Delivery, fallback = false) {
    const text = (fallback || process.env.AI_ENRICHMENT_ENABLED === 'false') ? renderCommentary(delivery) : await deliveryCommentary(delivery);
    const updated = await this.pool.query(`UPDATE public.balls SET commentary = $1 WHERE match_id = 'demo' AND seq = $2 AND commentary IS NULL RETURNING seq`, [text, delivery.seq]);
    if (updated.rowCount) this.publishSupplementary({ type: 'commentary', commentary: { id: `demo:${delivery.seq}`, matchId: 'demo', loopId: delivery.loopId, seq: delivery.seq, innings: delivery.innings, text } });
  }
  async recoverEnrichment() {
    const missing = await this.pool.query("SELECT delivery FROM public.balls WHERE match_id = 'demo' AND commentary IS NULL ORDER BY seq");
    for (const row of missing.rows) await this.enrichCommentary(row.delivery, true);
    const completed = await this.pool.query("SELECT loop_id, innings, final_scorecard FROM public.balls WHERE match_id = 'demo' AND final_scorecard IS NOT NULL ORDER BY seq");
    for (const row of completed.rows) await this.enrichSummary(row.loop_id, row.innings, row.final_scorecard, true);
    const snapshot = await this.snapshot();
    if (snapshot.match.innings === 2) await this.enrichSummary(snapshot.match.loopId, 1, snapshot.match.scorecards[0]);
    if (snapshot.match.status === 'completed') await this.enrichSummary(snapshot.match.loopId, 2, snapshot.match.scorecards[1]);
  }
  startEnrichment() {
    this.background.enqueue(() => this.recoverEnrichment());
  }
  private supplementary = new Set<(event: SupplementaryEvent) => void>();
  subscribeSupplementary(listener: (event: SupplementaryEvent) => void) {
    this.supplementary.add(listener); return () => { this.supplementary.delete(listener); };
  }
  publishSupplementary(event: SupplementaryEvent) {
    for (const listener of this.supplementary) { try { listener(event); } catch { /* Already committed. */ } }
  }
  async chat(): Promise<ChatMessage[]> {
    const result = await this.pool.query(`SELECT id::text, match_id AS "matchId", user_id AS "userId", name, text,
      created_at AS "createdAt" FROM public.chat_messages c WHERE match_id = 'demo' ORDER BY c.id DESC LIMIT 50`);
    return result.rows.reverse();
  }
  async postChat(profile: Profile, text: string): Promise<ChatMessage> {
    const client = await this.pool.connect();
    let message: ChatMessage;
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(20261221, 3)');
      const result = await client.query(`INSERT INTO public.chat_messages (match_id, user_id, name, text)
        VALUES ('demo', $1, $2, $3) RETURNING id::text, match_id AS "matchId", user_id AS "userId", name, text, created_at AS "createdAt"`, [profile.userId, profile.name, text]);
      message = result.rows[0];
      await client.query(`DELETE FROM public.chat_messages WHERE match_id = 'demo' AND id NOT IN
        (SELECT id FROM public.chat_messages c WHERE match_id = 'demo' ORDER BY c.id DESC LIMIT 500)`);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
    this.publishSupplementary({ type: 'chat', message }); return message;
  }
  private lastDeliveryAt = 0;
  private listeners = new Set<(delivery: Delivery) => void>();
  private pending: Promise<unknown> = Promise.resolve();
  readonly push: PushService;
  constructor(private readonly pool: Pool) { this.push = new PushService(pool); }

  subscribe(listener: (delivery: Delivery) => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async replay(since: number): Promise<Replay> {
    const result = await this.pool.query(`SELECT seq,
      coalesce((SELECT min(seq) FROM public.balls WHERE match_id = m.id), m.seq + 1) AS oldest,
      coalesce((SELECT jsonb_agg(b.delivery ORDER BY b.seq) FROM (
        SELECT seq, delivery FROM public.balls WHERE match_id = m.id AND seq > $1 ORDER BY seq LIMIT 500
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
      await this.push.enqueue(client, delivery);
      const inningsEnded = state.innings !== delivery.innings || state.status === 'completed';
      if (inningsEnded) await client.query("UPDATE public.balls SET final_scorecard = $1 WHERE match_id = 'demo' AND seq = $2", [JSON.stringify(state.scorecards[delivery.innings - 1]), delivery.seq]);
      await this.settlePredictions(client, state, delivery);
      await client.query(`UPDATE public.matches SET state = $1, seq = $2, loop_id = $3, status = $4,
        next_ball_at = clock_timestamp() + interval '2.5 seconds', updated_at = clock_timestamp()
        WHERE id = 'demo'`, [JSON.stringify(state), state.seq, state.loopId, state.status]);
      beforeCommit(delivery.seq);
      await client.query('COMMIT');
      const now = performance.now();
      if (this.lastDeliveryAt) {
        metrics.deliveryIntervalMs = now - this.lastDeliveryAt;
        metrics.deliveryMaxIntervalMs = Math.max(metrics.deliveryMaxIntervalMs, metrics.deliveryIntervalMs);
        if (!input && metrics.deliveryIntervalMs > 3000) {
          metrics.deliveryDelays++;
          console.warn('Automatic delivery delayed', { intervalMs: Math.round(metrics.deliveryIntervalMs), possibleCauses: 'hosting pause, process scheduling, or database latency' });
        }
      }
      this.lastDeliveryAt = now;
      publication(delivery.seq);
      for (const listener of this.listeners) {
        try { listener(delivery); } catch { /* A subscriber cannot roll back a committed ball. */ }
      }
      const queued = this.background.enqueue(async () => {
        await this.enrichCommentary(delivery);
        if (inningsEnded) await this.enrichSummary(delivery.loopId, delivery.innings, state.scorecards[delivery.innings - 1]!);
      });
      if (!queued) {
        this.persistFallback(this.enrichCommentary(delivery, true));
        if (inningsEnded) this.persistFallback(this.enrichSummary(delivery.loopId, delivery.innings, state.scorecards[delivery.innings - 1]!, true));
      }
      return delivery;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  private async readWindow(query: Pick<PoolClient, 'query'>, state: MatchState): Promise<PredictionWindow> {
    if (state.status === 'completed') return predictionWindow(state, false);
    const over = Math.floor(state.scorecards[state.innings - 1]!.legalBalls / 6) + 1;
    const started = await query.query(`SELECT 1 FROM public.balls WHERE match_id = 'demo'
      AND loop_id = $1 AND innings = $2 AND "over" = $3 LIMIT 1`, [state.loopId, state.innings, over]);
    return predictionWindow(state, Boolean(started.rowCount));
  }

  async window(): Promise<PredictionWindow> {
    // A repeatable-read transaction keeps state and first-delivery checks consistent.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result = await client.query("SELECT state FROM public.matches WHERE id = 'demo'");
      if (!result.rowCount) throw new Error('Demo match is not seeded');
      const window = await this.readWindow(client, result.rows[0].state);
      await client.query('COMMIT');
      return window;
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async predictions(userId: string): Promise<Prediction[]> {
    const result = await this.pool.query(`SELECT p.user_id AS "userId", p.match_id AS "matchId",
      p.loop_id AS "loopId", p.innings, p."over", p.bucket, p.status, p.points
      FROM public.predictions p JOIN public.matches m ON m.id = p.match_id
      WHERE p.user_id = $1 AND p.match_id = 'demo' AND (p.loop_id = m.loop_id OR (m.status = 'completed' AND p.loop_id = m.loop_id + 1)) ORDER BY p.loop_id, p.innings, p."over"`, [userId]);
    return result.rows;
  }

  async predict(userId: string, input: { loopId?: number; innings: number; over: number; bucket: PredictionBucket }): Promise<Prediction> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query("SELECT state FROM public.matches WHERE id = 'demo' FOR UPDATE");
      if (!result.rowCount) throw new Error('Demo match is not seeded');
      const window = await this.readWindow(client, result.rows[0].state);
      if (!window.open || (input.loopId !== undefined && window.loopId !== input.loopId) || window.innings !== input.innings || window.over !== input.over) {
        throw Object.assign(new Error('Prediction window closed'), { statusCode: 409 });
      }
      const inserted = await client.query(`INSERT INTO public.predictions (user_id, match_id, loop_id, innings, "over", bucket)
        VALUES ($1, 'demo', $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING user_id`,
      [userId, window.loopId, input.innings, input.over, input.bucket]);
      if (!inserted.rowCount) throw Object.assign(new Error('Prediction already submitted'), { statusCode: 409 });
      await client.query('COMMIT');
      return { userId, matchId: 'demo', ...input, loopId: window.loopId, innings: input.innings as 1 | 2, status: 'pending', points: 0 };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }

  async leaderboard(): Promise<Leaderboard> {
    const result = await this.pool.query(`SELECT m.loop_id, coalesce((SELECT jsonb_agg(r.entry ORDER BY r.points DESC, r.name COLLATE "C", r.user_id) FROM (
      SELECT p.user_id, f.name, sum(p.points)::integer AS points,
        jsonb_build_object('userId', p.user_id, 'name', f.name, 'points', sum(p.points)::integer) AS entry
      FROM public.predictions p JOIN public.profiles f ON f.user_id = p.user_id
      WHERE p.match_id = m.id AND p.loop_id = m.loop_id
      GROUP BY p.user_id, f.name ORDER BY points DESC, f.name COLLATE "C", p.user_id LIMIT 10
    ) r), '[]'::jsonb) AS entries FROM public.matches m WHERE id = 'demo'`);
    if (!result.rowCount) throw new Error('Demo match is not seeded');
    return { matchId: 'demo', loopId: result.rows[0].loop_id, entries: result.rows[0].entries };
  }

  private async settlePredictions(client: PoolClient, state: MatchState, delivery: Delivery) {
    const ended = state.innings !== delivery.innings || state.status === 'completed';
    const finishedOver = delivery.legal && delivery.scoreAfter.legalBalls % 6 === 0;
    if (ended || finishedOver) {
      const total = await client.query(`SELECT coalesce(sum(runs_bat + extras), 0)::integer AS runs
        FROM public.balls WHERE match_id = 'demo' AND loop_id = $1 AND innings = $2 AND "over" = $3`,
      [delivery.loopId, delivery.innings, delivery.over]);
      await client.query(`UPDATE public.predictions SET status = 'settled', points = CASE bucket WHEN '0-5' THEN $4::smallint WHEN '6-10' THEN $5::smallint ELSE $6::smallint END
        WHERE match_id = 'demo' AND loop_id = $1 AND innings = $2 AND "over" = $3 AND status = 'pending'`,
      [delivery.loopId, delivery.innings, delivery.over, ...(['0-5', '6-10', '11+'] as const).map(bucket => predictionPoints(bucket, runsBucket(total.rows[0].runs)))]);
    }
    if (ended) {
      await client.query(`UPDATE public.predictions SET status = 'void', points = 0
        WHERE match_id = 'demo' AND loop_id = $1 AND innings = $2 AND "over" > $3 AND status = 'pending'`,
      [delivery.loopId, delivery.innings, delivery.over]);
    }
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
