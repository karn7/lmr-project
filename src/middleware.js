import { NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { accessFor, comparisonPage } from "../lib/comparisonAccess.mjs";

export async function middleware(req) {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  const path = req.nextUrl.pathname.replace(/\/+$/, "") || "/";
  const action = accessFor(token, path, req.method);
  if (action === "allow") return NextResponse.next();
  if (action === "deny" || action === "unauthorized") {
    return NextResponse.json({ message: "ไม่มีสิทธิ์เข้าถึง" }, {
      status: action === "deny" ? 403 : 401, headers: { "Cache-Control": "no-store" },
    });
  }
  const target = req.nextUrl.clone();
  target.pathname = action === "compare" ? comparisonPage : action === "login" ? "/login" : "/";
  target.search = "";
  return NextResponse.redirect(target);
}

export const config = {
  matcher: ["/((?!_next/static/|_next/image$|favicon\\.ico$|moneymate-mark\\.png$).*)"],
};
