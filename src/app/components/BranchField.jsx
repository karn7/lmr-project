"use client";
import { useEffect, useState } from "react";

export const branchUrl = (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/api/admin/branches";

export default function BranchField({ country, value, onChange, previous }) {
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (country !== "Thai") return;
    let live = true;
    setFailed(false);
    fetch(branchUrl, { cache: "no-store" }).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (live) setRows(data.rows);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [country]);

  const props = {
    className: "w-full block bg-gray-200 border py-2 px-3 rounded text-lg my-2",
    "aria-label": "สาขา", value, required: true, onChange: e => onChange(e.target.value)
  };
  if (country !== "Thai") return <input {...props} disabled={!country} placeholder="สาขา" />;
  const options = (rows || []).filter(row => row.active);
  return <>
    <select {...props}>
      <option value="">{rows ? "เลือกสาขา" : "กำลังโหลดสาขา…"}</option>
      {previous && previous !== "Admin" && !options.some(row => row.name === previous) &&
        <option value={previous}>{previous} (ค่าเดิม)</option>}
      {options.map(row => <option key={row.code} value={row.name}>
        {row.code} · {row.name}{row.label && " — " + row.label}
      </option>)}
      <option value="Admin">Admin</option>
    </select>
    {failed && <p role="alert" className="text-red-700">โหลดสาขาไม่ได้ กรุณาโหลดหน้าใหม่</p>}
  </>;
}
