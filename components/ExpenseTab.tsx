"use client";

import { useEffect, useRef, useState } from "react";

type ExpenseEntry = {
  id: number;
  expense_date: string;
  amount: number;
  category: string;
  note: string | null;
  source: string;
  slip_image_url: string | null;
  original_slip_amount: number | null;
  created_at: string;
};

// ต้องตรงกับ CATEGORIES ใน app/api/expenses/upload-slip/route.ts เป๊ะๆ
const CATEGORIES = ["วัตถุดิบ", "ค่าแรง", "ค่าแก๊ส", "ค่าบรรจุภัณฑ์", "ค่าซ่อมอุปกรณ์", "ค่าเดินทาง", "ส่วนตัว", "อื่นๆ"];

// เวลาไทย (Bangkok) เสมอ ไม่ใช้ toISOString() เพราะนั่นคือเวลาสากล จะเพี้ยนวันตอนดึก
function todayBangkok(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function daysAgoBangkok(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(d);
}

// ช่องเลือกวันที่ ต้องมีสไตล์พวกนี้ครบ ไม่งั้นบน iPhone กล่องจะล้นจอ
const dateInputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box",
  WebkitAppearance: "none",
  appearance: "none",
  backgroundColor: "#fff",
  borderRadius: 8,
  border: "1px solid #E8792F26",
  padding: "10px 12px",
  fontSize: 14,
  height: 42,
};

function diffDaysYMD(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000);
}

// วันที่ (เวลาไทย) ที่รายการถูกบันทึกลงระบบ
function createdDayBangkok(createdAt: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date(createdAt));
}

// ย่อรูปก่อนส่ง (เร็วขึ้น ไม่เกินขนาดที่เซิร์ฟเวอร์รับ และแปลงรูป HEIC ของ iPhone เป็น JPG ให้ด้วย)
async function prepareImage(file: File): Promise<{ base64: string; mime: string }> {
  const readOriginal = (): Promise<{ base64: string; mime: string }> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ base64: (reader.result as string).split(",")[1], mime: file.type || "image/jpeg" });
      reader.onerror = () => reject(new Error("อ่านไฟล์ไม่สำเร็จ"));
      reader.readAsDataURL(file);
    });

  try {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("เปิดรูปไม่ได้"));
      img.src = url;
    });
    const maxSide = 1800;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { base64: dataUrl.split(",")[1], mime: "image/jpeg" };
  } catch {
    return readOriginal();
  }
}

function formatRaw(value: number) {
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function dayLabelTh(dateStr: string) {
  const d = new Date(dateStr + "T12:00:00+07:00");
  return new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short" }).format(d);
}

// เช็กรายการที่วันที่และยอดเงินตรงกับของเดิมที่เคยบันทึกแล้ว (รวมถึงยอดเต็มของบิลที่เคยแบ่งร้าน+ส่วนตัว)
function findDuplicateEntries(
  allEntries: ExpenseEntry[] | null,
  dateStr: string,
  amountToSave: number,
  totalSlipAmount: number
): ExpenseEntry[] {
  if (!allEntries || !dateStr) return [];
  const hasSaveAmt = Number.isFinite(amountToSave) && amountToSave > 0;
  const hasTotalAmt = Number.isFinite(totalSlipAmount) && totalSlipAmount > 0;
  if (!hasSaveAmt && !hasTotalAmt) return [];

  return allEntries.filter((e) => {
    if (e.expense_date.slice(0, 10) !== dateStr) return false;
    const existingAmt = Number(e.amount);
    const existingOrig = e.original_slip_amount != null ? Number(e.original_slip_amount) : null;
    const matchSave = hasSaveAmt && Math.abs(existingAmt - amountToSave) < 0.01;
    const matchTotal =
      hasTotalAmt &&
      (Math.abs(existingAmt - totalSlipAmount) < 0.01 ||
        (existingOrig != null && Math.abs(existingOrig - totalSlipAmount) < 0.01));
    return matchSave || matchTotal;
  });
}

type PendingSlip = {
  amount: number | null;
  date: string | null;
  note: string | null;
  suggestedCategory: string | null;
  slipImageUrl: string;
  dateWarning: string | null;
};

export default function ExpenseTab() {
  const [entries, setEntries] = useState<ExpenseEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  // --- คิวอัปโหลดหลายรูปพร้อมกัน ---
  const queueRef = useRef<File[]>([]);
  const [uploadQueue, setUploadQueue] = useState<File[]>([]);
  const [queueTotal, setQueueTotal] = useState(0);
  const queuePosition = queueTotal > 0 ? queueTotal - uploadQueue.length : 0;

  // --- popup ยืนยันหลังอัปโหลดสลิป (แสดงทีละรูป ทีละใบตามคิว) ---
  const [pendingSlip, setPendingSlip] = useState<PendingSlip | null>(null);
  const [slipDate, setSlipDate] = useState(todayBangkok());
  const [slipCategory, setSlipCategory] = useState(""); // ว่าง = AI เดาไม่ได้ ต้องเลือกเอง
  const [slipAmount, setSlipAmount] = useState("");
  const [slipSplit, setSlipSplit] = useState(false);
  const [slipStoreAmount, setSlipStoreAmount] = useState("");
  const [slipSubmitting, setSlipSubmitting] = useState(false);
  const [slipDuplicateConfirmed, setSlipDuplicateConfirmed] = useState(false);

  // --- ฟอร์มบันทึกด้วยมือ ---
  const [manualDate, setManualDate] = useState(todayBangkok());
  const [manualAmount, setManualAmount] = useState("");
  const [manualCategory, setManualCategory] = useState(CATEGORIES[0]);
  const [manualNote, setManualNote] = useState("");
  const [manualSplit, setManualSplit] = useState(false);
  const [manualStoreAmount, setManualStoreAmount] = useState("");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualMessage, setManualMessage] = useState("");
  const [manualDuplicateConfirmed, setManualDuplicateConfirmed] = useState(false);

  // --- แก้ไข/ลบรายการเดิม ---
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editPendingDelete, setEditPendingDelete] = useState(false);

  // --- ดูรูปสลิปแบบส่วนตัว (โหลดผ่าน /api/expenses/slip เฉพาะเจ้าของร้าน) ---
  const [viewingSlipUrl, setViewingSlipUrl] = useState<string | null>(null);
  const [viewingSlipError, setViewingSlipError] = useState(false);

  useEffect(() => {
    loadEntries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadEntries() {
    setLoading(true);
    setMessage("");
    try {
      // ดึงทุกรายการ (ไม่กรองวันที่) เพื่อไม่ให้รายการที่วันที่ผิดหายไปจากหน้านี้
      const res = await fetch("/api/expenses", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setMessage("โหลดไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setEntries(data.entries ?? []);
    } catch {
      setMessage("โหลดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setLoading(false);
    }
  }

  // เช็กรายการซ้ำแบบสดๆ สำหรับสลิปที่กำลังยืนยัน
  const slipTotalNum = Number(slipAmount || 0);
  const slipSaveNum = slipSplit ? Number(slipStoreAmount || 0) : slipTotalNum;
  const duplicateSlipMatches = pendingSlip
    ? findDuplicateEntries(entries, slipDate, slipSaveNum, slipTotalNum)
    : [];

  // เช็กรายการซ้ำแบบสดๆ สำหรับฟอร์มบันทึกด้วยมือ
  const manualTotalNum = Number(manualAmount || 0);
  const manualSaveNum = manualSplit ? Number(manualStoreAmount || 0) : manualTotalNum;
  const duplicateManualMatches = findDuplicateEntries(
    entries,
    manualDate,
    manualSaveNum,
    manualTotalNum
  );

  // ---- อัปโหลดรูปสลิป (รองรับเลือกหลายรูปพร้อมกัน) ----
  function handleUploadClick() {
    fileInputRef.current?.click();
  }

  // เลือกไฟล์เสร็จ -> ตั้งคิวไว้ แล้วเริ่มประมวลผลรูปแรกทันที ที่เหลือรอในคิว
  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (files.length === 0) return;

    setQueueTotal(files.length);
    const [first, ...rest] = files;
    queueRef.current = rest;
    setUploadQueue(rest);
    await processFile(first);
  }

  // อ่าน 1 ไฟล์ด้วย AI แล้วเปิด popup ให้ยืนยัน (ยังไม่บันทึกจริง)
  async function processFile(file: File) {
    setUploading(true);
    setMessage("");
    try {
      const prepared = await prepareImage(file);
      const res = await fetch("/api/expenses/upload-slip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageBase64: prepared.base64, mimeType: prepared.mime }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("อ่านสลิปไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        // อ่านรูปนี้ไม่สำเร็จ ข้ามไปรูปถัดไปในคิวอัตโนมัติ (ถ้ามี)
        await advanceQueue();
        return;
      }
      setPendingSlip({
        amount: data.amount,
        date: data.date,
        note: data.note,
        suggestedCategory: data.suggestedCategory,
        slipImageUrl: data.slipImageUrl,
        dateWarning: data.dateWarning ?? null,
      });
      setSlipDate(data.date ?? todayBangkok());
      setSlipCategory(data.suggestedCategory ?? "");
      setSlipAmount(data.amount != null ? String(data.amount) : "");
      setSlipSplit(false);
      setSlipStoreAmount("");
      setSlipDuplicateConfirmed(false);
    } catch {
      setMessage("อ่านสลิปไม่สำเร็จ ลองใหม่อีกครั้ง");
      await advanceQueue();
    } finally {
      setUploading(false);
    }
  }

  // หยิบไฟล์ถัดไปจากคิวมาประมวลผลต่อ ถ้าคิวหมดแล้วก็เคลียร์สถานะคิว
  async function advanceQueue() {
    const next = queueRef.current.shift();
    setUploadQueue([...queueRef.current]);
    if (!next) {
      setQueueTotal(0);
      return;
    }
    await processFile(next);
  }

  async function confirmPendingSlip() {
    if (!pendingSlip) return;
    const totalAmount = Number(slipAmount || 0);
    const amountToSave = slipSplit ? Number(slipStoreAmount || 0) : totalAmount;
    if (!amountToSave || amountToSave <= 0) {
      setMessage("กรอกจำนวนเงินให้ถูกต้องก่อนบันทึก");
      return;
    }
    if (!slipCategory) {
      setMessage("เลือกหมวดก่อนบันทึกครับ");
      return;
    }
    if (!slipDate) {
      setMessage("เลือกวันที่ก่อนบันทึกครับ");
      return;
    }
    // ถ้าพบรายการซ้ำ ให้ยืนยัน 2 ขั้นก่อนบันทึกจริง
    if (duplicateSlipMatches.length > 0 && !slipDuplicateConfirmed) {
      setSlipDuplicateConfirmed(true);
      setMessage("");
      return;
    }
    setSlipSubmitting(true);
    setMessage("");
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expenseDate: slipDate,
          amount: amountToSave,
          category: slipCategory,
          note: pendingSlip.note,
          source: "slip",
          slipImageUrl: pendingSlip.slipImageUrl,
          originalSlipAmount: slipSplit ? totalAmount : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setPendingSlip(null);
      setSlipDuplicateConfirmed(false);
      // โหลดรายการล่าสุดให้เสร็จก่อนเปิดรูปถัดไปในคิว เพื่อจับสลิปซ้ำในชุดเดียวกันได้ทันที
      await loadEntries();
      await advanceQueue();
    } catch {
      setMessage("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSlipSubmitting(false);
    }
  }

  // ข้ามรูปนี้ (ไม่บันทึก) แล้วไปรูปถัดไปในคิวต่อ
  async function skipPendingSlip() {
    setPendingSlip(null);
    setSlipDuplicateConfirmed(false);
    await advanceQueue();
  }

  // ---- บันทึกด้วยมือ ----
  async function submitManual() {
    if (!manualAmount) {
      setManualMessage("กรอกจำนวนเงินก่อนครับ");
      return;
    }
    const totalAmount = Number(manualAmount);
    const amountToSave = manualSplit ? Number(manualStoreAmount || 0) : totalAmount;
    if (!amountToSave || amountToSave <= 0) {
      setManualMessage("กรอกจำนวนเงินให้ถูกต้อง");
      return;
    }
    // ถ้าพบรายการซ้ำ ให้ยืนยัน 2 ขั้นก่อนบันทึกจริง
    if (duplicateManualMatches.length > 0 && !manualDuplicateConfirmed) {
      setManualDuplicateConfirmed(true);
      setManualMessage("");
      return;
    }
    setManualSubmitting(true);
    setManualMessage("");
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expenseDate: manualDate,
          amount: amountToSave,
          category: manualCategory,
          note: manualNote || null,
          source: "manual",
          originalSlipAmount: manualSplit ? totalAmount : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setManualMessage("บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setManualAmount("");
      setManualNote("");
      setManualSplit(false);
      setManualStoreAmount("");
      setManualDuplicateConfirmed(false);
      loadEntries();
    } catch {
      setManualMessage("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setManualSubmitting(false);
    }
  }

  // ---- แก้ไข/ลบ ----
  function startEdit(entry: ExpenseEntry) {
    setEditingId(entry.id);
    setEditDate(entry.expense_date.slice(0, 10));
    setEditAmount(String(entry.amount));
    setEditCategory(entry.category);
    setEditNote(entry.note ?? "");
    setEditPendingDelete(false);
    setMessage("");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditPendingDelete(false);
  }

  async function saveEdit() {
    if (!editingId || !editDate || !editAmount || !editCategory) {
      setMessage("กรอกข้อมูลให้ครบก่อนครับ");
      return;
    }
    setEditSubmitting(true);
    setMessage("");
    try {
      const res = await fetch("/api/expenses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingId,
          expenseDate: editDate,
          amount: Number(editAmount),
          category: editCategory,
          note: editNote || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("แก้ไขไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setEditingId(null);
      loadEntries();
    } catch {
      setMessage("แก้ไขไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setEditSubmitting(false);
    }
  }

  async function deleteEntry() {
    if (!editingId) return;
    if (!editPendingDelete) {
      setEditPendingDelete(true);
      return;
    }
    setEditSubmitting(true);
    setMessage("");
    try {
      const res = await fetch(`/api/expenses?id=${editingId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setMessage("ลบไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setEditingId(null);
      setEditPendingDelete(false);
      loadEntries();
    } catch {
      setMessage("ลบไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setEditSubmitting(false);
    }
  }

  // ---- คำนวณสรุปเดือนนี้ + วันที่ยังไม่มีข้อมูล (7 วันล่าสุด) ----
  const today = todayBangkok();
  const thisMonthPrefix = today.slice(0, 7); // YYYY-MM
  const monthEntries = (entries ?? []).filter((e) => e.expense_date.slice(0, 7) === thisMonthPrefix);
  const monthTotal = monthEntries.reduce((s, e) => s + Number(e.amount), 0);
  const monthCount = monthEntries.length;

  const last7Dates = Array.from({ length: 7 }, (_, i) => daysAgoBangkok(6 - i));
  const missingDays = last7Dates.filter((d) => !(entries ?? []).some((e) => e.expense_date.slice(0, 10) === d));

  // รายการล่าสุด = เรียงตาม "เวลาที่บันทึก" ไม่ใช่ตามวันที่ของรายการ เพื่อให้ของที่เพิ่งบันทึกโผล่เสมอ แม้วันที่จะผิด
  const recentEntries = [...(entries ?? [])]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id))
    .slice(0, 40);

  // วันที่ของรายการห่างจากวันที่บันทึกมากผิดปกติ (หรืออยู่ในอนาคต) = น่าจะอ่านวันที่ผิด
  function isSuspicious(e: ExpenseEntry): boolean {
    const diff = diffDaysYMD(createdDayBangkok(e.created_at), e.expense_date.slice(0, 10));
    return diff > 10 || diff < 0;
  }

  return (
    <div style={{ maxWidth: 420, paddingBottom: 40 }}>
      {/* ไม่ใส่ capture="environment" เพื่อให้กดแล้วเลือกได้ทั้งถ่ายรูปใหม่ หรือเลือกจากคลังรูปเดิม
          ใส่ multiple ไว้ด้วย เพื่อเลือกได้หลายรูปพร้อมกันตอนเลือกจากคลังรูป */}
      <input
        type="file"
        accept="image/*"
        multiple
        ref={fileInputRef}
        onChange={handleFileChange}
        style={{ display: "none" }}
      />

      <button
        onClick={handleUploadClick}
        disabled={uploading}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          borderRadius: 9999,
          backgroundColor: "#E8792F",
          padding: "14px 20px",
          fontSize: 16,
          fontWeight: 700,
          color: "#FCEFC0",
          border: "none",
          boxShadow: "0 4px 10px rgba(0,0,0,0.15)",
          marginBottom: 16,
          opacity: uploading ? 0.6 : 1,
        }}
      >
        {uploading
          ? queueTotal > 1
            ? `กำลังอ่านสลิป (${queuePosition}/${queueTotal})...`
            : "กำลังอ่านสลิป..."
          : "📷 ถ่ายรูปสลิป / อัปโหลด (เลือกได้หลายรูป)"}
      </button>

      <div style={{ borderRadius: 16, border: "1px solid #0F6B3D26", backgroundColor: "#fff", padding: 16, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
          <span style={{ fontSize: 13, color: "#3A2A1899" }}>รายจ่ายที่บันทึกแล้วเดือนนี้</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: "#3A2A18" }}>{formatRaw(monthTotal)} บาท</span>
        </div>
        <div style={{ fontSize: 11, color: "#3A2A1866" }}>จาก {monthCount} รายการ</div>
      </div>

      {missingDays.length > 0 && (
        <div style={{ borderRadius: 16, border: "1px solid #D6282833", backgroundColor: "#FCEAEA", padding: 14, marginBottom: 16 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: "#D62828", margin: "0 0 8px" }}>
            ⚠️ ยังไม่มีข้อมูล {missingDays.length} วัน (7 วันล่าสุด)
          </p>
          {missingDays.map((d) => (
            <div key={d} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", backgroundColor: "#fff", borderRadius: 10, padding: "8px 12px", marginBottom: 6 }}>
              <span style={{ fontSize: 13, color: "#3A2A18" }}>{dayLabelTh(d)}</span>
              <button
                onClick={() => {
                  setManualDate(d);
                  setManualDuplicateConfirmed(false);
                }}
                style={{ fontSize: 12, fontWeight: 600, color: "#D62828", background: "none", border: "1px solid #D6282855", borderRadius: 9999, padding: "5px 12px" }}
              >
                เพิ่มเลย
              </button>
            </div>
          ))}
        </div>
      )}

      {pendingSlip && (
        <div
          style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(58,42,24,0.45)", display: "flex", alignItems: "flex-end" }}
        >
          <div
            style={{ width: "100%", maxHeight: "85vh", overflowY: "auto", background: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: "#3A2A18", margin: 0 }}>ยืนยันรายการจากสลิป</h3>
              {queueTotal > 1 && (
                <span style={{ fontSize: 12, color: "#3A2A1899", fontWeight: 600 }}>
                  รูปที่ {queuePosition} / {queueTotal}
                </span>
              )}
            </div>
            <p style={{ fontSize: 11, color: "#3A2A1873", marginBottom: 10 }}>
              {pendingSlip.note ? `หมายเหตุที่อ่านได้: "${pendingSlip.note}"` : "ไม่มีหมายเหตุในสลิป"}
            </p>
            {pendingSlip.slipImageUrl && (
              <button
                type="button"
                onClick={() => {
                  setViewingSlipError(false);
                  setViewingSlipUrl(
                    `/api/expenses/slip?path=${encodeURIComponent(pendingSlip.slipImageUrl)}`
                  );
                }}
                style={{
                  marginBottom: 14,
                  borderRadius: 9999,
                  backgroundColor: "#3A2A180D",
                  color: "#3A2A18",
                  border: "1px solid #3A2A1822",
                  padding: "6px 14px",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                🔍 ดูรูปสลิปที่อัปโหลด
              </button>
            )}

            <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>
              ยอดรวมจากสลิป (บาท) {pendingSlip.amount == null && <span style={{ color: "#D62828" }}>— อ่านไม่ได้ กรอกเอง</span>}
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={slipAmount}
              onChange={(e) => {
                setSlipAmount(e.target.value);
                setSlipDuplicateConfirmed(false);
              }}
              style={{ marginBottom: 12, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid #E8792F26", padding: "10px 12px", fontSize: 16, fontWeight: 700 }}
            />

            <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>วันที่ของรายการ</label>
            <input
              type="date"
              value={slipDate}
              onChange={(e) => {
                setSlipDate(e.target.value);
                setSlipDuplicateConfirmed(false);
              }}
              style={{ ...dateInputStyle, marginBottom: 6 }}
            />
            {slipDate && (
              <p style={{ fontSize: 12, color: "#3A2A18", margin: "0 0 6px", fontWeight: 600 }}>
                = {dayLabelTh(slipDate)}
              </p>
            )}
            {pendingSlip.dateWarning && (
              <p style={{ fontSize: 12, color: "#B45309", backgroundColor: "#FEF3C7", borderRadius: 8, padding: "8px 10px", margin: "0 0 12px" }}>
                ⚠️ {pendingSlip.dateWarning}
              </p>
            )}
            <div style={{ height: 6 }} />

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, padding: "10px 12px", borderRadius: 10, backgroundColor: "#E8792F14" }}>
              <span style={{ fontSize: 13, color: "#3A2A18", fontWeight: 600 }}>บิลนี้มีของปนกัน (ร้าน+ส่วนตัว)</span>
              <input
                type="checkbox"
                checked={slipSplit}
                onChange={(e) => {
                  setSlipSplit(e.target.checked);
                  setSlipDuplicateConfirmed(false);
                }}
                style={{ width: 20, height: 20 }}
              />
            </div>

            {slipSplit && (
              <>
                <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>ส่วนที่เป็นของร้าน (บาท)</label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={slipStoreAmount}
                  onChange={(e) => {
                    setSlipStoreAmount(e.target.value);
                    setSlipDuplicateConfirmed(false);
                  }}
                  placeholder="เช่น 300"
                  style={{ marginBottom: 8, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1.5px solid #8B3A2B", padding: "10px 12px", fontSize: 14 }}
                />
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", borderRadius: 10, backgroundColor: "#3A2A180D", marginBottom: 14, fontSize: 12, color: "#3A2A1899" }}>
                  <span>ส่วนที่เหลือ (ไม่นับเป็นรายจ่ายร้าน)</span>
                  <span>{formatRaw(Math.max(0, Number(slipAmount || 0) - Number(slipStoreAmount || 0)))} บาท</span>
                </div>
              </>
            )}

            <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 6 }}>
              หมวด {!slipCategory && <span style={{ color: "#D62828" }}>— AI เดาไม่ได้ กรุณาเลือก</span>}
            </label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 }}>
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  onClick={() => setSlipCategory(c)}
                  style={{
                    fontSize: 12,
                    padding: "6px 12px",
                    borderRadius: 9999,
                    border: "none",
                    backgroundColor: slipCategory === c ? "#8B3A2B" : "#3A2A180D",
                    color: slipCategory === c ? "#FCEFC0" : "#3A2A18",
                  }}
                >
                  {c}
                </button>
              ))}
            </div>

            {duplicateSlipMatches.length > 0 && (
              <div
                style={{
                  borderRadius: 12,
                  border: "1.5px solid #D6282855",
                  backgroundColor: "#FCEAEA",
                  padding: "10px 12px",
                  marginBottom: 12,
                }}
              >
                <p style={{ fontSize: 12.5, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>
                  ⚠️ ระวังสลิปซ้ำ! พบรายการวันที่และยอดเดียวกันแล้ว ({duplicateSlipMatches.length} รายการ)
                </p>
                {duplicateSlipMatches.slice(0, 3).map((m) => (
                  <div
                    key={m.id}
                    style={{
                      fontSize: 11.5,
                      color: "#3A2A18",
                      backgroundColor: "#fff",
                      borderRadius: 8,
                      padding: "6px 8px",
                      marginBottom: 4,
                      display: "flex",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span style={{ minWidth: 0 }}>
                      {m.category}
                      {m.source === "slip" ? " · 📷" : ""}
                      {m.note ? ` · ${m.note}` : ""}
                    </span>
                    <span style={{ fontWeight: 700, color: "#8B3A2B", flexShrink: 0 }}>
                      {formatRaw(Number(m.amount))} บ.
                    </span>
                  </div>
                ))}
                <p style={{ fontSize: 11, color: "#991B1B", margin: "4px 0 0" }}>
                  {slipDuplicateConfirmed
                    ? "ถ้ามั่นใจว่าเป็นคนละบิลกัน กดปุ่มด้านล่างอีกครั้งเพื่อบันทึกเลย"
                    : "เช็กดูก่อนนะครับว่าเคยอัปสลิปนี้แล้วหรือยัง ถ้าซ้ำให้กดข้าม/ยกเลิกด้านล่าง"}
                </p>
              </div>
            )}

            {message && <p style={{ fontSize: 13, color: "#D62828", margin: "0 0 10px" }}>{message}</p>}

            <button
              onClick={confirmPendingSlip}
              disabled={slipSubmitting}
              style={{
                width: "100%",
                borderRadius: 9999,
                backgroundColor: slipDuplicateConfirmed ? "#D62828" : "#E8792F",
                padding: "12px 20px",
                fontSize: 14,
                fontWeight: 700,
                color: slipDuplicateConfirmed ? "#fff" : "#FCEFC0",
                border: "none",
                opacity: slipSubmitting ? 0.5 : 1,
              }}
            >
              {slipSubmitting
                ? "กำลังบันทึก..."
                : slipDuplicateConfirmed
                ? queueTotal > 1 && queuePosition < queueTotal
                  ? "ยืนยันว่าไม่ซ้ำ — บันทึกแล้วไปรูปถัดไป"
                  : "ยืนยันว่าไม่ซ้ำ — บันทึกเลย"
                : queueTotal > 1 && queuePosition < queueTotal
                ? "ยืนยัน แล้วไปรูปถัดไป"
                : "ยืนยันบันทึก"}
            </button>
            <button
              onClick={skipPendingSlip}
              disabled={slipSubmitting}
              style={{
                display: "block",
                width: "100%",
                textAlign: "center",
                marginTop: 8,
                fontSize: 13,
                fontWeight: duplicateSlipMatches.length > 0 ? 700 : 400,
                color: duplicateSlipMatches.length > 0 ? "#D62828" : "#3A2A1899",
                background: "none",
                border: "none",
              }}
            >
              {queueTotal > 1 ? "ข้ามรูปนี้ ไม่บันทึก" : "ยกเลิก"}
            </button>
          </div>
        </div>
      )}

      <div style={{ borderRadius: 16, border: "1px solid #0F6B3D26", backgroundColor: "#fff", padding: 16, marginBottom: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: "#3A2A18", margin: "0 0 12px" }}>✏️ บันทึกด้วยมือ (ไม่มีสลิป)</h3>

        <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>วันที่</label>
        <input
          type="date"
          value={manualDate}
          onChange={(e) => {
            setManualDate(e.target.value);
            setManualDuplicateConfirmed(false);
          }}
          style={{ ...dateInputStyle, marginBottom: 10 }}
        />

        <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>
          {manualSplit ? "ยอดรวมทั้งบิล (บาท)" : "จำนวนเงิน (บาท)"}
        </label>
        <input
          type="number"
          inputMode="decimal"
          value={manualAmount}
          onChange={(e) => {
            setManualAmount(e.target.value);
            setManualDuplicateConfirmed(false);
          }}
          placeholder="เช่น 450"
          style={{ marginBottom: 10, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid #E8792F26", padding: "10px 12px", fontSize: 14 }}
        />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, padding: "10px 12px", borderRadius: 10, backgroundColor: "#E8792F14" }}>
          <span style={{ fontSize: 13, color: "#3A2A18", fontWeight: 600 }}>บิลนี้มีของปนกัน (ร้าน+ส่วนตัว)</span>
          <input
            type="checkbox"
            checked={manualSplit}
            onChange={(e) => {
              setManualSplit(e.target.checked);
              setManualDuplicateConfirmed(false);
            }}
            style={{ width: 20, height: 20 }}
          />
        </div>

        {manualSplit && (
          <>
            <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>ส่วนที่เป็นของร้าน (บาท)</label>
            <input
              type="number"
              inputMode="decimal"
              value={manualStoreAmount}
              onChange={(e) => {
                setManualStoreAmount(e.target.value);
                setManualDuplicateConfirmed(false);
              }}
              placeholder="เช่น 300"
              style={{ marginBottom: 8, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1.5px solid #8B3A2B", padding: "10px 12px", fontSize: 14 }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 12px", borderRadius: 10, backgroundColor: "#3A2A180D", marginBottom: 10, fontSize: 12, color: "#3A2A1899" }}>
              <span>ส่วนที่เหลือ (ไม่นับเป็นรายจ่ายร้าน)</span>
              <span>{formatRaw(Math.max(0, Number(manualAmount || 0) - Number(manualStoreAmount || 0)))} บาท</span>
            </div>
          </>
        )}

        <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 6 }}>หมวด</label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
          {CATEGORIES.map((c) => (
            <button
              key={c}
              onClick={() => setManualCategory(c)}
              style={{
                fontSize: 12,
                padding: "6px 12px",
                borderRadius: 9999,
                border: "none",
                backgroundColor: manualCategory === c ? "#8B3A2B" : "#3A2A180D",
                color: manualCategory === c ? "#FCEFC0" : "#3A2A18",
              }}
            >
              {c}
            </button>
          ))}
        </div>

        <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>หมายเหตุ (ไม่บังคับ)</label>
        <input
          type="text"
          value={manualNote}
          onChange={(e) => setManualNote(e.target.value)}
          placeholder="เช่น ซื้อจากตลาดนัด"
          style={{ marginBottom: 12, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid #E8792F26", padding: "10px 12px", fontSize: 14 }}
        />

        {duplicateManualMatches.length > 0 && (
          <div
            style={{
              borderRadius: 12,
              border: "1.5px solid #D6282855",
              backgroundColor: "#FCEAEA",
              padding: "10px 12px",
              marginBottom: 10,
            }}
          >
            <p style={{ fontSize: 12, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>
              ⚠️ มีรายการวันที่และยอดเดียวกันแล้ว ({duplicateManualMatches.length} รายการ)
            </p>
            {duplicateManualMatches.slice(0, 3).map((m) => (
              <div
                key={m.id}
                style={{
                  fontSize: 11.5,
                  color: "#3A2A18",
                  backgroundColor: "#fff",
                  borderRadius: 8,
                  padding: "5px 8px",
                  marginBottom: 4,
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span style={{ minWidth: 0 }}>
                  {m.category}
                  {m.source === "slip" ? " · 📷" : ""}
                  {m.note ? ` · ${m.note}` : ""}
                </span>
                <span style={{ fontWeight: 700, color: "#8B3A2B", flexShrink: 0 }}>
                  {formatRaw(Number(m.amount))} บ.
                </span>
              </div>
            ))}
            <p style={{ fontSize: 11, color: "#991B1B", margin: "4px 0 0" }}>
              {manualDuplicateConfirmed
                ? "ถ้าเป็นคนละรายการกัน กดปุ่มด้านล่างอีกครั้งเพื่อบันทึกเลย"
                : "ลองเช็กก่อนนะครับว่าเคยบันทึกไปแล้วหรือยัง"}
            </p>
          </div>
        )}

        {manualMessage && <p style={{ fontSize: 12, color: "#D62828", marginBottom: 8 }}>{manualMessage}</p>}

        <button
          onClick={submitManual}
          disabled={manualSubmitting}
          style={{
            width: "100%",
            borderRadius: 9999,
            backgroundColor: manualDuplicateConfirmed ? "#D62828" : "#E8792F",
            padding: "12px 20px",
            fontSize: 14,
            fontWeight: 700,
            color: manualDuplicateConfirmed ? "#fff" : "#FCEFC0",
            border: "none",
            opacity: manualSubmitting ? 0.5 : 1,
          }}
        >
          {manualSubmitting
            ? "กำลังบันทึก..."
            : manualDuplicateConfirmed
            ? "ยืนยันว่าไม่ซ้ำ — บันทึกเลย"
            : "บันทึก"}
        </button>
      </div>

      {message && <p style={{ fontSize: 13, color: "#D62828", marginBottom: 12 }}>{message}</p>}

      <div style={{ borderRadius: 16, border: "1px solid #0F6B3D26", backgroundColor: "#fff", padding: 16 }}>
        <h3 style={{ fontSize: 14, fontWeight: 700, color: "#3A2A18", margin: "0 0 4px" }}>🧾 รายการล่าสุด</h3>
        <p style={{ fontSize: 11, color: "#3A2A1873", margin: "0 0 10px" }}>เรียงตามที่เพิ่งบันทึกล่าสุดก่อน (แสดง {Math.min(40, (entries ?? []).length)} รายการ)</p>

        {loading && <p style={{ fontSize: 13, color: "#3A2A1866" }}>กำลังโหลด...</p>}
        {!loading && entries && entries.length === 0 && <p style={{ fontSize: 13, color: "#3A2A1866" }}>ยังไม่มีรายการ</p>}

        {!loading && entries && recentEntries.map((entry) => (
          <div key={entry.id} style={{ borderBottom: "1px solid #EFE9DA", padding: "10px 0" }}>
            {editingId === entry.id ? (
              <div>
                <label style={{ fontSize: 11, color: "#3A2A1880", display: "block", marginBottom: 3 }}>วันที่</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  style={{ ...dateInputStyle, marginBottom: 6, padding: "8px 10px", fontSize: 13, height: 38 }}
                />
                <label style={{ fontSize: 11, color: "#3A2A1880", display: "block", marginBottom: 3 }}>จำนวนเงิน (บาท)</label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  style={{ marginBottom: 6, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid #E8792F26", padding: "8px 10px", fontSize: 13 }}
                />
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 6 }}>
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      onClick={() => setEditCategory(c)}
                      style={{
                        fontSize: 11,
                        padding: "5px 10px",
                        borderRadius: 9999,
                        border: "none",
                        backgroundColor: editCategory === c ? "#8B3A2B" : "#3A2A180D",
                        color: editCategory === c ? "#FCEFC0" : "#3A2A18",
                      }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <label style={{ fontSize: 11, color: "#3A2A1880", display: "block", marginBottom: 3 }}>หมายเหตุ</label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  style={{ marginBottom: 8, width: "100%", boxSizing: "border-box", borderRadius: 8, border: "1px solid #E8792F26", padding: "8px 10px", fontSize: 13 }}
                />
                {entry.slip_image_url && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewingSlipError(false);
                      setViewingSlipUrl(`/api/expenses/slip?id=${entry.id}`);
                    }}
                    style={{
                      width: "100%",
                      marginBottom: 8,
                      borderRadius: 9999,
                      backgroundColor: "#3A2A180D",
                      color: "#3A2A18",
                      border: "1px solid #3A2A1822",
                      padding: "8px 12px",
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    🔍 ดูรูปสลิปใบนี้
                  </button>
                )}
                <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
                  <button
                    onClick={saveEdit}
                    disabled={editSubmitting}
                    style={{ flex: 1, borderRadius: 9999, backgroundColor: "#E8792F", padding: "8px 12px", fontSize: 12, fontWeight: 700, color: "#FCEFC0", border: "none", opacity: editSubmitting ? 0.5 : 1 }}
                  >
                    {editSubmitting ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}
                  </button>
                  <button
                    onClick={cancelEdit}
                    disabled={editSubmitting}
                    style={{ flex: 1, borderRadius: 9999, backgroundColor: "#fff", padding: "8px 12px", fontSize: 12, fontWeight: 600, color: "#3A2A18", border: "1px solid #E8792F26" }}
                  >
                    ยกเลิก
                  </button>
                </div>
                {editPendingDelete && (
                  <p style={{ fontSize: 11, fontWeight: 600, color: "#D62828", marginBottom: 6 }}>
                    แน่ใจนะครับ? ลบรายการนี้ทิ้งถาวร — กดอีกครั้งเพื่อยืนยัน
                  </p>
                )}
                <button
                  onClick={deleteEntry}
                  disabled={editSubmitting}
                  style={{ width: "100%", borderRadius: 9999, backgroundColor: "#D62828", padding: "8px 12px", fontSize: 12, fontWeight: 700, color: "#fff", border: "none", opacity: editSubmitting ? 0.5 : 1 }}
                >
                  {editPendingDelete ? "กดอีกครั้งเพื่อยืนยันลบ" : "ลบรายการนี้"}
                </button>
              </div>
            ) : (
              <div onClick={() => startEdit(entry)} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }}>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 13, color: "#3A2A18", margin: 0 }}>
                    {entry.category}{entry.source === "slip" ? " · 📷" : ""}
                  </p>
                  <p style={{ fontSize: 11, color: "#3A2A1873", margin: 0 }}>
                    {dayLabelTh(entry.expense_date.slice(0, 10))}{entry.note ? ` · ${entry.note}` : ""}
                  </p>
                  {isSuspicious(entry) && (
                    <p style={{ fontSize: 11, color: "#B45309", fontWeight: 600, margin: "2px 0 0" }}>
                      ⚠️ วันที่ดูแปลก (บันทึกเมื่อ {dayLabelTh(createdDayBangkok(entry.created_at))}) แตะเพื่อแก้
                    </p>
                  )}
                </div>
                <span style={{ fontSize: 14, fontWeight: 700, color: "#8B3A2B", flexShrink: 0 }}>
                  {formatRaw(Number(entry.amount))} บาท
                </span>
              </div>
            )}
          </div>
        ))}
      </div>
      {viewingSlipUrl && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 70,
            background: "rgba(58,42,24,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 400,
              backgroundColor: "#fff",
              borderRadius: 20,
              padding: 16,
              boxSizing: "border-box",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: "#3A2A18" }}>🧾 รูปสลิปหลักฐาน</span>
              <button
                type="button"
                onClick={() => setViewingSlipUrl(null)}
                style={{
                  borderRadius: 9999,
                  backgroundColor: "#3A2A1812",
                  color: "#3A2A18",
                  border: "none",
                  padding: "6px 14px",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                ปิด
              </button>
            </div>
            {viewingSlipError ? (
              <p style={{ fontSize: 13, color: "#D62828", textAlign: "center", padding: "24px 8px" }}>
                เปิดรูปสลิปไม่ได้ (อาจถูกลบไปแล้ว หรือสิทธิ์เข้าสู่ระบบหมดอายุ)
              </p>
            ) : (
              <div style={{ textAlign: "center" }}>
                <img
                  src={viewingSlipUrl}
                  alt="รูปสลิปหลักฐาน"
                  onError={() => setViewingSlipError(true)}
                  style={{
                    maxWidth: "100%",
                    maxHeight: "70vh",
                    borderRadius: 12,
                    objectFit: "contain",
                    display: "block",
                    margin: "0 auto",
                  }}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
