import type { Delivery } from '@krikbuzz/shared';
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
export function renderCommentary(d: Delivery) {
  const choices = templates[outcome(d)];
  const chosen = choices[d.seq % choices.length]!;
  const fields: Record<string, string | number> = { batter: d.batter, bowler: d.bowler, runsBat: d.runsBat, extras: d.extras, extraType: d.extraType.replace('_', ' '), wicket: d.wicket?.replace('_', ' ') ?? '' };
  return chosen.replace(/\{(\w+)\}/g, (_match, name: string) => String(fields[name]));
}
