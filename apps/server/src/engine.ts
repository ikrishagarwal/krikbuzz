import type { Delivery, DeliveryInput, InningsScore, MatchState, Team } from '@krikbuzz/shared';

export const TEAMS: [Team, Team] = [
  { id: 'mumbai', name: 'Mumbai Mariners', shortName: 'MUM', players: [
    'Aarav Shah', 'Rohan Desai', 'Kabir Mehta', 'Dev Patel', 'Ishaan Rao',
    'Arjun Nair', 'Vihaan Joshi', 'Neil Kulkarni', 'Yash Sinha', 'Aadi Kapoor', 'Om Menon',
  ] },
  { id: 'chennai', name: 'Chennai Chargers', shortName: 'CHE', players: [
    'Aditya Raman', 'Sai Krishnan', 'Karthik Iyer', 'Pranav Kumar', 'Nikhil Raj',
    'Vikram Das', 'Ashwin Balan', 'Varun Mani', 'Surya Nathan', 'Rahul Sen', 'Hari Prasad',
  ] },
];

function newInnings(batting: Team, bowling: Team): InningsScore {
  return {
    battingTeamId: batting.id, bowlingTeamId: bowling.id,
    runs: 0, wickets: 0, legalBalls: 0, extras: 0,
    striker: 0, nonStriker: 1, nextBatter: 2, freeHit: false,
    batters: batting.players.map(name => ({ name, runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null })),
    bowlers: bowling.players.slice(6).map(name => ({ name, legalBalls: 0, runs: 0, wickets: 0 })),
  };
}

export function initialMatch(seq = 0, loopId = 1): MatchState {
  return {
    matchId: 'demo', seq, loopId, deliveryIndex: 0, status: 'live', innings: 1,
    maxOvers: 20, teams: structuredClone(TEAMS),
    scorecards: [newInnings(TEAMS[0], TEAMS[1]), newInnings(TEAMS[1], TEAMS[0])],
    target: null, result: null,
  };
}

function validate(input: DeliveryInput, score: InningsScore) {
  const { runsBat, extras, extraType, wicket } = input;
  if (!Number.isInteger(runsBat) || runsBat < 0 || runsBat > 6 ||
      !Number.isInteger(extras) || extras < 0 || extras > 6) throw new Error('Invalid runs');
  if (!['none', 'wide', 'no_ball', 'bye', 'leg_bye'].includes(extraType)) throw new Error('Invalid extra type');
  if (wicket !== null && !['bowled', 'caught', 'run_out'].includes(wicket)) throw new Error('Invalid wicket');
  if ((extraType === 'none') !== (extras === 0)) throw new Error('Extra type and runs disagree');
  if (['wide', 'bye', 'leg_bye'].includes(extraType) && runsBat !== 0) throw new Error('Extras cannot be bat runs');
  // Demo no-balls carry one penalty run; combined no-ball/byes are not generated.
  if (extraType === 'no_ball' && extras !== 1) throw new Error('No-ball requires one penalty run');
  if (wicket && wicket !== 'run_out' && (extraType === 'no_ball' || extraType === 'wide' || score.freeHit)) {
    throw new Error('Invalid dismissal on an illegal delivery or free hit');
  }
  // The demo only models striker dismissals without completed runs.
  if (wicket && (runsBat !== 0 || extras > (extraType === 'no_ball' || extraType === 'wide' ? 1 : 0))) {
    throw new Error('Dismissals with completed runs are outside the demo rules');
  }
}

export function applyDelivery(previous: MatchState, input: DeliveryInput): { state: MatchState; delivery: Delivery } {
  if (previous.status !== 'live') throw new Error('Match has completed');
  const state = structuredClone(previous);
  const score = state.scorecards[state.innings - 1]!;
  validate(input, score);
  const striker = score.batters[score.striker]!;
  const bowler = score.bowlers[Math.floor(score.legalBalls / 6) % score.bowlers.length]!;
  const legal = input.extraType !== 'wide' && input.extraType !== 'no_ball';
  const delivery: Delivery = {
    ...input, matchId: state.matchId, seq: state.seq + 1, loopId: state.loopId,
    innings: state.innings, over: Math.floor(score.legalBalls / 6) + 1,
    ball: score.legalBalls % 6 + 1, batter: striker.name, bowler: bowler.name, legal,
    scoreAfter: { runs: 0, wickets: 0, legalBalls: 0 },
  };

  score.runs += input.runsBat + input.extras;
  score.extras += input.extras;
  striker.runs += input.runsBat;
  // Statistical balls faced include no-balls, but exclude wides.
  if (input.extraType !== 'wide') striker.balls++;
  if (input.runsBat === 4) striker.fours++;
  if (input.runsBat === 6) striker.sixes++;
  bowler.runs += input.runsBat + (['wide', 'no_ball'].includes(input.extraType) ? input.extras : 0);
  if (legal) { score.legalBalls++; bowler.legalBalls++; }
  if (input.wicket) {
    striker.dismissal = input.wicket;
    score.wickets++;
    if (input.wicket !== 'run_out') bowler.wickets++;
    if (score.wickets < 10) score.striker = score.nextBatter++;
  }
  const runningRuns = input.runsBat + input.extras - (['wide', 'no_ball'].includes(input.extraType) ? 1 : 0);
  if (runningRuns % 2 === 1) [score.striker, score.nonStriker] = [score.nonStriker, score.striker];
  if (legal && score.legalBalls % 6 === 0) [score.striker, score.nonStriker] = [score.nonStriker, score.striker];
  score.freeHit = input.extraType === 'no_ball' || (score.freeHit && !legal);
  state.seq++;
  state.deliveryIndex++;
  delivery.scoreAfter = { runs: score.runs, wickets: score.wickets, legalBalls: score.legalBalls };

  const allOutOrOvers = score.wickets === 10 || score.legalBalls === state.maxOvers * 6;
  const chased = state.innings === 2 && score.runs >= state.target!;
  if (state.innings === 1 && allOutOrOvers) {
    state.target = score.runs + 1;
    state.innings = 2;
  } else if (state.innings === 2 && (allOutOrOvers || chased)) {
    state.status = 'completed';
    state.result = chased
      ? `${state.teams[1].name} won by ${10 - score.wickets} wickets`
      : score.runs === state.target! - 1
        ? 'Match tied'
        : `${state.teams[0].name} won by ${state.target! - 1 - score.runs} runs`;
  }
  return { state, delivery };
}

export function nextSeedDelivery(state: MatchState): DeliveryInput {
  const index = state.deliveryIndex;
  const score = state.scorecards[state.innings - 1]!;
  const pattern = [0, 1, 4, 0, 2, 1, 6, 1, 0, 2, 4, 1];
  if (index % 29 === 9) return { runsBat: 0, extras: 1, extraType: 'wide', wicket: null };
  if (index % 37 === 14) return { runsBat: 2, extras: 1, extraType: 'no_ball', wicket: null };
  if (index % 41 === 21) return { runsBat: 0, extras: 1, extraType: 'bye', wicket: null };
  if (index % 43 === 25) return { runsBat: 0, extras: 2, extraType: 'leg_bye', wicket: null };
  if (index % 19 === 18 && !score.freeHit) return { runsBat: 0, extras: 0, extraType: 'none', wicket: 'caught' };
  return { runsBat: pattern[(index + state.innings - 1) % pattern.length]!, extras: 0, extraType: 'none', wicket: null };
}

export function advanceMatch(previous: MatchState) {
  const current = previous.status === 'completed' ? initialMatch(previous.seq, previous.loopId + 1) : previous;
  return applyDelivery(current, nextSeedDelivery(current));
}
