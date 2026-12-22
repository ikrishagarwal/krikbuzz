import { formatOvers, type InningsScore, type InningsSummary } from '@krikbuzz/shared';
import { ai, objectSchema } from './ai.js';
export async function buildSummary(loopId: number, innings: number, score: InningsScore): Promise<InningsSummary> {
  const leadingBatter = [...score.batters].sort((a, b) => b.runs - a.runs)[0]!;
  const leadingBowler = [...score.bowlers].sort((a, b) => b.wickets - a.wickets)[0]!;
  const facts = { runs: score.runs, wickets: score.wickets, overs: formatOvers(score.legalBalls),
    leadingBatter: { name: leadingBatter.name, runs: leadingBatter.runs },
    leadingBowler: { name: leadingBowler.name, wickets: leadingBowler.wickets },
    boundaries: score.batters.reduce((n, b) => n + b.fours + b.sixes, 0) };
  const selection = await ai.generate('Choose an innings summary presentation: score-first or highlights-first. Return style only.',
    objectSchema({ style: { type: 'string', enum: ['score-first', 'highlights-first'] } }),
    (v): v is { style: string } => !!v && typeof v === 'object' && Object.keys(v).join() === 'style' && ['score-first', 'highlights-first'].includes((v as { style: string }).style));
  const total = `${score.battingTeamId === 'mumbai' ? 'Mumbai Mariners' : 'Chennai Chargers'} finished on ${facts.runs}/${facts.wickets} in ${facts.overs} overs.`;
  const highlights = [`${facts.leadingBatter.name} led the batting with ${facts.leadingBatter.runs} runs.`,
    `${facts.leadingBowler.name} led the bowling with ${facts.leadingBowler.wickets} wickets.`, `${facts.boundaries} boundaries in the innings.`];
  const text = selection?.style === 'highlights-first' ? `${highlights[0]} ${total}` : `${total} ${highlights[0]}`;
  return { id: `demo:${loopId}:${innings}`, matchId: 'demo', loopId, innings, facts, text, highlights };
}
