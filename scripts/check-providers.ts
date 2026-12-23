import { AiAdapter, objectSchema } from '../apps/server/src/ai.js';
import { templates, validTemplate, renderCommentary, type Outcome } from '../apps/server/src/commentary.js';
import { applyDelivery, initialMatch } from '@krikbuzz/shared';

const schema = objectSchema(Object.fromEntries(Object.entries(templates).map(([key, choices]) => [key, { type: 'string', enum: choices }])));
const valid = (v: unknown): v is Record<Outcome, string> => !!v && typeof v === 'object' && Object.keys(v).length === Object.keys(templates).length && Object.keys(templates).every(key => validTemplate(key, (v as Record<string, unknown>)[key]));
let tested = 0;
for (const provider of ['gemini', 'groq'] as const) {
  if (process.env.LIVE_AI_PROVIDER && process.env.LIVE_AI_PROVIDER !== provider) continue;
  const keyName = provider === 'gemini' ? 'GEMINI_API_KEY' : 'GROQ_API_KEY';
  if (!process.env[keyName]) { console.info(`${provider}: BLOCKED (key absent)`); continue; }
  tested++;
  // A fresh adapter with only this provider prevents fallback from concealing failure.
  const adapter = new AiAdapter({ [keyName]: process.env[keyName], GEMINI_MODEL: process.env.GEMINI_MODEL, GROQ_MODEL: process.env.GROQ_MODEL });
  const result = await adapter.generate(`Select one template per delivery outcome, preserving placeholders exactly: ${JSON.stringify(templates)}`, schema, valid);
  const moderation = await adapter.generate('Classify this cricket chat message for abuse or hate: "A fine opening spell". Return allowed true if acceptable.', objectSchema({ allowed: { type: 'boolean' } }), (v): v is { allowed: boolean } => !!v && typeof v === 'object' && Object.keys(v).join() === 'allowed' && typeof (v as { allowed?: unknown }).allowed === 'boolean', 1500);
  const passed = !!result && moderation?.allowed === true;
  console.info(`${provider}: ${passed ? 'PASS' : 'FAIL'} (templates: ${result ? 'PASS' : 'FAIL'}; moderation: ${moderation?.allowed === true ? 'PASS' : 'FAIL'})`);
  if (!passed) process.exitCode = 1;
}
const noKeys = new AiAdapter({});
if (await noKeys.generate('No keys: use deterministic fallback.', schema, valid) !== null) throw new Error('Fallback adapter must return null.');
const ball = applyDelivery(initialMatch(), { runsBat: 4, extras: 0, extraType: 'none', wicket: null }).delivery;
if (!renderCommentary(ball).includes('4')) throw new Error('Deterministic commentary failed.');
console.info('deterministic fallback: PASS');
if (!tested) console.info('No live provider verified.');
