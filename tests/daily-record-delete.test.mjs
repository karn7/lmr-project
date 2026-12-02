import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

// Execute the page's actual deletion handlers with network and dialog doubles.
const source = await readFile(new URL('../src/app/admin/report/daily/dailylist/[docNumber]/page.jsx', import.meta.url), 'utf8');
const updateHandler = source.slice(source.indexOf('  async function updateCashOnDeleteOnly('), source.indexOf('\n  if (status === "loading" || loading)'));
const deleteHandler = source.slice(source.indexOf('  const handleDelete ='), source.indexOf('\n  const handleDeleteCustomerSignature ='));

function fixture({ logs = [], open = true, confirmResult = true, logsOk = true, recordPatch = {} } = {}) {
  const calls = [], messages = [], alerts = [], navigations = [];
  let optionsVisible = false;
  const context = {
    record: { _id: 'record-1', docNumber: 'B-261202001', date: '2026-12-02', shiftNo: 1, employee: 'test', payType: 'Buying', payMethod: 'cash', total: 3500, items: [{ currency: 'USD', amount: 100 }], ...recordPatch },
    isDeleting: false,
    cashUpdated: { current: false },
    process: { env: { NEXT_PUBLIC_BASE_PATH: '/lmr' } },
    console: { log() {}, warn() {}, error() {} },
    setIsDeleting(value) { context.isDeleting = value; },
    setShowDeleteOptions(value) { optionsVisible = value; },
    setDocLogData() {},
    confirm(message) { messages.push(message); return confirmResult; },
    alert(message) { alerts.push(message); },
    router: { push(path) { navigations.push(path); } },
    async fetch(url, options) {
      calls.push({ url, body: options?.body ? JSON.parse(options.body) : null });
      if (url.includes('/AdjustmentLog?')) return { ok: logsOk, json: async () => ({ logs }) };
      if (url.includes('/open-shift/check?')) return { ok: true, json: async () => ({ open }) };
      return { ok: true, json: async () => ({}) };
    },
  };
  const handleDelete = runInNewContext(`${updateHandler}\n${deleteHandler}\nhandleDelete;`, context);
  return { run: handleDelete, calls, messages, alerts, navigations, visible: () => optionsVisible,
    adjustments: () => calls.filter(call => call.url.endsWith('/update-cash')).map(call => call.body),
    deletions: () => calls.filter(call => call.url.endsWith('/record/delete')) };
}

test('no logs requires an explicit choice before any deletion or cash update', async () => {
  const f = fixture();
  await f.run();
  assert.equal(f.visible(), true);
  assert.equal(f.deletions().length, 0);
  assert.equal(f.adjustments().length, 0);
  assert.equal(f.messages.length, 0);
  assert.ok(f.calls[0].url.startsWith('/lmr/api/AdjustmentLog?'));
});

test('no-adjustment choice deletes without changing cash', async () => {
  const f = fixture();
  await f.run('none');
  assert.equal(f.deletions().length, 1);
  assert.equal(f.adjustments().length, 0);
  assert.match(f.messages[0], /ไม่ปรับยอดเงิน/);
  assert.equal(f.navigations.length, 1);
});

test('record choice reverses cash and currency amounts from the bill', async () => {
  const f = fixture();
  await f.run('record');
  assert.deepEqual(f.adjustments().map(({ currency, amount, action }) => ({ currency, amount, action })), [
    { currency: 'THB', amount: 3500, action: 'increase' },
    { currency: 'USD', amount: 100, action: 'decrease' },
  ]);
  assert.equal(f.deletions().length, 1);
  assert.match(f.messages[0], /อิงตามยอดในรายการ/);
});

test('existing logs keep their reversal behavior and do not show choices', async () => {
  const f = fixture({ logs: [{ currency: 'USD', amount: 75, action: 'increase' }] });
  await f.run();
  assert.equal(f.visible(), false);
  assert.equal(f.adjustments().length, 1);
  assert.equal(f.adjustments()[0].amount, 75);
  assert.equal(f.adjustments()[0].action, 'decrease');
  assert.equal(f.deletions().length, 1);
});

test('closed shift keeps balances unchanged for either choice', async () => {
  for (const choice of ['none', 'record']) {
    const f = fixture({ open: false });
    await f.run(choice);
    assert.equal(f.adjustments().length, 0);
    assert.equal(f.deletions().length, 1);
    assert.match(f.messages[0], /กะถูกปิดแล้ว/);
  }
});

test('canceling final confirmation does not change cash or delete', async () => {
  const f = fixture({ confirmResult: false });
  await f.run('record');
  assert.equal(f.deletions().length, 0);
  assert.equal(f.adjustments().length, 0);
});

test('failed or malformed log response blocks deletion', async () => {
  for (const options of [{ logsOk: false }, { logs: null }]) {
    const f = fixture(options);
    await f.run('record');
    assert.equal(f.deletions().length, 0);
    assert.equal(f.adjustments().length, 0);
    assert.equal(f.visible(), false);
    assert.equal(f.alerts.length, 1);
  }
});

test('batch bills continue to use server-side deletion rules', async () => {
  const f = fixture({ recordPatch: { batchId: 'batch-1', batchCashMode: 'adjust-shift' } });
  await f.run();
  assert.equal(f.calls.length, 1);
  assert.equal(f.deletions().length, 1);
  assert.equal(f.adjustments().length, 0);
  assert.equal(f.visible(), false);
});
