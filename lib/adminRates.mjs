export function rateFor(row, code) {
  const local = row.thaiRates?.[code];
  return { buy: local ? local.buy : row.buy, sell: local ? local.sell : row.sell };
}

export function price(value) {
  if (typeof value !== "number" && !(typeof value === "string" && /^(?:\d+\.?\d*|\.\d+)$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function rateWrite(body, branches) {
  const { code, id, original } = body || {};
  if (typeof code !== "string" || !/^\d{3}$/.test(code) || !branches.some(row => row.code === code) ||
      typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id) || !original) return null;
  const buy = price(body.buy);
  const sell = price(body.sell);
  if (buy === null || sell === null) return null;
  const path = "thaiRates." + code;
  const previous = {};
  for (const field of ["buy", "sell"]) {
    const value = original[field];
    if (value !== null && !Number.isFinite(value)) return null;
    previous[field] = value;
  }
  // Match the price the admin actually saw, including inherited legacy prices.
  const filter = { _id: id, $or: [
    { [path + ".buy"]: previous.buy, [path + ".sell"]: previous.sell, [path]: { $exists: true } },
    { [path]: { $exists: false }, ...previous },
  ] };
  return { filter, update: { $set: { [path]: { buy, sell } } }, rate: { buy, sell } };
}
