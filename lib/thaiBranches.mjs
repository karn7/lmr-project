export const defaults = [
  { code: "001", name: "Asawann", active: true },
  { code: "002", name: "Central Udon", active: true },
  { code: "999", name: "nongkhai", active: true },
];

export function changeBranch(rows, input) {
  const { code, active, action } = input || {};
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (typeof code !== "string" || !/^\d{3}$/.test(code) || !name || name.length > 80 ||
      typeof active !== "boolean" || name.toLowerCase() === "admin") {
    throw new Error("กรุณาระบุรหัส 3 หลักและชื่อสาขาที่ถูกต้อง");
  }
  const existing = rows.find(row => row.code === code);
  if (action === "add") {
    if (existing || rows.some(row => row.name.toLowerCase() === name.toLowerCase()))
      throw new Error("รหัสหรือชื่อสาขาซ้ำ");
    return [...rows, { code, name, active }].sort((a,b) => a.code.localeCompare(b.code));
  }
  // Keep the key used by historical records and employee accounts stable.
  if (action !== "edit" || existing?.name !== name) throw new Error("ไม่พบสาขาเดิม");
  const label = typeof input.label === "string" ? input.label.trim() : "";
  if (label.length > 80) throw new Error("ชื่อแสดงผลยาวเกินไป");
  return rows.map(row => row.code === code ? { ...row, active, label } : row);
}

export function allowed(rows, country, branch, previous) {
  if (previous && previous.country === country && previous.branch === branch) return true;
  if (typeof branch !== "string" || !branch.trim()) return false;
  if (country === "Laos") return true;
  return country === "Thai" && (branch === "Admin" || rows.some(row => row.active && row.name === branch));
}
