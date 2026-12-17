import { getToken } from "next-auth/jwt";
import { canCompare } from "./comparisonAccess.mjs";
import { connectMongoDB } from "./mongodb";
import User from "../models/user";

export async function comparisonDenied(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  const denied = () => Response.json({ message: "ไม่มีสิทธิ์เปรียบเทียบเรทไทย" }, { status: 403 });
  if (!token) return Response.json({ message: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  if (!canCompare(token) || !token.id) return denied();
  await connectMongoDB();
  const user = await User.findById(token.id).select("role country").lean();
  if (!canCompare(user) || user.role !== token.role) return denied();
  return null;
}
