import { unstable_cache } from 'next/cache';
import { NextResponse } from 'next/server';
import { comparisonDenied } from '../../../../lib/comparisonAuth';
import { adminRateData, saveThaiRate } from '../../../../lib/adminRateStore';
import { parseSuperrichRates, superrichRateUrl } from '../../../../lib/superrich-rates.mjs';

export const dynamic = 'force-dynamic';

const getSuperrichRates = unstable_cache(async () => {
  const response = await fetch(superrichRateUrl, {
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`SuperRich returned HTTP ${response.status}`);
  return {
    rates: parseSuperrichRates(await response.text()),
    fetchedAt: new Date().toISOString(),
  };
}, ['superrich-thailand-rates-v1'], { revalidate: 300 });

export async function GET(req) {
  const denied = await comparisonDenied(req);
  if (denied) return denied;
  const [ours, superrich] = await Promise.allSettled([adminRateData(), getSuperrichRates()]);
  if (ours.status === 'rejected') console.error('Our rates lookup failed:', ours.reason);
  if (superrich.status === 'rejected') console.error('SuperRich rates lookup failed:', superrich.reason);

  return NextResponse.json({
    ours: ours.status === 'fulfilled' ? ours.value.posts : null,
    branches: ours.status === 'fulfilled' ? ours.value.branches : [],
    superrich: superrich.status === 'fulfilled' ? superrich.value : null,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function PUT(req) {
  const denied = await comparisonDenied(req);
  if (denied) return denied;
  return saveThaiRate(req);
}
