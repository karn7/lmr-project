import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SourceTextModule, SyntheticModule } from 'node:vm';
import { createHash } from 'node:crypto';
import * as helpers from '../lib/scb-imports.mjs';

const id = 'abcdef0123456789abcdef01';
const photo = Buffer.from([255, 216, 255, 1, 2, 3]);
async function fixture({ role = 'admin', source = null, extractionError = null } = {}) {
  let record = source;
  let reads = 0;
  const projections = [];
  const queried = [];
  function query(value) {
    let selection = '';
    const current = {
      select(fields) { selection = fields; projections.push(fields); return this; },
      sort() { return this; }, limit() { return this; },
      lean: async () => {
        if (!value) return value;
        const project = (doc) => { const { image, ...rest } = doc; return selection.includes('+image') ? { ...rest, image } : rest; };
        return Array.isArray(value) ? value.map(project) : project(value);
      },
      then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
    };
    return current;
  }
  const model = {
    find: () => { queried.push('find'); return query(record ? [record] : []); },
    findOne: () => query(record),
    findById: () => { queried.push('findById'); return query(record); },
    findOneAndUpdate: (filter, update) => {
      queried.push('update');
      if (filter.imageHash) record ||= { ...update.$setOnInsert, _id: id };
      else if (!record || record.recordId) return query(null);
      else Object.assign(record, update.$set);
      return query(record);
    },
  };
  const modules = new Map();
  async function load(file) {
    const identifier = new URL(file, import.meta.url).href;
    if (modules.has(identifier)) return modules.get(identifier);
    const mod = new SourceTextModule(await readFile(new URL(identifier), 'utf8'), { identifier });
    modules.set(identifier, mod);
    await mod.link(async (specifier) => {
      if (specifier.endsWith('/scb-server')) return load('../lib/scb-server.js');
      let exports;
      if (specifier === 'next/server') exports = { NextResponse: { json: (data, options = {}) => ({ data, status: options.status || 200 }) } };
      else if (specifier === 'next-auth/jwt') exports = { getToken: async () => role ? { role, email: 'admin@test.invalid' } : null };
      else if (specifier === 'crypto') exports = { createHash };
      else if (specifier === 'mongoose') exports = { default: { isValidObjectId: (value) => /^[a-f\d]{24}$/.test(value || '') } };
      else if (specifier.endsWith('/mongodb')) exports = { connectMongoDB: async () => {} };
      else if (specifier.endsWith('/models/scbImport')) exports = { default: model };
      else if (specifier.endsWith('/models/Customer')) exports = { default: { findOne: () => query(null) } };
      else if (specifier.endsWith('/scb-imports.mjs')) exports = { ...helpers, extractScbImage: async () => {
        reads++;
        if (extractionError) throw new Error(extractionError);
        return { isScb: true, documentType: 'bank_buys', items: [], warnings: [] };
      } };
      assert.ok(exports, `unexpected import: ${specifier}`);
      return new SyntheticModule(Object.keys(exports), function () { for (const [key, value] of Object.entries(exports)) this.setExport(key, value); });
    });
    return mod;
  }
  const root = await load('../src/app/api/admin/scb-imports/route.js'); await root.evaluate();
  const image = await load('../src/app/api/admin/scb-imports/[id]/image/route.js'); await image.evaluate();
  const extract = await load('../src/app/api/admin/scb-imports/[id]/extract/route.js'); await extract.evaluate();
  return { root: root.namespace, image: image.namespace, extract: extract.namespace, record: () => record, reads: () => reads, projections, queried };
}
const request = (file) => ({ headers: new Headers(), formData: async () => ({ get: () => file }) });
const file = (bytes = photo, name = 'SCB.jpg') => ({ size: bytes.length, name, arrayBuffer: async () => bytes });
const params = { params: Promise.resolve({ id }) };

test('upload, list, image and OCR endpoints all require admin before accessing storage', async () => {
  for (const [role, status] of [[null, 401], ['user', 403]]) {
    const f = await fixture({ role });
    for (const result of [await f.root.GET({}), await f.root.POST(request(file())), await f.image.GET({}, params), await f.extract.POST({}, params)]) assert.equal(result.status, status);
    assert.deepEqual(f.queried, []);
    assert.equal(f.reads(), 0);
  }
});

test('upload stores only image fingerprint; duplicate uploads return the same metadata', async () => {
  const f = await fixture();
  const result = await f.root.POST(request(file()));
  assert.equal(result.status, 201);
  assert.equal(result.data.import.image, undefined);
  assert.equal(f.record().imageHash, createHash('sha256').update(photo).digest('hex'));
  assert.equal(f.record().image, undefined);
  const duplicate = await f.root.POST(request(file(photo, 'renamed.jpg')));
  assert.equal(duplicate.data.import._id, id);
  assert.equal(f.record().fileName, 'SCB.jpg');
  const listing = await f.root.GET({});
  assert.equal(listing.data.imports[0].image, undefined);
  const image = await f.image.GET({}, params);
  assert.equal(image.status, 410);
  assert.ok(!f.projections.some((projection) => projection.includes('+image')));
});

test('upload rejects oversized and disguised files without storing them', async () => {
  const f = await fixture();
  const oversized = { size: helpers.MAX_SCB_IMAGE_BYTES + 1, arrayBuffer: async () => assert.fail('must reject before reading') };
  assert.equal((await f.root.POST(request(oversized))).status, 400);
  assert.equal((await f.root.POST(request(file(Buffer.from('<html>'), 'photo.jpg')))).status, 400);
  assert.equal(f.record(), null);
});

test('OCR uses request bytes without storing them, validates hash and blocks already-saved documents', async () => {
  const oldKey = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'test-only';
  try {
    const source = { _id: id, imageHash: createHash('sha256').update(photo).digest('hex'), contentType: 'image/jpeg' };
    const f = await fixture({ source: { ...source }, extractionError: 'unreadable' });
    assert.equal((await f.extract.POST(request(file()), params)).status, 502);
    assert.equal(f.record().image, undefined);
    assert.equal(f.record().extraction, undefined);
    const good = await fixture({ source: { ...source } });
    const result = await good.extract.POST(request(file()), params);
    assert.equal(result.status, 200);
    assert.equal(result.data.import.image, undefined);
    assert.equal(good.record().extraction.isScb, true);
    assert.equal(good.record().image, undefined);
    assert.equal((await good.extract.POST(request(file(Buffer.from([255, 216, 255, 9]))), params)).status, 400);
    assert.equal(good.reads(), 1);
    good.record().recordId = 'saved-record';
    assert.equal((await good.extract.POST(request(file()), params)).status, 409);
    assert.equal(good.reads(), 1);
  } finally { if (oldKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = oldKey; }
});
