"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buildExpensesCsv } from "../lib/csvExport";
import {
  EXPENSE_CATEGORIES,
  cleanRecipientName,
  normalizeRecipientKey,
} from "../lib/slipParser";
import type { RememberedRecipient } from "../lib/recipientMemory";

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

const CATEGORIES = EXPENSE_CATEGORIES;
const PERSONAL_CATEGORY = "ส่วนตัว";
const LOCAL_RECIPIENTS_KEY = "sishere_recipient_memory_v1";
const MIN_GAP_BETWEEN_SLIPS_MS = 4000;
const THAI_MONTH_SHORT = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

// เวลาไทย (Bangkok) เสมอ ไม่ใช้ toISOString() เพราะนั่นคือเวลาสากล จะเพี้ยนวันตอนดึก
function todayBangkok(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function daysAgoBangkok(n: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(d);
}

function monthLabelTh(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11) return ym;
  return `${THAI_MONTH_SHORT[m]} ${y}`;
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
      reader.onload = () =>
        resolve({ base64: (reader.result as string).split(",")[1], mime: file.type || "image/jpeg" });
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
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(d);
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

// อ่าน/เขียนเจ้าประจำสำรองบนเครื่อง (เผื่อกรณีถัง Storage หรือตารางยังไม่พร้อม จะยังจำได้บนมือถือทันที)
function readLocalRecipients(): RememberedRecipient[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_RECIPIENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RememberedRecipient =>
        item &&
        typeof item.key === "string" &&
        typeof item.displayName === "string" &&
        typeof item.category === "string"
    );
  } catch {
    return [];
  }
}

function writeLocalRecipients(list: RememberedRecipient[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LOCAL_RECIPIENTS_KEY, JSON.stringify(list.slice(0, 500)));
  } catch {
    // ข้ามถ้าพื้นที่ localStorage เต็ม
  }
}

function mergeRecipientLists(
  serverList: RememberedRecipient[],
  localList: RememberedRecipient[]
): RememberedRecipient[] {
  const map = new Map<string, RememberedRecipient>();
  for (const item of [...localList, ...serverList]) {
    const prev = map.get(item.key);
    if (!prev || item.updatedAt > prev.updatedAt) {
      map.set(item.key, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

function findLocalRecipientMatch(
  list: RememberedRecipient[],
  recipientName: string | null | undefined
): RememberedRecipient | null {
  const cleaned = cleanRecipientName(recipientName);
  if (!cleaned) return null;
  const targetKey = normalizeRecipientKey(cleaned);
  if (!targetKey || targetKey.length < 2) return null;
  const exact = list.find((r) => r.key === targetKey);
  if (exact) return exact;
  if (targetKey.length >= 5) {
    return (
      list.find(
        (r) => r.key.length >= 5 && (targetKey.includes(r.key) || r.key.includes(targetKey))
      ) ?? null
    );
  }
  return null;
}

type PendingSlip = {
  amount: number | null;
  date: string | null;
  note: string | null;
  rawAiNote: string | null;
  recipientName: string | null;
  suggestedCategory: string | null;
  matchedRecipient: {
    key: string;
    displayName: string;
    category: string;
    note: string | null;
  } | null;
  slipImageUrl: string;
  dateWarning: string | null;
  aiProvider?: string;
};

export default function ExpenseTab() {
  const [entries, setEntries] = useState<ExpenseEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  // --- เจ้าประจำที่ระบบจำไว้ ---
  const [recipients, setRecipients] = useState<RememberedRecipient[]>([]);
  const recipientsRef = useRef<RememberedRecipient[]>([]);
  const [showRecipientsPanel, setShowRecipientsPanel] = useState(false);
  const [pendingDeleteRecipientKey, setPendingDeleteRecipientKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const lastUploadStartedAtRef = useRef<number>(0);

  // --- คิวอัปโหลดหลายรูปพร้อมกัน ---
  const queueRef = useRef<File[]>([]);
  const [uploadQueue, setUploadQueue] = useState<File[]>([]);
  const [queueTotal, setQueueTotal] = useState(0);
  const [retryFile, setRetryFile] = useState<File | null>(null);
  const queuePosition = queueTotal > 0 ? queueTotal - uploadQueue.length : 0;

  // --- popup ยืนยันหลังอัปโหลดสลิป (แสดงทีละรูป ทีละใบตามคิว) ---
  const [pendingSlip, setPendingSlip] = useState<PendingSlip | null>(null);
  const [slipDate, setSlipDate] = useState(todayBangkok());
  const [slipCategory, setSlipCategory] = useState(""); // ว่าง = AI เดาไม่ได้ ต้องเลือกเอง
  const [slipAmount, setSlipAmount] = useState("");
  const [slipNote, setSlipNote] = useState("");
  const [slipRememberRecipient, setSlipRememberRecipient] = useState(true);
  const [slipSplit, setSlipSplit] = useState(false);
  const [slipStoreAmount, setSlipStoreAmount] = useState("");
  const [slipSubmitting, setSlipSubmitting] = useState(false);
  const [slipDuplicateConfirmed, setSlipDuplicateConfirmed] = useState(false);

  // --- ฟอร์มบันทึกด้วยมือ ---
  const [manualDate, setManualDate] = useState(todayBangkok());
  const [manualAmount, setManualAmount] = useState("");
  const [manualCategory, setManualCategory] = useState<string>(CATEGORIES[0]);
  const [manualNote, setManualNote] = useState("");
  const [manualSplit, setManualSplit] = useState(false);
  const [manualStoreAmount, setManualStoreAmount] = useState("");
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [manualMessage, setManualMessage] = useState("");
  const [manualDuplicateConfirmed, setManualDuplicateConfirmed] = useState(false);

  // --- ค้นหาและตัวกรองรายการรายจ่ายย้อนหลัง ---
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMonth, setFilterMonth] = useState<string>("recent"); // "recent" | "all" | "YYYY-MM"
  const [filterCategory, setFilterCategory] = useState<string>("all"); // "all" | "business" | category
  const [visibleLimit, setVisibleLimit] = useState<number>(50);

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
    loadRecipients();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadEntries() {
    setLoading(true);
    setMessage("");
    try {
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

  async function loadRecipients() {
    const localList = readLocalRecipients();
    if (localList.length > 0) {
      recipientsRef.current = localList;
      setRecipients(localList);
    }
    try {
      const res = await fetch("/api/expenses/recipients", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && Array.isArray(data?.recipients)) {
        const merged = mergeRecipientLists(data.recipients, localList);
        recipientsRef.current = merged;
        setRecipients(merged);
        writeLocalRecipients(merged);
      }
    } catch {
      // ใช้ข้อมูลสำรองจากเครื่องต่อไปได้
    }
  }

  async function saveRememberedRecipient(displayName: string, category: string, note: string | null) {
    const cleaned = cleanRecipientName(displayName);
    if (!cleaned || !category) return;
    const key = normalizeRecipientKey(cleaned);
    if (!key || key.length < 2) return;

    const nowIso = new Date().toISOString();
    const existing = recipientsRef.current.find((r) => r.key === key);
    const localNext: RememberedRecipient = {
      key,
      displayName: cleaned,
      category,
      note: note?.trim() || null,
      updatedAt: nowIso,
      useCount: (existing?.useCount ?? 0) + 1,
    };

    // อัปเดตในเครื่องทันที เพื่อให้รูปถัดไปในคิวเดียวกันจำได้ทันทีไม่ต้องรอ
    const updatedList = [
      localNext,
      ...recipientsRef.current.filter((r) => r.key !== key),
    ];
    recipientsRef.current = updatedList;
    setRecipients(updatedList);
    writeLocalRecipients(updatedList);

    try {
      const res = await fetch("/api/expenses/recipients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          displayName: cleaned,
          category,
          note: note?.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.recipient) {
        const synced = [
          data.recipient as RememberedRecipient,
          ...recipientsRef.current.filter((r) => r.key !== key),
        ];
        recipientsRef.current = synced;
        setRecipients(synced);
        writeLocalRecipients(synced);
      }
    } catch {
      // ข้อมูลยังถูกเก็บไว้ในเครื่องแล้ว ไม่ทำให้การบันทึกรายจ่ายล้มเหลว
    }
  }

  async function deleteRememberedRecipient(key: string) {
    if (pendingDeleteRecipientKey !== key) {
      setPendingDeleteRecipientKey(key);
      return;
    }
    setPendingDeleteRecipientKey(null);
    const updatedList = recipientsRef.current.filter((r) => r.key !== key);
    recipientsRef.current = updatedList;
    setRecipients(updatedList);
    writeLocalRecipients(updatedList);
    try {
      await fetch(`/api/expenses/recipients?key=${encodeURIComponent(key)}`, {
        method: "DELETE",
        cache: "no-store",
      });
    } catch {
      // ลบจากเครื่องแล้ว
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

    setRetryFile(null);
    setQueueTotal(files.length);
    const [first, ...rest] = files;
    queueRef.current = rest;
    setUploadQueue(rest);
    await processFile(first);
  }

  // อ่าน 1 ไฟล์ด้วย AI แล้วเปิด popup ให้ยืนยัน (ยังไม่บันทึกจริง)
  async function processFile(file: File) {
    setUploading(true);
    setRetryFile(null);
    setMessage("");
    try {
      // เว้นจังหวะสั้นๆ ถ้ารูปก่อนหน้าเพิ่งส่งไปไม่ถึง 4 วินาที เพื่อกันชนลิมิตต่อนาทีของ Gemini แผนฟรี
      const elapsed = Date.now() - lastUploadStartedAtRef.current;
      if (lastUploadStartedAtRef.current > 0 && elapsed < MIN_GAP_BETWEEN_SLIPS_MS) {
        const waitMs = MIN_GAP_BETWEEN_SLIPS_MS - elapsed;
        setUploadStatusText("รอจังหวะสักครู่กันชนลิมิต AI ฟรี...");
        await new Promise((r) => setTimeout(r, waitMs));
      }

      setUploadStatusText("กำลังอ่านสลิป...");
      lastUploadStartedAtRef.current = Date.now();

      const prepared = await prepareImage(file);
      const res = await fetch("/api/expenses/upload-slip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ imageBase64: prepared.base64, mimeType: prepared.mime }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 429) {
          // ถูกลิมิตชั่วคราว — เก็บไฟล์นี้ไว้ให้กดลองใหม่ได้ทันที ไม่ต้องอัปโหลดใหม่ตั้งแต่ต้น
          setRetryFile(file);
          setMessage(
            data.error ??
              "ส่งรูปถี่เกินโควต้า AI ฟรี รอประมาณ 15 วินาทีแล้วกด 'ลองอ่านรูปนี้อีกครั้ง' ได้เลยครับ"
          );
          return;
        }
        setMessage("อ่านสลิปไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        await advanceQueue();
        return;
      }

      // ถ้าเซิร์ฟเวอร์ยังไม่เจอเจ้าประจำ ลองเทียบกับรายการเจ้าประจำในเครื่องด้วย
      const recipientName: string | null = data.recipientName ?? null;
      const localMatch = !data.matchedRecipient
        ? findLocalRecipientMatch(recipientsRef.current, recipientName)
        : null;

      const matchedRecipient = data.matchedRecipient ?? localMatch ?? null;
      const resolvedNote: string | null =
        data.note ?? (localMatch?.note ? localMatch.note : null);
      const resolvedCategory: string | null =
        data.suggestedCategory ?? (localMatch?.category ? localMatch.category : null);

      setPendingSlip({
        amount: data.amount,
        date: data.date,
        note: resolvedNote,
        rawAiNote: data.rawAiNote ?? null,
        recipientName,
        suggestedCategory: resolvedCategory,
        matchedRecipient,
        slipImageUrl: data.slipImageUrl,
        dateWarning: data.dateWarning ?? null,
        aiProvider: data.aiProvider,
      });
      setSlipDate(data.date ?? todayBangkok());
      setSlipCategory(resolvedCategory ?? "");
      setSlipAmount(data.amount != null ? String(data.amount) : "");
      setSlipNote(resolvedNote ?? "");
      setSlipRememberRecipient(Boolean(recipientName));
      setSlipSplit(false);
      setSlipStoreAmount("");
      setSlipDuplicateConfirmed(false);
    } catch {
      setMessage("อ่านสลิปไม่สำเร็จ ลองใหม่อีกครั้ง");
      await advanceQueue();
    } finally {
      setUploading(false);
      setUploadStatusText("");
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
    const finalNote = slipNote.trim() || null;
    try {
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          expenseDate: slipDate,
          amount: amountToSave,
          category: slipCategory,
          note: finalNote,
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

      // จำชื่อผู้รับโอนไว้เป็นเจ้าประจำ ถ้าเจ้าของร้านติ๊กเลือกไว้
      if (slipRememberRecipient && pendingSlip.recipientName) {
        await saveRememberedRecipient(pendingSlip.recipientName, slipCategory, finalNote);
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
        cache: "no-store",
        body: JSON.stringify({
          expenseDate: manualDate,
          amount: amountToSave,
          category: manualCategory,
          note: manualNote.trim() || null,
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
        cache: "no-store",
        body: JSON.stringify({
          id: editingId,
          expenseDate: editDate,
          amount: Number(editAmount),
          category: editCategory,
          note: editNote.trim() || null,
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
      const res = await fetch(`/api/expenses?id=${editingId}`, {
        method: "DELETE",
        cache: "no-store",
      });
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

  // เดือนทั้งหมดที่มีข้อมูล (เรียงล่าสุดขึ้นก่อน)
  const availableMonths = useMemo(() => {
    const set = new Set<string>([thisMonthPrefix]);
    for (const e of entries ?? []) {
      const ym = String(e.expense_date ?? "").slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) set.add(ym);
    }
    return Array.from(set).sort((a, b) => (a < b ? 1 : -1));
  }, [entries, thisMonthPrefix]);

  // กรองรายการตามช่องค้นหา + เดือน + หมวด
  const isFilterActive =
    searchQuery.trim().length > 0 || filterMonth !== "recent" || filterCategory !== "all";

  const filteredEntries = useMemo(() => {
    const all = entries ?? [];
    const q = searchQuery.trim().toLowerCase();

    const matched = all.filter((e) => {
      if (filterMonth !== "recent" && filterMonth !== "all") {
        if (e.expense_date.slice(0, 7) !== filterMonth) return false;
      }
      if (filterCategory === "business") {
        if (e.category === PERSONAL_CATEGORY) return false;
      } else if (filterCategory !== "all") {
        if (e.category !== filterCategory) return false;
      }
      if (q) {
        const haystack = [
          e.note ?? "",
          e.category ?? "",
          e.expense_date.slice(0, 10),
          dayLabelTh(e.expense_date.slice(0, 10)),
          String(e.amount),
          e.source === "slip" ? "สลิป" : "มือ",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    // โหมด "ล่าสุด" เรียงตามเวลาที่บันทึก เพื่อให้ของที่เพิ่งบันทึกโผล่บนสุดเสมอแม้วันที่จะผิด
    // โหมดดูตามเดือน/ทั้งหมด เรียงตามวันที่ของรายการล่าสุดขึ้นก่อน
    if (filterMonth === "recent") {
      return [...matched].sort((a, b) =>
        a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : b.id - a.id
      );
    }
    return [...matched].sort((a, b) =>
      a.expense_date < b.expense_date
        ? 1
        : a.expense_date > b.expense_date
        ? -1
        : a.created_at < b.created_at
        ? 1
        : -1
    );
  }, [entries, searchQuery, filterMonth, filterCategory]);

  const displayedEntries =
    filterMonth === "recent" && !searchQuery.trim() && filterCategory === "all"
      ? filteredEntries.slice(0, 40)
      : filteredEntries.slice(0, visibleLimit);

  const filteredStoreSum = filteredEntries
    .filter((e) => e.category !== PERSONAL_CATEGORY)
    .reduce((s, e) => s + Number(e.amount), 0);
  const filteredPersonalSum = filteredEntries
    .filter((e) => e.category === PERSONAL_CATEGORY)
    .reduce((s, e) => s + Number(e.amount), 0);
  const filteredTotalSum = filteredStoreSum + filteredPersonalSum;

  // ดาวน์โหลดไฟล์ CSV/Excel รายจ่าย
  function handleExportExpensesCsv() {
    let targetRows: ExpenseEntry[];
    let periodLabel: string;
    let fileSuffix: string;

    if (filterMonth === "recent" && !searchQuery.trim() && filterCategory === "all") {
      // ถ้ายังไม่กรองอะไรเลย ให้ส่งออก "เดือนนี้" เพื่อความพร้อมใช้งานทำบัญชีทันที
      targetRows = monthEntries;
      periodLabel = `เดือน ${monthLabelTh(thisMonthPrefix)}`;
      fileSuffix = thisMonthPrefix;
    } else {
      targetRows = filteredEntries;
      const monthPart =
        filterMonth === "all" || filterMonth === "recent"
          ? "ทุกเดือน"
          : `เดือน ${monthLabelTh(filterMonth)}`;
      const catPart =
        filterCategory === "all"
          ? ""
          : filterCategory === "business"
          ? " (เฉพาะรายจ่ายร้าน)"
          : ` (หมวด ${filterCategory})`;
      const searchPart = searchQuery.trim() ? ` ค้นหา "${searchQuery.trim()}"` : "";
      periodLabel = `${monthPart}${catPart}${searchPart}`;
      fileSuffix =
        filterMonth !== "all" && filterMonth !== "recent"
          ? filterMonth
          : `ทั้งหมด-${today}`;
    }

    const csv = buildExpensesCsv(targetRows, periodLabel);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sishere-รายจ่าย-${fileSuffix}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // วันที่ของรายการห่างจากวันที่บันทึกมากผิดปกติ (หรืออยู่ในอนาคต) = น่าจะอ่านวันที่ผิด
  function isSuspicious(e: ExpenseEntry): boolean {
    const diff = diffDaysYMD(createdDayBangkok(e.created_at), e.expense_date.slice(0, 10));
    return diff > 10 || diff < 0;
  }

  const exportButtonLabel =
    filterMonth === "recent" && !searchQuery.trim() && filterCategory === "all"
      ? `📊 โหลดตารางรายจ่ายเดือนนี้ (${monthLabelTh(thisMonthPrefix)}) (.csv)`
      : filterMonth !== "recent" && filterMonth !== "all" && !searchQuery.trim() && filterCategory === "all"
      ? `📊 โหลดตารางรายจ่าย ${monthLabelTh(filterMonth)} (.csv)`
      : `📊 โหลดตารางที่กรองไว้ (${filteredEntries.length} รายการ) (.csv)`;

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
            ? `${uploadStatusText || "กำลังอ่านสลิป..."} (${queuePosition}/${queueTotal})`
            : uploadStatusText || "กำลังอ่านสลิป..."
          : "📷 ถ่ายรูปสลิป / อัปโหลด (เลือกได้หลายรูป)"}
      </button>

      {retryFile && !uploading && (
        <div
          style={{
            borderRadius: 14,
            border: "1px solid #D9770644",
            backgroundColor: "#FEF3C7",
            padding: 12,
            marginBottom: 14,
          }}
        >
          <p style={{ fontSize: 12.5, fontWeight: 700, color: "#92400E", margin: "0 0 8px" }}>
            ⏳ {message || "ส่งรูปถี่เกินโควต้า AI ฟรี รอสักครู่แล้วกดลองใหม่ได้เลยครับ"}
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              onClick={() => processFile(retryFile)}
              style={{
                flex: 1,
                borderRadius: 9999,
                backgroundColor: "#E8792F",
                color: "#FCEFC0",
                border: "none",
                padding: "9px 12px",
                fontSize: 12.5,
                fontWeight: 700,
              }}
            >
              🔄 ลองอ่านรูปนี้อีกครั้ง
            </button>
            <button
              type="button"
              onClick={async () => {
                setRetryFile(null);
                setMessage("");
                await advanceQueue();
              }}
              style={{
                borderRadius: 9999,
                backgroundColor: "#fff",
                color: "#3A2A18",
                border: "1px solid #3A2A1822",
                padding: "9px 14px",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              ข้ามรูปนี้
            </button>
          </div>
        </div>
      )}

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
            style={{ width: "100%", maxHeight: "88vh", overflowY: "auto", background: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: "#3A2A18", margin: 0 }}>ยืนยันรายการจากสลิป</h3>
              {queueTotal > 1 && (
                <span style={{ fontSize: 12, color: "#3A2A1899", fontWeight: 600 }}>
                  รูปที่ {queuePosition} / {queueTotal}
                </span>
              )}
            </div>

            {pendingSlip.recipientName && (
              <div
                style={{
                  borderRadius: 10,
                  backgroundColor: pendingSlip.matchedRecipient ? "#EDF7F1" : "#3A2A180A",
                  border: pendingSlip.matchedRecipient ? "1px solid #0F6B3D33" : "1px solid #3A2A1814",
                  padding: "8px 10px",
                  marginBottom: 10,
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "#3A2A18" }}>
                  👤 ผู้รับโอน: {pendingSlip.recipientName}
                </div>
                {pendingSlip.matchedRecipient && (
                  <div style={{ fontSize: 11, color: "#0F6B3D", marginTop: 2, fontWeight: 600 }}>
                    ✨ จำจากเจ้าประจำ — เติมหมวด{pendingSlip.matchedRecipient.note ? "และหมายเหตุ" : ""}ให้อัตโนมัติแล้ว (แก้ได้ก่อนบันทึก)
                  </div>
                )}
              </div>
            )}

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
                  marginBottom: 12,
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
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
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

            <label style={{ fontSize: 12, color: "#3A2A1880", display: "block", marginBottom: 4 }}>
              หมายเหตุ (แก้หรือพิมพ์เพิ่มได้ทันที)
            </label>
            <input
              type="text"
              value={slipNote}
              onChange={(e) => setSlipNote(e.target.value)}
              placeholder="เช่น ซื้อหมู / ค่าแก๊ส / ส่วนตัว"
              style={{
                marginBottom: pendingSlip.recipientName ? 10 : 14,
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 8,
                border: "1px solid #E8792F26",
                padding: "10px 12px",
                fontSize: 14,
              }}
            />

            {pendingSlip.recipientName && (
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  marginBottom: 14,
                  padding: "9px 12px",
                  borderRadius: 10,
                  backgroundColor: "#0F6B3D0F",
                  cursor: "pointer",
                }}
              >
                <span style={{ fontSize: 12, color: "#0F6B3D", fontWeight: 600 }}>
                  💾 จำเจ้าประจำนี้ไว้ (คราวหน้าเติมหมวด+หมายเหตุให้อัตโนมัติ)
                </span>
                <input
                  type="checkbox"
                  checked={slipRememberRecipient}
                  onChange={(e) => setSlipRememberRecipient(e.target.checked)}
                  style={{ width: 18, height: 18, flexShrink: 0 }}
                />
              </label>
            )}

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
              type="button"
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

      {/* กล่องพับได้: เจ้าประจำที่ระบบจำไว้ */}
      {recipients.length > 0 && (
        <div style={{ borderRadius: 16, border: "1px solid #0F6B3D26", backgroundColor: "#fff", padding: "12px 16px", marginBottom: 16 }}>
          <button
            type="button"
            onClick={() => {
              setShowRecipientsPanel((v) => !v);
              setPendingDeleteRecipientKey(null);
            }}
            style={{
              width: "100%",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              background: "none",
              border: "none",
              padding: 0,
              fontSize: 13,
              fontWeight: 700,
              color: "#3A2A18",
            }}
          >
            <span>⭐ เจ้าประจำที่ระบบจำไว้ ({recipients.length} ราย)</span>
            <span style={{ fontSize: 12, color: "#3A2A1880" }}>
              {showRecipientsPanel ? "ซ่อน ▲" : "ดู/จัดการ ▼"}
            </span>
          </button>
          {showRecipientsPanel && (
            <div style={{ marginTop: 10 }}>
              <p style={{ fontSize: 11, color: "#3A2A1873", margin: "0 0 8px" }}>
                โอนหาชื่อเหล่านี้รอบหน้า ระบบจะเลือกหมวดและเติมหมายเหตุให้อัตโนมัติแม้ไม่พิมพ์บันทึกช่วยจำ
              </p>
              {recipients.map((r) => (
                <div
                  key={r.key}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 0",
                    borderTop: "1px solid #EFE9DA",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "#3A2A18" }}>
                      {r.displayName}
                    </div>
                    <div style={{ fontSize: 11, color: "#3A2A1880" }}>
                      {r.category}{r.note ? ` · ${r.note}` : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteRememberedRecipient(r.key)}
                    style={{
                      flexShrink: 0,
                      borderRadius: 9999,
                      border: pendingDeleteRecipientKey === r.key ? "none" : "1px solid #D6282844",
                      backgroundColor: pendingDeleteRecipientKey === r.key ? "#D62828" : "#fff",
                      color: pendingDeleteRecipientKey === r.key ? "#fff" : "#D62828",
                      fontSize: 11,
                      fontWeight: 600,
                      padding: "4px 10px",
                    }}
                  >
                    {pendingDeleteRecipientKey === r.key ? "ยืนยันลบ" : "ลบ"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {message && !retryFile && <p style={{ fontSize: 13, color: "#D62828", marginBottom: 12 }}>{message}</p>}

      <div style={{ borderRadius: 16, border: "1px solid #0F6B3D26", backgroundColor: "#fff", padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <h3 style={{ fontSize: 14, fontWeight: 700, color: "#3A2A18", margin: 0 }}>
            🧾 รายการรายจ่าย
          </h3>
          {isFilterActive && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setFilterMonth("recent");
                setFilterCategory("all");
                setVisibleLimit(50);
              }}
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                color: "#8B3A2B",
                backgroundColor: "#8B3A2B12",
                border: "none",
                borderRadius: 9999,
                padding: "4px 10px",
              }}
            >
              ล้างตัวกรอง
            </button>
          )}
        </div>

        {/* ช่องค้นหา */}
        <div style={{ position: "relative", marginBottom: 8 }}>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setVisibleLimit(50);
            }}
            placeholder="🔍 ค้นหาหมายเหตุ หมวด หรือยอดเงิน..."
            style={{
              width: "100%",
              boxSizing: "border-box",
              borderRadius: 10,
              border: "1px solid #E8792F26",
              backgroundColor: "#FAF7F2",
              padding: searchQuery ? "9px 34px 9px 12px" : "9px 12px",
              fontSize: 13,
              color: "#3A2A18",
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="ล้างคำค้นหา"
              style={{
                position: "absolute",
                right: 8,
                top: "50%",
                transform: "translateY(-50%)",
                width: 22,
                height: 22,
                borderRadius: 9999,
                border: "none",
                backgroundColor: "#3A2A181A",
                color: "#3A2A18",
                fontSize: 12,
                fontWeight: 700,
              }}
            >
              ×
            </button>
          )}
        </div>

        {/* ตัวกรองเดือน + หมวด (2 ช่องเรียงข้างกัน) */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
          <select
            value={filterMonth}
            onChange={(e) => {
              setFilterMonth(e.target.value);
              setVisibleLimit(50);
            }}
            style={{
              width: "100%",
              minWidth: 0,
              boxSizing: "border-box",
              borderRadius: 10,
              border: "1px solid #E8792F26",
              backgroundColor: "#FAF7F2",
              padding: "8px 10px",
              fontSize: 12.5,
              color: "#3A2A18",
            }}
          >
            <option value="recent">ล่าสุด (40 รายการ)</option>
            <option value="all">ทุกเดือนทั้งหมด</option>
            {availableMonths.map((ym) => (
              <option key={ym} value={ym}>
                {monthLabelTh(ym)}{ym === thisMonthPrefix ? " (เดือนนี้)" : ""}
              </option>
            ))}
          </select>

          <select
            value={filterCategory}
            onChange={(e) => {
              setFilterCategory(e.target.value);
              setVisibleLimit(50);
            }}
            style={{
              width: "100%",
              minWidth: 0,
              boxSizing: "border-box",
              borderRadius: 10,
              border: "1px solid #E8792F26",
              backgroundColor: "#FAF7F2",
              padding: "8px 10px",
              fontSize: 12.5,
              color: "#3A2A18",
            }}
          >
            <option value="all">ทุกหมวด</option>
            <option value="business">เฉพาะรายจ่ายร้าน</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* ปุ่มโหลด CSV/Excel */}
        <button
          type="button"
          onClick={handleExportExpensesCsv}
          disabled={loading || !entries}
          style={{
            width: "100%",
            marginBottom: 10,
            borderRadius: 9999,
            border: "1.5px solid #0F6B3D",
            backgroundColor: "#fff",
            color: "#0F6B3D",
            padding: "9px 14px",
            fontSize: 12.5,
            fontWeight: 700,
            opacity: loading || !entries ? 0.5 : 1,
          }}
        >
          {exportButtonLabel}
        </button>

        {/* แถบสรุปจำนวนและยอดรวม */}
        {!loading && entries && (
          <div
            style={{
              borderRadius: 10,
              backgroundColor: "#FAF7F2",
              padding: "8px 10px",
              marginBottom: 8,
              fontSize: 11.5,
              color: "#3A2A1899",
            }}
          >
            {isFilterActive ? (
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>พบ {filteredEntries.length} รายการ</span>
                  <span style={{ fontWeight: 700, color: "#3A2A18" }}>
                    รวม {formatRaw(filteredTotalSum)} บาท
                  </span>
                </div>
                {filteredStoreSum > 0 && filteredPersonalSum > 0 && (
                  <div style={{ fontSize: 10.5, marginTop: 2 }}>
                    รายจ่ายร้าน {formatRaw(filteredStoreSum)} บ. · ส่วนตัว {formatRaw(filteredPersonalSum)} บ.
                  </div>
                )}
              </div>
            ) : (
              <span>
                เรียงตามที่เพิ่งบันทึกล่าสุดก่อน (แสดง {displayedEntries.length} จาก {entries.length} รายการ — เลือกเดือนหรือค้นหาด้านบนเพื่อดูย้อนหลังได้)
              </span>
            )}
          </div>
        )}

        {loading && <p style={{ fontSize: 13, color: "#3A2A1866" }}>กำลังโหลด...</p>}
        {!loading && entries && displayedEntries.length === 0 && (
          <p style={{ fontSize: 13, color: "#3A2A1866" }}>
            {isFilterActive ? "ไม่พบรายการที่ตรงกับเงื่อนไข" : "ยังไม่มีรายการ"}
          </p>
        )}

        {!loading && entries && displayedEntries.map((entry) => (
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
                      type="button"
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

        {!loading &&
          isFilterActive &&
          filteredEntries.length > displayedEntries.length && (
            <button
              type="button"
              onClick={() => setVisibleLimit((n) => n + 50)}
              style={{
                width: "100%",
                marginTop: 12,
                borderRadius: 9999,
                border: "1px solid #3A2A1822",
                backgroundColor: "#FAF7F2",
                color: "#3A2A18",
                padding: "9px 14px",
                fontSize: 12.5,
                fontWeight: 600,
              }}
            >
              ดูเพิ่มอีก {Math.min(50, filteredEntries.length - displayedEntries.length)} รายการ (เหลือ {filteredEntries.length - displayedEntries.length} รายการ)
            </button>
          )}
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
