"use client";

import React, { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import { billDateTimeParts, billDateTimeISO } from "../../../../../../../lib/record-datetime.mjs";

export default function Page({ params }) {
  const { data: session, status } = useSession();
  const { docNumber } = params;
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteOptions, setShowDeleteOptions] = useState(false);
  const [isDeletingCustomerSignature, setIsDeletingCustomerSignature] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editableRecord, setEditableRecord] = useState(null);
  const [customerSearch, setCustomerSearch] = useState({ field: "", query: "" });
  const [customerSuggestions, setCustomerSuggestions] = useState([]);
  const [isSearchingCustomer, setIsSearchingCustomer] = useState(false);
  const [docLogData, setDocLogData] = useState([]);
  const [showEmployeeSignature, setShowEmployeeSignature] = useState(true);
  const [showCustomerSignature, setShowCustomerSignature] = useState(true);
  const router = useRouter();
  const cashUpdated = useRef(false);

  useEffect(() => {
    if (status === "loading") return;

    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

    if (!session) {
      router.replace(`${base}/login`);
    } else if (session?.user?.role !== "admin") {
      router.replace(`${base}/welcome`);
    } else if (session?.user?.lastLoginDate) {
      const last = new Date(session.user.lastLoginDate);
      const now = new Date();

      const isNewDay =
        last.getFullYear() !== now.getFullYear() ||
        last.getMonth() !== now.getMonth() ||
        last.getDate() !== now.getDate();

      if (isNewDay) {
        alert("เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่");
        signOut();
      }
    }
  }, [router, session, status]);

  // --- Fetch adjustment log by docNumber ---
  useEffect(() => {
    if (!record?.docNumber) return;
    setShowEmployeeSignature(true);
    setShowCustomerSignature(true);

    const fetchDocLogs = async () => {
      try {
        const res = await fetch(`/api/AdjustmentLog?docNumber=${record.docNumber}`);
        const data = await res.json();
        setDocLogData(data.logs || []);
      } catch (err) {
        console.error("❌ Error loading docNumber logs:", err);
      }
    };

    fetchDocLogs();
  }, [record?.docNumber]);

  useEffect(() => {
    if (status !== "authenticated" || session?.user?.role !== "admin") return;
    if (!docNumber) return;

    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

    async function fetchRecord() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`${base}/api/record/${docNumber}`);
        if (!res.ok) {
          throw new Error("Failed to fetch record");
        }
        const data = await res.json();
        setRecord(data.record);
        // reset editing state if record changes
        setIsEditing(false);
        setEditableRecord(null);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    }

    fetchRecord();
  }, [docNumber, session?.user?.role, status]);

  useEffect(() => {
    const query = customerSearch.query.trim();
    if (!isEditing || query.length < 2) {
      setCustomerSuggestions([]);
      setIsSearchingCustomer(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingCustomer(true);
      try {
        const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
        const res = await fetch(`${base}/api/customers?q=${encodeURIComponent(query)}&limit=8`, {
          signal: controller.signal,
        });
        const data = await res.json();
        setCustomerSuggestions(res.ok ? data.items || [] : []);
      } catch (err) {
        if (err.name !== "AbortError") setCustomerSuggestions([]);
      } finally {
        if (!controller.signal.aborted) setIsSearchingCustomer(false);
      }
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [customerSearch, isEditing]);

  async function updateCashOnDeleteOnly(logs) {
    if (record?.batchId) return; // Batch reversals are handled atomically by the delete API.
    if (cashUpdated.current) {
      console.log("⛔ updateCashOnDeleteOnly() ถูกบล็อก ไม่ให้ทำซ้ำ");
      return;
    }

    // ต้องมีข้อมูลกะ/เอกสารเพื่อปรับยอด
    if (!record || !record.shiftNo || !record.docNumber) {
      console.warn("⚠️ ข้อมูลไม่ครบ ไม่สามารถอัปเดตเงินสดได้", record);
      return;
    }

    cashUpdated.current = true;

    const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

    // ✅ แนวทางใหม่: ใช้ Log การปรับยอด แล้วทำ “ตรงกันข้าม” ตอนลบ
    // เช่น increase -> decrease, decrease -> increase
    const invertAction = (action) => {
      if (action === "increase") return "decrease";
      if (action === "decrease") return "increase";
      return action;
    };

    try {
      if (Array.isArray(logs) && logs.length > 0) {
        console.log("🧾 ใช้ logs เพื่อย้อนกลับการปรับยอด:", logs);

        for (const log of logs) {
          // กันเคส log ไม่สมบูรณ์
          if (!log?.currency || log?.amount == null || !log?.action) continue;

          await fetch(`${base}/api/open-shift/update-cash`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              shiftNo: record.shiftNo,
              docNumber: record.docNumber,
              recordId: record._id,
              // ใช้ชื่อพนักงานในรายการ (หรือ user) เพื่อความสอดคล้องกับของเดิม
              employee: record.employee || (record?.user?.name ?? ""),
              date: record.date,
              currency: log.currency,
              amount: log.amount,
              action: invertAction(log.action),
            }),
          });
        }

        return; // จบที่นี่ ไม่ต้องคำนวณจาก record แบบเดิม
      }

      // 🔁 Fallback: ถ้าไม่มี log ให้ใช้สูตรเดิม (กันระบบพังในรายการเก่า)
      console.warn("⚠️ ไม่พบ logs สำหรับรายการนี้ — ใช้การคำนวณแบบเดิมแทน");

      let updates = [];

      if (!record.payType || record.total == null) {
        console.warn("⚠️ ข้อมูลไม่ครบ ไม่สามารถคำนวณ updates แบบเดิมได้", record);
        return;
      }

      if (record.payType === "Buying") {
        if (record.payMethod === "cash") {
          updates.push({
            currency: "THB",
            amount: record.total,
            action: "increase",
          });
        }
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.amount,
              action: "decrease",
            });
          });
        }
      } else if (record.payType === "Selling") {
        if (record.receiveMethod === "cash") {
          updates.push({
            currency: "THB",
            amount: record.total,
            action: "decrease",
          });
        }
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.amount,
              action: "increase",
            });
          });
        }
      } else if (record.payType === "NP(B)") {
        if (record.payMethod === "cash") {
          updates.push({
            currency: "THB",
            amount: record.total,
            action: "increase",
          });
        }
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.amount,
              action: "decrease",
            });
          });
        }
      } else if (record.payType === "NP(S)") {
        if (record.receiveMethod === "cash") {
          updates.push({
            currency: "THB",
            amount: record.total,
            action: "decrease",
          });
        }
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.amount,
              action: "increase",
            });
          });
        }
      } else if (record.payType === "Wechat") {
        updates.push({
          currency: "THB",
          amount: record.total,
          action: "increase",
        });
      } else if (record.payType === "Lottery") {
        updates.push({
          currency: "THB",
          amount: record.total,
          action: "increase",
        });
      } else if (record.payType === "deposit") {
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.total,
              action: "decrease",
            });
          });
        }
      } else if (record.payType === "withdraw") {
        if (record.items && record.items.length > 0) {
          record.items.forEach((item) => {
            updates.push({
              currency: item.currency,
              amount: item.total,
              action: "increase",
            });
          });
        }
      }

      console.log("📤 updates ที่จะส่งไป update-cash (fallback):", updates);

      if (updates.length > 0) {
        for (const update of updates) {
          await fetch(`${base}/api/open-shift/update-cash`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              shiftNo: record.shiftNo,
              docNumber: record.docNumber,
              recordId: record._id,
              employee: record.employee || (record?.user?.name ?? ""),
              date: record.date,
              ...update,
            }),
          });
        }
      } else {
        console.warn("⚠️ ไม่พบข้อมูล update-cash ที่ต้องส่ง (fallback)");
      }
    } catch (error) {
      console.error("❌ Failed to update cash:", error);
    }
  }

  if (status === "loading" || loading) return <div className="text-left p-4">Loading...</div>;
  if (error) return <div className="text-left p-4 text-red-600">Error: {error}</div>;
  if (!record) return <div className="text-left p-4">No record found.</div>;

  const options = {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Bangkok",
  };
  const formattedDate = new Date(record.createdAt).toLocaleString("th-TH", options).replace(",", " เวลา");
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const customerNationality = record.customer?.nationality || record.nationality || "-";
  const customerIdNumber = record.customer?.idNumber || record.customerId || "-";
  const customerIdType =
    record.customer?.idType === "thai_id"
      ? "เลขบัตรประชาชน"
      : record.customer?.idType === "passport"
      ? "พาสปอร์ต"
      : "เลขบัตร/พาสปอร์ต";
  const employeeSignatureParams = new URLSearchParams({
    employeeCode: record.employeeCode || "",
    name: record.employee || "",
  });

  // PayType options for editing
  const payTypeOptions = [
    "Buying",
    "Selling",
    "NP(B)",
    "NP(S)",
    "Wechat",
    "Lottery",
    "deposit",
    "withdraw",
    "Wholesale"
  ];

  const handleDelete = async (noLogCashMode = null) => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      if (record.batchId) {
        const cashMessage = record.batchCashMode === 'adjust-shift'
          ? 'ระบบจะย้อนยอดเงินที่บิลนี้เคยปรับไว้ในกะเดิม พร้อมเก็บประวัติการลบ'
          : 'บิลนี้เพิ่มโดยไม่ปรับยอดกะ การลบจะไม่เปลี่ยนยอดเงินของกะ';
        if (!confirm(`ต้องการลบบิล ${record.docNumber} หรือไม่?\n${cashMessage}`)) return;
        const response = await fetch(`${base}/api/record/delete`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ docNumber: record.docNumber, recordId: record._id }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || 'ลบรายการไม่สำเร็จ');
        router.push('/admin/report/daily');
        return;
      }
      const logsResponse = await fetch(`${base}/api/AdjustmentLog?docNumber=${encodeURIComponent(record.docNumber)}`, { cache: "no-store" });
      if (!logsResponse.ok) throw new Error("ตรวจสอบ Log ไม่สำเร็จ กรุณาลองใหม่");
      const logsData = await logsResponse.json();
      if (!Array.isArray(logsData.logs)) throw new Error("ข้อมูล Log ไม่ถูกต้อง กรุณาลองใหม่");
      const logs = logsData.logs;
      setDocLogData(logs);
      if (logs.length === 0 && noLogCashMode === null) {
        setShowDeleteOptions(true);
        return;
      }
      setShowDeleteOptions(false);
      const dateParam = record.date || new Date(record.createdAt).toISOString().slice(0, 10);
      console.log("🔍 ตรวจสอบกะด้วยค่า:", {
        shiftNo: record.shiftNo,
        employee: record.employee,
        date: dateParam,
      });
      const resCheck = await fetch(`${base}/api/open-shift/check?shiftNo=${record.shiftNo}&employee=${encodeURIComponent(record.employee)}&date=${encodeURIComponent(dateParam)}`);
      if (!resCheck.ok) {
        alert("เกิดข้อผิดพลาดในการตรวจสอบกะ");
        return;
      }
      const dataCheck = await resCheck.json();
      console.log("🕵️‍♂️ ข้อมูลที่ได้จาก /api/open-shift/check:", dataCheck);

      const shouldAdjustCash = dataCheck.open && (logs.length > 0 || noLogCashMode === "record");
      let message = "";
      if (shouldAdjustCash) {
        message = "กะยังไม่ถูกปิด จะมีการปรับยอดเงิน\n";
      } else if (dataCheck.open) {
        message = "ลบรายการโดยไม่ปรับยอดเงิน\n";
      } else {
        message = "กะถูกปิดแล้ว กำลังลบข้อมูลย้อนหลัง\n";
      }
      message += "คุณต้องการลบรายการนี้หรือไม่?\n\n";

      if (shouldAdjustCash) {
        // Determine the effect on balances
        // ✅ แนวทางใหม่: แสดงสิ่งที่จะ “ย้อนกลับ” จาก Log การปรับยอด (ถ้ามี)
        const invertAction = (action) => {
          if (action === "increase") return "decrease";
          if (action === "decrease") return "increase";
          return action;
        };

        if (Array.isArray(logs) && logs.length > 0) {
          message += `- จะย้อนกลับการปรับยอดตาม Log (${logs.length} รายการ):\n`;
          logs.forEach((log) => {
            if (!log?.currency || log?.amount == null || !log?.action) return;
            const opposite = invertAction(log.action);
            message += `  * ${log.currency}: ${Number(log.amount).toLocaleString("th-TH", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} (${opposite})\n`;
          });
        } else {
          message += "- ปรับยอดเงินอิงตามยอดในรายการ\n";
          // 🔁 Fallback เดิม: ถ้าไม่มี log ให้แสดงตามการคำนวณจาก record
          if (record.payType === "Buying" || record.payType === "Selling") {
            const isPayCash = record.payMethod === "cash";
            const isReceiveCash = record.receiveMethod === "cash";

            if (record.payType === "Buying") {
              if (isPayCash) {
                message += `- เงินสด (THB) จะเพิ่มขึ้น ${record.total.toLocaleString("th-TH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}\n`;
              }
              if (record.items && record.items.length > 0) {
                message += `- สกุลเงินในรายการจะลดลง:\n`;
                record.items.forEach((item) => {
                  message += `  * ${item.currency}: ${item.amount.toLocaleString("th-TH", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}\n`;
                });
              }
            } else if (record.payType === "Selling") {
              if (isReceiveCash) {
                message += `- เงินสด (THB) จะลดลง ${record.total.toLocaleString("th-TH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}\n`;
              }
              if (record.items && record.items.length > 0) {
                message += `- สกุลเงินในรายการจะเพิ่มขึ้น:\n`;
                record.items.forEach((item) => {
                  message += `  * ${item.currency}: ${item.amount.toLocaleString("th-TH", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}\n`;
                });
              }
            }
          } else if (record.payType === "NP(B)") {
            if (record.payMethod === "cash") {
              message += `- เงินสด (THB) จะเพิ่มขึ้น ${record.total.toLocaleString("th-TH", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}\n`;
            }
            if (record.items && record.items.length > 0) {
              message += `- สกุลเงินในรายการจะลดลง:\n`;
              record.items.forEach((item) => {
                message += `  * ${item.currency}: ${item.amount.toLocaleString("th-TH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}\n`;
              });
            }
          } else if (record.payType === "NP(S)") {
            if (record.receiveMethod === "cash") {
              message += `- เงินสด (THB) จะลดลง ${record.total.toLocaleString("th-TH", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}\n`;
            }
            if (record.items && record.items.length > 0) {
              message += `- สกุลเงินในรายการจะเพิ่มขึ้น:\n`;
              record.items.forEach((item) => {
                message += `  * ${item.currency}: ${item.amount.toLocaleString("th-TH", {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}\n`;
              });
            }
          } else if (record.payType === "Wechat") {
            message += `- เงินสด (THB) จะเพิ่มขึ้น ${record.total.toLocaleString("th-TH", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}\n`;
          } else if (record.payType === "Lottery") {
            message += `- เงินสด (THB) จะเพิ่มขึ้น ${record.total.toLocaleString("th-TH", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}\n`;
          } else if (record.payType === "deposit") {
            if (record.items && record.items.length > 0) {
              message += `- สกุลเงินในรายการจะลดลง:\n`;
              record.items.forEach((item) => {
                message += `  * ${item.currency}: ${
                  item.total != null
                    ? item.total.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    : "-"
                }\n`;
              });
            }
          } else if (record.payType === "withdraw") {
            if (record.items && record.items.length > 0) {
              message += `- สกุลเงินในรายการจะเพิ่มขึ้น:\n`;
              record.items.forEach((item) => {
                message += `  * ${item.currency}: ${
                  item.total != null
                    ? item.total.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    : "-"
                }\n`;
              });
            }
          }
        }
      }

      if (confirm(message)) {
        if (shouldAdjustCash) {
          await updateCashOnDeleteOnly(logs);
        } else {
          console.log("📦 ข้าม updateCashOnDeleteOnly เพราะเลือกไม่ปรับยอดเงินหรือกะถูกปิดแล้ว");
        }

        const resDelete = await fetch(`${base}/api/record/delete`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ docNumber: record.docNumber, recordId: record._id }),
        });
        if (!resDelete.ok) {
          alert("ลบรายการไม่สำเร็จ");
          return;
        }
        router.push("/admin/report/daily");
      }
    } catch (error) {
      alert("เกิดข้อผิดพลาด: " + error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeleteCustomerSignature = async () => {
    if (isDeletingCustomerSignature || !record?.docNumber) return;
    if (!confirm(`ต้องการลบลายเซ็นลูกค้าของรายการ ${record.docNumber} หรือไม่?`)) return;

    setIsDeletingCustomerSignature(true);
    try {
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      const res = await fetch(`${base}/api/record/${record._id}/signature/image`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data?.message || "ลบลายเซ็นลูกค้าไม่สำเร็จ");
      }

      setShowCustomerSignature(false);
      setRecord((prev) =>
        prev
          ? {
              ...prev,
              customerSignature: undefined,
              signatureConfirmed: false,
            }
          : prev
      );
      alert("ลบลายเซ็นลูกค้าเรียบร้อยแล้ว");
    } catch (err) {
      alert("เกิดข้อผิดพลาด: " + err.message);
    } finally {
      setIsDeletingCustomerSignature(false);
    }
  };

  // Handler for entering edit mode
  function handleEditClick() {
    // Deep clone and add timeOnly field, include _id
    setEditableRecord({
      ...record,
      _id: record._id,
      dateOnly: billDateTimeParts(record.createdAt).date,
      timeOnly: billDateTimeParts(record.createdAt).time,
      customer: {
        ...(record.customer || {}),
        nationality: record.customer?.nationality || record.nationality || "",
        idNumber: record.customer?.idNumber || record.customerId || "",
      },
      selectedCustomerId: record.customer?._id || "",
      // Deep clone items for safety, support add if no items
      items:
        record.items && record.items.length > 0
          ? record.items.map((item) => ({ ...item }))
          : [
              {
                currency: "",
                unit: "",
                rate: "",
                amount: "",
                total: "",
              },
            ],
    });
    setIsEditing(true);
    setCustomerSearch({ field: "", query: "" });
    setCustomerSuggestions([]);
  }

  // Handler for cancel edit
  function handleCancelEdit() {
    setIsEditing(false);
    setEditableRecord(null);
    setCustomerSearch({ field: "", query: "" });
    setCustomerSuggestions([]);
  }

  function selectCustomer(customer) {
    setEditableRecord((prev) => ({
      ...prev,
      customerName: customer.fullName || "",
      selectedCustomerId: customer.id,
      customer: {
        ...prev.customer,
        idType: customer.idType,
        idNumber: customer.idNumber || "",
        nationality: customer.nationality || "",
      },
    }));
    setCustomerSearch({ field: "", query: "" });
    setCustomerSuggestions([]);
  }

  // Handler for save edit
  async function handleSaveEdit() {
    try {
      const originalDateTime = billDateTimeParts(record.createdAt);
      const createdAt = editableRecord.dateOnly === originalDateTime.date && editableRecord.timeOnly === originalDateTime.time
        ? record.createdAt
        : billDateTimeISO(editableRecord.dateOnly, editableRecord.timeOnly);
      if (!createdAt) {
        alert("กรุณาระบุวันที่และเวลาให้ถูกต้อง");
        return;
      }
      const customerNationality = String(editableRecord.customer?.nationality || "")
        .trim()
        .toUpperCase();
      const customerIdNumber = String(editableRecord.customer?.idNumber || "")
        .replace(/[\s-]+/g, "")
        .toUpperCase();

      if (!/^[A-Z]{2}$/.test(customerNationality)) {
        alert("สัญชาติต้องเป็นรหัสประเทศ 2 ตัวอักษร เช่น TH, LA, US");
        return;
      }
      if (customerIdNumber.length < 4) {
        alert("กรุณากรอกเลขบัตร/พาสปอร์ตอย่างน้อย 4 ตัวอักษร");
        return;
      }

      // Recalculate totals, ensure amount, rate, total are numeric and total is rounded to 2 decimal places
      let newTotal = 0;
      const updatedItems = editableRecord.items.map((item) => {
        const amount = parseFloat(item.amount) || 0;
        const rate = parseFloat(item.rate) || 0;
        const total = parseFloat((amount * rate).toFixed(2));
        newTotal += total;
        return { ...item, amount, rate, total };
      });
      const updatedRecord = {
        ...editableRecord,
        createdAt,
        date: editableRecord.dateOnly,
        items: updatedItems,
        total: newTotal,
      };
      const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
      // Compose payload
      const payload = {
        _id: updatedRecord._id,
        docNumber: updatedRecord.docNumber,
        expectedDocNumber: record.docNumber,
        payType: updatedRecord.payType,
        payMethod: updatedRecord.payMethod,
        receiveMethod: updatedRecord.receiveMethod,
        createdAt: updatedRecord.createdAt,
        date: updatedRecord.date,
        customerName: updatedRecord.customerName,
        customerId: customerIdNumber,
        originalCustomerId: record.customerId || record.customer?.idNumber,
        nationality: customerNationality,
        selectedCustomerId: updatedRecord.selectedCustomerId || undefined,
        items: updatedRecord.items,
        total: updatedRecord.total,
      };
      console.log("📤 payload ที่จะส่ง:", payload);
      let res = await fetch(`${base}/api/record/update`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        const customerLinkMissing =
          res.status === 404 && errorData.message === "ไม่พบข้อมูลลูกค้าที่เชื่อมกับรายการ";

        if (!customerLinkMissing) {
          alert(errorData.message || "บันทึกการแก้ไขไม่สำเร็จ");
          return;
        }

        const shouldCreate = confirm(
          "ไม่พบข้อมูลลูกค้าที่เชื่อมกับรายการ\nต้องการเพิ่มข้อมูลลูกค้าใหม่หรือไม่?"
        );
        if (!shouldCreate) return;

        const fullName = String(updatedRecord.customerName || "").trim();
        if (!fullName) {
          alert("กรุณากรอกชื่อลูกค้าก่อนเพิ่มข้อมูลใหม่");
          return;
        }

        const inferredIdType =
          updatedRecord.customer?.idType ||
          (/^\d{13}$/.test(customerIdNumber) ? "thai_id" : "passport");
        const createRes = await fetch(`${base}/api/customers`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fullName,
            nationality: customerNationality,
            idType: inferredIdType,
            idNumber: customerIdNumber,
            branch: record.branch || "",
            createdBy: session?.user?.name || "",
          }),
        });
        const createdCustomer = await createRes.json().catch(() => ({}));
        if (!createRes.ok) {
          alert(createdCustomer.message || "เพิ่มข้อมูลลูกค้าไม่สำเร็จ");
          return;
        }

        res = await fetch(`${base}/api/record/update`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, selectedCustomerId: createdCustomer.id }),
        });
        if (!res.ok) {
          const retryError = await res.json().catch(() => ({}));
          alert(retryError.message || "สร้างลูกค้าแล้ว แต่บันทึกรายการไม่สำเร็จ");
          return;
        }
      }
      // Refresh record
      const data = await res.json();
      setRecord(data.record || updatedRecord);
      setIsEditing(false);
      setEditableRecord(null);
      alert("บันทึกการแก้ไขสำเร็จ");
    } catch (err) {
      alert("เกิดข้อผิดพลาด: " + err.message);
    }
  }

  // --- Recalculate total from all item totals and update the record ---
  function recalculateRecordTotal(items) {
    const newTotal = items.reduce((sum, item) => {
      const t = parseFloat(item.total);
      return sum + (isNaN(t) ? 0 : t);
    }, 0);
    setEditableRecord((prev) => ({ ...prev, items, total: newTotal }));
  }

  return (
    <div className="p-6 border rounded-md max-w-4xl mx-auto">
      {showDeleteOptions && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="delete-options-title" className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl">
            <h2 id="delete-options-title" className="text-lg font-semibold">เลือกวิธีลบรายการ</h2>
            <p className="mt-2 text-sm text-gray-600">ไม่พบ Log ของรายการ {record.docNumber} กรุณาเลือกวิธีลบก่อนยืนยัน</p>
            <p className="mt-2 text-sm text-gray-600">หากกะปิดแล้ว ระบบจะลบโดยไม่ปรับยอดเงิน</p>
            <div className="mt-4 flex flex-col gap-3">
              <button type="button" disabled={isDeleting} onClick={() => handleDelete("none")} className="rounded border border-red-600 px-4 py-2 text-red-600 disabled:opacity-50">
                ลบรายการโดยไม่ปรับยอดเงิน
              </button>
              <button type="button" disabled={isDeleting} onClick={() => handleDelete("record")} className="rounded bg-red-600 px-4 py-2 text-white disabled:opacity-50">
                ลบและปรับยอดเงินตามรายการ
              </button>
              <button type="button" autoFocus disabled={isDeleting} onClick={() => setShowDeleteOptions(false)} className="rounded border px-4 py-2 disabled:opacity-50">
                ยกเลิก
              </button>
            </div>
          </div>
        </div>
      )}
      <button
        onClick={() => router.push("/admin/report/daily")}
        className="mb-4 text-blue-600 hover:underline"
      >
        ← กลับ
      </button>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-semibold">รายละเอียดรายการ</h1>
        <div className="space-x-2">
          <button
            onClick={() => {
              const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
              const docNumber = record.docNumber;
              const total = record.total;
              window.open(
                `${base}/printreceipt?docNumber=${record._id}&total=${total}`,
                "_blank",
                "width=500,height=400"
              );
            }}
            className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
          >
            พิมพ์บิล
          </button>
          <button
            type="button"
            onClick={() => {
              console.log("👆 กดปุ่มลบ");
              handleDelete();
            }}
            disabled={isDeleting}
            className={`bg-red-600 text-white px-4 py-2 rounded ${
              isDeleting ? "opacity-50 cursor-not-allowed" : "hover:bg-red-700"
            }`}
          >
            ลบรายการ
          </button>
        </div>
      </div>

      {(record.recordedAt || record.docNumberHistory?.length > 0) && (
        <section className="mb-4 rounded border bg-blue-50 p-4 text-sm space-y-2">
          <h2 className="font-semibold">ประวัติการบันทึกและเลขที่รายการ</h2>
          {record.recordedAt && <p>บันทึกเข้าระบบ: {new Date(record.recordedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })} โดย {record.recordedBy || '—'}</p>}
          {record.batchId && <p>เพิ่มย้อนหลังเป็นชุด · เหตุผล: {record.note}</p>}
          {record.docNumberHistory?.map((entry, index) => <p key={index}>{entry.from} → {entry.to} · {new Date(entry.changedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })} · {entry.changedBy} · {entry.reason}</p>)}
        </section>
      )}

      {/* Edit button */}
      <div className="mb-4">
        {!isEditing && (
          <button
            className="bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700"
            onClick={handleEditClick}
          >
            แก้ไขข้อมูลรายการ / ลูกค้า
          </button>
        )}
      </div>

      <div className="border p-4 mb-6 space-y-1 text-left">
        <p>
          <strong>เลขที่รายการ:</strong>{" "}
          {isEditing ? (
            <input
              type="text"
              value={editableRecord.docNumber}
              onChange={e =>
                setEditableRecord({ ...editableRecord, docNumber: e.target.value })
              }
              className="border rounded px-2 py-1"
              style={{ minWidth: 120 }}
            />
          ) : (
            record.docNumber
          )}
        </p>
        <p>
          <strong>ประเภท:</strong>{" "}
          {isEditing ? (
            <select
              value={editableRecord.payType}
              onChange={e =>
                setEditableRecord({ ...editableRecord, payType: e.target.value })
              }
              className="border rounded px-2 py-1"
            >
              {payTypeOptions.map(opt => (
                <option value={opt} key={opt}>
                  {opt}
                </option>
              ))}
            </select>
          ) : (
            record.payType
          )}
        </p>
        <p>
          <strong>วันที่:</strong>{" "}
          {isEditing ? (
            <>
              <input
                type="date"
                aria-label="วันที่ในบิล"
                value={editableRecord.dateOnly}
                onChange={e => setEditableRecord({ ...editableRecord, dateOnly: e.target.value })}
                required
                className="border rounded px-2 py-1"
              />
              {" เวลา "}
              <input
                type="time"
                aria-label="เวลาในบิล"
                value={editableRecord.timeOnly}
                onChange={e => setEditableRecord({ ...editableRecord, timeOnly: e.target.value })}
                required
                className="border rounded px-2 py-1"
                style={{ minWidth: 90 }}
              />
            </>
          ) : (
            formattedDate
          )}
        </p>
        <p><strong>พนักงาน:</strong> {record.employee}</p>
        <p><strong>กะ:</strong> {record.shiftNo}</p>
        <p>
  <strong>ชื่อลูกค้า:</strong>{" "}
  {isEditing ? (
    <input
      type="text"
      value={editableRecord?.customerName ?? ""}
      onChange={e => {
        setEditableRecord({
          ...editableRecord,
          customerName: e.target.value,
          selectedCustomerId: "",
        });
        setCustomerSearch({ field: "name", query: e.target.value });
      }}
      className="border rounded px-2 py-1"
      style={{ minWidth: 160 }}
    />
  ) : (
    record.customerName
  )}
</p>
        <p>
          <strong>สัญชาติ:</strong>{" "}
          {isEditing ? (
            <input
              type="text"
              value={editableRecord?.customer?.nationality ?? ""}
              onChange={e =>
                setEditableRecord({
                  ...editableRecord,
                  customer: {
                    ...editableRecord.customer,
                    nationality: e.target.value.toUpperCase(),
                  },
                })
              }
              maxLength={2}
              placeholder="TH"
              className="border rounded px-2 py-1 uppercase"
              style={{ width: 72 }}
            />
          ) : (
            customerNationality
          )}
        </p>
        <p>
          <strong>{customerIdType}:</strong>{" "}
          {isEditing ? (
            <input
              type="text"
              value={editableRecord?.customer?.idNumber ?? ""}
              onChange={e => {
                setEditableRecord({
                  ...editableRecord,
                  selectedCustomerId: "",
                  customer: {
                    ...editableRecord.customer,
                    idNumber: e.target.value,
                  },
                });
                setCustomerSearch({ field: "id", query: e.target.value });
              }}
              className="border rounded px-2 py-1"
              style={{ minWidth: 180 }}
            />
          ) : (
            customerIdNumber
          )}
        </p>
        {isEditing && customerSearch.field && (
          <div className="my-2 max-w-xl rounded border bg-white shadow-sm">
            <div className="px-3 py-2 text-sm text-gray-600">
              {isSearchingCustomer
                ? "กำลังค้นหาลูกค้า..."
                : customerSuggestions.length > 0
                ? "เลือกลูกค้าเพื่อเติมชื่อ เลขบัตร และสัญชาติอัตโนมัติ"
                : customerSearch.query.trim().length >= 2
                ? "ไม่พบข้อมูลลูกค้า"
                : "พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา"}
            </div>
            {customerSuggestions.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => selectCustomer(customer)}
                className="block w-full border-t px-3 py-2 text-left hover:bg-blue-50"
              >
                <span className="font-medium">{customer.fullName}</span>
                <span className="ml-2 text-sm text-gray-600">
                  {customer.idNumber} · {customer.nationality}
                </span>
              </button>
            ))}
          </div>
        )}
        <p>
          <strong>ลูกค้าจ่ายเงินเป็น:</strong>{" "}
          {isEditing ? (
            <select
              value={editableRecord.payMethod}
              onChange={e =>
                setEditableRecord({ ...editableRecord, payMethod: e.target.value })
              }
              className="border rounded px-2 py-1"
            >
              <option value="cash">cash</option>
              <option value="transfer">transfer</option>
            </select>
          ) : (
            record.payMethod
          )}
        </p>
        <p>
          <strong>ลูกค้ารับเงินเป็น:</strong>{" "}
          {isEditing ? (
            <select
              value={editableRecord.receiveMethod}
              onChange={e =>
                setEditableRecord({ ...editableRecord, receiveMethod: e.target.value })
              }
              className="border rounded px-2 py-1"
            >
              <option value="cash">cash</option>
              <option value="transfer">transfer</option>
            </select>
          ) : (
            record.receiveMethod
          )}
        </p>
      </div>

      <div className="mt-6 bg-yellow-100 text-yellow-900 text-lg font-bold p-4 rounded-md shadow-md max-w-max">
        <p>
          <strong>จำนวนรวมทั้งหมด:</strong>{" "}
          {(isEditing ? editableRecord?.total : record?.total)?.toLocaleString("th-TH", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }) ?? "-"}
        </p>
      </div>

      <h2 className="text-xl font-semibold mb-2">รายการ</h2>
      <table className="min-w-full border border-gray-300 rounded-md" cellPadding="5" cellSpacing="0">
        <thead className="bg-gray-100 border-b border-gray-300">
          <tr>
            <th className="border-r border-gray-300 px-3 py-2 text-left">Currency</th>
            <th className="border-r border-gray-300 px-3 py-2 text-left">Unit</th>
            <th className="border-r border-gray-300 px-3 py-2 text-left">Rate</th>
            <th className="border-r border-gray-300 px-3 py-2 text-left">Amount</th>
            <th className="border-r border-gray-300 px-3 py-2 text-left">Total</th>
            <th className="px-3 py-2 text-center">จัดการ</th>
          </tr>
        </thead>
        <tbody>
          {isEditing
            ? editableRecord.items && editableRecord.items.length > 0
              ? (
                  <>
                    {editableRecord.items.map((item, index) => (
                      <tr key={index} className="even:bg-gray-50">
                        <td className="border-r border-gray-300 px-3 py-2">
                          <input
                            type="text"
                            value={item.currency}
                            onChange={e => {
                              const newItems = editableRecord.items.map((it, idx) =>
                                idx === index ? { ...it, currency: e.target.value } : it
                              );
                              setEditableRecord({ ...editableRecord, items: newItems });
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 60 }}
                          />
                        </td>
                        {/* <td className="border-r border-gray-300 px-3 py-2">
                          <input
                            type="number"
                            value={item.unit}
                            onChange={e => {
                              const newUnit = e.target.value;
                              const newItems = editableRecord.items.map((it, idx) => {
                                if (idx === index) {
                                  const unit = parseFloat(newUnit) || 0;
                                  const rate = parseFloat(it.rate) || 0;
                                  const total = unit * rate;
                                  return { ...it, unit: newUnit, total };
                                }
                                return it;
                              });
                              setEditableRecord({ ...editableRecord, items: newItems });
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 50 }}
                          />
                        </td> */}
                        <td className="border-r border-gray-300 px-3 py-2">
                          <input
                            type="text"
                            value={item.unit ?? ""}
                            onChange={e => {
                              const newItems = editableRecord.items.map((it, idx) =>
                                idx === index ? { ...it, unit: e.target.value } : it
                              );
                              setEditableRecord({ ...editableRecord, items: newItems });
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 50 }}
                          />
                        </td>
                        <td className="border-r border-gray-300 px-3 py-2">
                          <input
                            type="number"
                            value={item.rate ?? ""}
                            step="0.01"
                            onChange={e => {
                              const newRate = e.target.value;
                              const newItems = editableRecord.items.map((it, idx) => {
                                if (idx === index) {
                                  const amount = parseFloat(it.amount) || 0;
                                  const rate = parseFloat(newRate) || 0;
                                  const total = amount * rate;
                                  return { ...it, rate: newRate, total };
                                }
                                return it;
                              });
                              recalculateRecordTotal(newItems);
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 60 }}
                          />
                        </td>
                        <td className="border-r border-gray-300 px-3 py-2">
                          <input
                            type="number"
                            value={item.amount ?? ""}
                            step="0.01"
                            onChange={e => {
                              const newAmount = e.target.value;
                              const newItems = editableRecord.items.map((it, idx) => {
                                if (idx === index) {
                                  const amount = parseFloat(newAmount) || 0;
                                  const rate = parseFloat(it.rate) || 0;
                                  const total = amount * rate;
                                  return { ...it, amount: newAmount, total };
                                }
                                return it;
                              });
                              recalculateRecordTotal(newItems);
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 60 }}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            value={item.total ?? ""}
                            step="0.01"
                            onChange={e => {
                              const newItems = editableRecord.items.map((it, idx) =>
                                idx === index ? { ...it, total: e.target.value } : it
                              );
                              recalculateRecordTotal(newItems);
                            }}
                            className="border rounded px-2 py-1"
                            style={{ minWidth: 60 }}
                          />
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              if (editableRecord.items.length === 1) {
                                const newItems = [
                                  { currency: "", unit: "", rate: "", amount: "", total: "" },
                                ];
                                recalculateRecordTotal(newItems);
                                return;
                              }

                              const newItems = editableRecord.items.filter((_, idx) => idx !== index);
                              recalculateRecordTotal(newItems);
                            }}
                            className="bg-red-500 text-white px-3 py-1 rounded hover:bg-red-600 text-sm"
                          >
                            ลบ
                          </button>
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td colSpan="6" className="p-2 text-center">
                        <button
                          className="text-sm bg-green-500 text-white px-3 py-1 rounded hover:bg-green-600"
                          onClick={() => {
                            const newItems = [
                              ...editableRecord.items,
                              { currency: "", unit: "", rate: "", amount: "", total: "" },
                            ];
                            setEditableRecord({ ...editableRecord, items: newItems });
                          }}
                        >
                          + เพิ่มรายการ
                        </button>
                      </td>
                    </tr>
                  </>
                )
              : (
                <tr>
                  <td colSpan="6" className="text-center p-4">No items found.</td>
                </tr>
              )
            : record.items && record.items.length > 0 ? (
              record.items.map((item, index) => (
                <tr key={index} className="even:bg-gray-50">
                  <td className="border-r border-gray-300 px-3 py-2">{item.currency}</td>
                  <td className="border-r border-gray-300 px-3 py-2">
                    {item.unit ?? "-"}
                  </td>
                  <td className="border-r border-gray-300 px-3 py-2">
                    {item.rate != null ? item.rate.toLocaleString("th-TH", { minimumFractionDigits: 2 }) : "-"}
                  </td>
                  <td className="border-r border-gray-300 px-3 py-2">
                    {item.amount != null ? item.amount.toLocaleString("th-TH", { minimumFractionDigits: 2 }) : "-"}
                  </td>
                  <td className="border-r border-gray-300 px-3 py-2">
                    {item.total != null ? item.total.toLocaleString("th-TH", { minimumFractionDigits: 2 }) : "-"}
                  </td>
                  <td className="px-3 py-2 text-center text-gray-400">-</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="6" className="text-center p-4">No items found.</td>
              </tr>
            )}
        </tbody>
      </table>

      <p className="mt-4"><strong>หมายเหตุ:</strong> {record.note}</p>
      {record.sourceImportId && <div className="mt-3 rounded border bg-blue-50 p-3">
        <p>เอกสารต้นฉบับไทยพาณิชย์ · REF. NO. {record.sourceReference} · ยอดเอกสาร {Number(record.sourceTotal).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท</p>
        {record.sourceTotalsOverride && <p className="mt-2 text-orange-900">ยืนยันบันทึกแม้ยอดไม่ตรงเอกสาร โดย {record.sourceOverrideBy || record.recordedBy} {record.sourceOverrideAt ? `เมื่อ ${new Date(record.sourceOverrideAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })}` : ''} · ยอดบันทึก {Number(record.total).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท · ส่วนต่าง {Math.abs(Number(record.total) - Number(record.sourceTotal)).toLocaleString('th-TH', { minimumFractionDigits: 2 })} บาท</p>}
        <p className="text-sm text-gray-600">นำเข้าจากรูป โดยระบบไม่เก็บรูปต้นฉบับ</p>
      </div>}

      {!isEditing && (
        <div className="mt-6 rounded-md border bg-gray-50 p-4">
          <h2 className="mb-3 text-lg font-semibold">ลายเซ็น</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded border bg-white p-3 text-center">
              <div className="mb-2 text-sm font-semibold text-gray-700">พนักงาน</div>
              <div className="flex h-32 items-end justify-center overflow-hidden border-b border-black">
                {showEmployeeSignature && (
                  <img
                    src={`${basePath}/api/employee-signature/image?${employeeSignatureParams.toString()}`}
                    alt="Employee Signature"
                    className="max-h-32 max-w-full object-contain"
                    style={{
                      transform: "translateY(18px) scale(1.65)",
                      transformOrigin: "center bottom",
                    }}
                    onError={() => setShowEmployeeSignature(false)}
                  />
                )}
              </div>
              <div className="mt-2 text-sm">{record.employee || "-"}</div>
              {!showEmployeeSignature && (
                <div className="mt-2 text-xs text-gray-400">ไม่มีลายเซ็นพนักงาน</div>
              )}
            </div>

            <div className="rounded border bg-white p-3 text-center">
              <div className="mb-2 flex items-center justify-between gap-2 text-sm font-semibold text-gray-700">
                <span>ลูกค้า</span>
                {showCustomerSignature && (
                  <button
                    type="button"
                    onClick={handleDeleteCustomerSignature}
                    disabled={isDeletingCustomerSignature}
                    className={`rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white ${
                      isDeletingCustomerSignature ? "opacity-50 cursor-not-allowed" : "hover:bg-red-700"
                    }`}
                  >
                    {isDeletingCustomerSignature ? "กำลังลบ..." : "ลบลายเซ็น"}
                  </button>
                )}
              </div>
              <div className="flex h-32 items-end justify-center overflow-hidden border-b border-black">
                {showCustomerSignature && (
                  <img
                    src={`${basePath}/api/record/${record._id}/signature/image`}
                    alt="Customer Signature"
                    className="max-h-32 max-w-full object-contain"
                    onError={() => setShowCustomerSignature(false)}
                  />
                )}
              </div>
              <div className="mt-2 text-sm">{record.customerName || "Customer"}</div>
              {!showCustomerSignature && (
                <div className="mt-2 text-xs text-gray-400">ไม่มีลายเซ็นลูกค้า</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Save/Cancel buttons */}
      {isEditing && (
        <div className="mt-6 flex gap-2">
          <button
            className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
            onClick={handleSaveEdit}
          >
            บันทึกการแก้ไข
          </button>
          <button
            className="bg-gray-400 text-white px-4 py-2 rounded hover:bg-gray-500"
            onClick={handleCancelEdit}
            type="button"
          >
            ยกเลิก
          </button>
        </div>
      )}

      {/* ตาราง adjustment log ตาม docNumber */}
      {!isEditing && docLogData.length > 0 && (
        <div className="mt-10">
          <h2 className="text-xl font-semibold mb-2">การปรับยอดตาม DocNumber</h2>
          <table className="min-w-full border border-gray-300 text-sm" cellPadding="5" cellSpacing="0">
            <thead className="bg-gray-100 border-b">
              <tr>
                <th className="border px-3 py-2">เวลา</th>
                <th className="border px-3 py-2">สกุลเงิน</th>
                <th className="border px-3 py-2">จำนวน</th>
                <th className="border px-3 py-2">ประเภท</th>
                <th className="border px-3 py-2">พนักงาน</th>
              </tr>
            </thead>
            <tbody>
              {docLogData.map((log, index) => (
                <tr
                  key={index}
                  className={`even:bg-gray-50 ${
                    log.action === "increase"
                      ? "bg-green-100"
                      : log.action === "decrease"
                      ? "bg-red-100"
                      : ""
                  }`}
                >
                  <td className="border px-3 py-1">{new Date(log.createdAt).toLocaleTimeString("th-TH")}</td>
                  <td className="border px-3 py-1">{log.currency}</td>
                  <td className="border px-3 py-1">{log.amount?.toLocaleString("th-TH")}</td>
                  <td className="border px-3 py-1">{log.action}</td>
                  <td className="border px-3 py-1">{log.employee}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {/* แสดงข้อความถ้าไม่มี log และไม่อยู่ในโหมดแก้ไข */}
      {!isEditing && docLogData.length === 0 && (
        <div className="mt-4 text-sm text-gray-500 italic">ไม่มี log ที่เกี่ยวข้องกับรายการนี้</div>
      )}
    </div>
  );
}
