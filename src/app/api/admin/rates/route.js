import { getToken } from "next-auth/jwt";
import { adminRateData, saveThaiRate } from "../../../../../lib/adminRateStore";

async function admin(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  return token?.role === "admin";
}

export async function GET(req) {
  if (!await admin(req)) return Response.json({}, { status: 403 });
  return Response.json(await adminRateData(true), { headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(req) {
  if (!await admin(req)) return Response.json({}, { status: 403 });
  return saveThaiRate(req);
}
