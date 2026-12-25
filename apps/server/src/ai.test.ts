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

const moderationAdapter = (env: NodeJS.ProcessEnv, http: typeof fetch, log = vi.fn()) =>
  new AiAdapter(env, http, log, 'moderation');
const geminiOutput = (value: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] }));

test('two occupied background slots cannot block the default moderation adapter', async () => {
  vi.useFakeTimers();
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
  const http = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
  // Singleton adapters capture fetch at construction; spy on that captured implementation via a fresh module.
  vi.resetModules();
  const isolated = await import('./ai.js');
  try {
    const background = [isolated.ai.generate('commentary', schema, valid), isolated.ai.generate('summary', schema, valid)];
    expect(http).toHaveBeenCalledTimes(2);
    http.mockResolvedValueOnce(geminiOutput({ allowed: true }));
    expect(await isolated.moderate('A fine opening spell')).toBe('approved');
    expect(http).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await Promise.all(background)).toEqual([null, null]);
  } finally { http.mockRestore(); vi.resetModules(); vi.unstubAllEnvs(); vi.useRealTimers(); }
});

test('moderation reserves fallback time after Gemini hangs and aborts its request', async () => {
  vi.useFakeTimers();
  const http = vi.fn().mockImplementationOnce(() => new Promise<Response>(() => {}))
    .mockImplementationOnce(() => new Promise<Response>(resolve => setTimeout(() => resolve(output({ allowed: true })), 1500)));
  try {
    const { moderate } = await import('./ai.js');
    const pending = moderate('private chat', moderationAdapter({ GEMINI_API_KEY: 'secret', GROQ_API_KEY: 'other' }, http));
    await vi.advanceTimersByTimeAsync(1999);
    expect(http).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(http).toHaveBeenCalledTimes(2);
    expect(http.mock.calls[0]![1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await pending).toBe('approved');
  } finally { vi.useRealTimers(); }
});

for (const provider of ['gemini', 'groq'] as const) {
  test(`sole eligible ${provider} gets all four seconds`, async () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const http = vi.fn(() => new Promise<Response>(resolve => setTimeout(() => resolve(provider === 'gemini' ? geminiOutput({ allowed: true }) : output({ allowed: true })), 3500)));
    try {
      const adapter = moderationAdapter({ [provider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY']: 'secret' }, http, log);
      const pending = adapter.generate('private', schema, valid);
      await vi.advanceTimersByTimeAsync(3500);
      expect(await pending).toEqual({ allowed: true });
      expect(http).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
}

test('moderation saturation and total deadline log safe workload-tagged skips', async () => {
  vi.useFakeTimers();
  const http = vi.fn(() => new Promise<Response>(() => {})); const log = vi.fn();
  try {
    const adapter = moderationAdapter({ GEMINI_API_KEY: 'secret-key', GROQ_API_KEY: 'other-key' }, http, log);
    const first = adapter.generate('private message', schema, valid);
    const second = adapter.generate('private message', schema, valid);
    expect(await adapter.generate('private message', schema, valid)).toBeNull();
    expect(log.mock.calls).toContainEqual(['gemini', 'busy', 'moderation']);
    expect(log.mock.calls).toContainEqual(['groq', 'busy', 'moderation']);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await Promise.all([first, second])).toEqual([null, null]);
    expect(http).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-key|other-key|private message/);
    expect(await adapter.generate('private message', schema, valid, 0)).toBeNull();
    expect(log.mock.calls).toContainEqual(['gemini', 'deadline_exhausted', 'moderation']);
    expect(log.mock.calls).toContainEqual(['groq', 'deadline_exhausted', 'moderation']);
  } finally { vi.useRealTimers(); }
});

test('moderation cooldown skips reserve the full budget for the sole eligible provider', async () => {
  vi.useFakeTimers();
  const http = vi.fn().mockResolvedValueOnce(new Response('sensitive body', { status: 429 }))
    .mockResolvedValueOnce(new Response('sensitive body', { status: 429 }));
  const log = vi.fn();
  try {
    const env = { GEMINI_API_KEY: 'secret-key', GROQ_API_KEY: 'other-key' };
    const adapter = moderationAdapter(env, http, log);
    expect(await adapter.generate('private message', schema, valid)).toBeNull();
    expect(await adapter.generate('private message', schema, valid)).toBeNull();
    expect(http).toHaveBeenCalledTimes(2);
    expect(log.mock.calls).toContainEqual(['gemini', 'cooldown', 'moderation']);
    expect(log.mock.calls).toContainEqual(['groq', 'cooldown', 'moderation']);
    await vi.advanceTimersByTimeAsync(60000);
    // Gemini recovers, but Groq returns to cooldown for a longer Retry-After.
    http.mockResolvedValueOnce(new Response('sensitive body', { status: 500 }))
      .mockResolvedValueOnce(new Response('sensitive body', { status: 429, headers: { 'Retry-After': '120' } }));
    expect(await adapter.generate('private message', schema, valid)).toBeNull();
    http.mockImplementationOnce(() => new Promise<Response>(resolve => setTimeout(() => resolve(geminiOutput({ allowed: true })), 3500)));
    const pending = adapter.generate('private message', schema, valid);
    await vi.advanceTimersByTimeAsync(3500);
    expect(await pending).toEqual({ allowed: true });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/secret-key|other-key|private message|sensitive body/);
  } finally { vi.useRealTimers(); }
});

test('moderation rejects invalid structured output and both provider failures', async () => {
  const { moderate } = await import('./ai.js');
  const log = vi.fn();
  const http = vi.fn().mockResolvedValueOnce(geminiOutput({ allowed: true, extra: 'sensitive body' }))
    .mockResolvedValueOnce(output({ allowed: 'yes' }))
    .mockRejectedValueOnce(new Error('private message secret-key'))
    .mockResolvedValueOnce(new Response('sensitive body', { status: 503 }));
  const adapter = moderationAdapter({ GEMINI_API_KEY: 'secret-key', GROQ_API_KEY: 'other-key' }, http, log);
  expect(await moderate('private message', adapter)).toBe('unavailable');
  expect(await moderate('private message', adapter)).toBe('unavailable');
  expect(log.mock.calls).toEqual([
    ['gemini', 'invalid_output', 'moderation'], ['groq', 'invalid_output', 'moderation'],
    ['gemini', 'invalid_response', 'moderation'], ['groq', 'http_503', 'moderation'],
  ]);
  const missing = moderationAdapter({}, http, log);
  expect(await moderate('private message', missing)).toBe('unavailable');
  expect(log.mock.calls).toContainEqual(['gemini', 'missing_key', 'moderation']);
  expect(log.mock.calls).toContainEqual(['groq', 'missing_key', 'moderation']);
  expect(http).toHaveBeenCalledTimes(4);
});
