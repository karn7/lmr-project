import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { connectMongoDB } from '../../../../../lib/mongodb';
import { scbAuthorize, scbFailure, scbProblem } from '../../../../../lib/scb-server';
import { MAX_SCB_IMAGE_BYTES, scbImageType } from '../../../../../lib/scb-imports.mjs';
import ScbImport from '../../../../../models/scbImport';
import Customer from '../../../../../models/Customer';

export const dynamic = 'force-dynamic';
export async function GET(req) {
  try {
    await scbAuthorize(req);
    await connectMongoDB();
    const [imports, customer] = await Promise.all([
      ScbImport.find({}).select('-image').sort({ createdAt: -1 }).limit(30).lean(),
      Customer.findOne({ idNumber: '0014' }).select('fullName idNumber idType nationality').lean(),
    ]);
    return NextResponse.json({ imports, customer, ocrConfigured: Boolean(process.env.OPENAI_API_KEY) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return scbFailure(error); }
}
export async function POST(req) {
  try {
    const token = await scbAuthorize(req);
    if (Number(req.headers.get('content-length')) > MAX_SCB_IMAGE_BYTES + 65536) scbProblem('ไฟล์ต้องไม่เกิน 8 MB', 413);
    const form = await req.formData();
    const file = form.get('file');
    if (typeof file?.arrayBuffer !== 'function' || !file.size || file.size > MAX_SCB_IMAGE_BYTES) scbProblem('เลือกรูป JPEG, PNG หรือ WebP ขนาดไม่เกิน 8 MB');
    const image = Buffer.from(await file.arrayBuffer());
    const contentType = scbImageType(image);
    if (!contentType) scbProblem('รองรับเฉพาะรูป JPEG, PNG หรือ WebP ขนาดไม่เกิน 8 MB');
    const imageHash = createHash('sha256').update(image).digest('hex');
    await connectMongoDB();
    // An exact file upload is idempotent, including concurrent uploads.
    const values = {
      imageHash, contentType, fileName: String(file.name || 'SCB').slice(0, 200), uploadedBy: token.email || token.name || token.sub,
    };
    let record;
    try {
      record = await ScbImport.findOneAndUpdate({ imageHash }, { $setOnInsert: values }, { upsert: true, new: true, setDefaultsOnInsert: true }).select('-image').lean();
    } catch (error) {
      if (error.code !== 11000) throw error;
      record = await ScbImport.findOne({ imageHash }).select('-image').lean();
      if (!record) throw error;
    }
    return NextResponse.json({ import: record }, { status: 201 });
  } catch (error) { return scbFailure(error); }
}
