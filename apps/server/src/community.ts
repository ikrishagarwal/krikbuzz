// Single-process rolling windows; counters intentionally reset on restart.
export class SlidingWindow {
  private attempts = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number, private now = Date.now) {}
  take(user: string): number {
    const now = this.now();
    for (const [key, times] of this.attempts) if (times.at(-1)! <= now - this.windowMs) this.attempts.delete(key);
    const times = (this.attempts.get(user) ?? []).filter(time => time > now - this.windowMs);
    if (times.length >= this.limit) return Math.max(1, Math.ceil((times[0]! + this.windowMs - now) / 1000));
    times.push(now); this.attempts.set(user, times); return 0;
  }
}
export function plainText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  return [...text].length > 0 && [...text].length <= max && !/[\p{Cc}\p{Cf}]/u.test(text.replace(/[\n\t]/g, '')) ? text : null;
}
const prohibited = /\b(fuck|shit|bitch|asshole|bastard|cunt|nigger|faggot)\b/iu;
export function wordListAllows(text: string) { return !prohibited.test(text); }
