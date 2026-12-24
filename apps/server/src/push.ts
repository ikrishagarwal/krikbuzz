import * as webpush from 'web-push';
import type { Pool, PoolClient } from 'pg';
import type { Delivery } from '@krikbuzz/shared';

export function validateSubscription(value: unknown): value is webpush.PushSubscription {
  if (!value || typeof value !== 'object') return false;
  const sub = value as webpush.PushSubscription;
  if (typeof sub.endpoint !== 'string' || sub.endpoint.length > 4096) return false;
  try {
    const url = new URL(sub.endpoint);
    // Browser push providers only: prevents SSRF, including DNS rebinding to local services.
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
      !/^(fcm\.googleapis\.com|(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com|web\.push\.apple\.com)$/.test(url.hostname)) return false;
  } catch { return false; }
  return !!sub.keys && /^[A-Za-z0-9_-]{87}=?$/.test(sub.keys.p256dh) && /^[A-Za-z0-9_-]{22}={0,2}$/.test(sub.keys.auth);
}
export class PushService {
  private stopping = false;
  private active: Promise<void> = Promise.resolve();
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private pool: Pool) {}
  get publicKey() { return process.env.PUSH_ENABLED === 'false' ? '' : process.env.VAPID_PUBLIC_KEY ?? ''; }
  async subscribe(userId: string, subscription: unknown) {
    if (!this.publicKey || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) throw Object.assign(new Error('Push unavailable'), { statusCode: 503 });
    if (!validateSubscription(subscription)) throw Object.assign(new Error('Invalid push subscription'), { statusCode: 422 });
    const result = await this.pool.query(`INSERT INTO public.push_subscriptions (user_id, match_id, endpoint, subscription)
      VALUES ($1,'demo',$2,$3) ON CONFLICT (endpoint) DO UPDATE SET subscription = EXCLUDED.subscription
      WHERE push_subscriptions.user_id = EXCLUDED.user_id RETURNING id`, [userId, subscription.endpoint, JSON.stringify(subscription)]);
    if (!result.rowCount) throw Object.assign(new Error('Subscription belongs to another account'), { statusCode: 409 });
    return { subscribed: true };
  }
  async unsubscribe(userId: string, endpoint?: string) {
    await this.pool.query("DELETE FROM public.push_subscriptions WHERE user_id = $1 AND match_id = 'demo' AND ($2::text IS NULL OR endpoint = $2)", [userId, endpoint ?? null]);
    return { subscribed: false };
  }
  async enqueue(client: PoolClient, delivery: Delivery) {
    if (!delivery.wicket || process.env.PUSH_ENABLED === 'false') return;
    const payload = { title: 'Wicket!', body: `${delivery.batter} dismissed: ${delivery.wicket.replace('_', ' ')}.`, tag: `${delivery.matchId}:${delivery.seq}`, url: '/' };
    await client.query(`INSERT INTO public.push_outbox (match_id,seq,subscription_id,payload)
      SELECT 'demo',$1,id,$2 FROM public.push_subscriptions WHERE match_id = 'demo' ON CONFLICT DO NOTHING`, [delivery.seq, JSON.stringify(payload)]);
  }
  async drain() {
    await this.pool.query('DELETE FROM public.push_outbox WHERE expires_at <= now()');
    if (!this.publicKey || !process.env.VAPID_PRIVATE_KEY || !process.env.VAPID_SUBJECT) return;
    const jobs = await this.pool.query(`SELECT o.*, s.subscription FROM public.push_outbox o JOIN public.push_subscriptions s ON s.id = o.subscription_id
      WHERE o.next_attempt_at <= now() AND o.expires_at > now() ORDER BY o.seq LIMIT 50`);
    for (const job of jobs.rows) {
      try {
        if (new Date(job.expires_at).getTime() <= Date.now()) {
          await this.pool.query('DELETE FROM public.push_outbox WHERE match_id=$1 AND seq=$2 AND subscription_id=$3', [job.match_id,job.seq,job.subscription_id]);
          continue;
        }
        if (!validateSubscription(job.subscription)) { await this.unsubscribeInvalid(job.subscription_id); continue; }
        await webpush.sendNotification(job.subscription, JSON.stringify(job.payload), { TTL: Math.max(0, Math.floor((new Date(job.expires_at).getTime() - Date.now()) / 1000)), timeout: 5000,
          vapidDetails: { subject: process.env.VAPID_SUBJECT, publicKey: this.publicKey, privateKey: process.env.VAPID_PRIVATE_KEY } });
        await this.pool.query('DELETE FROM public.push_outbox WHERE match_id=$1 AND seq=$2 AND subscription_id=$3', [job.match_id, job.seq, job.subscription_id]);
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await this.unsubscribeInvalid(job.subscription_id);
        else if (status && status >= 400 && status < 500 && ![408,429].includes(status)) await this.pool.query('DELETE FROM public.push_outbox WHERE match_id=$1 AND seq=$2 AND subscription_id=$3', [job.match_id,job.seq,job.subscription_id]);
        else await this.pool.query(`UPDATE public.push_outbox SET attempts = attempts + 1,
          next_attempt_at = now() + $4 * interval '1 second' WHERE match_id=$1 AND seq=$2 AND subscription_id=$3`,
          [job.match_id, job.seq, job.subscription_id, Math.min(120, 2 ** Math.min(7, job.attempts + 1))]);
      }
    }
  }
  private async unsubscribeInvalid(id: number) { await this.pool.query('DELETE FROM public.push_subscriptions WHERE id=$1', [id]); }
  start() {
    const run = () => {
      if (this.stopping) return;
      this.active = this.drain().catch(() => console.warn('Push delivery unavailable; durable outbox will retry.')).finally(() => {
        if (!this.stopping) { this.timer = setTimeout(run, 1000); this.timer.unref(); }
      });
    }; run();
  }
  async stop() { this.stopping = true; clearTimeout(this.timer); await this.active; }
}
