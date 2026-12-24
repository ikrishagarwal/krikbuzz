export type HealthResponse = { status: 'ok' };

export type ExtraType = 'none' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';
export type Wicket = 'bowled' | 'caught' | 'run_out';
export interface DeliveryInput {
  runsBat: number;
  extras: number;
  extraType: ExtraType;
  wicket: Wicket | null;
}
export interface Team {
  id: string;
  name: string;
  shortName: string;
  players: string[];
}
export interface Batter {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  dismissal: Wicket | null;
}
export interface Bowler {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
}
export interface InningsScore {
  battingTeamId: string;
  bowlingTeamId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  striker: number;
  nonStriker: number;
  nextBatter: number;
  freeHit: boolean;
  batters: Batter[];
  bowlers: Bowler[];
}
export interface MatchState {
  matchId: string;
  seq: number;
  loopId: number;
  deliveryIndex: number;
  status: 'live' | 'completed';
  innings: 1 | 2;
  maxOvers: number;
  teams: [Team, Team];
  scorecards: [InningsScore, InningsScore];
  target: number | null;
  result: string | null;
}
export interface Delivery extends DeliveryInput {
  matchId: string;
  seq: number;
  loopId: number;
  innings: 1 | 2;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  legal: boolean;
  scoreAfter: { runs: number; wickets: number; legalBalls: number };
}
export interface MatchSnapshot {
  match: MatchState;
  recentDeliveries: Delivery[];
  updatedAt: string;
}
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export * from './engine.js';
export type StreamEvent =
  | SupplementaryEvent
  | { type: 'ball'; seq: number; delivery: Delivery }
  | { type: 'ready'; seq: number }
  | { type: 'resync_required' }
  | { type: 'heartbeat' }
  | { type: 'prediction_window'; loopId: number; seq: number }
  | { type: 'leaderboard'; loopId: number; seq: number };
export interface Replay { seq: number; oldest: number; deliveries: Delivery[] }

export function applyStreamDelivery(snapshot: MatchSnapshot, delivery: Delivery): MatchSnapshot {
  if (delivery.seq <= snapshot.match.seq) return snapshot;
  if (delivery.seq !== snapshot.match.seq + 1) throw new Error('Sequence gap');
  const previous = snapshot.match.status === 'completed'
    ? initialMatch(snapshot.match.seq, snapshot.match.loopId + 1) : snapshot.match;
  const { state, delivery: expected } = applyDelivery(previous, delivery);
  const mismatch = Object.keys(expected).some(key => key !== 'scoreAfter' &&
    expected[key as keyof Delivery] !== delivery[key as keyof Delivery]);
  if (mismatch || expected.scoreAfter.runs !== delivery.scoreAfter.runs ||
      expected.scoreAfter.wickets !== delivery.scoreAfter.wickets ||
      expected.scoreAfter.legalBalls !== delivery.scoreAfter.legalBalls) throw new Error('Score mismatch');

  return { match: state, updatedAt: new Date().toISOString(), recentDeliveries:
    [...snapshot.recentDeliveries.filter(ball => ball.loopId === state.loopId), delivery].slice(-12) };
}
import { applyDelivery, initialMatch } from './engine.js';

export interface Profile { userId: string; name: string; role: 'fan' | 'admin' }
export interface PublicConfig { supabaseUrl: string; supabasePublishableKey: string }
export * from './predictions.js';

export interface ChatMessage { id: string; matchId: string; userId: string; name: string; text: string; createdAt: string }
export interface Commentary { id: string; matchId: string; loopId: number; seq: number; innings: number; text: string }
export type SupplementaryEvent = { type: 'chat'; message: ChatMessage } | { type: 'commentary'; commentary: Commentary } | { type: 'summary'; summary: InningsSummary };

export interface AskAnswer { answer: string; text: string; status: 'answered' | 'unsupported' | 'clarification'; loopId: number; seq: number; innings: number }

export interface InningsSummary {
  id: string; matchId: string; loopId: number; innings: number;
  facts: { runs: number; wickets: number; overs: string; boundaries: number;
    leadingBatter: { name: string; runs: number }; leadingBowler: { name: string; wickets: number } };
  text: string; highlights: string[];
}
export function mergeResources<T extends { id: string; loopId?: number }>(existing: T[], incoming: T[], loopId?: number): T[] {
  return [...new Map([...existing, ...incoming].filter(item => loopId === undefined || item.loopId === undefined || item.loopId === loopId).map(item => [item.id, item])).values()];
}

export function isMatchSnapshot(value: unknown): value is MatchSnapshot {
  if (!value || typeof value !== 'object') return false;
  const snapshot = value as MatchSnapshot; const m = snapshot.match;
  const count = (n: unknown, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= max;
  if (!m || m.matchId !== 'demo' || !count(m.seq) || !count(m.loopId) || m.loopId < 1 || !count(m.deliveryIndex) ||
      ![1,2].includes(m.innings) || !['live','completed'].includes(m.status) || !count(m.maxOvers,20) || m.maxOvers < 1 ||
      !Array.isArray(m.teams) || m.teams.length !== 2 || !Array.isArray(m.scorecards) || m.scorecards.length !== 2 ||
      typeof snapshot.updatedAt !== 'string' || !Array.isArray(snapshot.recentDeliveries)) return false;
  if (!m.teams.every(t => t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.shortName === 'string' && Array.isArray(t.players) && t.players.length === 11 && t.players.every(p => typeof p === 'string'))) return false;
  return m.scorecards.every(s => s && count(s.runs) && count(s.wickets,10) && count(s.legalBalls,m.maxOvers*6) && count(s.extras) &&
    count(s.striker,10) && count(s.nonStriker,10) && count(s.nextBatter,11) && typeof s.freeHit === 'boolean' &&
    Array.isArray(s.batters) && s.batters.length === 11 && s.batters.every(b => b && typeof b.name === 'string' && count(b.runs) && count(b.balls) && count(b.fours) && count(b.sixes)) &&
    Array.isArray(s.bowlers) && s.bowlers.length > 0 && s.bowlers.every(b => b && typeof b.name === 'string' && count(b.runs) && count(b.legalBalls) && count(b.wickets,10)));
}
