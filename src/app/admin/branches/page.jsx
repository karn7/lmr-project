"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import AdminLayout from "../components/AdminLayout";
import AdminNav from "../components/AdminNav";
import Container from "../components/Container";
import { branchUrl } from "../../components/BranchField";

const blank = { action: "add", code: "", name: "", active: true };
const field = "block w-full rounded-lg border px-3 py-2 mt-1 disabled:bg-gray-100";

export default function BranchesPage() {
  const { data: session } = useSession();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const editing = form.action === "edit";

  useEffect(() => {
    fetch(branchUrl, { cache: "no-store" }).then(async res => {
      if (!res.ok) throw new Error();
      setData(await res.json());
    }).catch(() => setError("โหลดข้อมูลสาขาไม่ได้ กรุณาลองใหม่"));
  }, []);

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const res = await fetch(branchUrl, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, version: data.version })
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) return setError(result.error || "บันทึกไม่ได้ กรุณาลองใหม่");
      setData(result);
      setForm(blank);
      setSaved(true);
    } catch {
      setError("เชื่อมต่อไม่ได้ กรุณาโหลดหน้าใหม่เพื่อตรวจสอบข้อมูล");
    } finally {
      setBusy(false);
    }
  }

  return <Container>
    <div className="hidden md:block"><AdminNav session={session} /></div>
    <div className="flex-grow min-w-0"><AdminLayout>
      <main className="max-w-5xl mx-auto p-5 md:p-10 text-slate-800">
        <h1 className="text-3xl font-semibold">จัดการสาขาในไทย</h1>
        <p className="mt-2 text-slate-600">ปิดสาขาเพื่อหยุดการเลือกให้พนักงานใหม่ พนักงานเดิมยังทำงานได้ตามปกติ</p>
        <div className="my-6 border rounded-xl overflow-x-auto">
          <table className="w-full text-left whitespace-nowrap">
            <thead className="bg-slate-100"><tr>{["รหัส","ชื่อสาขา","ชื่อแสดงผล","สถานะ","จัดการ"].map(h =>
              <th className="p-4" key={h}>{h}</th>)}</tr></thead>
            <tbody>{data?.rows.map(row => <tr className="border-t" key={row.code}>
              <td className="p-4 font-mono">{row.code}</td><td className="p-4">{row.name}</td>
              <td className="p-4">{row.label || "—"}</td>
              <td className={row.active ? "p-4 text-emerald-700" : "p-4 text-gray-500"}>{row.active ? "เปิดใช้งาน" : "ปิดใช้งาน"}</td>
              <td className="p-4"><button disabled={busy} className="text-blue-700 underline"
                onClick={() => { setForm({ ...row, action: "edit" }); setSaved(false); setError(""); }}>แก้ไข</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        {!data && !error && <p>กำลังโหลด…</p>}
        {data && <form onSubmit={save} className="bg-slate-50 border p-5 rounded-xl space-y-4">
          <h2 className="text-xl font-semibold">{editing ? "แก้ไขสาขา" : "เพิ่มสาขา"}</h2>
          <div className="grid md:grid-cols-3 gap-4">
            <label>รหัส 3 หลัก<input required disabled={editing} className={field} pattern="[0-9]{3}" maxLength={3} inputMode="numeric"
              value={form.code} onChange={e => setForm({...form, code:e.target.value})} /></label>
            <label>ชื่อสาขา<input required disabled={editing} className={field} maxLength={80}
              value={form.name} onChange={e => setForm({...form, name:e.target.value})} /></label>
            {editing && <label>ชื่อแสดงผลเพิ่มเติม<input className={field} maxLength={80}
              value={form.label || ""} onChange={e => setForm({...form, label:e.target.value})} /></label>}
          </div>
          <p className="text-sm text-slate-600">รหัสและชื่อสาขาใช้เชื่อมข้อมูลพนักงานและรายงาน จึงเปลี่ยนไม่ได้หลังบันทึก</p>
          <label className="block"><input type="checkbox" checked={form.active}
            onChange={e => setForm({...form, active:e.target.checked})} /> เปิดใช้งาน</label>
          <button disabled={busy} className="bg-blue-700 text-white rounded-lg px-5 py-2 disabled:opacity-50">
            {busy ? "กำลังบันทึก…" : editing ? "บันทึกการแก้ไข" : "เพิ่มสาขา"}</button>
          {editing && <button type="button" className="ml-5" disabled={busy} onClick={() => setForm(blank)}>ยกเลิก</button>}
        </form>}
        {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
        {saved && <p role="status" className="mt-3 text-emerald-700">บันทึกสาขาแล้ว</p>}
      </main>
    </AdminLayout></div>
  </Container>;
}
