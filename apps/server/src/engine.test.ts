import { describe, expect, test } from 'vitest';
import { formatOvers, type DeliveryInput } from '@krikbuzz/shared';
import { advanceMatch, applyDelivery, initialMatch } from './engine.js';

const dot: DeliveryInput = { runsBat: 0, extras: 0, extraType: 'none', wicket: null };

describe('cricket scoring', () => {
  test('scores bat runs without mutating the previous state', () => {
    const before = initialMatch();
    const { state, delivery } = applyDelivery(before, { ...dot, runsBat: 4 });
    expect(before.seq).toBe(0);
    expect(state.seq).toBe(1);
    expect(state.scorecards[0]).toMatchObject({ runs: 4, legalBalls: 1, extras: 0 });
    expect(state.scorecards[0].batters[0]).toMatchObject({ runs: 4, balls: 1, fours: 1 });
    expect(delivery.scoreAfter).toEqual({ runs: 4, wickets: 0, legalBalls: 1 });
  });
  test('wide adds a penalty without counting a legal ball, ball faced or strike change', () => {
    const { state } = applyDelivery(initialMatch(), { ...dot, extras: 1, extraType: 'wide' });
    expect(state.scorecards[0]).toMatchObject({ runs: 1, legalBalls: 0, striker: 0 });
    expect(state.scorecards[0].batters[0]!.balls).toBe(0);
    expect(state.scorecards[0].bowlers[0]).toMatchObject({ runs: 1, legalBalls: 0 });
  });
  test('no-ball adds bat runs and penalty, preserves legal count and grants a free hit', () => {
    const { state } = applyDelivery(initialMatch(), { ...dot, runsBat: 4, extras: 1, extraType: 'no_ball' });
    expect(state.scorecards[0]).toMatchObject({ runs: 5, legalBalls: 0, extras: 1, striker: 0, freeHit: true });
    expect(state.scorecards[0].batters[0]).toMatchObject({ runs: 4, balls: 1 });
    const wide = applyDelivery(state, { ...dot, extras: 1, extraType: 'wide' }).state;
    expect(wide.scorecards[0].freeHit).toBe(true);
    expect(() => applyDelivery(wide, { ...dot, wicket: 'caught' })).toThrow('Invalid dismissal');
    expect(applyDelivery(wide, dot).state.scorecards[0].freeHit).toBe(false);
  });
  test.each(['bye', 'leg_bye'] as const)('%s changes strike but is not charged to batter or bowler', extraType => {
    const { state } = applyDelivery(initialMatch(), { ...dot, extras: 1, extraType });
    expect(state.scorecards[0]).toMatchObject({ runs: 1, legalBalls: 1, striker: 1 });
    expect(state.scorecards[0].batters[0]!.runs).toBe(0);
    expect(state.scorecards[0].bowlers[0]!.runs).toBe(0);
  });
  test('running runs exclude the wide penalty for strike rotation', () => {
    const { state } = applyDelivery(initialMatch(), { ...dot, extras: 2, extraType: 'wide' });
    expect(state.scorecards[0].striker).toBe(1);
  });
  test('six legal deliveries finish an over, change strike and change bowler', () => {
    let state = initialMatch();
    for (let i = 0; i < 5; i++) state = applyDelivery(state, dot).state;
    state = applyDelivery(state, { ...dot, runsBat: 1 }).state;
    expect(state.scorecards[0].striker).toBe(0);
    expect(formatOvers(state.scorecards[0].legalBalls)).toBe('1.0');
    expect(applyDelivery(state, dot).delivery.bowler).toBe(state.scorecards[0].bowlers[1]!.name);
  });
  test.each(['caught', 'bowled'] as const)('%s replaces the striker and credits the bowler', wicket => {
    const { state } = applyDelivery(initialMatch(), { ...dot, wicket });
    expect(state.scorecards[0]).toMatchObject({ wickets: 1, striker: 2, nextBatter: 3 });
    expect(state.scorecards[0].batters[0]!.dismissal).toBe(wicket);
    expect(state.scorecards[0].bowlers[0]!.wickets).toBe(1);
  });
  test('run-out on a no-ball counts as a wicket without bowler credit', () => {
    const { state } = applyDelivery(initialMatch(), { ...dot, extras: 1, extraType: 'no_ball', wicket: 'run_out' });
    expect(state.scorecards[0]).toMatchObject({ wickets: 1, legalBalls: 0 });
    expect(state.scorecards[0].bowlers[0]!.wickets).toBe(0);
  });
  test('all-out transitions to a fresh second innings and establishes a target', () => {
    let state = applyDelivery(initialMatch(), { ...dot, runsBat: 6 }).state;
    for (let i = 0; i < 10; i++) state = applyDelivery(state, { ...dot, wicket: 'bowled' }).state;
    expect(state.innings).toBe(2);
    expect(state.target).toBe(7);
    expect(state.scorecards[1]).toMatchObject({ runs: 0, wickets: 0, legalBalls: 0 });
  });
  test('20 overs end an innings, and a completed chase ends the match', () => {
    let state = initialMatch();
    for (let i = 0; i < 120; i++) state = applyDelivery(state, dot).state;
    expect(state.innings).toBe(2);
    expect(state.target).toBe(1);
    state = applyDelivery(state, { ...dot, runsBat: 1 }).state;
    expect(state.status).toBe('completed');
    expect(state.result).toContain('10 wickets');
    expect(() => applyDelivery(state, dot)).toThrow('completed');
  });
  test('chase can finish on a wide without a legal delivery', () => {
    const state = initialMatch();
    state.innings = 2; state.target = 1;
    const next = applyDelivery(state, { ...dot, extras: 1, extraType: 'wide' }).state;
    expect(next.status).toBe('completed');
    expect(next.scorecards[1].legalBalls).toBe(0);
  });
  test('handles ties and a first-team victory', () => {
    for (const [target, result] of [[1, 'Match tied'], [4, '3 runs']] as const) {
      let state = initialMatch();
      state.innings = 2; state.target = target;
      for (let i = 0; i < 120; i++) state = applyDelivery(state, dot).state;
      expect(state.result).toContain(result);
    }
  });
  test('rejects contradictory scoring inputs', () => {
    expect(() => applyDelivery(initialMatch(), { ...dot, runsBat: -1 })).toThrow('Invalid runs');
    expect(() => applyDelivery(initialMatch(), { ...dot, extras: 1 })).toThrow('disagree');
    expect(() => applyDelivery(initialMatch(), { ...dot, runsBat: 4, extras: 1, extraType: 'wide' })).toThrow('bat runs');
    expect(() => applyDelivery(initialMatch(), { ...dot, extras: 1, extraType: 'no_ball', wicket: 'bowled' })).toThrow('Invalid dismissal');
  });
  test('seed repeats exactly while sequence numbers never reset', () => {
    let state = initialMatch();
    const first: DeliveryInput[] = [];
    while (state.status !== 'completed') {
      const next = advanceMatch(state);
      first.push({ runsBat: next.delivery.runsBat, extras: next.delivery.extras, extraType: next.delivery.extraType, wicket: next.delivery.wicket });
      state = next.state;
    }
    const seq = state.seq;
    for (const expected of first) {
      const next = advanceMatch(state);
      expect(next.delivery).toMatchObject(expected);
      expect(next.state.seq).toBe(state.seq + 1);
      expect(next.state.loopId).toBe(2);
      state = next.state;
    }
    expect(state.seq).toBe(seq * 2);
    expect(state.status).toBe('completed');
  });
});
