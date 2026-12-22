import { expect, test } from 'vitest';
import { initialMatch, predictionWindow, runsBucket } from './index.js';
test.each([[0, '0-5'], [5, '0-5'], [6, '6-10'], [10, '6-10'], [11, '11+'], [37, '11+']])('bucket for %s runs is %s', (runs, bucket) => {
  expect(runsBucket(Number(runs))).toBe(bucket);
});
test('window stays open at over boundary and closes on first illegal delivery', () => {
  const state = initialMatch();
  expect(predictionWindow(state, false).over).toBe(2);
  state.scorecards[0].legalBalls = 6;
  expect(predictionWindow(state, false).over).toBe(2);
  expect(predictionWindow(state, true).over).toBe(3);
  state.scorecards[0].legalBalls = 119;
  expect(predictionWindow(state, true).open).toBe(false);
  state.status = 'completed';
  expect(predictionWindow(state, false).open).toBe(false);
});
