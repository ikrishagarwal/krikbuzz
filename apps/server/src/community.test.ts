import { expect, test } from 'vitest';
import { SlidingWindow, plainText, wordListAllows } from './community.js';
test('rolling limiter reserves attempts synchronously and expires at boundary', () => {
  let now = 0; const limiter = new SlidingWindow(5, 10000, () => now);
  expect(Array.from({ length: 6 }, () => limiter.take('a'))).toEqual([0, 0, 0, 0, 0, 10]);
  expect(limiter.take('b')).toBe(0); now = 10000; expect(limiter.take('a')).toBe(0);
});
test('normalizes text before word-list moderation and enforces plain text length', () => {
  expect(wordListAllows(plainText('ｆｕｃｋ', 500)!)).toBe(false);
  expect(plainText('a'.repeat(501), 500)).toBeNull();
  expect(plainText('hi\u0000', 500)).toBeNull();
  expect(plainText(' hello ', 500)).toBe('hello');
});
