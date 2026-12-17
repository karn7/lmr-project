'use client';

import styles from './comparison.module.css';
import { BranchPicker, RateInput, RateSave, useRateEditor } from '../admin/rateadmin/RateEditor';
import { useEffect, useState } from 'react';
import { canCompare, comparisonApi } from '../../../lib/comparisonAccess.mjs';
import { useSession } from 'next-auth/react';
import { compareRates, formatRateDifference, superrichRateUrl } from '../../../lib/superrich-rates.mjs';

const endpoint = `${process.env.NEXT_PUBLIC_BASE_PATH || ''}${comparisonApi}`;
const fetchedTime = new Intl.DateTimeFormat('th-TH', {
  timeZone: 'Asia/Bangkok',
  dateStyle: 'short',
  timeStyle: 'short',
});

export default function ComparisonTable({ restricted = false }) {
  const { data: session, status } = useSession();
  const allowed = canCompare(session?.user);
  const [data, setData] = useState(null);
  const editor = useRateEditor(data?.branches, endpoint);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message);
        setData(result);
      } catch {
        if (!controller.signal.aborted) setError('โหลดข้อมูลเปรียบเทียบเรทไม่สำเร็จ');
      }
    }
    load();
    return () => controller.abort();
  }, [allowed, session?.user?.id]);

  if (status === 'loading') return <p className="p-4">กำลังโหลด...</p>;
  if (!allowed) return <p className="p-4">ไม่มีสิทธิ์เข้าถึงหน้านี้</p>;

  const rows = compareRates(data?.ours ?? [], data?.superrich?.rates ?? []);
  const visible = rows.filter(row => row.currency.toUpperCase().includes(search.trim().toUpperCase()));
  return (
        <section className={styles.panel + " rounded-lg bg-white p-5 shadow-md"}>
          <h1 className="text-2xl font-semibold">เปรียบเทียบเรทไทย</h1>
          <div className={styles.tools}>
            <BranchPicker editor={editor} compare hideLink={restricted} />
            {rows.length > 0 && (
              <input type="search" value={search} onChange={e => setSearch(e.target.value)}
                aria-label="ค้นหาสกุลเงิน" placeholder="ค้นหาสกุลเงิน เช่น USD, LAK"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-base" />
            )}
          </div>
          <p className="mt-2 text-sm text-gray-600">
            ผลต่าง = เรทสาขาที่กรอก − เรท SuperRich (บาท) คำนวณทันทีที่พิมพ์ กดบันทึกเพื่อใช้เรทใหม่
          </p>
          <p className="mt-2 text-sm text-gray-600">
            <a href={superrichRateUrl} className="text-green-800 underline">
              SuperRich Thailand สำนักงานใหญ่ ราชดำริ 1
            </a>
            {data?.superrich && ` · ดึงข้อมูลเมื่อ ${fetchedTime.format(new Date(data.superrich.fetchedAt))} (เวลาไทย)`}
          </p>
          {!data && !error && <p role="status" className="mt-4">กำลังโหลดเรท...</p>}
          {error && <p role="alert" className="mt-4 text-red-700">{error}</p>}
          {data && !data.ours && <p role="status" className="mt-4 text-amber-800">โหลดเรทของเราไม่สำเร็จ</p>}
          {data && !data.superrich && <p role="status" className="mt-4 text-amber-800">โหลดเรท SuperRich ไม่สำเร็จ</p>}
          {data && rows.length === 0 && <p className="mt-4">ไม่มีเรทให้แสดง</p>}
          {rows.length > 0 && !visible.length && <p className="mt-4" role="status">ไม่พบสกุลเงินที่ค้นหา</p>}
          {visible.length > 0 && (
            <div className={styles.results + " mt-4 overflow-x-auto"}>
              <table className="w-full whitespace-nowrap border-collapse text-sm tabular-nums">
                <thead className="bg-gray-100">
                  <tr>
                    <th rowSpan={2} scope="col" className="p-3 text-left">สกุลเงิน</th>
                    <th rowSpan={2} scope="col" className="p-3 text-left">ชนิดธนบัตร</th>
                    <th colSpan={2} scope="colgroup" className="p-2">{editor.branch?.name || "เรทไทย"}</th>
                    <th colSpan={2} scope="colgroup" className="bg-green-50 p-2">SuperRich</th>
                    <th colSpan={2} scope="colgroup" className="bg-blue-50 p-2">ผลต่าง</th>
                    <th rowSpan={2} className="p-2">จัดการเรทไทย</th>
                  </tr>
                  <tr>
                    <th scope="col" className="p-2 text-right">ซื้อ</th>
                    <th scope="col" className="p-2 text-right">ขาย</th>
                    <th scope="col" className="bg-green-50 p-2 text-right">ซื้อ</th>
                    <th scope="col" className="bg-green-50 p-2 text-right">ขาย</th>
                    <th scope="col" className="bg-blue-50 p-2 text-right">ซื้อ</th>
                    <th scope="col" className="bg-blue-50 p-2 text-right">ขาย</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(({ key, currency, denomination, superrichDenomination, ours, superrich }) => (
                    <tr key={key} className="border-b border-gray-200">
                      <th scope="row" className="p-3 text-left">{currency}</th>
                      <td className="p-3">
                        <span className={styles.mobile}>ธนบัตร </span>{denomination || '—'}
                        {superrichDenomination && (
                          <span className="block text-xs text-gray-600">SuperRich {superrichDenomination}</span>
                        )}
                      </td>
                      <td className="p-2 text-right">
                        <span className={styles.mobile}>ซื้อ</span>
                        <RateInput editor={editor} row={ours} field="buy" />
                      </td>
                      <td className="p-2 text-right">
                        <span className={styles.mobile}>ขาย</span>
                        <RateInput editor={editor} row={ours} field="sell" />
                      </td>
                      <td className="bg-green-50 p-2 text-right"><span className={styles.mobile}>SuperRich</span>{superrich?.buy ?? '—'}</td>
                      <td className="bg-green-50 p-2 text-right">{superrich?.sell ?? '—'}</td>
                      <td className="bg-blue-50 p-2 text-right"><span className={styles.mobile}>ผลต่าง</span>{formatRateDifference(editor.number(ours, "buy"), superrich?.buy)}</td>
                      <td className="bg-blue-50 p-2 text-right">{formatRateDifference(editor.number(ours, "sell"), superrich?.sell)}</td>
                      <td className="p-2">
                        <span className={styles.mobile}>{ours ? editor.branch?.name : 'ไม่มีเรทสาขา'}</span>
                        <RateSave editor={editor} row={ours} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
  );
}
