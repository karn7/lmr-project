"use client";

import { useEffect, useState } from "react";
import { price, rateFor } from "../../../../lib/adminRates.mjs";

const endpoint = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/api/admin/rates";

export function useRateEditor(branches = [], saveEndpoint = endpoint) {
  const [selected, setSelected] = useState("");
  const [changes, setChanges] = useState({});
  useEffect(() => {
    setSelected(new URLSearchParams(window.location.search).get("branch") || "");
  }, []);
  const branch = branches.find(b => b.code === selected) || branches.find(b => b.code === "001") || branches[0];
  const code = branch?.code;
  const key = row => code + ":" + row._id;
  const state = row => changes[key(row)] || {};
  const original = row => state(row).saved || rateFor(row, code);
  const value = (row, field) => state(row).draft?.[field] ?? original(row)[field] ?? "";
  const set = (row, patch) => setChanges(prev => ({
    ...prev, [key(row)]: { ...prev[key(row)], ...patch },
  }));
  const dirty = Object.values(changes).some(entry => entry.draft);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function choose(next) {
    setSelected(next);
    const url = new URL(window.location.href);
    url.searchParams.set("branch", next);
    window.history.replaceState(window.history.state, "", url);
  }

  async function save(row) {
    if (!code || state(row).busy) return;
    const before = original(row);
    set(row, { busy: true, error: "" });
    try {
      const response = await fetch(saveEndpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, id: row._id, buy: value(row, "buy"), sell: value(row, "sell"),
          original: { buy: before.buy ?? null, sell: before.sell ?? null } }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "บันทึกไม่สำเร็จ");
      set(row, { busy: false, saved: result, draft: null });
    } catch (error) {
      set(row, { busy: false, error: error.message });
    }
  }
  return { branch, branches, choose, state, set, save, value,
    number: (row, field) => row ? price(value(row, field)) : null,
    pending: Object.entries(changes).filter(([id, item]) => id.startsWith(code + ":") && item.draft).length,
  };
}

export function BranchPicker({ editor, compare = false, hideLink = false }) {
  const { branch, branches, choose, pending } = editor;
  if (!branch) return null;
  const path = "/admin/rateadmin" + (compare ? "" : "/compare");
  return <div className="my-4 flex flex-wrap items-center gap-3">
    <label className="font-medium">สาขาไทย
      <select className="ml-2 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-blue-950"
        value={branch.code} onChange={event => choose(event.target.value)}>
        {branches.map(b => <option value={b.code} key={b.code}>{b.code} · {b.name}{b.active ? "" : " (ปิด)"}</option>)}
      </select>
    </label>
    {!hideLink && <a className="text-blue-700 underline" href={(process.env.NEXT_PUBLIC_BASE_PATH || "") + path + "?branch=" + branch.code}>
      {compare ? "ดูตารางเรท" : "เปรียบเทียบกับ SuperRich"}
    </a>}
    {pending > 0 && <span className="text-sm text-amber-800">ยังไม่บันทึก {pending} รายการ</span>}
  </div>;
}

export function RateInput({ editor, row, field }) {
  if (!row || !editor.branch) return "—";
  const { state, set, value } = editor;
  const label = field === "buy" ? "ซื้อ" : "ขาย";
  return <input inputMode="decimal" autoComplete="off"
    aria-label={[editor.branch.name, row.title, row.content, label].join(" ")}
    className={"w-28 rounded-md border p-2 text-right tabular-nums " +
      (state(row).draft ? "bg-amber-50 border-amber-400" : "bg-white border-gray-300")}
    disabled={state(row).busy} value={value(row, field)}
    onChange={event => set(row, { draft: { ...state(row).draft, [field]: event.target.value }, error: "" })} />;
}

export function RateSave({ editor, row }) {
  if (!row || !editor.branch) return null;
  const { busy, error, draft, saved } = editor.state(row);
  const invalid = ["buy","sell"].some(field => editor.number(row, field) === null);
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" disabled={busy || !draft || invalid}
      className="rounded-md bg-blue-700 px-3 py-2 text-sm text-white disabled:bg-slate-400"
      onClick={() => editor.save(row)}>
      {busy ? "กำลังบันทึก…" : saved && !draft ? "บันทึกแล้ว" : "บันทึก"}
    </button>
    {draft && !busy && <button type="button" className="text-sm underline"
      onClick={() => editor.set(row, { draft: null, error: "" })}>คืนค่า</button>}
    {(error || (draft && invalid)) && <span role="alert" className="text-xs text-red-700">{error || "กรอกตัวเลขตั้งแต่ 0 ขึ้นไป"}</span>}
  </div>;
}
