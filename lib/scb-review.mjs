import { calculateTotalCents } from './batch-records.mjs';

const positive = (value) => value !== '' && value != null && Number.isFinite(Number(value)) && Number(value) > 0;
const cents = (value) => positive(value) && Math.abs(Number(value) * 100 - Math.round(Number(value) * 100)) <= 0.001 ? Math.round(Number(value) * 100) : null;

// Never change the printed totals to force a match. Derived rates are disclosed
// to the operator and the full document still requires review before saving.
export function inspectScbAmounts(items = [], sourceTotal = '') {
  const lines = items.map((item, index) => {
    const amount = Number(item.amount);
    const rate = Number(item.rate);
    const validAmount = cents(item.amount) !== null && amount <= 1e12;
    const validRate = positive(item.rate) && rate <= 1e8;
    const calculatedCents = validAmount && validRate ? calculateTotalCents(amount, rate) : NaN;
    const documentCents = cents(item.documentTotal);
    const matches = documentCents !== null && Number.isSafeInteger(calculatedCents) && calculatedCents > 0 && documentCents === calculatedCents;
    let suggestedRate = null;
    if (!matches && validAmount && documentCents !== null) {
      const candidate = Number((Number(item.documentTotal) / amount).toFixed(6));
      if (candidate > 0 && candidate <= 1e8 && calculateTotalCents(amount, candidate) === documentCents && candidate !== rate) suggestedRate = candidate;
    }
    return { index, calculatedCents, documentCents, matches, suggestedRate,
      differenceCents: documentCents !== null && Number.isFinite(calculatedCents) ? calculatedCents - documentCents : null };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.calculatedCents, 0);
  return { lines, issues: lines.filter((line) => !line.matches), totalCents,
    linesMatch: lines.length > 0 && lines.every((line) => line.matches),
    totalMatches: cents(sourceTotal) !== null && Number.isSafeInteger(totalCents) && totalCents > 0 && totalCents === cents(sourceTotal) };
}

export function autoCorrectScbRates(items = [], sourceTotal = '') {
  const review = inspectScbAmounts(items, sourceTotal);
  const printedTotal = review.lines.reduce((sum, line) => line.documentCents === null ? NaN : sum + line.documentCents, 0);
  const canCorrect = review.issues.length > 0 && Number.isSafeInteger(printedTotal) && printedTotal > 0
    && printedTotal === cents(sourceTotal) && review.issues.every((line) => line.suggestedRate !== null);
  if (!canCorrect) return { items, corrections: [] };
  const corrections = review.issues.map((line) => ({ index: line.index, from: items[line.index].rate, to: line.suggestedRate }));
  const corrected = items.map((item, index) => {
    const correction = corrections.find((entry) => entry.index === index);
    return correction ? { ...item, rate: correction.to } : item;
  });
  const result = inspectScbAmounts(corrected, sourceTotal);
  return result.linesMatch && result.totalMatches ? { items: corrected, corrections } : { items, corrections: [] };
}
