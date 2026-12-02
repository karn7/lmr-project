// The operator-selected Gregorian month/year wins over OCR. Only the day is
// taken from the document; never roll e.g. 31 February into another month.
export function scbDateInMonth(day, month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '') || Number(month.slice(0, 4)) < 1900) return '';
  const value = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Number(day.slice(-2)) : Number(day);
  if (!Number.isInteger(value) || value < 1 || value > 31) return '';
  const result = `${month}-${String(value).padStart(2, '0')}`;
  const date = new Date(`${result}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === result ? result : '';
}

export function applyScbImportMonth(draft, month) {
  const day = draft.day ?? (draft.date || '').slice(8, 10);
  return { ...draft, day, date: scbDateInMonth(day, month), shiftId: '', reviewed: false,
    totalsOverride: false, preview: null, batchId: '' };
}
