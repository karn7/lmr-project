import { getToken } from "next-auth/jwt";
import { readThaiBranches } from "../../../../../lib/branchStore";
import { changeBranch } from "../../../../../lib/thaiBranches.mjs";

async function admin(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  return token?.role === "admin";
}

export async function GET(req) {
  if (!await admin(req)) return Response.json({}, { status: 403 });
  const { rows, version } = await readThaiBranches();
  return Response.json({ rows, version }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req) {
  if (!await admin(req)) return Response.json({}, { status: 403 });
  const input = await req.json().catch(() => null);
  const { collection, rows, version } = await readThaiBranches();
  const conflict = () => Response.json({ error: "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่" }, { status: 409 });
  if (input?.version !== version) return conflict();
  let next;
  try {
    next = changeBranch(rows, input);
  } catch (error) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  try {
    const result = await collection.updateOne(
      { _id: "Thai", version },
      { $set: { rows: next }, $inc: { version: 1 } },
      { upsert: version === 0 }
    );
    if (!result.matchedCount && !result.upsertedCount) return conflict();
  } catch (error) {
    if (error.code === 11000) return conflict();
    throw error;
  }
  return Response.json({ rows: next, version: version + 1 });
}
