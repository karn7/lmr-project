// Bill dates and times use Thailand time, regardless of the browser/server timezone.
export function billDateTimeParts(value) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return { date: '', time: '' };
  const local = new Date(timestamp + 7 * 60 * 60 * 1000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

export function billDateTimeISO(date, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const value = new Date(`${date}T${time}:00+07:00`);
  if (!Number.isFinite(value.getTime())) return null;
  const parts = billDateTimeParts(value);
  if (parts.date !== date || parts.time !== time) return null;
  return value.toISOString();
}
