import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import * as dates from '../lib/record-datetime.mjs';

test('bill date and time round-trip across midnight in Thailand', () => {
  assert.deepEqual(dates.billDateTimeParts('2026-12-01T17:05:00.000Z'), { date: '2026-12-02', time: '00:05' });
  assert.equal(dates.billDateTimeISO('2026-12-02', '00:05'), '2026-12-01T17:05:00.000Z');
  assert.equal(dates.billDateTimeISO('2028-02-29', '23:59'), '2028-02-29T16:59:00.000Z');
});

test('rejects missing dates, impossible days and invalid times', () => {
  for (const [date, time] of [['', '12:00'], ['2026-02-29', '12:00'], ['2026-04-31', '12:00'], ['2026-12-02', ''], ['2026-12-02', '24:00'], ['2026-12-02', '12:60']]) {
    assert.equal(dates.billDateTimeISO(date, time), null);
  }
});

async function fixture(role = 'admin') {
  const calls = { connects: 0, updates: [] };
  const customer = { _id: 'customer-1', idNumber: 'ID1234', fullName: 'Customer', nationality: 'TH', save: async () => {} };
  const mocks = {
    'next/server': { NextResponse: { json: (data, options = {}) => ({ data, status: options.status || 200 }) } },
    'next-auth/jwt': { getToken: async () => role ? { role } : null },
    '../../../../../lib/mongodb': { connectMongoDB: async () => { calls.connects++; } },
    '../../../../../lib/record-datetime.mjs': dates,
    '../../../../../models/Customer': { default: { findOne: async query => query._id ? null : customer } },
    '../../../../../models/record': { default: {
      findById: () => ({ lean: async () => ({ _id: 'bill-1', docNumber: 'B001', customerId: 'ID1234' }) }),
      findOneAndUpdate: async (filter, update) => {
        calls.updates.push(update.$set);
        return { _id: 'bill-1', toObject: () => update.$set };
      },
    } },
  };
  const module = new SourceTextModule(await readFile(new URL('../src/app/api/record/update/route.js', import.meta.url), 'utf8'));
  await module.link(async name => {
    assert.ok(mocks[name], `Unexpected import ${name}`);
    const values = mocks[name];
    return new SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    });
  });
  await module.evaluate();
  const body = { _id: 'bill-1', docNumber: 'B001', expectedDocNumber: 'B001', createdAt: '2026-12-01T17:05:00.000Z', date: '2026-12-02', customerId: 'ID1234', nationality: 'TH', customerName: 'Customer', items: [] };
  return { calls, run: patch => module.namespace.POST({ json: async () => ({ ...body, ...patch }) }) };
}

test('saves the edited timestamp and matching report day together', async () => {
  const f = await fixture();
  const result = await f.run({});
  assert.equal(result.status, 200);
  assert.equal(f.calls.updates[0].createdAt.toISOString(), '2026-12-01T17:05:00.000Z');
  assert.equal(f.calls.updates[0].date, '2026-12-02');
  assert.equal(result.data.record.date, '2026-12-02');
});

test('legacy requests derive the report date from Thailand time', async () => {
  const f = await fixture();
  assert.equal((await f.run({ date: undefined })).status, 200);
  assert.equal(f.calls.updates[0].date, '2026-12-02');
});

test('invalid timestamps and mismatched report dates fail before database changes', async () => {
  for (const patch of [{ createdAt: '' }, { createdAt: null }, { createdAt: 'invalid' }, { date: '2026-12-01' }, { date: '2026-02-30' }]) {
    const f = await fixture();
    assert.equal((await f.run(patch)).status, 400);
    assert.equal(f.calls.connects, 0);
    assert.equal(f.calls.updates.length, 0);
  }
});

test('only admins may edit bill dates', async () => {
  for (const [role, status] of [[null, 401], ['user', 403]]) {
    const f = await fixture(role);
    assert.equal((await f.run({})).status, status);
    assert.equal(f.calls.connects, 0);
  }
});
