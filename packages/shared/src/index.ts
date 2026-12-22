export type HealthResponse = { status: 'ok'; service: 'krikbuzz-live' };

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
