import mongoose from 'mongoose';
import { scbAuthorize, scbFailure, scbProblem } from '../../../../../../../lib/scb-server';

export const dynamic = 'force-dynamic';
export async function GET(req, { params }) {
  try {
    await scbAuthorize(req);
    const { id } = await params;
    if (!mongoose.isValidObjectId(id)) scbProblem('รหัสรูปไม่ถูกต้อง');
    scbProblem('ระบบไม่เก็บรูปต้นฉบับ กรุณาเลือกรูปจากเครื่องอีกครั้งในหน้านำเข้าเพื่อดู', 410);
  } catch (error) { return scbFailure(error); }
}
