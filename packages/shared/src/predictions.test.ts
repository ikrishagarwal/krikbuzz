import { expect, test } from 'vitest';
import { initialMatch, predictionWindow, runsBucket, predictionPoints, PREDICTION_BUCKETS } from './index.js';
test.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [37, '11+']])('bucket for %s runs is %s', (runs, bucket) => {
  expect(runsBucket(Number(runs))).toBe(bucket);
});
test('window stays open at over boundary and closes on first illegal delivery', () => {
  const state = initialMatch();
  expect(predictionWindow(state, false).over).toBe(1);
  state.scorecards[0].legalBalls = 6;
  expect(predictionWindow(state, false).over).toBe(2);
  expect(predictionWindow(state, true).over).toBe(3);
  state.scorecards[0].legalBalls = 119;
  expect(predictionWindow(state, true).open).toBe(false);
  state.status = 'completed';
  expect(predictionWindow(state, false)).toMatchObject({ open: true, loopId: 2, innings: 1, over: 1 });
});

test.each(PREDICTION_BUCKETS.flatMap((predicted, i) => PREDICTION_BUCKETS.map((actual, j) => [predicted, actual, Math.abs(i-j) === 0 ? 10 : Math.abs(i-j) === 1 ? 3 : 0] as const)))('prediction %s against %s earns %s', (predicted, actual, expected) => {
  expect(predictionPoints(predicted, actual)).toBe(expected);
});
test('first over in either innings closes on a wide or no-ball', () => {
  const state = initialMatch();
  for (const innings of [1,2] as const) {
    state.innings = innings;
    expect(predictionWindow(state, false).over).toBe(1);
    expect(predictionWindow(state, true).over).toBe(2);
  }
});
