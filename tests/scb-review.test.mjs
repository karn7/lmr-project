import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectScbAmounts, autoCorrectScbRates } from '../lib/scb-review.mjs';

const screenshotItems = [
  { currency: 'USD', amount: '100000', rate: '33.71', documentTotal: '3370000' },
  { currency: 'USD', amount: '90000', rate: '33.71', documentTotal: '3033900' },
  { currency: 'USD', amount: '51000', rate: '33.71', documentTotal: '1719720' },
  { currency: 'USD', amount: '26000', rate: '33.71', documentTotal: '876460' },
];

test('the reported screenshot identifies precisely rows 1 and 3 and the 490 baht net mismatch', () => {
  const review = inspectScbAmounts(screenshotItems, '9000080');
  assert.equal(review.totalCents, 900057000);
  assert.equal(review.linesMatch, false);
  assert.equal(review.totalMatches, false);
  assert.deepEqual(review.issues.map((line) => [line.index, line.differenceCents, line.suggestedRate]), [[0, 100000, 33.7], [2, -51000, 33.72]]);
  assert.deepEqual(screenshotItems.map((item) => item.rate), ['33.71', '33.71', '33.71', '33.71']);
});

test('operator-applied rates match every printed row and total without modifying printed amounts', () => {
  const review = inspectScbAmounts(screenshotItems, '9000080');
  const corrected = screenshotItems.map((item, index) => ({ ...item, rate: review.lines[index].suggestedRate ?? item.rate }));
  const result = inspectScbAmounts(corrected, '9000080');
  assert.equal(result.totalCents, 900008000);
  assert.equal(result.linesMatch, true);
  assert.equal(result.totalMatches, true);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(corrected.map((item) => item.documentTotal), screenshotItems.map((item) => item.documentTotal));
});

test('automatic correction fixes the screenshot and exposes both original and derived rates', () => {
  const before = structuredClone(screenshotItems);
  const result = autoCorrectScbRates(screenshotItems, '9000080');
  assert.deepEqual(result.corrections, [{ index: 0, from: '33.71', to: 33.7 }, { index: 2, from: '33.71', to: 33.72 }]);
  const review = inspectScbAmounts(result.items, '9000080');
  assert.equal(review.linesMatch, true);
  assert.equal(review.totalMatches, true);
  assert.deepEqual(result.items.map((item) => item.documentTotal), screenshotItems.map((item) => item.documentTotal));
  assert.deepEqual(result.items.map((item) => item.amount), screenshotItems.map((item) => item.amount));
  assert.deepEqual(screenshotItems, before);
  assert.deepEqual(autoCorrectScbRates(result.items, '9000080').corrections, []);
});

test('automatic correction makes no changes when printed totals disagree or any row cannot be repaired', () => {
  for (const [items, total] of [
    [screenshotItems, 9000000], [screenshotItems, ''],
    [[{ ...screenshotItems[0], amount: '' }, ...screenshotItems.slice(1)], 9000080],
    [[{ ...screenshotItems[0], documentTotal: '' }, ...screenshotItems.slice(1)], 9000080],
    [[{ amount: 1e12, rate: 1, documentTotal: 0.01 }], 0.01],
  ]) {
    const result = autoCorrectScbRates(items, total);
    assert.equal(result.items, items);
    assert.deepEqual(result.corrections, []);
  }
});

test('offsetting row errors cannot enable saving even when grand total matches', () => {
  const result = inspectScbAmounts([{ amount: 10, rate: 2, documentTotal: 30 }, { amount: 10, rate: 3, documentTotal: 20 }], 50);
  assert.equal(result.totalMatches, true);
  assert.equal(result.linesMatch, false);
  assert.equal(result.issues.length, 2);
});

test('missing, fractional-cent and invalid amounts stay blocked without invented rate suggestions', () => {
  for (const patch of [{ amount: '' }, { amount: null }, { amount: 0 }, { amount: -1 }, { amount: 'NaN' }, { amount: 1.001 }, { documentTotal: '' }, { documentTotal: null }, { documentTotal: 1.001 }]) {
    const result = inspectScbAmounts([{ ...screenshotItems[0], ...patch }], 3370000);
    assert.equal(result.linesMatch, false);
    assert.equal(result.issues[0].suggestedRate, null);
  }
  assert.equal(inspectScbAmounts([], 0).linesMatch, false);
  assert.equal(inspectScbAmounts(screenshotItems, '').totalMatches, false);
  assert.equal(inspectScbAmounts([{ amount: 1e12, rate: 0.1, documentTotal: 0.01 }], 0.01).issues[0].suggestedRate, null);
});
