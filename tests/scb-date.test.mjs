import test from 'node:test';
import assert from 'node:assert/strict';
import { scbDateInMonth, applyScbImportMonth } from '../lib/scb-date.mjs';

test('selected month/year replace OCR year/month while preserving only the day', () => {
  assert.equal(scbDateInMonth('2569-01-12', '2026-11'), '2026-11-12');
  assert.equal(scbDateInMonth('2025-08-02', '2026-12'), '2026-12-02');
  assert.equal(scbDateInMonth(2, '2026-11'), '2026-11-02');
  assert.equal(scbDateInMonth('02', '2026-11'), '2026-11-02');
});

test('invalid or unreadable days never roll into another month', () => {
  for (const day of ['', null, undefined, 'unreadable', 0, -1, 32, 1.5]) assert.equal(scbDateInMonth(day, '2026-11'), '');
  assert.equal(scbDateInMonth(31, '2026-11'), '');
  assert.equal(scbDateInMonth(31, '2026-12'), '2026-12-31');
  assert.equal(scbDateInMonth(29, '2026-02'), '');
  assert.equal(scbDateInMonth(29, '2024-02'), '2024-02-29');
  for (const month of ['', null, '2026-13', '2026-00', '2026-2', '2026-12-01', '1899-11']) assert.equal(scbDateInMonth(2, month), '');
});

test('changing period preserves entered bill data and day, clears shift and all previous approvals', () => {
  const original = { date: '2025-10-31', day: '31', time: '16:36:39', employeeId: 'employee', shiftId: 'shift', reviewed: true,
    totalsOverride: true, preview: { snapshot: 'old' }, batchId: 'old-id', items: [{ currency: 'USD', amount: 100, rate: 35 }] };
  const november = applyScbImportMonth(original, '2026-11');
  assert.equal(november.date, '');
  assert.equal(november.day, '31');
  assert.equal(november.shiftId, '');
  assert.equal(november.reviewed, false);
  assert.equal(november.totalsOverride, false);
  assert.equal(november.preview, null);
  assert.equal(november.batchId, '');
  assert.equal(november.time, original.time);
  assert.equal(november.employeeId, original.employeeId);
  assert.deepEqual(november.items, original.items);
  assert.equal(applyScbImportMonth(november, '2026-12').date, '2026-12-31');
  assert.equal(original.date, '2025-10-31');
});

test('legacy OCR drafts use the date day; a missing day stays blank instead of being guessed', () => {
  assert.equal(applyScbImportMonth({ date: '2569-08-12' }, '2026-11').date, '2026-11-12');
  assert.equal(applyScbImportMonth({ date: '', day: '' }, '2026-11').date, '');
});
