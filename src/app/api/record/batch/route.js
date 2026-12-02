import { NextResponse } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { createHash } from 'crypto';
import mongoose from 'mongoose';
import { connectMongoDB } from '../../../../../lib/mongodb';
import { withRecordNumbering } from '../../../../../lib/record-numbering';
import { validateBatch, planNumbers, cashChanges, batchNumberingSeries } from '../../../../../lib/batch-records.mjs';
import Record from '../../../../../models/record';
import RecordBatch from '../../../../../models/recordBatch';
import Counter from '../../../../../models/counter';
import User from '../../../../../models/user';
import Shift from '../../../../../models/shift';
import Customer from '../../../../../models/Customer';
import Post from '../../../../../models/post';
import AdjustmentLog from '../../../../../models/adjustmentLog';
import Notification from '../../../../../models/notifications';
import ScbImport from '../../../../../models/scbImport';
import { scbDocumentKey } from '../../../../../lib/scb-imports.mjs';

export const dynamic = 'force-dynamic';

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function problem(message, status = 400) { const error = new Error(message); error.status = status; throw error; }
async function authorize(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token) problem('กรุณาเข้าสู่ระบบ', 401);
  if (token.role !== 'admin') problem('เฉพาะผู้ดูแลระบบ', 403);
  return token;
}
function failure(error) {
  if (error.code === 20 || /Transaction numbers are only allowed/.test(error.message)) return NextResponse.json({ message: 'ฐานข้อมูลต้องรองรับ transaction (MongoDB replica set) จึงจะบันทึกและเลื่อนเลขบิลพร้อมกันได้' }, { status: 503 });
  return NextResponse.json({ message: error.status ? error.message : 'บันทึกไม่สำเร็จ ไม่มีการบันทึกบางส่วน กรุณาลองอีกครั้ง', issues: error.status ? error.issues?.map((r) => ({ recordId: r.id, docNumber: r.docNumber, branch: r.branch, employee: r.employee })) : undefined }, { status: error.status || 500 });
}
export async function GET(req) {
  try {
    await authorize(req);
    await connectMongoDB();
    const params = new URL(req.url).searchParams;
    if (params.has('randomCustomers')) {
      const count = Number(params.get('randomCustomers'));
      if (!Number.isInteger(count) || count < 1 || count > 100) problem('จำนวนลูกค้าที่สุ่มต้องอยู่ระหว่าง 1–100 คน');
      const customers = await Customer.aggregate([
        { $match: { idType: 'passport', nationality: 'LA', isActive: { $ne: false }, fullName: { $regex: /\S/ }, idNumber: { $regex: /^[^\s-]{4,64}$/ } } },
        { $group: { _id: { $toUpper: '$idNumber' }, fullName: { $first: '$fullName' } } },
        { $sample: { size: count } },
        { $project: { _id: 0, idNumber: '$_id', fullName: 1, idType: { $literal: 'passport' }, nationality: { $literal: 'LA' } } },
      ]);
      if (customers.length < count) problem(`พบลูกค้าพาสปอร์ตสัญชาติ LA ที่ใช้ได้เพียง ${customers.length} คน ไม่เพียงพอสำหรับ ${count} บิล กรุณาลดจำนวนบิล`, 409);
      return NextResponse.json({ customers });
    }
    if (params.get('history') === '1') {
      const batches = await RecordBatch.find({}).sort({ recordedAt: -1 }).limit(30).lean();
      return NextResponse.json({ batches });
    }
    const users = await User.find({ $or: [{ employeeCode: { $exists: true, $ne: '' } }, { branch: /^asawann$/i }] }).select('name employeeCode branch country').sort({ name: 1 }).lean();
    const currencies = await Post.distinct('title');
    let shifts = [];
    if (params.get('date') && mongoose.isValidObjectId(params.get('employeeId'))) {
      const employee = users.find((u) => String(u._id) === params.get('employeeId'));
      if (employee) shifts = await Shift.find({ date: params.get('date'), employee: employee.name, branch: employee.branch, isDeleted: { $ne: true } }).select('date shiftNo createdAt closedAt branch').sort({ createdAt: 1 }).lean();
    }
    return NextResponse.json({ users, currencies, shifts });
  } catch (error) { return failure(error); }
}

async function prepare(input, session = null) {
  const employee = await User.findById(input.employeeId).session(session).lean();
  if (!employee || !employee.branch) problem('ข้อมูลพนักงานหรือสาขาไม่ครบ');
  const series = batchNumberingSeries(input.payType, employee, input.date);
  if (!series.shared) {
    if (!/^[A-Za-z0-9]+$/.test(employee.employeeCode || '')) problem('รหัสพนักงานไม่ครบ');
    if (await User.countDocuments({ employeeCode: employee.employeeCode }).session(session) !== 1) problem('รหัสพนักงานซ้ำ กรุณาแก้ไขก่อนแทรกบิล');
  }
  const shift = await Shift.findOne({ _id: input.shiftId, employee: employee.name, branch: employee.branch, date: input.date, isDeleted: { $ne: true } }).session(session).lean();
  if (!shift) problem('ไม่พบกะของพนักงานในวันที่เลือก');
  const currencies = await Post.distinct('title').session(session);
  const settlementCurrency = employee.country === 'Laos' ? 'LAK' : 'THB';
  const sourceIds = new Set();
  const sourceKeys = new Set();
  for (const row of input.rows) {
    for (const item of row.items || [row]) {
      if (item.currency === settlementCurrency) problem('สกุลเงินที่แลกต้องต่างจากสกุลเงินรับชำระ');
      if (!currencies.includes(item.currency)) problem(`ไม่พบสกุลเงิน ${item.currency} ในระบบ`);
    }
    if (row.sourceImportId) {
      if (settlementCurrency !== 'THB') problem('เอกสาร SCB ใช้ยอดบาท กรุณาเลือกพนักงานของสาขาที่รับชำระเป็น THB');
      const key = scbDocumentKey(input.date, row.sourceReference);
      if (sourceIds.has(row.sourceImportId) || sourceKeys.has(key)) problem('พบเอกสาร SCB ซ้ำในชุดเดียวกัน', 409);
      sourceIds.add(row.sourceImportId); sourceKeys.add(key);
      const source = await ScbImport.findById(row.sourceImportId).session(session).lean();
      if (!source) problem('ไม่พบรูปต้นฉบับ กรุณาอัปโหลดใหม่');
      if (source.recordId || await ScbImport.findOne({ documentKey: key }).session(session).lean()) problem('เอกสาร SCB นี้สร้างบิลแล้ว กรุณาตรวจประวัติการนำเข้า', 409);
    }
    if (new Date(row.createdAt) < new Date(shift.createdAt) || (shift.closedAt && new Date(row.createdAt) > new Date(shift.closedAt))) problem('เวลาทำรายการต้องอยู่ภายในช่วงเปิด–ปิดของกะที่เลือก');
  }
  const { dateCode, counterPrefix, stem } = series;
  const branchScope = input.payType === 'Wholesale' ? { branch: employee.branch } : {};
  const existing = await Record.find({ ...branchScope, docNumber: { $regex: `^${stem}\\d+$` } }).select('_id docNumber createdAt branch employee payType').sort({ docNumber: 1 }).session(session).lean();
  if (existing.some((r) => r.payType !== input.payType || (!series.shared && (r.branch !== employee.branch || r.employee !== employee.name)))) problem('ชุดเลขบิลนี้มีรายการต่างสาขาหรือพนักงาน กรุณาตรวจสอบก่อนแทรก');
  let plan;
  try { plan = planNumbers(existing, input.rows, stem, { allowTimeReorder: series.shared }); } catch (error) { error.status = 400; throw error; }
  const counters = await Counter.find({ date: dateCode, prefix: counterPrefix }).session(session).lean();
  if (counters.length > 1) problem('พบตัวนับเลขบิลซ้ำ กรุณาตรวจสอบก่อนแทรก');
  const lastExistingSequence = Math.max(0, ...plan.filter((p) => !p.isNew).map((p) => Number(p.oldNumber.slice(stem.length))));
  if (series.shared && (counters[0]?.count || 0) > lastExistingSequence) {
    problem('มีเลขบิลที่ออกแล้วแต่ยังไม่พบรายการท้ายชุด อาจกำลังยืนยันลายเซ็นหรือมีบิลถูกลบ กรุณารอหรือกระทบยอดเลขบิลก่อนแทรก', 409);
  }
  const snapshot = hash({ input, employee, shift, existing, counters });
  return { employee, shift, plan, snapshot, dateCode, counterPrefix, existing, settlementCurrency, numbering: series };
}

export async function POST(req) {
  try {
    const token = await authorize(req);
    const body = await req.json();
    let input;
    try { input = validateBatch(body); } catch (error) { problem(error.message); }
    await connectMongoDB();
    if (body.action === 'preview') {
      const prepared = await prepare(input);
      return NextResponse.json({ numbering: prepared.numbering, settlementCurrency: prepared.settlementCurrency, snapshot: prepared.snapshot, plan: prepared.plan, total: input.rows.reduce((s, r) => s + Math.round(r.total * 100), 0) / 100 });
    }
    if (body.action !== 'save' || !/^[a-f\d-]{36}$/i.test(body.batchId || '') || !body.snapshot) problem('กรุณาตรวจสอบตัวอย่างก่อนบันทึก');
    const payloadHash = hash(input);
    const actor = token.email || token.name || token.sub;
    const result = await withRecordNumbering(async (session) => {
      const previous = await RecordBatch.findById(body.batchId).session(session).lean();
      if (previous) {
        if (previous.payloadHash !== payloadHash || previous.recordedBy !== actor) problem('รหัสชุดบันทึกนี้ถูกใช้งานแล้ว', 409);
        return previous;
      }
      const { employee, shift, plan, snapshot, dateCode, counterPrefix, settlementCurrency } = await prepare(input, session);
      if (snapshot !== body.snapshot) problem('ข้อมูลหรือเลขบิลเปลี่ยนหลังเปิดตัวอย่าง กรุณาตรวจสอบตัวอย่างใหม่', 409);
      const recordedAt = new Date();
      const changed = plan.filter((p) => !p.isNew && p.oldNumber !== p.docNumber);
      // Customer updates, inserts, references, counters and audit are committed together.
      for (const row of input.rows) {
        const customer = await Customer.findOne({ idNumber: row.idNumber }).session(session);
        if (customer) {
          if (customer.idType !== row.idType || customer.fullName !== row.customerName || customer.nationality !== row.nationality) problem(`ข้อมูลผู้แลก ${row.customerName} ไม่ตรงกับเลขเอกสารที่มีอยู่ กรุณาตรวจสอบข้อมูลลูกค้า`);
        } else {
          await Customer.create([{ fullName: row.customerName, idNumber: row.idNumber, idType: row.idType, nationality: row.nationality, branch: employee.branch, createdBy: actor, dataCollectedAt: recordedAt }], { session });
        }
      }
      // A single update pipeline reads each reference's original value, avoiding cascading renames.
      if (changed.length) {
        for (const model of [AdjustmentLog, Notification]) {
          await model.updateMany({ ...(input.payType === 'Wholesale' ? { branch: employee.branch } : {}), docNumber: { $in: changed.map((p) => p.oldNumber) } }, [{ $set: { docNumber: { $switch: {
            branches: changed.map((p) => ({ case: { $eq: ['$docNumber', p.oldNumber] }, then: p.docNumber })), default: '$docNumber',
          } } } }], { session });
        }
        // Temporary numbers also work when a deployment has a unique docNumber index.
        await Record.bulkWrite(changed.map((p) => ({ updateOne: { filter: { _id: p.id }, update: { $set: { docNumber: `pending-${body.batchId}-${p.id}` } } } })), { session });
        await Record.bulkWrite(changed.map((p) => ({ updateOne: { filter: { _id: p.id }, update: {
          $set: { docNumber: p.docNumber },
          $push: { docNumberHistory: { from: p.oldNumber, to: p.docNumber, changedAt: recordedAt, changedBy: actor, reason: input.reason, batchId: body.batchId } },
        } } })), { session });
      }
      const documents = plan.filter((p) => p.isNew).map((p) => {
        const row = input.rows[p.index];
        return { docNumber: p.docNumber, date: input.date, createdAt: row.createdAt, recordedAt, recordedBy: actor, batchId: body.batchId, batchCashMode: input.cashMode, batchShiftId: shift._id, settlementCurrency,
          employee: employee.name, employeeCode: employee.employeeCode, branch: employee.branch, shiftNo: String(shift.shiftNo),
          customerName: row.customerName, customerId: row.idNumber, payType: input.payType,
          payMethod: row.payMethod, receiveMethod: row.receiveMethod, total: row.total, note: input.reason,
          sourceImportId: row.sourceImportId, sourceReference: row.sourceReference, sourceTotal: row.sourceTotal,
          ...(row.sourceTotalsOverride ? { sourceTotalsOverride: true, sourceOverrideBy: actor, sourceOverrideAt: recordedAt } : {}),
          items: row.items || [{ currency: row.currency, unit: row.unit, amount: row.amount, rate: row.rate, total: row.total }] };
      });
      const inserted = await Record.insertMany(documents, { session });
      for (const record of inserted) {
        if (!record.sourceImportId) continue;
        const result = await ScbImport.updateOne({ _id: record.sourceImportId, recordId: { $exists: false } }, { $set: {
          documentKey: scbDocumentKey(input.date, record.sourceReference), recordId: record._id, savedAt: recordedAt,
          reviewedData: { date: input.date, time: input.rows.find((row) => row.sourceImportId === String(record.sourceImportId))?.time,
            reference: record.sourceReference, total: record.sourceTotal, payMethod: record.payMethod, receiveMethod: record.receiveMethod,
            employeeId: input.employeeId, shiftId: input.shiftId, cashMode: input.cashMode, reason: input.reason,
            sourceTotalsOverride: record.sourceTotalsOverride, sourceOverrideBy: record.sourceOverrideBy, sourceOverrideAt: record.sourceOverrideAt,
            items: record.items.map((item) => item.toObject()) },
        } }, { session });
        if (result.modifiedCount !== 1) problem('รูปต้นฉบับถูกใช้งานแล้ว กรุณาโหลดข้อมูลใหม่', 409);
      }
      if (input.cashMode === 'adjust-shift') {
        const balance = { ...shift.cashBalance };
        const logs = [];
        for (const record of inserted) {
          for (const item of record.items) {
            const row = { ...item.toObject(), payMethod: record.payMethod, receiveMethod: record.receiveMethod };
            for (const change of cashChanges(row, input.payType, settlementCurrency)) {
              const before = Number(balance[change.currency] || 0);
              if (!Number.isFinite(before)) problem('ยอดเงินในกะไม่ถูกต้อง');
              const after = Math.round((before + change.delta) * 100) / 100;
              balance[change.currency] = after;
              logs.push({ docNumber: record.docNumber, shiftNo: String(shift.shiftNo), employee: employee.name, createdAt: recordedAt,
                action: change.delta > 0 ? 'increase' : 'decrease', currency: change.currency, amount: Math.abs(change.delta), beforeAmount: before, afterAmount: after });
            }
          }
        }
        await Shift.updateOne({ _id: shift._id }, { $set: { cashBalance: balance, updatedAt: recordedAt }, $push: { editLogs: { action: 'batch-records', batchId: body.batchId, at: recordedAt, by: actor, reason: input.reason, before: shift.cashBalance, after: balance } } }, { session });
        if (logs.length) await AdjustmentLog.insertMany(logs, { session });
      }
      await Counter.updateOne({ date: dateCode, prefix: counterPrefix }, { $max: { count: Math.max(...plan.map((p) => p.sequence)) } }, { upsert: true, session });
      const [audit] = await RecordBatch.create([{ _id: body.batchId, payloadHash, recordedAt, recordedBy: actor, reason: input.reason,
        date: input.date, payType: input.payType, employee: employee.name, branch: employee.branch, cashMode: input.cashMode, shiftId: shift._id,
        inserted: inserted.map((r) => r.toObject()), renumbered: changed,
      }], { session });
      return audit.toObject();
    });
    return NextResponse.json({ batch: result }, { status: 201 });
  } catch (error) { return failure(error); }
}
