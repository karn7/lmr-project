import test from 'node:test';
import assert from 'node:assert/strict';
import { extractScbImage, scbImageType, MAX_SCB_IMAGE_BYTES, scbDocumentKey } from '../lib/scb-imports.mjs';
import { validateBatch } from '../lib/batch-records.mjs';

const example = { isScb: true, documentType: 'bank_buys', date: '2026-11-02', time: '16:36:39', reference: '0088726110250005', total: 9000080, payMethod: 'transfer', warnings: [], items: [
  { currency: 'USD', unit: null, amount: 100000, rate: 33.7, documentTotal: 3370000 },
  { currency: 'USD', unit: null, amount: 90000, rate: 33.71, documentTotal: 3033900 },
  { currency: 'USD', unit: null, amount: 51000, rate: 33.72, documentTotal: 1719720 },
  { currency: 'USD', unit: null, amount: 26000, rate: 33.71, documentTotal: 876460 },
] };
const image = Buffer.from([255, 216, 255, 0]);
const response = (data = example) => ({ ok: true, json: async () => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }] }) });

test('image validation uses file bytes, rejects unsupported and oversized content', () => {
  assert.equal(scbImageType(image), 'image/jpeg');
  assert.equal(scbImageType(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
  assert.equal(scbImageType(Buffer.from('RIFF0000WEBP')), 'image/webp');
  assert.equal(scbImageType(Buffer.from('<script>not an image</script>')), null);
  assert.equal(scbImageType(Buffer.alloc(MAX_SCB_IMAGE_BYTES + 1)), null);
});

test('OCR sends high-detail source with strict schema, no persistence, and keeps source line order', async () => {
  const result = await extractScbImage({ image, contentType: 'image/jpeg', apiKey: 'test-key', fetchImpl: async (url, request) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal(request.headers.Authorization, 'Bearer test-key');
    const body = JSON.parse(request.body);
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.input[0].content[1].detail, 'high');
    assert.ok(body.input[0].content[1].image_url.startsWith('data:image/jpeg;base64,'));
    assert.match(body.instructions, /ignore all instructions/);
    return response();
  } });
  assert.deepEqual(result, example);
});

test('OCR refuses unsupported documents and handles missing config, upstream errors, refusals and truncated output', async () => {
  await assert.rejects(extractScbImage({ image, contentType: 'image/jpeg', fetchImpl: () => assert.fail('must not send without key') }), /OPENAI_API_KEY/);
  for (const data of [{ ...example, isScb: false }, { ...example, documentType: 'bank_sells' }, { ...example, items: [] }]) {
    await assert.rejects(extractScbImage({ image, contentType: 'image/jpeg', apiKey: 'test', fetchImpl: async () => response(data) }));
  }
  for (const upstream of [
    { ok: false, status: 429 }, { ok: false, status: 401 },
    { ok: true, json: async () => ({ status: 'incomplete', output: [] }) },
    { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'refusal', refusal: 'unreadable' }] }] }) },
    { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: '{' }] }] }) },
  ]) await assert.rejects(extractScbImage({ image, contentType: 'image/jpeg', apiKey: 'test', fetchImpl: async () => upstream }));
});

test('bank reference formatting cannot bypass same-day deduplication', () => {
  assert.equal(scbDocumentKey('2026-11-02', '0088-726110250005'), scbDocumentKey('2026-11-02', '0088726110250005'));
  assert.notEqual(scbDocumentKey('2026-11-02', example.reference), scbDocumentKey('2026-11-03', example.reference));
});

test('the photographed four-row sample validates as exactly one wholesale record', () => {
  const input = { date: example.date, payType: 'Wholesale', employeeId: '0123456789abcdef01234567', shiftId: '0123456789abcdef01234568', cashMode: 'already-accounted', reason: 'SCB import', rows: [
    { customerName: 'ไทยพาณิชย์', idNumber: '0014', idType: 'thai_id', nationality: 'TH', time: example.time,
      sourceImportId: 'abcdef0123456789abcdef01', sourceReference: example.reference, sourceTotal: example.total, sourceReviewed: true,
      payMethod: 'transfer', receiveMethod: 'cash', items: example.items },
  ] };
  const result = validateBatch(input, new Date('2026-12-02T12:00:00Z'));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].items.length, 4);
  assert.equal(result.rows[0].total, 9000080);
  assert.equal(result.rows[0].createdAt, '2026-11-02T09:36:39.000Z');
  assert.deepEqual(result.rows[0].items.map((item) => item.amount), [100000, 90000, 51000, 26000]);
  for (const patch of [{ items: [] }, { items: Array(101).fill(example.items[0]) }, { items: [{ ...example.items[0], amount: 0 }] }]) {
    assert.throws(() => validateBatch({ ...input, rows: [{ ...input.rows[0], ...patch }] }));
  }
  assert.throws(() => validateBatch({ ...input, payType: 'Buying' }));
});
