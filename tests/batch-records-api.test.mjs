// Run with node --experimental-vm-modules --test tests/batch-records-api.test.mjs
// In-memory model doubles exercise route behavior without accessing the real database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { createHash } from 'node:crypto';
import * as calculations from '../lib/batch-records.mjs';
import * as scbHelpers from '../lib/scb-imports.mjs';
import { inspectScbAmounts, autoCorrectScbRates } from '../lib/scb-review.mjs';
import { applyScbImportMonth } from '../lib/scb-date.mjs';

const employeeId = '0123456789abcdef01234567', shiftId = '0123456789abcdef01234568';
const batchId = '01234567-89ab-cdef-0123-456789abcdef';
const body = { date: '2020-01-12', employeeId, shiftId, payType: 'Buying', cashMode: 'adjust-shift', reason: 'Actual transaction entered later', rows: [
  { time: '10:00', customerName: 'Test Customer', idType: 'passport', idNumber: 'AB123456', nationality: 'US', currency: 'USD', amount: 100, rate: 35, payMethod: 'cash', receiveMethod: 'cash' },
] };
const clone = (value) => structuredClone(value);
const wrap = (value) => ({ ...value, toObject: () => clone(value), items: value.items?.map((i) => ({ ...i, toObject: () => clone(i) })) });

async function fixture({ role = 'admin', failAudit = false, sampledCustomers = [] } = {}) {
  let db = {
    users: [{ _id: employeeId, name: 'Employee', employeeCode: '01', branch: 'Main', country: 'Thai' }],
    shifts: [{ _id: shiftId, date: body.date, employee: 'Employee', branch: 'Main', shiftNo: 1, createdAt: '2020-01-12T01:00:00.000Z', closedAt: '2020-01-12T11:00:00.000Z', cashBalance: { USD: 500, THB: 10000 } }],
    records: [{ _id: 'old-record', docNumber: 'B-01-200112001', employee: 'Employee', branch: 'Main', payType: 'Buying', createdAt: '2020-01-12T04:00:00.000Z' }],
    counters: [{ date: '200112', prefix: 'B-01', count: 1 }], customers: [], batches: [], imports: [],
    deletions: [], logs: [{ docNumber: 'B-01-200112001' }], notifications: [{ docNumber: 'B-01-200112001' }],
  };
  const tx = { transaction: true };
  const mutations = [];
  const customerSamples = [];
  function query(value) {
    return { session() { return this; }, sort() { return this; }, select() { return this; }, limit() { return this; }, lean() { return Promise.resolve(clone(value)); }, then(resolve, reject) { return Promise.resolve(clone(value)).then(resolve, reject); } };
  }
  function mutated(kind, options) { assert.equal(options.session, tx, `${kind} must use the transaction`); mutations.push(kind); }
  function documentQuery(value, decorate) {
    return { session() { return this; }, then(resolve, reject) { return Promise.resolve(value ? decorate(clone(value)) : null).then(resolve, reject); } };
  }
  const Record = {
    findOne: (filter) => documentQuery(db.records.find((r) => filter._id ? r._id === filter._id : r.docNumber === filter.docNumber), wrap),
    deleteOne: async (filter, options) => { mutated('delete-record', options); db.records = db.records.filter((r) => r._id !== filter._id); },
    find: (filter) => query(db.records.filter((r) => (!filter.branch || r.branch === filter.branch) && new RegExp(filter.docNumber.$regex).test(r.docNumber))),
    bulkWrite: async (operations, options) => {
      mutated('record-update', options);
      for (const { updateOne: op } of operations) {
        const r = db.records.find((r) => r._id === op.filter._id);
        Object.assign(r, op.update.$set);
        if (op.update.$push) (r.docNumberHistory ||= []).push(op.update.$push.docNumberHistory);
      }
    },
    insertMany: async (documents, options) => { mutated('record-insert', options); const offset = db.records.filter((r) => r._id.startsWith('new-')).length; const rows = documents.map((d, i) => ({ ...d, _id: `new-${offset + i}` })); db.records.push(...clone(rows)); return rows.map(wrap); },
  };
  const User = { findById: (id) => query(db.users.find((u) => u._id === id)), countDocuments: () => query(1) };
  const Shift = {
    findById: (id) => documentQuery(db.shifts.find((s) => s._id === id), (value) => {
      const document = { ...value, editLogs: value.editLogs || [] };
      document.save = async (options) => { mutated('shift-save', options); const { save, ...data } = document; db.shifts[0] = clone(data); };
      return document;
    }),
    findOne: () => query(db.shifts[0]),
    updateOne: async (filter, update, options) => { mutated('shift', options); Object.assign(db.shifts[0], update.$set); },
  };
  const Counter = {
    find: (filter) => query(db.counters.filter((c) => c.date === filter.date && c.prefix === filter.prefix)),
    updateOne: async (filter, update, options) => {
      mutated('counter', options);
      let counter = db.counters.find((c) => c.date === filter.date && c.prefix === filter.prefix);
      if (!counter) { counter = { ...filter, count: 0 }; db.counters.push(counter); }
      counter.count = Math.max(counter.count, update.$max.count);
    },
  };
  const Customer = {
    aggregate: async (pipeline) => { customerSamples.push(pipeline); return clone(sampledCustomers); },
    findOne: (filter) => query(db.customers.find((c) => c.idNumber === filter.idNumber) || null),
    create: async (rows, options) => { mutated('customer', options); db.customers.push(...clone(rows)); },
  };
  const references = (key) => ({
    updateMany: async (filter, pipeline, options) => {
      mutated(key, options);
      const branches = pipeline[0].$set.docNumber.$switch.branches;
      for (const r of db[key]) { const branch = branches.find((b) => b.case.$eq[1] === r.docNumber); if (branch) r.docNumber = branch.then; }
    },
    insertMany: async (rows, options) => { mutated(key, options); db[key].push(...clone(rows)); },
  });
  const RecordBatch = {
    findById: (id) => query(db.batches.find((b) => b._id === id) || null),
    create: async (rows, options) => { mutated('audit', options); if (failAudit) throw new Error('Simulated audit failure'); db.batches.push(...clone(rows)); return rows.map(wrap); },
  };
  const ScbImport = {
    findById: (id) => query(db.imports.find((r) => r._id === id) || null),
    findOne: (filter) => query(db.imports.find((r) => r.documentKey === filter.documentKey) || null),
    updateOne: async (filter, update, options) => {
      mutated('source-import', options);
      const source = db.imports.find((r) => r._id === filter._id && !r.recordId);
      if (!source) return { modifiedCount: 0 };
      Object.assign(source, clone(update.$set));
      return { modifiedCount: 1 };
    },
  };
  const mocks = {
    'next/server': { NextResponse: { json: (data, options = {}) => ({ status: options.status || 200, data }) } },
    'next-auth/jwt': { getToken: async () => role ? { role, email: 'admin@example.test' } : null },
    crypto: { createHash }, mongoose: { default: { isValidObjectId: (v) => /^[a-f\d]{24}$/.test(v || '') } },
    '../../../../../lib/mongodb': { connectMongoDB: async () => {} },
    '../../../../../lib/record-numbering': { withRecordNumbering: async (work) => {
      const before = clone(db);
      try { return await work(tx); } catch (e) { db = before; throw e; }
    } },
    '../../../../../lib/batch-records.mjs': calculations,
    '../../../../../lib/scb-imports.mjs': scbHelpers,
    '../../../../../models/scbImport': { default: ScbImport },
  };
  for (const [name, model] of Object.entries({ record: Record, recordBatch: RecordBatch, counter: Counter, user: User, shift: Shift, Customer, post: { distinct: () => query(['USD']) }, adjustmentLog: references('logs'), notifications: references('notifications'), deleteLog: { create: async (rows, options) => { mutated('delete-audit', options); db.deletions.push(...clone(rows)); } } })) mocks[`../../../../../models/${name}`] = { default: model };
  async function loadRoute(path, method = 'POST') {
    const routeModule = new SourceTextModule(await readFile(new URL(path, import.meta.url), 'utf8'));
    await routeModule.link((specifier) => {
    const exports = mocks[specifier];
    assert.ok(exports, `unexpected import ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); });
  });
    await routeModule.evaluate();
    return (payload) => method === 'GET' ? routeModule.namespace.GET({ url: payload }) : routeModule.namespace.POST({ json: async () => payload });
  }
  return { call: await loadRoute('../src/app/api/record/batch/route.js'), get: await loadRoute('../src/app/api/record/batch/route.js', 'GET'), remove: await loadRoute('../src/app/api/record/delete/route.js'), db: () => db, mutations, customerSamples };
}

test('random customers requires admin and a bounded bill count', async () => {
  for (const [role, status] of [[null, 401], ['user', 403]]) {
    const f = await fixture({ role });
    assert.equal((await f.get('http://localhost/api/record/batch?randomCustomers=1')).status, status);
    assert.equal(f.customerSamples.length, 0);
  }
  const f = await fixture();
  for (const count of ['', '0', '101', '1.5', 'NaN']) {
    assert.equal((await f.get(`http://localhost/api/record/batch?randomCustomers=${count}`)).status, 400);
  }
  assert.equal(f.customerSamples.length, 0);
});

test('random customers filters LA passports, deduplicates before sampling, and returns only identity fields', async () => {
  const customer = { fullName: 'Existing Customer', idNumber: 'LA1234', idType: 'passport', nationality: 'LA' };
  const f = await fixture({ sampledCustomers: [customer] });
  const result = await f.get('http://localhost/api/record/batch?randomCustomers=1');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.customers, [customer]);
  const [match, group, sample, project] = f.customerSamples[0];
  assert.equal(match.$match.idType, 'passport');
  assert.equal(match.$match.nationality, 'LA');
  assert.equal(match.$match.isActive.$ne, false);
  assert.ok(match.$match.idNumber.$regex.test('0014'));
  assert.ok(!match.$match.idNumber.$regex.test('123'));
  assert.deepEqual(group.$group._id, { $toUpper: '$idNumber' });
  assert.equal(sample.$sample.size, 1);
  assert.deepEqual(Object.keys(project.$project).sort(), ['_id', 'fullName', 'idNumber', 'idType', 'nationality']);
  assert.equal(f.mutations.length, 0);
});

test('insufficient random customers returns an error without any mutations', async () => {
  const f = await fixture();
  const result = await f.get('http://localhost/api/record/batch?randomCustomers=2');
  assert.equal(result.status, 409);
  assert.match(result.data.message, /0 คน.*2 บิล/);
  assert.equal(f.mutations.length, 0);
});

test('requires admin authorization before reading or mutating data', async () => {
  for (const [role, status] of [[null, 401], ['user', 403]]) {
    const f = await fixture({ role });
    assert.equal((await f.call({ ...body, action: 'preview' })).status, status);
    assert.equal(f.mutations.length, 0);
  }
});
test('preview is read-only; save renumbers references, updates cash and counter, and records immutable history', async () => {
  const f = await fixture();
  const preview = await f.call({ ...body, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(f.mutations.length, 0);
  const response = await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(response.status, 201);
  assert.equal(f.db().records.find((r) => r._id === 'old-record').docNumber, 'B-01-200112002');
  assert.equal(f.db().records.find((r) => r._id === 'new-0').docNumber, 'B-01-200112001');
  assert.equal(f.db().logs[0].docNumber, 'B-01-200112002');
  assert.equal(f.db().notifications[0].docNumber, 'B-01-200112002');
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 600, THB: 6500 });
  assert.equal(f.db().counters[0].count, 2);
  assert.equal(f.db().batches[0].renumbered[0].oldNumber, 'B-01-200112001');
  assert.equal(f.db().records[0].docNumberHistory.length, 1);
  assert.notEqual(new Date(f.db().records[1].recordedAt).getTime(), new Date(f.db().records[1].createdAt).getTime());
});
test('retrying the same save does not duplicate bills or balances', async () => {
  const f = await fixture();
  const preview = await f.call({ ...body, action: 'preview' });
  const save = { ...body, action: 'save', snapshot: preview.data.snapshot, batchId };
  assert.equal((await f.call(save)).status, 201);
  const state = clone(f.db());
  assert.equal((await f.call(save)).status, 201);
  assert.deepEqual(f.db(), state);
  assert.equal((await f.call({ ...save, reason: 'different payload' })).status, 409);
});
test('stale preview is rejected before any writes', async () => {
  const f = await fixture();
  const preview = await f.call({ ...body, action: 'preview' });
  f.db().counters[0].count += 1;
  assert.equal((await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId })).status, 409);
  assert.equal(f.mutations.length, 0);
});
test('audit failure rolls back records, references, customers, cash and counter', async () => {
  const f = await fixture({ failAudit: true });
  const before = clone(f.db());
  const preview = await f.call({ ...body, action: 'preview' });
  assert.equal((await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId })).status, 500);
  assert.ok(f.mutations.includes('record-insert'));
  assert.ok(f.mutations.includes('shift'));
  assert.deepEqual(f.db(), before);
});
test('previews and saves short bank identifiers without dropping leading zeroes', async () => {
  const f = await fixture();
  const input = { ...body, rows: [{ ...body.rows[0], customerName: 'ไทยพาณิชย์', idType: 'thai_id', idNumber: '0014', nationality: 'TH' }] };
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  const saved = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(f.db().customers[0].idNumber, '0014');
  assert.equal(f.db().customers[0].fullName, 'ไทยพาณิชย์');
  assert.equal(f.db().records.find((r) => r._id === 'new-0').customerId, '0014');
});

test('already-accounted mode adds bills without changing shift balances', async () => {
  const f = await fixture();
  const input = { ...body, cashMode: 'already-accounted' };
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal((await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId })).status, 201);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
  assert.ok(!f.mutations.includes('shift'));
});


test('deleting an inserted bill reverses the original cash adjustment exactly once, even after shift closure', async () => {
  const f = await fixture();
  const preview = await f.call({ ...body, action: 'preview' });
  await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId });
  const request = { recordId: 'new-0', docNumber: 'B-01-200112001' };
  assert.equal((await f.remove(request)).status, 200);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
  assert.equal(f.db().deletions.length, 1);
  assert.equal(f.db().records.length, 1);
  assert.equal((await f.remove(request)).status, 404);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
});
test('deletion preserves accounted cash and rejects stale numbers using immutable record ID', async () => {
  const f = await fixture();
  const input = { ...body, cashMode: 'already-accounted' };
  const preview = await f.call({ ...input, action: 'preview' });
  await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal((await f.remove({ recordId: 'old-record', docNumber: 'B-01-200112001' })).status, 409);
  assert.equal((await f.remove({ recordId: 'new-0', docNumber: 'B-01-200112001' })).status, 200);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
});


test('Asawann inserts into the shared B series across employees, branches and shifts, preserving signatures', async () => {
  const f = await fixture();
  f.db().users[0].branch = 'Asawann';
  delete f.db().users[0].employeeCode;
  f.db().shifts[0].branch = 'Asawann';
  Object.assign(f.db().records[0], { docNumber: 'B-200112001', branch: 'Other branch', employee: 'Other employee', shiftNo: '2', signatureConfirmed: true, customerSignature: { image: 'existing-signature' } });
  f.db().logs[0].docNumber = 'B-200112001';
  f.db().notifications[0].docNumber = 'B-200112001';
  f.db().counters.push({ date: '200112', prefix: 'B', count: 1 }, { date: '200112', prefix: 'S', count: 8 });
  const untouched = ['S-200112001', 'P-200112001', 'A-200112001', 'B-01-200112001', 'B-200111001'].map((docNumber, i) => ({ _id: `untouched-${i}`, docNumber }));
  f.db().records.push(...clone(untouched));
  const preview = await f.call({ ...body, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.numbering.counterPrefix, 'B');
  assert.equal(preview.data.plan.length, 2);
  assert.equal(preview.data.plan[1].branch, 'Other branch');
  const saved = await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(f.db().records.find((r) => r._id === 'new-0').docNumber, 'B-200112001');
  const shifted = f.db().records.find((r) => r._id === 'old-record');
  assert.equal(shifted.docNumber, 'B-200112002');
  assert.equal(shifted.signatureConfirmed, true);
  assert.deepEqual(shifted.customerSignature, { image: 'existing-signature' });
  assert.equal(f.db().logs[0].docNumber, 'B-200112002');
  assert.equal(f.db().notifications[0].docNumber, 'B-200112002');
  assert.equal(f.db().counters.find((c) => c.prefix === 'B').count, 2);
  assert.equal(f.db().counters.find((c) => c.prefix === 'B-01').count, 1);
  assert.equal(f.db().counters.find((c) => c.prefix === 'S').count, 8);
  assert.deepEqual(f.db().records.filter((r) => r._id.startsWith('untouched-')), untouched);
});
test('Asawann Selling uses the independent S counter and rejects stale shared-counter previews', async () => {
  const f = await fixture();
  f.db().users[0].branch = 'Asawann';
  f.db().shifts[0].branch = 'Asawann';
  f.db().counters.push({ date: '200112', prefix: 'S', count: 0 });
  const input = { ...body, payType: 'Selling' };
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.data.plan[0].docNumber, 'S-200112001');
  f.db().counters.find((c) => c.prefix === 'S').count++;
  assert.equal((await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId })).status, 409);
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 409);
  f.db().records.push({ _id: 'signed-selling', docNumber: 'S-200112001', payType: 'Selling', branch: 'Asawann', employee: 'Employee', createdAt: '2020-01-12T04:00:00.000Z' });
  const fresh = await f.call({ ...input, action: 'preview' });
  assert.equal((await f.call({ ...input, action: 'save', snapshot: fresh.data.snapshot, batchId })).status, 201);
  assert.equal(f.db().records.find((r) => r._id === 'new-0').docNumber, 'S-200112001');
  assert.equal(f.db().records.find((r) => r._id === 'old-record').docNumber, 'B-01-200112001');
});

test('Asawann previews and saves signature-order mismatches without editing transaction times or signatures', async () => {
  const f = await fixture();
  f.db().users[0].branch = 'Asawann';
  f.db().shifts[0].branch = 'Asawann';
  Object.assign(f.db().records[0], { docNumber: 'B-200112001', signatureConfirmed: true, customerSignature: { image: 'signed' } });
  f.db().records.push({ _id: 'earlier', docNumber: 'B-200112002', employee: 'Other employee', branch: 'Other branch', payType: 'Buying', createdAt: '2020-01-12T02:00:00.000Z' });
  f.db().logs[0].docNumber = 'B-200112001';
  f.db().notifications[0].docNumber = 'B-200112002';
  f.db().counters.push({ date: '200112', prefix: 'B', count: 2 });
  const before = clone(f.db());
  const preview = await f.call({ ...body, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.deepEqual(f.db(), before);
  assert.equal(preview.data.plan.filter((p) => p.timeReordered).length, 2);
  assert.equal((await f.call({ ...body, action: 'save', snapshot: preview.data.snapshot, batchId })).status, 201);
  const records = f.db().records;
  assert.equal(records.find((r) => r._id === 'earlier').docNumber, 'B-200112001');
  assert.equal(records.find((r) => r._id === 'new-0').docNumber, 'B-200112002');
  assert.equal(records.find((r) => r._id === 'old-record').docNumber, 'B-200112003');
  assert.equal(records.find((r) => r._id === 'old-record').signatureConfirmed, true);
  assert.deepEqual(records.find((r) => r._id === 'old-record').customerSignature, { image: 'signed' });
  assert.equal(records.find((r) => r._id === 'old-record').createdAt, before.records[0].createdAt);
  assert.equal(f.db().logs[0].docNumber, 'B-200112003');
  assert.equal(f.db().notifications[0].docNumber, 'B-200112001');
  assert.equal(f.db().counters.find((c) => c.prefix === 'B').count, 3);
});
test('API duplicate diagnostics expose stable record links and do not mutate data', async () => {
  const f = await fixture();
  f.db().records.push({ ...clone(f.db().records[0]), _id: 'duplicate' });
  const result = await f.call({ ...body, action: 'preview' });
  assert.equal(result.status, 400);
  assert.match(result.data.message, /B-01-200112001/);
  assert.deepEqual(result.data.issues.map((r) => r.recordId), ['old-record', 'duplicate']);
  assert.equal(f.mutations.length, 0);
});

test('Wholesale previews and saves in the W series, adjusts selling cash and reverses on deletion', async () => {
  const f = await fixture();
  f.db().records.push({ _id: 'old-wholesale', docNumber: 'W-200112001', employee: 'Other employee', branch: 'Main', payType: 'Wholesale', createdAt: '2020-01-12T04:00:00.000Z' });
  f.db().counters.push({ date: '200112', prefix: 'W:Main', count: 1 });
  f.db().records.push({ _id: 'other-branch-wholesale', docNumber: 'W-200112001', employee: 'Another employee', branch: 'Other branch', payType: 'Wholesale', createdAt: '2020-01-12T04:00:00.000Z' });
  const input = { ...body, payType: 'Wholesale' };
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(f.mutations.length, 0);
  assert.equal(preview.data.plan[0].docNumber, 'W-200112001');
  const saved = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.batch.payType, 'Wholesale');
  assert.equal(f.db().records.find((r) => r._id === 'other-branch-wholesale').docNumber, 'W-200112001');
  assert.equal(f.db().records.find((r) => r._id === 'new-0').payType, 'Wholesale');
  assert.equal(f.db().records.find((r) => r._id === 'old-wholesale').docNumber, 'W-200112002');
  assert.equal(f.db().records.find((r) => r._id === 'old-record').docNumber, 'B-01-200112001');
  assert.equal(f.db().counters.find((c) => c.prefix === 'W:Main').count, 2);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 400, THB: 13500 });
  assert.equal((await f.remove({ recordId: 'new-0', docNumber: 'W-200112001' })).status, 200);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
});

const sourceId = 'abcdef0123456789abcdef01';
function scbInput() {
  return { ...body, payType: 'Wholesale', rows: [{ ...body.rows[0], customerName: 'ไทยพาณิชย์', idType: 'thai_id', idNumber: '0014', nationality: 'TH',
    sourceImportId: sourceId, sourceReference: '0088726110250005', sourceTotal: 9000080, sourceReviewed: true,
    payMethod: 'transfer', receiveMethod: 'cash', items: [
      { currency: 'USD', amount: 100000, rate: 33.7, documentTotal: 3370000 },
      { currency: 'USD', amount: 90000, rate: 33.71, documentTotal: 3033900 },
      { currency: 'USD', amount: 51000, rate: 33.72, documentTotal: 1719720 },
      { currency: 'USD', amount: 26000, rate: 33.71, documentTotal: 876460 },
    ] }] };
}

test('SCB four-row advice creates one W bill, links source and adjusts all items; retry is idempotent and deletion reverses amounts', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId, imageHash: 'test-hash' });
  f.db().shifts[0].cashBalance = { USD: 300000, THB: 10000 };
  const input = scbInput();
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.plan.filter((r) => r.isNew).length, 1);
  assert.equal(preview.data.total, 9000080);
  assert.equal(f.mutations.length, 0);
  const request = { ...input, action: 'save', batchId, snapshot: preview.data.snapshot };
  const result = await f.call(request);
  assert.equal(result.status, 201);
  assert.equal(result.data.batch.inserted.length, 1);
  const record = result.data.batch.inserted[0];
  assert.equal(record.docNumber, 'W-200112001');
  assert.equal(record.items.length, 4);
  assert.equal(record.total, 9000080);
  assert.deepEqual(record.items.map((i) => i.rate), [33.7, 33.71, 33.72, 33.71]);
  assert.equal(f.db().imports[0].recordId, record._id);
  assert.equal(f.db().imports[0].documentKey, 'SCB:2020-01-12:0088726110250005');
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 33000, THB: 10000 });
  const before = clone(f.db());
  assert.equal((await f.call(request)).status, 201);
  assert.deepEqual(f.db(), before);
  assert.equal((await f.remove({ recordId: record._id, docNumber: record.docNumber })).status, 200);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 300000, THB: 10000 });
});

test('SCB source, reference and item/total mismatches block saving without mutations', async () => {
  for (const patch of [{ sourceTotal: 9000000 }, { sourceReviewed: false }, { sourceReference: '' }, { idNumber: '0015' }, { items: [{ currency: 'USD', amount: 100, rate: 35, documentTotal: 3499 }] }]) {
    const f = await fixture();
    const input = scbInput();
    input.rows[0] = { ...input.rows[0], ...patch };
    assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
    assert.equal(f.mutations.length, 0);
  }
  const f = await fixture();
  assert.equal((await f.call({ ...scbInput(), action: 'preview' })).status, 400);
});

test('SCB duplicate reference or previously used image blocks importing again', async () => {
  for (const imported of [
    [{ _id: sourceId, recordId: 'existing' }],
    [{ _id: sourceId }, { _id: 'other', documentKey: 'SCB:2020-01-12:0088726110250005', recordId: 'existing' }],
  ]) {
    const f = await fixture();
    f.db().imports.push(...imported);
    assert.equal((await f.call({ ...scbInput(), action: 'preview' })).status, 409);
    assert.equal(f.mutations.length, 0);
  }
});

test('SCB failed audit rolls back source link, record and cash together', async () => {
  const f = await fixture({ failAudit: true });
  f.db().imports.push({ _id: sourceId });
  const before = clone(f.db());
  const input = scbInput();
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal((await f.call({ ...input, action: 'save', batchId, snapshot: preview.data.snapshot })).status, 500);
  assert.ok(f.mutations.includes('source-import'));
  assert.deepEqual(f.db(), before);
});

test('three same-day SCB documents insert or append W numbers according to actual time, regardless of upload order', async () => {
  const f = await fixture();
  f.db().records[0] = { ...f.db().records[0], payType: 'Wholesale', docNumber: 'W-200112001', createdAt: '2020-01-12T04:00:00.000Z' };
  f.db().counters = [{ date: '200112', prefix: 'W:Main', count: 1 }];
  const ids = [];
  for (const [index, time] of ['10:00:00', '12:00:00', '10:30:00'].entries()) {
    const importId = sourceId.slice(0, -1) + String(index + 1);
    f.db().imports.push({ _id: importId });
    const input = scbInput();
    input.cashMode = 'already-accounted';
    input.rows[0] = { ...input.rows[0], time, sourceImportId: importId, sourceReference: `008872611025000${index + 1}` };
    const preview = await f.call({ ...input, action: 'preview' });
    assert.equal(preview.status, 200);
    const newPlan = preview.data.plan.find((r) => r.isNew);
    assert.equal(newPlan.docNumber, ['W-200112001', 'W-200112003', 'W-200112002'][index]);
    const result = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId: batchId.slice(0, -1) + String(index) });
    assert.equal(result.status, 201);
    ids.push(result.data.batch.inserted[0]._id);
  }
  const ordered = f.db().records.slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  assert.deepEqual(ordered.map((r) => r._id), [ids[0], ids[2], 'old-record', ids[1]]);
  assert.deepEqual(ordered.map((r) => r.docNumber), ['W-200112001', 'W-200112002', 'W-200112003', 'W-200112004']);
  assert.equal(f.db().counters[0].count, 4);
});

test('the blocked screenshot saves as one four-row W bill after correcting the two rates and reviewing again', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId, imageHash: 'fingerprint-only' });
  const input = scbInput();
  input.cashMode = 'already-accounted';
  input.rows[0].items = input.rows[0].items.map((item) => ({ ...item, rate: 33.71 }));
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
  assert.equal(f.mutations.length, 0);
  const review = inspectScbAmounts(input.rows[0].items, input.rows[0].sourceTotal);
  for (const issue of review.issues) input.rows[0].items[issue.index].rate = issue.suggestedRate;
  input.rows[0].sourceReviewed = false;
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
  input.rows[0].sourceReviewed = true;
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.total, 9000080);
  const saved = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.batch.inserted.length, 1);
  assert.equal(saved.data.batch.inserted[0].docNumber, 'W-200112001');
  assert.deepEqual(saved.data.batch.inserted[0].items.map((item) => item.rate), [33.7, 33.71, 33.72, 33.71]);
  assert.equal(saved.data.batch.inserted[0].total, 9000080);
  assert.equal(f.db().imports[0].image, undefined);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 500, THB: 10000 });
});

test('automatically corrected SCB rates save as one W bill only after operator review', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId, imageHash: 'fingerprint-only' });
  const input = scbInput();
  input.cashMode = 'already-accounted';
  const incorrect = input.rows[0].items.map((item) => ({ ...item, rate: 33.71 }));
  const corrected = autoCorrectScbRates(incorrect, input.rows[0].sourceTotal);
  assert.equal(corrected.corrections.length, 2);
  input.rows[0].items = corrected.items;
  input.rows[0].sourceReviewed = false;
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
  assert.equal(f.mutations.length, 0);
  input.rows[0].sourceReviewed = true;
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  const saved = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.batch.inserted.length, 1);
  assert.equal(saved.data.batch.inserted[0].items.length, 4);
  assert.equal(saved.data.batch.inserted[0].total, 9000080);
  assert.equal(f.db().imports[0].image, undefined);
});

test('explicit SCB totals override saves entered rates, retains source amounts and audits confirmation; deletion reverses calculated cash', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId });
  f.db().shifts[0].cashBalance = { USD: 300000, THB: 10000 };
  const input = scbInput();
  input.rows[0].items = input.rows[0].items.map((item) => ({ ...item, rate: 33.71 }));
  input.rows[0].payMethod = 'cash';
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
  input.rows[0].sourceTotalsOverride = true;
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.total, 9000570);
  const request = { ...input, action: 'save', snapshot: preview.data.snapshot, batchId };
  const saved = await f.call(request);
  assert.equal(saved.status, 201);
  const record = saved.data.batch.inserted[0];
  assert.equal(record.total, 9000570);
  assert.equal(record.sourceTotal, 9000080);
  assert.equal(record.sourceTotalsOverride, true);
  assert.equal(record.sourceOverrideBy, 'admin@example.test');
  assert.ok(record.sourceOverrideAt);
  assert.equal(record.items[0].documentTotal, 3370000);
  assert.equal(record.items[0].total, 3371000);
  assert.equal(f.db().imports[0].reviewedData.sourceTotalsOverride, true);
  assert.equal(f.db().imports[0].reviewedData.sourceOverrideBy, record.sourceOverrideBy);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 33000, THB: 9010570 });
  const beforeRetry = clone(f.db());
  assert.equal((await f.call(request)).status, 201);
  assert.deepEqual(f.db(), beforeRetry);
  assert.equal((await f.remove({ recordId: record._id, docNumber: record.docNumber })).status, 200);
  assert.deepEqual(f.db().shifts[0].cashBalance, { USD: 300000, THB: 10000 });
});

test('SCB totals override requires explicit boolean confirmation and does not bypass core validations', async () => {
  for (const patch of [
    { sourceTotalsOverride: 'true', items: [{ currency: 'USD', amount: 100, rate: 35, documentTotal: 3499 }] },
    { sourceReviewed: false }, { sourceTotal: 0 }, { sourceTotal: 'NaN' }, { sourceReference: '' }, { time: '25:00' },
    { items: [{ currency: 'USD', amount: -1, rate: 35, documentTotal: 100 }] },
    { items: [{ currency: 'USD', amount: 100, rate: 0, documentTotal: 100 }] },
    { items: [{ currency: 'UNKNOWN', amount: 100, rate: 35, documentTotal: 100 }] },
  ]) {
    const f = await fixture();
    f.db().imports.push({ _id: sourceId });
    const input = scbInput();
    input.rows[0] = { ...input.rows[0], sourceTotalsOverride: true, ...patch };
    assert.equal((await f.call({ ...input, action: 'preview' })).status, 400);
    assert.equal(f.mutations.length, 0);
  }
  const f = await fixture();
  f.db().imports.push({ _id: sourceId, recordId: 'existing' });
  const input = scbInput(); input.rows[0].sourceTotalsOverride = true;
  assert.equal((await f.call({ ...input, action: 'preview' })).status, 409);
});

test('override supports unreadable printed row totals while preserving calculated bill values', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId });
  const input = scbInput();
  input.cashMode = 'already-accounted';
  input.rows[0].sourceTotalsOverride = true;
  input.rows[0].items[0].documentTotal = '';
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  const saved = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(saved.status, 201);
  assert.equal(saved.data.batch.inserted[0].items[0].documentTotal, null);
  assert.equal(saved.data.batch.inserted[0].total, 9000080);
});

test('selected import month/year override an incorrect OCR year and determine the saved W date and series', async () => {
  const f = await fixture();
  f.db().imports.push({ _id: sourceId });
  const input = scbInput();
  input.cashMode = 'already-accounted';
  const corrected = applyScbImportMonth({ date: '2569-11-12', day: 12, shiftId, reviewed: true, preview: {} }, '2020-01');
  assert.equal(corrected.date, '2020-01-12');
  assert.equal(corrected.shiftId, '');
  assert.equal(corrected.reviewed, false);
  input.date = corrected.date;
  input.shiftId = shiftId;
  const preview = await f.call({ ...input, action: 'preview' });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.plan.find((item) => item.isNew).docNumber, 'W-200112001');
  const result = await f.call({ ...input, action: 'save', snapshot: preview.data.snapshot, batchId });
  assert.equal(result.status, 201);
  const record = result.data.batch.inserted[0];
  assert.equal(record.date, '2020-01-12');
  assert.equal(record.createdAt, '2020-01-12T03:00:00.000Z');
  assert.equal(record.docNumber, 'W-200112001');
  assert.equal(f.db().imports[0].reviewedData.date, '2020-01-12');
});
