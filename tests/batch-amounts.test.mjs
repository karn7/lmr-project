import test from 'node:test';
import assert from 'node:assert/strict';
import { distributeBatchAmounts } from '../lib/batch-amounts.mjs';

test('distributes exact totals in thousands within each bill limit', () => {
  for (const count of [1, 2, 10, 100]) {
    for (let total = count * 15000; total <= count * 23000; total += 1000) {
      const amounts = distributeBatchAmounts(total, count);
      assert.equal(amounts.length, count);
      assert.equal(amounts.reduce((sum, amount) => sum + amount, 0), total);
      assert.ok(amounts.every((amount) => amount >= 15000 && amount <= 23000 && amount % 1000 === 0));
    }
  }
});

test('rejects impossible totals, fractions and invalid bill counts', () => {
  for (const total of [0, 149000, 231000, 190500, 190000.5, NaN, Infinity]) {
    assert.throws(() => distributeBatchAmounts(total, 10));
  }
  for (const count of [0, -1, 1.5, 101, NaN]) {
    assert.throws(() => distributeBatchAmounts(190000, count));
  }
});
