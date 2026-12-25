import { expect, test, vi } from 'vitest';
import { applyDelivery, initialMatch, type DeliveryInput } from '@krikbuzz/shared';
import { outcome, renderCommentary, templates, type Outcome } from './commentary.js';

const dot: DeliveryInput = { runsBat: 0, extras: 0, extraType: 'none', wicket: null };
const cases: { input: DeliveryInput; key: Outcome; lines: [string, string] }[] = [
  { input: dot, key: 'dot', lines: ['Bowler to Batter: no runs.', 'No addition to the score. Bowler keeps Batter quiet.'] },
  { input: { ...dot, runsBat: 2 }, key: 'runs', lines: ['Batter adds 2 runs off Bowler.', '2 runs for Batter, facing Bowler.'] },
  { input: { ...dot, runsBat: 4 }, key: 'boundary', lines: ['Batter finds the boundary for 4 off Bowler.', 'A boundary for Batter: 4 runs.'] },
  { input: { ...dot, runsBat: 6 }, key: 'boundary', lines: ['Batter finds the boundary for 6 off Bowler.', 'A boundary for Batter: 6 runs.'] },
  { input: { ...dot, extras: 1, extraType: 'wide' }, key: 'extra', lines: ['Bowler to Batter: wide, 1 extras and 0 bat runs.', 'wide from Bowler: 1 extras, 0 off the bat.'] },
  { input: { ...dot, runsBat: 4, extras: 1, extraType: 'no_ball' }, key: 'extra', lines: ['Bowler to Batter: no ball, 1 extras and 4 bat runs.', 'no ball from Bowler: 1 extras, 4 off the bat.'] },
  { input: { ...dot, wicket: 'bowled' }, key: 'wicket', lines: ['Batter is dismissed: bowled.', 'Wicket! Batter departs, bowled.'] },
  { input: { ...dot, extras: 1, extraType: 'wide', wicket: 'run_out' }, key: 'wicket', lines: ['Batter is dismissed: run out.', 'Wicket! Batter departs, run out.'] },
];

test.each(cases)('local commentary renders $input as $key with stable sequence selection', ({ input, key, lines }) => {
  const { delivery } = applyDelivery(initialMatch(), input);
  for (const seq of [1, 2, 3, 100, 101]) {
    const facts = { ...delivery, seq, batter: 'Batter', bowler: 'Bowler' };
    expect(outcome(facts)).toBe(key);
    expect(renderCommentary(facts)).toBe(lines[seq % templates[key].length]);
    expect(renderCommentary({ ...facts })).toBe(renderCommentary(facts));
    expect(renderCommentary(facts)).not.toContain('{');
  }
});

test.each(['true', 'false'])('commentary makes zero provider calls with keys configured and enrichment %s', async enabled => {
  vi.stubEnv('GEMINI_API_KEY', 'test-gemini-key');
  vi.stubEnv('GROQ_API_KEY', 'test-groq-key');
  vi.stubEnv('AI_ENRICHMENT_ENABLED', enabled);
  const http = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected provider call'));
  vi.resetModules();
  try {
    const { renderCommentary: render } = await import('./commentary.js');
    for (const { input } of cases) {
      const { delivery } = applyDelivery(initialMatch(), input);
      expect(render(delivery)).toBe(renderCommentary(delivery));
    }
    expect(http).not.toHaveBeenCalled();
  } finally { http.mockRestore(); vi.resetModules(); vi.unstubAllEnvs(); }
});
