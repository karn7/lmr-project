import { getToken } from 'next-auth/jwt';
import { NextResponse } from 'next/server';

export async function scbAuthorize(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  if (!token) throw Object.assign(new Error('กรุณาเข้าสู่ระบบ'), { status: 401 });
  if (token.role !== 'admin') throw Object.assign(new Error('เฉพาะผู้ดูแลระบบ'), { status: 403 });
  return token;
}
export function scbFailure(error) {
  return NextResponse.json({ message: error.status ? error.message : 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่' }, { status: error.status || 500 });
}
export function scbProblem(message, status = 400) { throw Object.assign(new Error(message), { status }); }
