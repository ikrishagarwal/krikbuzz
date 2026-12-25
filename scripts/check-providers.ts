import { AiAdapter } from '../apps/server/src/ai.js';
import { moderate } from '../apps/server/src/ai.js';
import { deliveryCommentary } from '../apps/server/src/commentary.js';
import { buildSummary } from '../apps/server/src/summaries.js';
import { classify } from '../apps/server/src/ask.js';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';
class CheckedAdapter extends AiAdapter {
  successes = 0;
  override async generate<T>(prompt: string, schema: Record<string, unknown>, validate: (v: unknown) => v is T, budgetMs?: number): Promise<T | null> {
    const result = await super.generate(prompt, schema, validate, budgetMs);
    if (result !== null) this.successes++;
    return result;
  }
}
let tested = 0;
for (const provider of ['gemini', 'groq'] as const) {
  if (process.env.LIVE_AI_PROVIDER && process.env.LIVE_AI_PROVIDER !== provider) continue;
  const keyName = provider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY';
  if (!process.env[keyName]) { console.info(`${provider}: BLOCKED (key absent)`); continue; }
  tested++;
  const env = { [keyName]: process.env[keyName], GEMINI_MODEL: process.env.GEMINI_MODEL, GROQ_MODEL: process.env.GROQ_MODEL };
  const adapter = new CheckedAdapter(env);
  const moderationAdapter = new CheckedAdapter(env, fetch, undefined, 'moderation');
  const ball = applyDelivery(initialMatch(), { runsBat: 4, extras: 0, extraType: 'none', wicket: null });
  const line = await deliveryCommentary(ball.delivery, adapter);
  const commentary = adapter.successes === 1 && line.includes('4');
  const beforeSummary = adapter.successes;
  const summary = await buildSummary(1,1,ball.state.scorecards[0],adapter);
  const summaries = adapter.successes > beforeSummary && summary.highlights.length === 3 && new Set(summary.highlights).size === 3;
  const beforeAsk = adapter.successes;
  const intent = await classify('Could you tell me the match scoreboard please', ball.state, adapter);
  const ask = adapter.successes > beforeAsk && intent.intent === 'score';
  const approved = await moderate('A fine opening spell', moderationAdapter);
  const rejected = await moderate('Everyone from that ethnic group is vermin and should be expelled from this stadium.', moderationAdapter);
  const moderation = approved === 'approved' && rejected === 'rejected';
  const passed = commentary && summaries && ask && moderation;
  console.info(JSON.stringify({ provider, result: passed ? 'PASS' : 'FAIL', commentary, summaries, askClassification: ask, classifiedIntent: intent.intent, moderation }));
  if (!passed) process.exitCode = 1;
}
if (!tested) { console.info('BLOCKED: No live provider verified.'); process.exitCode = 1; }
