'use client';

import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import AdminLayout from '../../components/AdminLayout';
import { inspectScbAmounts, autoCorrectScbRates } from '../../../../../lib/scb-review.mjs';
import { scbDateInMonth, applyScbImportMonth } from '../../../../../lib/scb-date.mjs';

const base = process.env.NEXT_PUBLIC_BASE_PATH || '';
const inputClass = 'border rounded p-2 w-full bg-white disabled:bg-gray-100';
const money = (value) => Number.isFinite(value) ? value.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—';
const blankItem = () => ({ currency: '', unit: '', amount: '', rate: '', documentTotal: '' });
function draft(source, importMonth = '') {
  const e = source.reviewedData || source.extraction || {};
  const items = e.items?.length ? e.items.map((item) => Object.fromEntries(Object.entries({ ...blankItem(), ...item }).map(([key, value]) => [key, value ?? '']))) : [blankItem()];
  const corrected = source.recordId ? { items, corrections: [] } : autoCorrectScbRates(items, e.total ?? '');
  const result = { date: e.date || '', day: e.day ?? (e.date || '').slice(8, 10), time: e.time || '', reference: e.reference || '', sourceTotal: e.total ?? '',
    payMethod: e.payMethod || '', receiveMethod: e.receiveMethod || 'cash', employeeId: e.employeeId || '', shiftId: e.shiftId || '', cashMode: e.cashMode || '', reason: e.reason || 'นำเข้าบิลขายส่งจากเอกสารไทยพาณิชย์',
    items: corrected.items, rateCorrections: corrected.corrections,
    reviewed: false, totalsOverride: false, preview: null, batchId: '', rotation: 0,
  };
  return importMonth && !source.recordId ? applyScbImportMonth(result, importMonth) : result;
}
async function jsonFetch(url, init) {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'ดำเนินการไม่สำเร็จ');
  return data;
}

export default function ScbImportsPage() {
  const { data: session, status } = useSession();
  const [sources, setSources] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [activeId, setActiveId] = useState('');
  const [customerName, setCustomerName] = useState('ไทยพาณิชย์');
  const [configured, setConfigured] = useState(false);
  const [options, setOptions] = useState({ users: [], currencies: [], shifts: [] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [optionError, setOptionError] = useState('');
  const [importMonth, setImportMonth] = useState('');
  const [localImages, setLocalImages] = useState({});
  const localFiles = useRef(new Map());
  const localUrls = useRef(new Map());
  const source = sources.find((item) => item._id === activeId);
  const form = drafts[activeId];
  const isAdmin = session?.user?.role === 'admin';

  useEffect(() => {
    const urls = localUrls.current;
    const files = localFiles.current;
    return () => { urls.forEach((url) => URL.revokeObjectURL(url)); urls.clear(); files.clear(); };
  }, []);

  function rememberImage(id, file) {
    const previous = localUrls.current.get(id);
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(file);
    localFiles.current.set(id, file);
    localUrls.current.set(id, url);
    setLocalImages((all) => ({ ...all, [id]: url }));
  }
  function forgetImage(id) {
    const url = localUrls.current.get(id);
    if (url) URL.revokeObjectURL(url);
    localUrls.current.delete(id); localFiles.current.delete(id);
    setLocalImages((all) => { const next = { ...all }; delete next[id]; return next; });
  }

  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    jsonFetch(`${base}/api/admin/scb-imports`, { signal: controller.signal }).then((data) => {
      setSources(data.imports);
      setDrafts(Object.fromEntries(data.imports.map((item) => [item._id, draft(item)])));
      setActiveId(data.imports.find((item) => !item.recordId)?._id || data.imports[0]?._id || '');
      setConfigured(data.ocrConfigured);
      if (data.customer) {
        setCustomerName(data.customer.fullName);
        if (data.customer.idType !== 'thai_id' || data.customer.nationality !== 'TH') setMessage('ลูกค้ารหัส 0014 มีประเภทเอกสารหรือสัญชาติไม่ตรง กรุณาตรวจข้อมูลลูกค้าก่อนบันทึก');
      }
    }).catch((error) => { if (error.name !== 'AbortError') setMessage(error.message); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [isAdmin]);

  const date = form?.date || '';
  const employeeId = form?.employeeId || '';
  useEffect(() => {
    if (!isAdmin) return;
    const controller = new AbortController();
    setOptionError('');
    setOptions((current) => ({ ...current, shifts: [] }));
    const qs = new URLSearchParams({ date, employeeId });
    jsonFetch(`${base}/api/record/batch?${qs}`, { signal: controller.signal }).then(setOptions)
      .catch((error) => { if (error.name !== 'AbortError') setOptionError(error.message); });
    return () => controller.abort();
  }, [date, employeeId, isAdmin]);

  function change(values) {
    setDrafts((all) => ({ ...all, [activeId]: { ...all[activeId], ...values, reviewed: false, totalsOverride: false, preview: null,
      ...(('date' in values || 'employeeId' in values) ? { shiftId: '' } : {}) } }));
    setMessage('');
  }
  function itemChange(index, key, value) {
    change({ items: form.items.map((item, i) => i === index ? { ...item, [key]: value } : item), rateCorrections: [] });
  }
  function changeImportMonth(month) {
    if (month && !scbDateInMonth(1, month)) { setMessage('กรุณาเลือกเดือนและปี ค.ศ. ตั้งแต่ 1900 ให้ถูกต้อง'); return; }
    setImportMonth(month);
    const savedIds = new Set(sources.filter((item) => item.recordId).map((item) => item._id));
    setDrafts((all) => Object.fromEntries(Object.entries(all).map(([id, value]) => [id, savedIds.has(id) ? value : applyScbImportMonth(value, month)])));
    setMessage('');
  }
  function correctRates() {
    const corrected = autoCorrectScbRates(form.items, form.sourceTotal);
    if (!corrected.corrections.length) return;
    change({ items: corrected.items, rateCorrections: corrected.corrections });
  }
  function remember(item, replaceDraft = false) {
    setSources((all) => [item, ...all.filter((existing) => existing._id !== item._id)]);
    setDrafts((all) => ({ ...all, [item._id]: replaceDraft || !all[item._id] ? draft(item, importMonth) : all[item._id] }));
  }
  async function readSource(id) {
    const file = localFiles.current.get(id);
    if (!file) throw new Error('กรุณาเลือกรูปเดิมจากเครื่องอีกครั้ง ระบบไม่ได้เก็บรูปไว้');
    const body = new FormData(); body.set('file', file);
    const data = await jsonFetch(`${base}/api/admin/scb-imports/${id}/extract`, { method: 'POST', body });
    remember(data.import, true);
  }
  async function upload(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length > 20) { setMessage('เลือกได้ไม่เกิน 20 รูปต่อครั้ง กรุณาแบ่งอัปโหลด'); return; }
    if (!importMonth) { setMessage('กรุณาเลือกเดือนและปีของชุดเอกสารก่อนอัปโหลด'); return; }
    setMessage('');
    const errors = [];
    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      setBusy(`กำลังอัปโหลด${configured ? 'และอ่านรูป' : ''} ${index + 1}/${files.length}: ${file.name}`);
      try {
        if (file.size > 8 * 1024 * 1024) throw new Error('ไฟล์ต้องไม่เกิน 8 MB');
        const body = new FormData(); body.set('file', file);
        const data = await jsonFetch(`${base}/api/admin/scb-imports`, { method: 'POST', body });
        remember(data.import);
        setActiveId(data.import._id);
        if (data.import.recordId) errors.push(`${file.name}: เคยสร้างบิลแล้ว เปิดตรวจได้จากประวัติ`);
        else {
          rememberImage(data.import._id, file);
          if (configured && !data.import.extraction) {
            try { await readSource(data.import._id); }
            catch (error) { errors.push(`${file.name}: ${error.message} (ยังเปิดรูปในหน้านี้เพื่อกรอกเองได้)`); }
          }
        }
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    setBusy('');
    setMessage(errors.join('\n'));
  }
  async function extract() {
    setBusy('กำลังอ่านข้อมูลจากรูป...'); setMessage('');
    try { await readSource(activeId); }
    catch (error) { setMessage(error.message); }
    finally { setBusy(''); }
  }
  async function submit(action, confirmOverride = false) {
    setBusy(action === 'save' ? 'กำลังบันทึกบิล W...' : 'กำลังตรวจข้อมูลและเลขบิล...'); setMessage('');
    try {
      if (!importMonth || !form.date || form.date.slice(0, 7) !== importMonth) throw new Error('กรุณาเลือกเดือนและปี และตรวจวันที่ในเดือนให้ถูกต้องก่อนบันทึก');
      const payload = { date: form.date, employeeId: form.employeeId, shiftId: form.shiftId, payType: 'Wholesale', cashMode: form.cashMode, reason: form.reason,
        rows: [{ time: form.time, customerName, idType: 'thai_id', idNumber: '0014', nationality: 'TH', items: form.items,
          payMethod: form.payMethod, receiveMethod: form.receiveMethod, sourceImportId: activeId, sourceReference: form.reference, sourceTotal: form.sourceTotal,
          sourceReviewed: confirmOverride || form.reviewed, sourceTotalsOverride: confirmOverride || form.totalsOverride === true }],
        action, snapshot: form.preview?.snapshot, batchId: form.batchId,
      };
      const data = await jsonFetch(`${base}/api/record/batch`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (action === 'preview') setDrafts((all) => ({ ...all, [activeId]: { ...all[activeId], preview: data, batchId: crypto.randomUUID() } }));
      else {
        const record = data.batch.inserted[0];
        remember({ ...source, recordId: record._id, savedAt: data.batch.recordedAt, savedDocNumber: record.docNumber });
        setDrafts((all) => ({ ...all, [activeId]: { ...all[activeId], preview: null } }));
        forgetImage(activeId);
      }
    } catch (error) {
      setMessage(error.message);
      setDrafts((all) => ({ ...all, [activeId]: { ...all[activeId], preview: null } }));
    } finally { setBusy(''); }
  }

  if (status === 'loading') return <p className="p-6">กำลังโหลด...</p>;
  if (!isAdmin) return <p className="p-6">เฉพาะผู้ดูแลระบบ <Link href="/login" className="text-blue-700 underline">เข้าสู่ระบบ</Link></p>;
  const { lines, issues: amountIssues, totalCents, totalMatches, linesMatch } = inspectScbAmounts(form?.items, form?.sourceTotal);
  const calculated = lines.map((line) => line.calculatedCents);
  const canAutoCorrect = form && !source?.recordId && autoCorrectScbRates(form.items, form.sourceTotal).corrections.length > 0;
  const hasTotalsMismatch = !totalMatches || !linesMatch;
  const validImportDate = !!importMonth && !!form?.date && form.date === scbDateInMonth(form.day, importMonth);
  const employee = options.users.find((item) => item._id === form?.employeeId);
  return <AdminLayout>
    <div className="max-w-7xl mx-auto space-y-5">
      <div><h1 className="text-2xl font-semibold">นำเข้าบิลไทยพาณิชย์ → ขายส่ง W</h1><p className="mt-2 text-gray-600">1 รูป = 1 บิล W เก็บทุกรายการแยกตามแถวต้นฉบับ ตรวจรูปและข้อมูลทีละใบก่อนบันทึก</p></div>
      {message && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-red-800 whitespace-pre-line">{message}</p>}
      {!configured && !loading && <p role="status" className="rounded border bg-amber-50 p-3 text-amber-900">บริการอ่านภาพยังไม่ได้ตั้งค่า อัปโหลดรูปและกรอกข้อมูลเองได้ กรุณาให้ผู้ดูแลเซิร์ฟเวอร์ตั้งค่าบริการก่อนใช้อ่านภาพอัตโนมัติ</p>}
      <section className="rounded border border-blue-200 bg-blue-50 p-4 space-y-2">
        <label className="block font-semibold">เดือนและปีที่ยืนยันสำหรับชุดเอกสารนี้ (ค.ศ.)<input type="month" min="1900-01" max="9999-12" value={importMonth} disabled={!!busy || loading} onChange={(e) => changeImportMonth(e.target.value)} className={`${inputClass} mt-2 max-w-xs block`} /></label>
        <p className="text-sm text-gray-700">ใช้เดือนและปีตามที่เลือกกับทุกเอกสารที่ยังไม่บันทึก ส่วนวันที่และเวลาอ่านจากรูป การเปลี่ยนเดือนหรือปีจะล้างกะ ตัวอย่างเลขบิล และการยืนยันเดิม เพื่อให้ตรวจใหม่</p>
        {importMonth && <p className="text-sm font-medium">เดือนที่ยืนยัน: {new Date(`${importMonth}-01T00:00:00+07:00`).toLocaleDateString('th-TH', { timeZone: 'Asia/Bangkok', month: 'long', year: 'numeric' })} (ค.ศ. {importMonth.slice(0, 4)})</p>}
      </section>
      <div className="border rounded p-4 bg-white space-y-2">
        <label className="block font-medium">{configured ? 'อัปโหลดและอ่านรูปบิล' : 'อัปโหลดรูปบิล'}<input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={!!busy || loading || !importMonth} onChange={upload} className="block mt-2 w-full" /></label>
        <p className="text-sm text-gray-600">รองรับ JPEG, PNG, WebP ไม่เกิน 8 MB ต่อรูป เลือกได้ครั้งละ 20 รูป ระบบอ่านทีละรูป{configured ? ' โดยส่งรูปไปยังบริการ OpenAI เพื่ออ่านข้อความ' : ''}</p>
        <p className="text-sm text-gray-600">รูปไฟล์เดิมหรือเลขอ้างอิงธนาคารวันเดียวกันที่บันทึกแล้วจะไม่สร้างบิลซ้ำ</p>
        <p className="text-sm text-gray-600">ไม่เก็บไฟล์รูปในฐานข้อมูลหรือดิสก์ของเซิร์ฟเวอร์ ใช้รูปชั่วคราวเพื่ออ่านและตรวจเท่านั้น หากรีเฟรชหรือปิดหน้า ต้องเลือกรูปเดิมจากเครื่องอีกครั้ง เก็บไว้เฉพาะข้อมูลและรหัสตรวจไฟล์ซ้ำ</p>
        {busy && <p role="status" className="text-blue-700">{busy}</p>}
      </div>
      {loading ? <p>กำลังโหลดประวัติ...</p> : <div className="grid xl:grid-cols-[260px_minmax(0,1fr)] gap-5">
        <aside className="space-y-2"><h2 className="font-semibold">เอกสาร / 30 ใบล่าสุด</h2>{!sources.length && <p className="text-gray-500">ยังไม่มีเอกสาร เริ่มจากอัปโหลดรูป</p>}{sources.map((item) => <button key={item._id} disabled={!!busy} onClick={() => { setActiveId(item._id); setMessage(''); }} className={`block w-full text-left border rounded p-3 break-words ${activeId === item._id ? 'border-blue-600 bg-blue-50' : 'bg-white'}`}>
          <span className="block text-sm">{item.fileName}</span><span className={item.recordId ? 'text-green-700 text-xs' : 'text-amber-800 text-xs'}>{item.recordId ? 'บันทึกแล้ว' : item.extraction ? 'รอตรวจข้อมูล' : 'รออ่านรูป / กรอกเอง'}</span>
        </button>)}</aside>
        {source && form && <div className="space-y-4 min-w-0">
          {source.recordId && <section role="status" className="rounded border bg-green-50 p-4 text-green-900">บันทึกบิล W แล้ว <Link href={`/admin/report/daily/dailylist/${source.recordId}`} className="underline font-semibold">เปิดบิล {source.savedDocNumber || ''}</Link> · ไม่เก็บรูปต้นฉบับ</section>}
          <div className="grid lg:grid-cols-2 gap-4">
            <section className="border rounded p-3 bg-white space-y-3 min-w-0">
              <div className="flex flex-wrap gap-3 items-center"><h2 className="font-semibold">รูปต้นฉบับ (ชั่วคราว)</h2>{localImages[activeId] && <><button disabled={!!busy} onClick={() => setDrafts((all) => ({ ...all, [activeId]: { ...form, rotation: (form.rotation + 90) % 360 } }))} className="text-blue-700 underline">หมุนรูป 90°</button><a href={localImages[activeId]} target="_blank" rel="noopener noreferrer" className="text-blue-700 underline">เปิดรูปขนาดเต็ม</a></>}</div>
              <div className="h-[600px] flex items-center justify-center overflow-auto bg-gray-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {localImages[activeId] ? <img src={localImages[activeId]} alt={`รูปต้นฉบับ ${source.fileName}`} className="max-w-full max-h-full object-contain" style={{ transform: `rotate(${form.rotation}deg)` }} /> : <p className="p-6 text-gray-600">ระบบไม่เก็บรูปต้นฉบับ{!source.recordId && ' กรุณาอัปโหลดรูปเดิมอีกครั้งเพื่อเปิดตรวจและทำรายการต่อ'}</p>}
              </div>
            </section>
            <fieldset disabled={!!busy || !!source.recordId} className="border rounded p-4 bg-white space-y-4 disabled:opacity-70 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">ข้อมูลจากเอกสาร</h2><button type="button" disabled={!configured || !localImages[activeId]} onClick={extract} className="border rounded p-2 text-blue-700 disabled:opacity-40">อ่านรูป{source.extraction ? 'ใหม่ (แทนข้อมูลที่แก้)' : 'อัตโนมัติ'}</button></div>
              {source.extraction?.warnings?.length > 0 && <ul className="list-disc pl-5 text-sm text-amber-900 bg-amber-50 p-3 rounded">{source.extraction.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
              <p className="text-sm">ลูกค้า: <strong>{customerName}</strong> · รหัส 0014 · สัญชาติ TH</p>
              <div className="grid sm:grid-cols-2 gap-3 text-sm">
                <label>วันที่ในเดือน (อ่านจากรูป)<input type="number" min="1" max="31" step="1" value={form.day} disabled={!importMonth} onChange={(e) => change({ day: e.target.value, date: scbDateInMonth(e.target.value, importMonth) })} className={inputClass} /></label>
                <label>เวลาทำรายการ (ไทย)<input type="time" step="1" value={form.time} onChange={(e) => change({ time: e.target.value })} className={inputClass} /></label>
                <p className="sm:col-span-2 text-sm text-blue-900">วันที่ที่จะบันทึก (ค.ศ.): <strong>{form.date || 'ยังไม่มีวันที่ที่ถูกต้อง'}</strong>{!source.recordId && importMonth && form.day !== '' && !form.date ? ' — วันที่นี้ไม่มีในเดือนที่เลือก กรุณาตรวจวันที่จากรูป' : ''}</p>
                <label className="sm:col-span-2">REF. NO. ธนาคาร (ไม่ใช่ DOCUMENT NO.)<input maxLength={100} value={form.reference} onChange={(e) => change({ reference: e.target.value })} className={inputClass} /></label>
                <label className="sm:col-span-2">ยอด TOTAL BAHT บนเอกสาร<input type="number" step="0.01" min="0.01" value={form.sourceTotal} onChange={(e) => change({ sourceTotal: e.target.value })} className={inputClass} /></label>
                <label>พนักงาน / สาขา<select value={form.employeeId} onChange={(e) => change({ employeeId: e.target.value })} className={inputClass}><option value="">เลือกพนักงาน</option>{options.users.filter((user) => user.country !== 'Laos').map((user) => <option key={user._id} value={user._id}>{user.name} / {user.branch}</option>)}</select></label>
                <label>กะของวันที่เลือก<select value={form.shiftId} onChange={(e) => change({ shiftId: e.target.value })} className={inputClass}><option value="">เลือกกะ</option>{options.shifts.map((shift) => <option key={shift._id} value={shift._id}>กะ {shift.shiftNo} ({shift.closedAt ? 'ปิดแล้ว' : 'เปิดอยู่'})</option>)}</select></label>
                {optionError && <p role="alert" className="sm:col-span-2 text-red-700">{optionError}</p>}
                {form.employeeId && !options.shifts.length && <p className="sm:col-span-2 text-amber-800">ไม่พบกะ กรุณาตรวจวันที่และพนักงาน ต้องใช้กะเดิมที่ครอบคลุมเวลาบนเอกสาร</p>}
                <label>ธนาคารจ่ายบาท<select value={form.payMethod} onChange={(e) => change({ payMethod: e.target.value })} className={inputClass}><option value="">เลือกวิธีจ่าย</option><option value="transfer">โอนเงิน</option><option value="cash">เงินสด</option></select></label>
                <label>ธนาคารรับเงินต่างประเทศ<select value={form.receiveMethod} onChange={(e) => change({ receiveMethod: e.target.value })} className={inputClass}><option value="cash">เงินสด (ธนบัตร)</option><option value="transfer">โอนเงิน</option></select></label>
                <label className="sm:col-span-2">ยอดเงินของกะ<select value={form.cashMode} onChange={(e) => change({ cashMode: e.target.value })} className={inputClass}><option value="">เลือกวิธีจัดการยอด</option><option value="already-accounted">ยอดรวมในกะแล้ว — เพิ่มเฉพาะบิล</option><option value="adjust-shift">ยอดยังไม่รวม — ปรับยอดเงินคงเหลือของกะ</option></select></label>
                <label className="sm:col-span-2">เหตุผล / หมายเหตุ<input maxLength={1000} value={form.reason} onChange={(e) => change({ reason: e.target.value })} className={inputClass} /></label>
              </div>
            </fieldset>
          </div>
          <fieldset disabled={!!busy || !!source.recordId} className="rounded border bg-white p-4 space-y-4 disabled:opacity-70">
            <h2 className="font-semibold">รายการในบิล W ใบนี้ ({form.items.length} รายการ)</h2>
            <p className="text-sm text-gray-600">เมื่ออ่านรูปหรือเปิดเอกสาร ระบบแก้เรทจากยอดบาท ÷ จำนวนเงินให้อัตโนมัติเมื่อยอดบาททุกแถวรวมตรงกับ TOTAL BAHT กรุณาตรวจเรทที่แก้กับรูปก่อนยืนยัน</p>
            {form.rateCorrections?.length > 0 && <div role="status" className="rounded border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
              <p className="font-semibold">แก้เรทอัตโนมัติแล้ว {form.rateCorrections.length} แถว</p>
              <ul className="mt-1 list-disc pl-5">{form.rateCorrections.map((entry) => <li key={entry.index}>แถว {entry.index + 1}: {entry.from === '' || entry.from == null ? 'ไม่ได้ระบุเรท' : entry.from} → {entry.to} (ยอดบาทบนเอกสาร ÷ จำนวนเงินต่างประเทศ)</li>)}</ul>
              <p className="mt-1">กรุณาเทียบกับรูปและติ๊กยืนยันตรวจข้อมูลก่อนบันทึก</p>
            </div>}
            <div className="overflow-x-auto"><table className="w-full text-sm min-w-[850px]"><thead><tr>{['แถว', 'สกุลเงิน', 'ชนิดธนบัตร', 'จำนวนเงินต่างประเทศ', 'เรท THB ต่อ 1', 'ยอดบาทบนเอกสาร', 'ยอดคำนวณ', ''].map((text, index) => <th key={index} className="p-2 text-left">{text}</th>)}</tr></thead><tbody>{form.items.map((item, index) => <tr key={index} className={lines[index].matches ? '' : 'bg-amber-50'}>
              <td className="p-2">{index + 1}</td>
              <td className="p-1"><select aria-label={`สกุลเงินรายการ ${index + 1}`} value={item.currency} onChange={(e) => itemChange(index, 'currency', e.target.value)} className={inputClass}><option value="">เลือก</option>{[...new Set([...options.currencies.filter((c) => c !== 'THB'), ...(item.currency ? [item.currency] : [])])].map((currency) => <option key={currency}>{currency}</option>)}</select></td>
              <td className="p-1"><input aria-label={`ชนิดธนบัตรรายการ ${index + 1}`} maxLength={30} value={item.unit} onChange={(e) => itemChange(index, 'unit', e.target.value)} className={inputClass} /></td>
              {['amount', 'rate', 'documentTotal'].map((key) => <td key={key} className="p-1"><input aria-label={`${key} รายการ ${index + 1}`} type="number" min="0" step={key === 'rate' ? 'any' : '0.01'} value={item[key]} onChange={(e) => itemChange(index, key, e.target.value)} className={inputClass} /></td>)}
              <td className="p-2 whitespace-nowrap">{money(calculated[index] / 100)}</td><td><button type="button" disabled={form.items.length === 1} onClick={() => change({ items: form.items.filter((_, i) => i !== index) })} className="text-red-700 p-2 disabled:opacity-40">ลบ</button></td>
            </tr>)}</tbody></table></div>
            <button type="button" disabled={form.items.length >= 100} onClick={() => change({ items: [...form.items, blankItem()] })} className="border rounded p-2">เพิ่มรายการ</button>
            <div className={`rounded p-3 ${totalMatches && linesMatch ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}><strong>รวมคำนวณ {money(totalCents / 100)} THB</strong> · ยอดเอกสาร {form.sourceTotal !== '' ? money(Number(form.sourceTotal)) : 'ยังไม่ได้กรอก'} THB<p className="text-sm mt-1">{totalMatches && linesMatch ? 'ยอดทุกรายการและยอดรวมตรงกัน' : 'กรุณาตรวจยอดบาทของแต่ละรายการ และยอดรวมให้ตรงกับรูปก่อนบันทึก'}</p></div>
            {amountIssues.length > 0 && <div role="alert" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 space-y-2">
              <p className="font-semibold">พบยอดไม่ตรงหรือข้อมูลเอกสารไม่ครบในแถว {amountIssues.map((line) => line.index + 1).join(', ')}</p>
              <p>ตรวจจำนวนเงิน เรท และยอดบาทของแต่ละแถวกับรูป โดยแต่ละแถวอาจใช้เรทต่างกัน</p>
              {canAutoCorrect && <button type="button" onClick={correctRates} className="rounded bg-blue-700 text-white px-3 py-2">แก้เรทอัตโนมัติทุกแถวตามยอดเอกสาร</button>}
              <ul className="space-y-3">{amountIssues.map((line) => <li key={line.index}>
                <p><strong>แถว {line.index + 1}</strong> — {line.differenceCents !== null
                  ? `คำนวณได้ ${money(line.calculatedCents / 100)} บาท แต่บนเอกสาร ${money(line.documentCents / 100)} บาท (ต่าง ${money(Math.abs(line.differenceCents) / 100)} บาท)`
                  : 'กรอกจำนวนเงิน เรท และยอดบาทบนเอกสารให้ครบและถูกต้อง'}</p>
                {line.suggestedRate !== null && <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span>ยอดบาท ÷ จำนวนเงิน = เรท {line.suggestedRate} กรุณาเทียบกับเรทในรูปก่อนใช้</span>
                  <button type="button" onClick={() => itemChange(line.index, 'rate', String(line.suggestedRate))} className="border border-amber-700 bg-white rounded px-3 py-1">ตรวจรูปแล้ว ใช้เรท {line.suggestedRate} ในแถว {line.index + 1}</button>
                </div>}
              </li>)}</ul>
              <p>ตรวจและแก้ไขให้ตรงกับรูป หรือใช้ปุ่มยืนยันด้านล่างหากตรวจแล้วต้องการบันทึกตามจำนวนเงินและเรทที่กรอก</p>
            </div>}
            {hasTotalsMismatch && <div className="rounded border border-orange-300 bg-orange-50 p-3 text-sm text-orange-950 space-y-2">
              <p className="font-semibold">ยืนยันบันทึกตามข้อมูลที่ตรวจแล้ว แม้ยอดไม่ตรงกับเอกสาร</p>
              <p>ยอดที่จะบันทึก = จำนวนเงิน × เรท รวม <strong>{money(totalCents / 100)} THB</strong> · ยอดเอกสาร {form.sourceTotal !== '' ? money(Number(form.sourceTotal)) : 'ยังไม่ได้กรอก'} THB{form.sourceTotal !== '' && Number.isFinite(totalCents) && Number.isFinite(Number(form.sourceTotal)) ? ` · ส่วนต่าง ${money(Math.abs(totalCents / 100 - Number(form.sourceTotal)))} THB` : ''}</p>
              <p>ระบบจะเก็บยอดบนเอกสารและประวัติผู้ยืนยันไว้ การแก้ข้อมูลภายหลังต้องยืนยันใหม่</p>
              {form.totalsOverride ? <p role="status" className="font-semibold">คุณยืนยันบันทึกด้วยยอดที่กรอกแล้ว กรุณาตรวจตัวอย่างเลข W และกดยืนยันสร้างบิล</p>
                : <button type="button" disabled={!validImportDate || !localImages[activeId] || !Number.isSafeInteger(totalCents) || totalCents <= 0} onClick={() => {
                  setDrafts((all) => ({ ...all, [activeId]: { ...all[activeId], totalsOverride: true, reviewed: true, preview: null } }));
                  submit('preview', true);
                }} className="rounded bg-orange-700 text-white px-4 py-2 disabled:opacity-40">ผมยืนยันที่จะบันทึกและตรวจข้อมูลดีแล้ว</button>}
            </div>}
            <label className="flex gap-2 items-start"><input type="checkbox" disabled={!localImages[activeId]} checked={form.reviewed} onChange={(e) => setDrafts((all) => ({ ...all, [activeId]: { ...form, reviewed: e.target.checked, totalsOverride: e.target.checked && form.totalsOverride, preview: null } }))} className="mt-1" /><span>ตรวจแล้วว่าเป็นเอกสาร SCB รับซื้อเงินต่างประเทศ ตรวจวันที่ เวลา REF. NO. ทุกรายการ และเลือกกะ / วิธีรับจ่ายถูกต้องแล้ว</span></label>
            <button type="button" disabled={!validImportDate || !localImages[activeId] || !form.reviewed || (hasTotalsMismatch && !form.totalsOverride)} onClick={() => submit('preview')} className="rounded bg-blue-700 text-white px-4 py-2 disabled:opacity-40">ตรวจสอบเลข W และยอดก่อนบันทึก</button>
          </fieldset>
          {form.preview && !source.recordId && <section className="rounded border bg-white p-4 space-y-3">
            <h2 className="font-semibold">ตัวอย่างการสร้างบิล W — {employee?.branch}</h2>
            <p>วันที่ {form.date} เวลา {form.time} (เวลาประเทศไทย) · ใช้เดือนและปีที่คุณเลือก</p>
            <p>สร้าง 1 บิล · {form.items.length} รายการ · {money(form.preview.total)} THB · เลื่อนเลขเดิม {form.preview.plan.filter((item) => !item.isNew && item.oldNumber !== item.docNumber).length} บิล</p>
            {form.totalsOverride && <p className="rounded border border-orange-300 bg-orange-50 p-3 text-orange-950">ผู้ใช้ยืนยันให้บันทึกตามจำนวนเงิน × เรทที่กรอก แม้ยอดไม่ตรงเอกสาร · ยอดบันทึก {money(form.preview.total)} THB · ยอดเอกสาร {money(Number(form.sourceTotal))} THB</p>}
            <p className="text-sm text-amber-900">บิลย้อนหลังอาจเลื่อนเลข W เดิมของสาขา กรุณาตรวจตารางก่อนยืนยัน ใบเสร็จที่เคยพิมพ์แล้วจะยังเป็นเลขเดิม</p>
            <div className="overflow-auto max-h-80"><table className="w-full text-sm"><thead><tr><th className="text-left p-2">รายการ</th><th className="text-left p-2">เลขเดิม</th><th className="text-left p-2">เลขใหม่</th></tr></thead><tbody>{form.preview.plan.map((item) => <tr key={item.docNumber} className={item.isNew ? 'bg-green-50' : ''}><td className="p-2">{item.isNew ? 'บิลจากรูปนี้' : item.oldNumber === item.docNumber ? 'คงเดิม' : 'เลื่อนเลข'}</td><td className="p-2">{item.oldNumber || '—'}</td><td className="p-2">{item.docNumber}</td></tr>)}</tbody></table></div>
            <button type="button" disabled={!!busy} onClick={() => submit('save')} className="rounded bg-green-700 text-white px-4 py-2 disabled:opacity-40">ยืนยันสร้างบิล W (ไม่เก็บรูป)</button>
          </section>}
        </div>}
      </div>}
    </div>
  </AdminLayout>;
}
