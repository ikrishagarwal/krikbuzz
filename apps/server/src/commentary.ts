import type { Delivery } from '@krikbuzz/shared';
import { ai, objectSchema } from './ai.js';
export const TEMPLATE_VERSION = 1;
// A finite presentation grammar prevents invented statistics and unsupported placeholders.
export const templates = {
  dot: ['{bowler} to {batter}: no runs.', 'No addition to the score. {bowler} keeps {batter} quiet.'],
  runs: ['{batter} adds {runsBat} runs off {bowler}.', '{runsBat} runs for {batter}, facing {bowler}.'],
  boundary: ['{batter} finds the boundary for {runsBat} off {bowler}.', 'A boundary for {batter}: {runsBat} runs.'],
  extra: ['{bowler} to {batter}: {extraType}, {extras} extras and {runsBat} bat runs.', '{extraType} from {bowler}: {extras} extras, {runsBat} off the bat.'],
  wicket: ['{batter} is dismissed: {wicket}.', 'Wicket! {batter} departs, {wicket}.'],
} as const;
export type Outcome = keyof typeof templates;
export function outcome(d: Delivery): Outcome { return d.wicket ? 'wicket' : d.extraType !== 'none' ? 'extra' : d.runsBat === 4 || d.runsBat === 6 ? 'boundary' : d.runsBat ? 'runs' : 'dot'; }
export function validTemplate(key: string, value: unknown): value is string {
  return key in templates && typeof value === 'string' && (templates[key as Outcome] as readonly string[]).includes(value);
}
export async function generateTemplates() {
  const properties = Object.fromEntries(Object.entries(templates).map(([key, choices]) => [key, { type: 'string', enum: choices }]));
  return ai.generate(`Select one presentation template for each delivery outcome from these choices. Preserve placeholders exactly: ${JSON.stringify(templates)}`,
    objectSchema(properties), (v): v is Record<Outcome, string> => !!v && typeof v === 'object' && Object.keys(v).length === Object.keys(templates).length && Object.keys(templates).every(key => validTemplate(key, (v as Record<string, unknown>)[key])));
}
export function renderCommentary(d: Delivery, template?: string) {
  const key = outcome(d);
  const chosen = validTemplate(key, template) ? template : templates[key][0];
  const fields: Record<string, string | number> = { batter: d.batter, bowler: d.bowler, runsBat: d.runsBat, extras: d.extras, extraType: d.extraType.replace('_', ' '), wicket: d.wicket?.replace('_', ' ') ?? '' };
  return chosen.replace(/\{(\w+)\}/g, (_match, name: string) => String(fields[name]));
}

export async function deliveryCommentary(delivery: Delivery, adapter: Pick<import('./ai.js').AiAdapter, 'generate'> = ai) {
  const key = outcome(delivery);
  const choices = templates[key];
  const selection = await adapter.generate(`Choose wording for this delivery only. Facts: ${JSON.stringify(delivery)}. Choose exactly one template: ${JSON.stringify(choices)}. Names and statistics are rendered by code.`,
    objectSchema({ template: { type: 'string', enum: choices } }),
    (v): v is { template: string } => !!v && typeof v === 'object' && Object.keys(v).join() === 'template' && validTemplate(key, (v as { template: unknown }).template), 1200);
  return renderCommentary(delivery, selection?.template);
}
