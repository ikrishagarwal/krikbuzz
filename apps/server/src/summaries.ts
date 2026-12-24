import { formatOvers, type InningsScore, type InningsSummary } from '@krikbuzz/shared';
import { ai, objectSchema } from './ai.js';
export async function buildSummary(loopId: number, innings: number, score: InningsScore, adapter: Pick<import('./ai.js').AiAdapter, 'generate'> = ai): Promise<InningsSummary> {
  const leadingBatter = [...score.batters].sort((a, b) => b.runs - a.runs)[0]!;
  const leadingBowler = [...score.bowlers].sort((a, b) => b.wickets - a.wickets)[0]!;
  const facts = { runs: score.runs, wickets: score.wickets, overs: formatOvers(score.legalBalls),
    leadingBatter: { name: leadingBatter.name, runs: leadingBatter.runs },
    leadingBowler: { name: leadingBowler.name, wickets: leadingBowler.wickets },
    boundaries: score.batters.reduce((n, b) => n + b.fours + b.sixes, 0) };
  const total = `${score.battingTeamId === 'mumbai' ? 'Mumbai Mariners' : 'Chennai Chargers'} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs.`;
  const supported = [`${facts.leadingBatter.name} led the batting with ${facts.leadingBatter.runs} runs.`,
    `${facts.leadingBowler.name} led the bowling with ${facts.leadingBowler.wickets} wickets.`, `${facts.boundaries} boundaries in the innings.`];
  supported.push(`${facts.runs - score.extras} runs came off the bat.`, `${score.extras} extras contributed to the total.`);
  const selection = await adapter.generate(`Select a summary wording and exactly three distinct supported highlights for these innings facts: ${JSON.stringify(facts)}. Highlight references: ${JSON.stringify(supported)}.`,
    objectSchema({ wording: { type: 'string', enum: ['finished', 'closed'] }, highlights: { type: 'array', items: { type: 'integer', minimum: 0, maximum: supported.length - 1 }, minItems: 3, maxItems: 3 } }),
    (v): v is { wording: 'finished' | 'closed'; highlights: number[] } => {
      if (!v || typeof v !== 'object' || Object.keys(v).sort().join() !== 'highlights,wording') return false;
      const r = v as { wording: string; highlights: number[] };
      return ['finished', 'closed'].includes(r.wording) && Array.isArray(r.highlights) && r.highlights.length === 3 && new Set(r.highlights).size === 3 && r.highlights.every(i => Number.isInteger(i) && i >= 0 && i < supported.length);
    }, 1500);
  const highlights = (selection?.highlights ?? [0, 1, 2]).map(i => supported[i]!);
  const text = `${selection?.wording === 'closed' ? total.replace('finished on', 'closed on') : total} ${highlights[0]}`;
  return { id: `demo:${loopId}:${innings}`, matchId: 'demo', loopId, innings, facts, text, highlights };
}
