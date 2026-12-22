import { expect, test, vi } from 'vitest';
import { AiAdapter, BackgroundQueue, objectSchema } from './ai.js';
import { renderCommentary, validTemplate } from './commentary.js';
import { advanceMatch, initialMatch } from './engine.js';
const schema = objectSchema({ allowed: { type: 'boolean' } });
const valid = (v: unknown): v is { allowed: boolean } => !!v && typeof (v as { allowed?: unknown }).allowed === 'boolean';
function output(value: unknown) { return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] })); }
test('missing keys never call HTTP', async () => {
  const http = vi.fn(); expect(await new AiAdapter({}, http).generate('x', schema, valid)).toBeNull(); expect(http).not.toHaveBeenCalled();
});
test('malformed Gemini falls through to validated Groq and quota enters cooldown', async () => {
  const http = vi.fn().mockResolvedValueOnce(new Response('no', { status: 429, headers: { 'Retry-After': '120' } })).mockResolvedValueOnce(output({ allowed: false })).mockResolvedValueOnce(output({ allowed: true }));
  const log = vi.fn(); const ai = new AiAdapter({ GEMINI_API_KEY: 'secret', GROQ_API_KEY: 'other' }, http, log);
  expect(await ai.generate('private', schema, valid)).toEqual({ allowed: false });
  expect(await ai.generate('private', schema, valid)).toEqual({ allowed: true });
  expect(http.mock.calls[2]![0]).toContain('groq'); expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret|private|other/);
});
test('hangs respect combined deadline and two-request concurrency bound', async () => {
  const http = vi.fn(() => new Promise<Response>(() => {}));
  const ai = new AiAdapter({ GEMINI_API_KEY: 'x' }, http, () => {});
  const start = Date.now();
  expect(await Promise.all(Array.from({ length: 4 }, () => ai.generate('x', schema, valid, 30)))).toEqual([null, null, null, null]);
  expect(Date.now() - start).toBeLessThan(300); expect(http).toHaveBeenCalledTimes(2);
});
test('invalid structured output falls back and background queue is bounded', async () => {
  expect(await new AiAdapter({ GROQ_API_KEY: 'x' }, async () => output({ answer: 99 }), () => {}).generate('x', schema, valid)).toBeNull();
  const queue = new BackgroundQueue(); let release!: () => void;
  queue.enqueue(() => new Promise<void>(resolve => { release = resolve; }));
  for (let i = 0; i < 64; i++) expect(queue.enqueue(async () => {})).toBe(true);
  expect(queue.enqueue(async () => {})).toBe(false); release(); await queue.flush();
});
test('templates reject invented statistics and unsupported placeholders', () => {
  expect(validTemplate('runs', '{batter} scores 100')).toBe(false);
  expect(validTemplate('runs', '{unknown}')).toBe(false);
  const { delivery } = advanceMatch(initialMatch());
  expect(renderCommentary(delivery, '{unknown} 99')).not.toMatch(/unknown|99|\{/);
});
