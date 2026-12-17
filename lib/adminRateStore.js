import { rateWrite } from "./adminRates.mjs";
import { readThaiBranches } from "./branchStore";
import Post from "../models/post";

export async function adminRateData(includeLaos = false) {
  const { rows } = await readThaiBranches();
  const fields = "title content buy sell thaiRates" + (includeLaos ? " buylaos selllaos" : "");
  const posts = await Post.find().select(fields).lean();
  if (includeLaos) return { posts, branches: rows };
  // Comparison only exposes Thai buy/sell values from the Thai branch directory.
  return {
    branches: rows.map(({ code, name, active }) => ({ code, name, active })),
    posts: posts.map(({ _id, title, content, buy, sell, thaiRates }) => ({
      _id, title, content, buy, sell,
      thaiRates: Object.fromEntries(rows.filter(({ code }) => thaiRates?.[code]).map(({ code }) =>
        [code, { buy: thaiRates[code].buy, sell: thaiRates[code].sell }])),
    })),
  };
}

export async function saveThaiRate(req) {
  const { rows } = await readThaiBranches();
  const write = rateWrite(await req.json().catch(() => null), rows);
  if (!write) return Response.json({ message: "ตรวจสอบสาขาและเรทซื้อขายอีกครั้ง" }, { status: 400 });
  const result = await Post.updateOne(write.filter, write.update);
  if (!result.matchedCount) {
    return Response.json({ message: "ข้อมูลเปลี่ยนแล้ว กรุณาโหลดหน้าใหม่" }, { status: 409 });
  }
  return Response.json(write.rate);
}
