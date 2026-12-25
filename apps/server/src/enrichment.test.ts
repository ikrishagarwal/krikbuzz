import { expect, test, vi } from 'vitest';
import { moderationAi, moderate } from './ai.js';
import { buildSummary } from './summaries.js';
import { initialMatch } from '@krikbuzz/shared';
test('summary selects exactly three distinct supported references and deterministic fallback remains grounded', async () => {
  const score = initialMatch().scorecards[0];
  const adapter = { generate: vi.fn(async (_prompt, _schema, validate) => {
    expect(validate({ wording: 'closed', highlights: [4,3,1] })).toBe(true);
    expect(validate({ wording: 'closed', highlights: [1,1,2] })).toBe(false);
    expect(validate({ wording: 'closed', highlights: [1,2,99] })).toBe(false);
    return { wording: 'closed', highlights: [4,3,1] };
  }) };
  const summary = await buildSummary(1,1,score,adapter as never);
  expect(summary.highlights).toHaveLength(3); expect(new Set(summary.highlights).size).toBe(3);
  expect(summary.text).toContain('closed on 0/0');
  const fallback = await buildSummary(1,1,score,{ generate: async () => null });
  expect(fallback.highlights).toHaveLength(3);
});
test('moderation reports explicit approval, rejection and provider unavailability', async () => {
  const spy = vi.spyOn(moderationAi, 'generate').mockResolvedValueOnce({allowed:true}).mockResolvedValueOnce({allowed:false}).mockResolvedValueOnce(null);
  try { expect(await moderate('hello')).toBe('approved'); expect(await moderate('abuse without profanity')).toBe('rejected'); expect(await moderate('hello')).toBe('unavailable'); }
  finally { spy.mockRestore(); }
});
