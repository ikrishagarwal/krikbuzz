import type { MatchState } from './index.js';
export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;
export type PredictionBucket = typeof PREDICTION_BUCKETS[number];
export interface PredictionWindow {
  matchId: string; loopId: number; innings: 1 | 2; over: number | null; open: boolean;
}
export interface Prediction {
  userId: string; matchId: string; loopId: number; innings: 1 | 2; over: number;
  bucket: PredictionBucket; status: 'pending' | 'settled' | 'void'; points: number;
}
export interface Leaderboard {
  matchId: string; loopId: number; entries: { userId: string; name: string; points: number }[];
}
export function runsBucket(runs: number): PredictionBucket {
  return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
}
export function predictionWindow(state: MatchState, currentOverStarted: boolean): PredictionWindow {
  // The completed score remains visible while fans can predict the next loop's first over.
  if (state.status === 'completed') return { matchId: state.matchId, loopId: state.loopId + 1, innings: 1, over: 1, open: true };
  const balls = state.scorecards[state.innings - 1]!.legalBalls;
  const boundary = balls % 6 === 0 && !currentOverStarted;
  const over = Math.floor(balls / 6) + (boundary ? 1 : 2);
  const open = state.status === 'live' && over <= state.maxOvers;
  return { matchId: state.matchId, loopId: state.loopId, innings: state.innings, over: open ? over : null, open };
}

export function predictionPoints(predicted: PredictionBucket, actual: PredictionBucket): number {
  const distance = Math.abs(PREDICTION_BUCKETS.indexOf(predicted) - PREDICTION_BUCKETS.indexOf(actual));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
