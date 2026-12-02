import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { createHash } from 'crypto';
import { connectMongoDB } from '../../../../../../../lib/mongodb';
import { scbAuthorize, scbFailure, scbProblem } from '../../../../../../../lib/scb-server';
import { extractScbImage, MAX_SCB_IMAGE_BYTES, scbImageType } from '../../../../../../../lib/scb-imports.mjs';
import ScbImport from '../../../../../../../models/scbImport';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
export async function POST(req, { params }) {
  try {
    await scbAuthorize(req);
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) scbProblem('รหัสรูปไม่ถูกต้อง');
    if (!process.env.OPENAI_API_KEY) scbProblem('ยังไม่ได้ตั้งค่าบริการอ่านภาพ กรุณาตั้งค่า OPENAI_API_KEY บนเซิร์ฟเวอร์ หรือกรอกข้อมูลจากรูปเอง', 503);
    if (Number(req.headers.get('content-length')) > MAX_SCB_IMAGE_BYTES + 65536) scbProblem('ไฟล์ต้องไม่เกิน 8 MB', 413);
    const form = await req.formData();
    const file = form.get('file');
    if (typeof file?.arrayBuffer !== 'function' || !file.size || file.size > MAX_SCB_IMAGE_BYTES) scbProblem('กรุณาเลือกรูปเดิม ขนาดไม่เกิน 8 MB เพื่ออ่านข้อมูล');
    const image = Buffer.from(await file.arrayBuffer());
    const contentType = scbImageType(image);
    if (!contentType) scbProblem('รองรับเฉพาะรูป JPEG, PNG หรือ WebP');
    await connectMongoDB();
    const source = await ScbImport.findById(id).select('-image').lean();
    if (!source) scbProblem('ไม่พบประวัติการนำเข้า', 404);
    if (source.recordId) scbProblem('เอกสารนี้บันทึกเป็นบิลแล้ว', 409);
    if (createHash('sha256').update(image).digest('hex') !== source.imageHash) scbProblem('รูปไม่ตรงกับเอกสารที่เลือก กรุณาอัปโหลดรูปเดิม');
    const model = process.env.SCB_OCR_MODEL || 'gpt-4.1';
    let extraction;
    try { extraction = await extractScbImage({ image, contentType, apiKey: process.env.OPENAI_API_KEY, model }); }
    catch (error) { scbProblem(error.name === 'TimeoutError' ? 'อ่านภาพนานเกินไป กรุณาลองใหม่' : error.message, 502); }
    const updated = await ScbImport.findOneAndUpdate({ _id: id, recordId: { $exists: false } }, { $set: { extraction, extractionModel: model, extractedAt: new Date() } }, { new: true }).select('-image').lean();
    if (!updated) scbProblem('เอกสารนี้เพิ่งถูกบันทึกเป็นบิล กรุณาโหลดข้อมูลใหม่', 409);
    return NextResponse.json({ import: updated });
  } catch (error) { return scbFailure(error); }
}
