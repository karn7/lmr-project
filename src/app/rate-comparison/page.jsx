'use client';

import { signOut, useSession } from 'next-auth/react';
import { canCompare } from '../../../lib/comparisonAccess.mjs';
import ComparisonTable from './ComparisonTable';

export default function RateComparisonPage() {
  const { data: session, status } = useSession();
  if (status === 'loading') return null;
  if (!canCompare(session?.user)) return <p>ไม่มีสิทธิ์เข้าถึงหน้านี้</p>;
    return (
      <main className="mx-auto max-w-screen-2xl p-4">
        <header className="mb-5 flex items-center justify-between gap-3">
          <strong>MoneyMate (Thailand)</strong>
          <button type="button" className="rounded-lg border px-4 py-3 text-sm"
            onClick={() => signOut({ callbackUrl: (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/login' })}>
            ออกจากระบบ
          </button>
        </header>
        <ComparisonTable restricted />
      </main>
    );
}
