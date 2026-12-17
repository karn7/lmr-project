export const superrichRateUrl = 'https://www.superrichthailand.com/th/exchange-rate';

function cellText(html) {
  return html.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim();
}

export function parseSuperrichRates(html) {
  const table = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)]
    .map(([, body]) => body)
    .find((body) => ['ชนิดธนบัตร', 'อัตราซื้อ', 'อัตราขาย'].every((heading) => body.includes(heading)));

  const rates = [];
  let currency = '';
  for (const [, row] of (table || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map(([, cell]) => cellText(cell));
    if (cells.length === 4) currency = cells.shift();
    if (!/^[A-Z]{3,4}$/.test(currency) || cells.length !== 3) continue;
    const [denomination, buy, sell] = cells;
    if (![buy, sell].every((value) => /^\d+(\.\d+)?$/.test(value))) continue;
    rates.push({ currency, denomination, buy, sell });
  }

  if (!rates.length) throw new Error('SuperRich exchange-rate table is empty or unavailable');
  return rates;
}

function denominationKey(value) {
  const text = String(value ?? '').replace(/[\s,]/g, '').replace(/[–—−]/g, '-');
  if (!/^\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?$/.test(text)) return text;
  const values = text.split('-').map(Number).sort((a, b) => a - b);
  return values.join('-');
}

const denominationMappings = [
  { currency: 'USD', ours: '100-50', reference: '100', alternate: '50' },
  { currency: 'CNY', ours: '100-50', reference: '100', alternate: '50' },
  { currency: 'USD', ours: '5-1', reference: '5', alternate: '1' },
  { currency: 'JPY', ours: '10000-1000', reference: '10000-5000', alternate: '2000-1000' },
];

export function compareRates(ours, superrich) {
  const groups = new Map();
  for (const rate of superrich) {
    const key = `${rate.currency}:${denominationKey(rate.denomination)}`;
    groups.set(key, { currency: rate.currency, denomination: rate.denomination, superrich: rate });
  }
  for (const rate of ours) {
    const currency = (rate.title || '').trim().toUpperCase();
    const denomination = rate.content || '';
    const denominationId = denominationKey(denomination);
    const key = `${currency}:${denominationId}`;
    const match = groups.get(key);
    if (match && !match.ours) {
      match.ours = rate;
    } else {
      groups.set(`${key}:${rate._id}`, { currency, denomination, ours: rate });
    }
  }
  for (const mapping of denominationMappings) {
    const { currency, reference, alternate } = mapping;
    const rangeId = denominationKey(mapping.ours);
    const referenceRate = groups.get(`${currency}:${denominationKey(reference)}`);
    if (!referenceRate || referenceRate.ours) continue;

    const range = ours.find((rate) =>
      rate.title?.trim().toUpperCase() === currency && denominationKey(rate.content) === rangeId
    );
    const unmatchedKey = `${currency}:${rangeId}:${range?._id}`;
    if (!range || !groups.has(unmatchedKey)) continue;

    referenceRate.ours = range;
    referenceRate.denomination = range.content;
    referenceRate.superrichDenomination = referenceRate.superrich.denomination;
    groups.delete(unmatchedKey);
    const alternateKey = `${currency}:${denominationKey(alternate)}`;
    if (!groups.get(alternateKey)?.ours) groups.delete(alternateKey);
  }

  return [...groups.entries()]
    .map(([key, rate]) => ({ key, ...rate }))
    .sort((a, b) =>
      Number(b.currency === 'USD') - Number(a.currency === 'USD') ||
      a.currency.localeCompare(b.currency)
    );
}

const differenceFormat = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 8,
  signDisplay: 'exceptZero',
});

export function formatRateDifference(ours, superrich) {
  if (ours == null || superrich == null) return '—';
  const difference = Number(ours) - Number(superrich);
  return Number.isFinite(difference) ? differenceFormat.format(difference) : '—';
}
