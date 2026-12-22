import { expect, test } from 'vitest';
import { applyDelivery, applyStreamDelivery, initialMatch, type MatchSnapshot } from './index.js';
const input = { runsBat: 4, extras: 0, extraType: 'none', wicket: null } as const;
test('replay updates the entire scorecard, ignores duplicates, rejects gaps and mismatches', () => {
  const match = initialMatch();
  const snapshot: MatchSnapshot = { match, recentDeliveries: [], updatedAt: '' };
  const { state, delivery } = applyDelivery(match, input);
  const updated = applyStreamDelivery(snapshot, delivery);
  expect(updated.match).toEqual(state);
  expect(applyStreamDelivery(updated, delivery)).toBe(updated);
  expect(() => applyStreamDelivery(snapshot, { ...delivery, seq: 2 })).toThrow('Sequence gap');
  expect(() => applyStreamDelivery(snapshot, { ...delivery, scoreAfter: { runs: 99, wickets: 0, legalBalls: 1 } })).toThrow('Score mismatch');
});
test('replay resets the complete scorecard on a loop boundary', () => {
  const match = initialMatch(500, 2); match.status = 'completed';
  const { delivery } = applyDelivery(initialMatch(500, 3), input);
  expect(applyStreamDelivery({ match, recentDeliveries: [], updatedAt: '' }, delivery).match.loopId).toBe(3);
});
