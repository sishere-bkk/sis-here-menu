"use client";

import { useEffect, useState } from "react";
import {
  CHANNEL_STYLES,
  MANUAL_CHANNEL_LIST,
  type ManualChannel,
} from "../lib/channels";

type OrderRow = {
  id: number;
  created_at: string;
  total_amount: number | null;
  platform_order_no: string | null;
  status: string;
  fee?: number | null;
};

type ReconciledInRange = {
  count: number;
  keyedTotal: number;
  feeTotal: number;
  impliedActualReceived: number;
};

type ThaiChuayThaiEntry = {
  id: string;
  entry_date: string;
  amount: number;
  note: string | null;
};

// เวลาไทย (Bangkok) เสมอ ไม่ใช้ toISOString() เพราะนั่นคือเวลาสากล จะเพี้ยนวันตอนหลังเที่ยงคืน
function todayBangkok(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function formatOrderTimeBangkok(iso: string): string {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

// ช่องเลือกวันที่แบบกันล้นจอบน iPhone
const dateInputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box",
  borderRadius: 8,
  WebkitAppearance: "none",
  appearance: "none",
  border: "1px solid #E8792F26",
  backgroundColor: "#ffffff",
  padding: "10px 12px",
  fontSize: 14,
  height: 42,
};

// แสดงตัวเลขดิบตามจริง ไม่ปัดเศษ (คั่นหลักพันด้วย comma ให้อ่านง่าย)
function formatRaw(value: number) {
  return value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export default function ReconcileTab() {
  const [channel, setChannel] = useState<"grab" | "lineman" | "thaichuaythai">("grab");
  // โหมดดูของที่ "ยังไม่กระทบยอด" (ปกติ) หรือ "กระทบยอดไปแล้ว" (ไว้เช็ค/แก้/ยกเลิก)
  const [viewMode, setViewMode] = useState<"unreconciled" | "reconciled">("unreconciled");

  // --- Grab / LINE MAN ปกติ ---
  const [from, setFrom] = useState(todayBangkok());
  const [to, setTo] = useState(todayBangkok());
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [keyedTotal, setKeyedTotal] = useState(0);
  const [feeTotal, setFeeTotal] = useState(0);
  const [reconciledInRange, setReconciledInRange] = useState<ReconciledInRange | null>(null);
  const [actualReceived, setActualReceived] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  // ยืนยัน 2 ขั้นในหน้าเว็บเอง แทนการพึ่ง window.confirm() ของเบราว์เซอร์
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);

  // --- จัดการออเดอร์ค้าง / ย้ายช่องทาง / รวมยอดเข้าชุดเดิม ---
  const [showOrderList, setShowOrderList] = useState(false);
  const [mergeActualInput, setMergeActualInput] = useState("");
  const [pendingMerge, setPendingMerge] = useState(false);

  // ปรับยอดรับจริงของชุดที่กระทบยอดไปแล้ว (ไม่ต้องกดยกเลิกทั้งหมด)
  const [showReconciledEdit, setShowReconciledEdit] = useState(false);
  const [reconciledNewActual, setReconciledNewActual] = useState("");
  const [pendingReconciledUpdate, setPendingReconciledUpdate] = useState(false);

  // ย้ายช่องทางรายบิล
  const [movingOrderId, setMovingOrderId] = useState<number | null>(null);
  const [moveTargetChannel, setMoveTargetChannel] = useState<ManualChannel>("lineman");
  const [pendingMoveConfirm, setPendingMoveConfirm] = useState(false);

  // ปิดยอดเฉพาะบิลค้าง 1 บิล
  const [settlingOrderId, setSettlingOrderId] = useState<number | null>(null);
  const [singleActualInput, setSingleActualInput] = useState("");
  const [pendingSingleMode, setPendingSingleMode] = useState<"zero_fee" | "actual_received" | null>(
    null
  );

  // --- ไทยช่วยไทย (สมุดจด) ---
  const [tctEntries, setTctEntries] = useState<ThaiChuayThaiEntry[] | null>(null);
  const [tctTotal, setTctTotal] = useState(0);
  const [tctDate, setTctDate] = useState(todayBangkok());
  const [tctAmount, setTctAmount] = useState("");
  const [tctNote, setTctNote] = useState("");
  const [tctLoading, setTctLoading] = useState(false);
  const [tctSubmitting, setTctSubmitting] = useState(false);
  const [tctMessage, setTctMessage] = useState("");

  // แก้ไขรายการไทยช่วยไทยที่เคยบันทึกไว้แล้ว (วันที่/ยอด/โน้ตผิด)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editPendingDelete, setEditPendingDelete] = useState(false);

  useEffect(() => {
    if (channel === "thaichuaythai") loadThaiChuayThai();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel]);

  function resetInlineStates() {
    setPendingConfirm(false);
    setPendingCancel(false);
    setPendingMerge(false);
    setPendingReconciledUpdate(false);
    setShowReconciledEdit(false);
    setMovingOrderId(null);
    setPendingMoveConfirm(false);
    setSettlingOrderId(null);
    setSingleActualInput("");
    setPendingSingleMode(null);
  }

  async function loadOrders(keepMessage = false) {
    setLoading(true);
    if (!keepMessage) setMessage("");
    setOrders(null);
    setReconciledInRange(null);
    resetInlineStates();
    const effectiveTo = channel === "grab" ? from : to;
    try {
      const res = await fetch(
        `/api/reconcile?channel=${channel}&from=${from}&to=${effectiveTo}&mode=${viewMode}`,
        { cache: "no-store" }
      );
      const data = await res.json();
      if (!res.ok) {
        setMessage("โหลดไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      const list = (data.orders ?? []) as OrderRow[];
      const kTotal = Number(data.keyedTotal ?? 0);
      const fTotal = Number(data.feeTotal ?? 0);
      const recRange = (data.reconciledInRange ?? null) as ReconciledInRange | null;

      setOrders(list);
      setKeyedTotal(kTotal);
      setFeeTotal(fTotal);
      setReconciledInRange(recRange);
      setMergeActualInput(recRange ? String(recRange.impliedActualReceived) : "");
      setReconciledNewActual(String(Math.max(0, kTotal - fTotal)));
      // ถ้ามีบิลค้างไม่เกิน 5 บิล เปิดรายชื่อให้ดูเลย (โดยเฉพาะตอนมีบิลค้าง 1-2 บิลหลังย้ายช่องทาง)
      setShowOrderList(list.length > 0 && list.length <= 5);
    } catch {
      setMessage("โหลดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setLoading(false);
    }
  }

  async function submitReconcile() {
    if (!actualReceived) {
      setMessage("กรอกยอดที่ได้รับจริงก่อนครับ");
      return;
    }
    // คลิกแรก: แค่เข้าสู่โหมด "รอยืนยัน" ยังไม่บันทึกจริง ต้องกดปุ่มซ้ำอีกครั้งเพื่อยืนยัน
    if (!pendingConfirm) {
      setPendingConfirm(true);
      setMessage("");
      return;
    }
    setSubmitting(true);
    setMessage("");
    const effectiveTo = channel === "grab" ? from : to;
    try {
      const res = await fetch("/api/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          from,
          to: effectiveTo,
          actualReceived: Number(actualReceived),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setMessage(
        `กระทบยอดสำเร็จ ${data.ordersUpdated} ออเดอร์ (ค่าคอมมิชชั่นรวม ${formatRaw(data.totalFee)} บาท)`
      );
      setOrders(null);
      setReconciledInRange(null);
      setActualReceived("");
    } catch {
      setMessage("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingConfirm(false);
    }
  }

  // รวมบิลค้างเข้าชุดที่เคยกระทบยอดแล้วในช่วงนี้ (ไม่ต้องยกเลิกของเก่าแล้วทำใหม่!)
  async function mergeLeftoverIntoReconciled() {
    if (!reconciledInRange) return;
    const actualNum = Number(mergeActualInput);
    if (mergeActualInput === "" || !Number.isFinite(actualNum) || actualNum < 0) {
      setMessage("กรอกยอดรับจริงรวมให้ถูกต้องก่อนครับ");
      return;
    }
    if (!pendingMerge) {
      setPendingMerge(true);
      setMessage("");
      return;
    }
    setSubmitting(true);
    setMessage("");
    const effectiveTo = channel === "grab" ? from : to;
    try {
      const res = await fetch("/api/reconcile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "merge_into_reconciled",
          channel,
          from,
          to: effectiveTo,
          actualReceived: actualNum,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("รวมยอดไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setMessage(
        `✅ รวม ${data.newlySettled} บิลค้างเข้าชุดเดิมเรียบร้อย (ทั้งหมด ${data.ordersUpdated} บิล · ค่าคอมรวมใหม่ ${formatRaw(data.totalFee)} บาท)`
      );
      setOrders(null);
      setReconciledInRange(null);
    } catch {
      setMessage("รวมยอดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingMerge(false);
    }
  }

  // ปรับยอดรับจริงของชุดที่กระทบยอดแล้วใหม่ในหน้าเดียว (ไม่ต้องกดยกเลิกทั้งหมด)
  async function updateReconciledActual() {
    const actualNum = Number(reconciledNewActual);
    if (reconciledNewActual === "" || !Number.isFinite(actualNum) || actualNum < 0) {
      setMessage("กรอกยอดรับจริงให้ถูกต้องก่อนครับ");
      return;
    }
    if (!pendingReconciledUpdate) {
      setPendingReconciledUpdate(true);
      setMessage("");
      return;
    }
    setSubmitting(true);
    setMessage("");
    const effectiveTo = channel === "grab" ? from : to;
    try {
      const res = await fetch("/api/reconcile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_reconciled_amount",
          channel,
          from,
          to: effectiveTo,
          actualReceived: actualNum,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("ปรับยอดไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setMessage(
        `✅ ปรับค่าคอมใหม่ให้ทั้ง ${data.ordersUpdated} ออเดอร์แล้ว (ค่าคอมรวมใหม่ ${formatRaw(data.totalFee)} บาท)`
      );
      await loadOrders(true);
    } catch {
      setMessage("ปรับยอดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingReconciledUpdate(false);
    }
  }

  // ย้ายช่องทางของออเดอร์จากหน้าเช็กยอดเดลิเวอรี่โดยตรง
  function openMoveOrder(order: OrderRow) {
    if (movingOrderId === order.id) {
      setMovingOrderId(null);
      setPendingMoveConfirm(false);
      return;
    }
    setMovingOrderId(order.id);
    setMoveTargetChannel(channel === "grab" ? "lineman" : "grab");
    setPendingMoveConfirm(false);
    setSettlingOrderId(null);
    setPendingSingleMode(null);
  }

  async function confirmMoveOrder(orderId: number) {
    if (moveTargetChannel === channel) {
      setMovingOrderId(null);
      return;
    }
    if (!pendingMoveConfirm) {
      setPendingMoveConfirm(true);
      return;
    }
    setSubmitting(true);
    setMessage("");
    try {
      const res = await fetch("/api/reconcile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change_channel",
          orderId,
          newChannel: moveTargetChannel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("ย้ายช่องทางไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      const targetLabel = CHANNEL_STYLES[moveTargetChannel].label;
      setMessage(
        moveTargetChannel === "store"
          ? `✅ ย้ายออเดอร์ #${orderId} ไปเป็น "หน้าร้าน" แล้ว (ตัดค่าคอมเดลิเวอรี่ออกเรียบร้อย)`
          : `✅ ย้ายออเดอร์ #${orderId} ไปฝั่ง "${targetLabel}" แล้ว — สลับไปแท็บ ${targetLabel} เพื่อปิดยอดบิลนี้ได้เลย`
      );
      await loadOrders(true);
    } catch {
      setMessage("ย้ายช่องทางไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingMoveConfirm(false);
    }
  }

  // ปิดยอดเฉพาะบิลค้าง 1 บิล (ค่าคอม 0 บาท หรือระบุยอดรับจริงของบิลนั้น)
  function openSettleSingle(order: OrderRow) {
    if (settlingOrderId === order.id) {
      setSettlingOrderId(null);
      setPendingSingleMode(null);
      setSingleActualInput("");
      return;
    }
    setSettlingOrderId(order.id);
    setSingleActualInput("");
    setPendingSingleMode(null);
    setMovingOrderId(null);
    setPendingMoveConfirm(false);
  }

  async function submitSettleSingle(
    order: OrderRow,
    mode: "zero_fee" | "actual_received"
  ) {
    if (mode === "actual_received") {
      const num = Number(singleActualInput);
      if (singleActualInput === "" || !Number.isFinite(num) || num < 0) {
        setMessage("กรอกยอดที่ได้รับจริงของบิลนี้ก่อนครับ");
        return;
      }
    }
    if (pendingSingleMode !== mode) {
      setPendingSingleMode(mode);
      setMessage("");
      return;
    }
    setSubmitting(true);
    setMessage("");
    try {
      const res = await fetch("/api/reconcile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settle_single",
          orderId: order.id,
          mode,
          actualReceived: mode === "actual_received" ? Number(singleActualInput) : 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage("ปิดยอดบิลนี้ไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setMessage(
        mode === "zero_fee"
          ? `✅ ปิดสถานะค้างออเดอร์ #${order.id} เรียบร้อยแล้ว (ค่าคอม 0 บาท)`
          : `✅ ปิดยอดออเดอร์ #${order.id} เรียบร้อยแล้ว (ค่าคอม ${formatRaw(Number(data.fee ?? 0))} บาท)`
      );
      await loadOrders(true);
    } catch {
      setMessage("ปิดยอดบิลนี้ไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingSingleMode(null);
    }
  }

  // ยกเลิกกระทบยอดของช่องทาง+ช่วงวันที่ที่เลือกไว้ (เฉพาะช่วงนี้เท่านั้น ไม่กระทบช่วงอื่น)
  async function cancelReconcile() {
    if (!pendingCancel) {
      setPendingCancel(true);
      setMessage("");
      return;
    }
    setSubmitting(true);
    setMessage("");
    const effectiveTo = channel === "grab" ? from : to;
    try {
      const res = await fetch(
        `/api/reconcile?channel=${channel}&from=${from}&to=${effectiveTo}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) {
        setMessage("ยกเลิกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setMessage(`ยกเลิกกระทบยอดแล้ว ${data.ordersReset} ออเดอร์ กลับเป็น "ยังไม่กระทบยอด"`);
      setOrders(null);
    } catch {
      setMessage("ยกเลิกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingCancel(false);
    }
  }

  async function loadThaiChuayThai() {
    setTctLoading(true);
    setTctMessage("");
    try {
      const res = await fetch("/api/thai-chuay-thai", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setTctMessage("โหลดไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setTctEntries(data.entries ?? []);
      setTctTotal(data.total ?? 0);
    } catch {
      setTctMessage("โหลดไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setTctLoading(false);
    }
  }

  async function submitThaiChuayThai() {
    if (!tctAmount) {
      setTctMessage("กรอกจำนวนเงินก่อนครับ");
      return;
    }
    setTctSubmitting(true);
    setTctMessage("");
    try {
      const res = await fetch("/api/thai-chuay-thai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryDate: tctDate,
          amount: Number(tctAmount),
          note: tctNote || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTctMessage("บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setTctAmount("");
      setTctNote("");
      loadThaiChuayThai();
    } catch {
      setTctMessage("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setTctSubmitting(false);
    }
  }

  // เปิดฟอร์มแก้ไขรายการที่เลือก (เติมค่าเดิมลงในฟอร์มให้)
  function startEdit(entry: ThaiChuayThaiEntry) {
    setEditingId(entry.id);
    setEditDate(entry.entry_date.slice(0, 10));
    setEditAmount(String(entry.amount));
    setEditNote(entry.note ?? "");
    setEditPendingDelete(false);
    setTctMessage("");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditPendingDelete(false);
  }

  async function saveEdit() {
    if (!editingId || !editDate || !editAmount) {
      setTctMessage("กรอกวันที่และจำนวนเงินก่อนครับ");
      return;
    }
    setEditSubmitting(true);
    setTctMessage("");
    try {
      const res = await fetch("/api/thai-chuay-thai", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingId,
          entryDate: editDate,
          amount: Number(editAmount),
          note: editNote || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTctMessage("แก้ไขไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setEditingId(null);
      loadThaiChuayThai();
    } catch {
      setTctMessage("แก้ไขไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setEditSubmitting(false);
    }
  }

  // ลบรายการ ต้องกดยืนยัน 2 จังหวะเหมือนปุ่มอื่นๆ ในหน้านี้ (ไม่พึ่ง window.confirm())
  async function deleteEntry() {
    if (!editingId) return;
    if (!editPendingDelete) {
      setEditPendingDelete(true);
      return;
    }
    setEditSubmitting(true);
    setTctMessage("");
    try {
      const res = await fetch(`/api/thai-chuay-thai?id=${editingId}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setTctMessage("ลบไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }
      setEditingId(null);
      setEditPendingDelete(false);
      loadThaiChuayThai();
    } catch {
      setTctMessage("ลบไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setEditSubmitting(false);
    }
  }

  const diff = orders ? keyedTotal - Number(actualReceived || 0) : 0;
  const currentImpliedActual = Math.max(0, keyedTotal - feeTotal);

  function renderOrdersList(list: OrderRow[], isUnreconciled: boolean) {
    return (
      <div style={{ marginBottom: 16 }}>
        <button
          type="button"
          onClick={() => setShowOrderList((prev) => !prev)}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderRadius: 12,
            border: "1px solid #3A2A1822",
            backgroundColor: "#FAF8F4",
            padding: "10px 14px",
            fontSize: 13,
            fontWeight: 700,
            color: "#3A2A18",
          }}
        >
          <span>
            📋 รายชื่อออเดอร์ ({list.length} บิล) · ย้ายช่องทาง{isUnreconciled ? " / ปิดยอดรายบิล" : ""}
          </span>
          <span>{showOrderList ? "ซ่อน ▲" : "ดูทั้งหมด ▼"}</span>
        </button>

        {showOrderList && (
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
            {list.map((o) => {
              const amount = Number(o.total_amount ?? 0);
              const fee = Number(o.fee ?? 0);
              const isMoving = movingOrderId === o.id;
              const isSettling = settlingOrderId === o.id;
              const moveTargetStyle = CHANNEL_STYLES[moveTargetChannel];
              const singlePreviewFee =
                singleActualInput !== "" && Number.isFinite(Number(singleActualInput))
                  ? Math.max(0, amount - Number(singleActualInput))
                  : null;

              return (
                <div
                  key={o.id}
                  style={{
                    borderRadius: 12,
                    border: "1px solid #3A2A181A",
                    backgroundColor: "#ffffff",
                    padding: 12,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 8,
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "#3A2A18" }}>
                        #{o.id}
                        {o.platform_order_no ? ` · ${o.platform_order_no}` : ""}
                      </p>
                      <p style={{ margin: "2px 0 0", fontSize: 11, color: "#3A2A1880" }}>
                        {formatOrderTimeBangkok(o.created_at)}
                        {!isUnreconciled ? ` · ค่าคอม ${formatRaw(fee)} บ.` : ""}
                      </p>
                    </div>
                    <span
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        color: "#8B3A2B",
                        flexShrink: 0,
                      }}
                    >
                      {formatRaw(amount)} บ.
                    </span>
                  </div>

                  <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => openMoveOrder(o)}
                      style={{
                        borderRadius: 9999,
                        border: "1px solid #3A2A1826",
                        backgroundColor: isMoving ? "#3A2A18" : "#FAF8F4",
                        color: isMoving ? "#FCEFC0" : "#3A2A18",
                        padding: "5px 11px",
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      🔄 ย้ายช่องทาง
                    </button>
                    {isUnreconciled && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => openSettleSingle(o)}
                        style={{
                          borderRadius: 9999,
                          border: "1px solid #0F6B3D44",
                          backgroundColor: isSettling ? "#0F6B3D" : "#E6F4EC",
                          color: isSettling ? "#ffffff" : "#0F6B3D",
                          padding: "5px 11px",
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        ✅ ปิดยอดบิลนี้
                      </button>
                    )}
                  </div>

                  {isMoving && (
                    <div
                      style={{
                        marginTop: 10,
                        borderRadius: 10,
                        backgroundColor: "#FAF8F4",
                        border: "1px solid #3A2A1822",
                        padding: 10,
                      }}
                    >
                      <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#3A2A18" }}>
                        เลือกช่องทางที่ถูกต้องสำหรับบิล #{o.id}:
                      </p>
                      <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                        {MANUAL_CHANNEL_LIST.filter((ch) => ch !== channel).map((ch) => {
                          const st = CHANNEL_STYLES[ch];
                          const selected = moveTargetChannel === ch;
                          return (
                            <button
                              key={ch}
                              type="button"
                              onClick={() => {
                                setMoveTargetChannel(ch);
                                setPendingMoveConfirm(false);
                              }}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                borderRadius: 10,
                                padding: "8px 6px",
                                fontSize: 12,
                                fontWeight: 700,
                                lineHeight: 1.2,
                                whiteSpace: "nowrap",
                                border: selected ? `2px solid ${st.border}` : `1px solid ${st.border}55`,
                                backgroundColor: selected ? st.bg : st.tint,
                                color: selected ? st.textOnBg : st.textOnTint,
                              }}
                            >
                              {selected ? `✓ ${st.label}` : st.label}
                            </button>
                          );
                        })}
                      </div>
                      {!isUnreconciled && (
                        <p style={{ margin: "0 0 8px", fontSize: 11, color: "#92400E" }}>
                          ระบบจะย้ายบิลนี้และรีเซ็ตค่าคอมเดิม ({formatRaw(fee)} บ.) เป็น 0 โดยไม่กระทบยอดบิลอื่น
                        </p>
                      )}
                      {pendingMoveConfirm && (
                        <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#D62828" }}>
                          ยืนยันย้ายบิล #{o.id} ไป {moveTargetStyle.label} ใช่ไหม? กดอีกครั้งเพื่อยืนยัน
                        </p>
                      )}
                      <div style={{ display: "flex", gap: 6 }}>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => confirmMoveOrder(o.id)}
                          style={{
                            flex: 1,
                            borderRadius: 9999,
                            border: "none",
                            backgroundColor: pendingMoveConfirm ? "#D62828" : moveTargetStyle.bg,
                            color: pendingMoveConfirm ? "#ffffff" : moveTargetStyle.textOnBg,
                            padding: "8px 12px",
                            fontSize: 12,
                            fontWeight: 700,
                            opacity: submitting ? 0.5 : 1,
                          }}
                        >
                          {submitting
                            ? "กำลังย้าย..."
                            : pendingMoveConfirm
                            ? `กดอีกครั้งเพื่อย้ายไป ${moveTargetStyle.label}`
                            : `ย้ายไป ${moveTargetStyle.label}`}
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setMovingOrderId(null);
                            setPendingMoveConfirm(false);
                          }}
                          style={{
                            borderRadius: 9999,
                            border: "1px solid #3A2A1833",
                            backgroundColor: "#ffffff",
                            color: "#3A2A18",
                            padding: "8px 12px",
                            fontSize: 12,
                            fontWeight: 600,
                          }}
                        >
                          ยกเลิก
                        </button>
                      </div>
                    </div>
                  )}

                  {isSettling && isUnreconciled && (
                    <div
                      style={{
                        marginTop: 10,
                        borderRadius: 10,
                        backgroundColor: "#F0F9F4",
                        border: "1px solid #0F6B3D33",
                        padding: 10,
                      }}
                    >
                      <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: "#0F6B3D" }}>
                        ปิดยอดเฉพาะบิลค้าง #{o.id} (ยอดคีย์ {formatRaw(amount)} บ.)
                      </p>

                      {/* วิธีที่ 1: ปิดค้างอย่างเดียว (ค่าคอม 0 บ.) */}
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => submitSettleSingle(o, "zero_fee")}
                        style={{
                          width: "100%",
                          marginBottom: 8,
                          borderRadius: 9999,
                          border:
                            pendingSingleMode === "zero_fee"
                              ? "none"
                              : "1.5px solid #0F6B3D66",
                          backgroundColor:
                            pendingSingleMode === "zero_fee" ? "#D62828" : "#ffffff",
                          color: pendingSingleMode === "zero_fee" ? "#ffffff" : "#0F6B3D",
                          padding: "8px 12px",
                          fontSize: 12,
                          fontWeight: 700,
                          opacity: submitting ? 0.5 : 1,
                        }}
                      >
                        {pendingSingleMode === "zero_fee"
                          ? "กดอีกครั้งเพื่อยืนยัน — ปิดค้าง (ค่าคอม 0 บ.)"
                          : "ปิดสถานะค้างอย่างเดียว (ค่าคอม 0 บ.)"}
                      </button>

                      {/* วิธีที่ 2: กรอกยอดที่ได้รับจริงเฉพาะบิลนี้ */}
                      <div
                        style={{
                          borderTop: "1px dashed #0F6B3D33",
                          paddingTop: 8,
                        }}
                      >
                        <label
                          style={{
                            display: "block",
                            fontSize: 11,
                            color: "#3A2A1899",
                            marginBottom: 4,
                          }}
                        >
                          หรือระบุยอดที่ได้รับจริงของบิลนี้ (บาท):
                        </label>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={singleActualInput}
                          onChange={(e) => {
                            setSingleActualInput(e.target.value);
                            setPendingSingleMode(null);
                          }}
                          placeholder={`เช่น ${Math.round(amount * 0.68)}`}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            borderRadius: 8,
                            border: "1px solid #0F6B3D33",
                            backgroundColor: "#ffffff",
                            padding: "8px 10px",
                            fontSize: 13,
                            marginBottom: 6,
                          }}
                        />
                        {singlePreviewFee !== null && (
                          <p style={{ margin: "0 0 6px", fontSize: 11, color: "#D62828", fontWeight: 600 }}>
                            ค่าคอมของบิลนี้ = {formatRaw(singlePreviewFee)} บาท
                          </p>
                        )}
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => submitSettleSingle(o, "actual_received")}
                            style={{
                              flex: 1,
                              borderRadius: 9999,
                              border: "none",
                              backgroundColor:
                                pendingSingleMode === "actual_received" ? "#D62828" : "#0F6B3D",
                              color: "#ffffff",
                              padding: "8px 12px",
                              fontSize: 12,
                              fontWeight: 700,
                              opacity: submitting ? 0.5 : 1,
                            }}
                          >
                            {pendingSingleMode === "actual_received"
                              ? "กดอีกครั้งเพื่อยืนยันบันทึก"
                              : "บันทึกยอดรับจริงบิลนี้"}
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              setSettlingOrderId(null);
                              setPendingSingleMode(null);
                            }}
                            style={{
                              borderRadius: 9999,
                              border: "1px solid #3A2A1833",
                              backgroundColor: "#ffffff",
                              color: "#3A2A18",
                              padding: "8px 12px",
                              fontSize: 12,
                              fontWeight: 600,
                            }}
                          >
                            ยกเลิก
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 448, paddingBottom: 40 }}>
      {/* โทนสีตามที่ร้านคุ้นตา: Grab เขียวเข้ม / LINE MAN เขียวสว่าง / ไทยช่วยไทย น้ำเงิน (บรรทัดเดียวกะทัดรัด) */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button
          onClick={() => {
            setChannel("grab");
            setTo(from);
            setOrders(null);
            setReconciledInRange(null);
            setMessage("");
            resetInlineStates();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 9999,
            padding: "9px 6px",
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            border: "1.5px solid",
            ...(channel === "grab"
              ? {
                  backgroundColor: CHANNEL_STYLES.grab.bg,
                  color: CHANNEL_STYLES.grab.textOnBg,
                  borderColor: CHANNEL_STYLES.grab.border,
                }
              : {
                  backgroundColor: CHANNEL_STYLES.grab.tint,
                  color: CHANNEL_STYLES.grab.textOnTint,
                  borderColor: "#0F6B3D44",
                }),
          }}
        >
          Grab
        </button>
        <button
          onClick={() => {
            setChannel("lineman");
            setOrders(null);
            setReconciledInRange(null);
            setMessage("");
            resetInlineStates();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 9999,
            padding: "9px 6px",
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            border: "1.5px solid",
            ...(channel === "lineman"
              ? {
                  backgroundColor: CHANNEL_STYLES.lineman.bg,
                  color: CHANNEL_STYLES.lineman.textOnBg,
                  borderColor: CHANNEL_STYLES.lineman.border,
                }
              : {
                  backgroundColor: CHANNEL_STYLES.lineman.tint,
                  color: CHANNEL_STYLES.lineman.textOnTint,
                  borderColor: "#16A34A44",
                }),
          }}
        >
          LINE MAN
        </button>
        <button
          onClick={() => {
            setChannel("thaichuaythai");
            resetInlineStates();
          }}
          style={{
            flex: 1,
            minWidth: 0,
            borderRadius: 9999,
            padding: "9px 6px",
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 1.2,
            whiteSpace: "nowrap",
            border: "1.5px solid",
            ...(channel === "thaichuaythai"
              ? { backgroundColor: "#2563EB", color: "#ffffff", borderColor: "#2563EB" }
              : { backgroundColor: "#EFF6FF", color: "#1D4ED8", borderColor: "#2563EB44" }),
          }}
        >
          ไทยช่วยไทย
        </button>
      </div>

      {channel !== "thaichuaythai" && (
        <>
          <div
            style={{
              display: "flex",
              gap: 6,
              marginBottom: 12,
              borderRadius: 12,
              backgroundColor: "#E8792F1A",
              padding: 4,
            }}
          >
            <button
              onClick={() => {
                setViewMode("unreconciled");
                setOrders(null);
                setReconciledInRange(null);
                setMessage("");
                resetInlineStates();
              }}
              style={{
                flex: 1,
                borderRadius: 9,
                padding: "8px 6px",
                fontSize: 13,
                fontWeight: 600,
                border: "none",
                backgroundColor: viewMode === "unreconciled" ? "#E8792F" : "transparent",
                color: viewMode === "unreconciled" ? "#FCEFC0" : "#B85A1F99",
              }}
            >
              ยังไม่กระทบยอด
            </button>
            <button
              onClick={() => {
                setViewMode("reconciled");
                setOrders(null);
                setReconciledInRange(null);
                setMessage("");
                resetInlineStates();
              }}
              style={{
                flex: 1,
                borderRadius: 9,
                padding: "8px 6px",
                fontSize: 13,
                fontWeight: 600,
                border: "none",
                backgroundColor: viewMode === "reconciled" ? "#E8792F" : "transparent",
                color: viewMode === "reconciled" ? "#FCEFC0" : "#B85A1F99",
              }}
            >
              กระทบยอดแล้ว (แก้/ยกเลิก)
            </button>
          </div>

          <p className="mb-4 text-sm text-ink/60">
            {viewMode === "reconciled"
              ? "เลือกช่วงวันที่ที่เคยกระทบยอดไปแล้ว เพื่อดูรายบิล ย้ายช่องทาง ปรับยอดรับจริง หรือยกเลิกได้"
              : channel === "grab"
              ? "เลือกวันที่ แล้วกรอกยอดรวมที่ได้รับจริงของวันนั้น (นับเฉพาะบิลที่รับเงินแล้ว)"
              : "เลือกช่วงวันที่ แล้วกรอกยอดรวมที่ได้รับจริงในช่วงนั้น ตามรอบที่โอนเข้ามา (นับเฉพาะบิลที่รับเงินแล้ว)"}
          </p>

          {channel === "grab" ? (
            <div style={{ marginBottom: 16 }}>
              <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                วันที่
              </label>
              <input
                type="date"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setTo(e.target.value);
                  setOrders(null);
                  setReconciledInRange(null);
                  resetInlineStates();
                }}
                style={dateInputStyle}
              />
            </div>
          ) : (
            <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                  ตั้งแต่วันที่
                </label>
                <input
                  type="date"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    setOrders(null);
                    setReconciledInRange(null);
                    resetInlineStates();
                  }}
                  style={dateInputStyle}
                />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                  ถึงวันที่
                </label>
                <input
                  type="date"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    setOrders(null);
                    setReconciledInRange(null);
                    resetInlineStates();
                  }}
                  style={dateInputStyle}
                />
              </div>
            </div>
          )}

          <button
            onClick={() => loadOrders(false)}
            disabled={loading}
            style={{
              width: "100%",
              marginBottom: 16,
              borderRadius: 9999,
              backgroundColor: "#E8792F",
              padding: "14px 20px",
              fontSize: 16,
              fontWeight: 700,
              color: "#FCEFC0",
              border: "none",
              boxShadow: "0 4px 10px rgba(0,0,0,0.15)",
              opacity: loading ? 0.5 : 1,
            }}
          >
            {loading
              ? "กำลังโหลด..."
              : viewMode === "reconciled"
              ? "ดึงยอดที่กระทบยอดแล้ว"
              : "ดึงยอดที่ยังไม่กระทบยอด"}
          </button>

          {orders && orders.length === 0 && (
            <p className="mb-4 text-sm text-ink/50">
              {viewMode === "reconciled"
                ? "ไม่มีออเดอร์ที่กระทบยอดไว้ในช่วงนี้"
                : "ไม่มีออเดอร์ที่ยังไม่กระทบยอดในช่วงนี้"}
            </p>
          )}

          {orders && orders.length > 0 && viewMode === "reconciled" && (
            <>
              <div className="mb-4 rounded-xl border border-forest/10 bg-white p-4">
                <p className="mb-2 text-sm text-ink/60">พบ {orders.length} ออเดอร์ กระทบยอดไว้แล้วในช่วงนี้</p>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-sm text-ink/60">ยอดที่คีย์ไว้ทั้งหมด</span>
                  <span className="text-lg font-semibold text-forestDark">{formatRaw(keyedTotal)} บาท</span>
                </div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-sm text-ink/60">ยอดรับจริงสุทธิ</span>
                  <span className="text-sm font-semibold text-ink">{formatRaw(currentImpliedActual)} บาท</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-ink/60">ค่าคอมมิชชั่นที่คำนวณไว้</span>
                  <span className="text-sm font-semibold text-red-600">{formatRaw(feeTotal)} บาท</span>
                </div>
              </div>

              {renderOrdersList(orders, false)}

              {/* ปรับยอดรับจริงของชุดนี้ใหม่ได้ทันทีโดยไม่ต้องกดยกเลิกทั้งหมด */}
              <div style={{ marginBottom: 12 }}>
                <button
                  type="button"
                  onClick={() => {
                    setShowReconciledEdit((prev) => !prev);
                    setPendingReconciledUpdate(false);
                  }}
                  style={{
                    width: "100%",
                    borderRadius: 9999,
                    border: "1.5px solid #E8792F66",
                    backgroundColor: "#FFF7ED",
                    color: "#9A3412",
                    padding: "11px 16px",
                    fontSize: 14,
                    fontWeight: 700,
                  }}
                >
                  {showReconciledEdit
                    ? "ซ่อนฟอร์มปรับยอดรับจริง ▲"
                    : "✏️ ปรับยอดรับจริงใหม่ (ไม่ต้องยกเลิกทั้งชุด)"}
                </button>

                {showReconciledEdit && (
                  <div
                    style={{
                      marginTop: 8,
                      borderRadius: 12,
                      border: "1px solid #E8792F33",
                      backgroundColor: "#ffffff",
                      padding: 12,
                    }}
                  >
                    <label style={{ display: "block", fontSize: 12, color: "#3A2A1899", marginBottom: 4 }}>
                      ยอดที่ได้รับจริงใหม่สำหรับ {orders.length} บิลนี้ (บาท)
                    </label>
                    <input
                      type="number"
                      inputMode="decimal"
                      value={reconciledNewActual}
                      onChange={(e) => {
                        setReconciledNewActual(e.target.value);
                        setPendingReconciledUpdate(false);
                      }}
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        borderRadius: 8,
                        border: "1px solid #E8792F44",
                        padding: "10px 12px",
                        fontSize: 14,
                        marginBottom: 8,
                      }}
                    />
                    {reconciledNewActual !== "" && Number.isFinite(Number(reconciledNewActual)) && (
                      <p style={{ margin: "0 0 8px", fontSize: 12, color: "#D62828", fontWeight: 600 }}>
                        ค่าคอมใหม่ = {formatRaw(Math.max(0, keyedTotal - Number(reconciledNewActual)))} บาท
                      </p>
                    )}
                    {pendingReconciledUpdate && (
                      <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: "#D62828" }}>
                        ยืนยันคำนวณค่าคอมใหม่ให้ทั้ง {orders.length} บิลนี้ใช่ไหม? กดอีกครั้งเพื่อยืนยัน
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={updateReconciledActual}
                      style={{
                        width: "100%",
                        borderRadius: 9999,
                        border: "none",
                        backgroundColor: pendingReconciledUpdate ? "#D62828" : "#E8792F",
                        color: pendingReconciledUpdate ? "#ffffff" : "#FCEFC0",
                        padding: "11px 16px",
                        fontSize: 14,
                        fontWeight: 700,
                        opacity: submitting ? 0.5 : 1,
                      }}
                    >
                      {submitting
                        ? "กำลังบันทึก..."
                        : pendingReconciledUpdate
                        ? "กดอีกครั้งเพื่อยืนยันปรับยอด"
                        : "บันทึกยอดรับจริงใหม่"}
                    </button>
                  </div>
                )}
              </div>

              {pendingCancel && (
                <p className="mb-2 text-sm font-semibold" style={{ color: "#D62828" }}>
                  แน่ใจนะครับ? ยกเลิกกระทบยอด {orders.length} ออเดอร์ในช่วงนี้ — กดปุ่มด้านล่างอีกครั้งเพื่อยืนยัน
                </p>
              )}
              <button
                onClick={cancelReconcile}
                disabled={submitting}
                style={{
                  width: "100%",
                  borderRadius: 9999,
                  backgroundColor: "#D62828",
                  padding: "14px 20px",
                  fontSize: 16,
                  fontWeight: 700,
                  color: "#fff",
                  border: "none",
                  opacity: submitting ? 0.5 : 1,
                }}
              >
                {submitting
                  ? "กำลังยกเลิก..."
                  : pendingCancel
                  ? "กดอีกครั้งเพื่อยืนยันยกเลิก"
                  : "ยกเลิกกระทบยอดช่วงนี้"}
              </button>
              {pendingCancel && !submitting && (
                <button
                  onClick={() => setPendingCancel(false)}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "center",
                    marginTop: 8,
                    fontSize: 13,
                    color: "#3A2A1899",
                    background: "none",
                    border: "none",
                  }}
                >
                  ไม่ยกเลิก
                </button>
              )}
            </>
          )}

          {orders && orders.length > 0 && viewMode === "unreconciled" && (
            <>
              <div className="mb-4 rounded-xl border border-forest/10 bg-white p-4">
                <p className="mb-2 text-sm text-ink/60">พบ {orders.length} ออเดอร์ ยังไม่กระทบยอด</p>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-ink/60">ยอดที่คีย์ไว้ทั้งหมด</span>
                  <span className="text-lg font-semibold text-forestDark">{formatRaw(keyedTotal)} บาท</span>
                </div>
              </div>

              {/* กล่องช่วยจัดการบิลค้างอัจฉริยะ เมื่อช่วงนี้เคยกระทบยอดไว้แล้ว (เช่น หลังเพิ่งย้ายช่องทางมา) */}
              {reconciledInRange && reconciledInRange.count > 0 && (
                <div
                  style={{
                    marginBottom: 16,
                    borderRadius: 14,
                    border: "1.5px solid #1D4ED855",
                    backgroundColor: "#EFF6FF",
                    padding: 14,
                  }}
                >
                  <p style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 700, color: "#1E40AF" }}>
                    💡 ช่วงนี้เคยกระทบยอดไว้แล้ว {reconciledInRange.count} บิล
                  </p>
                  <p style={{ margin: "0 0 8px", fontSize: 12, color: "#1E3A8A", lineHeight: 1.5 }}>
                    ยอดคีย์เดิม {formatRaw(reconciledInRange.keyedTotal)} บ. · รับจริงเดิม{" "}
                    {formatRaw(reconciledInRange.impliedActualReceived)} บ. · ค่าคอมเดิม{" "}
                    {formatRaw(reconciledInRange.feeTotal)} บ.
                    <br />
                    ถ้าบิลค้าง {orders.length} บิลนี้เป็นบิลที่เพิ่งย้ายช่องทางมา และรวมอยู่ในยอดโอนรอบนั้นแล้ว กดรวมเข้าชุดเดิมได้เลย ไม่ต้องยกเลิกทำใหม่ทั้งชุด:
                  </p>
                  <label style={{ display: "block", fontSize: 11, color: "#1E40AF", marginBottom: 4 }}>
                    ยอดรับจริงรวมของทั้ง {reconciledInRange.count + orders.length} บิล (แก้ได้ถ้าต้องการ)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    value={mergeActualInput}
                    onChange={(e) => {
                      setMergeActualInput(e.target.value);
                      setPendingMerge(false);
                    }}
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      borderRadius: 8,
                      border: "1px solid #1D4ED844",
                      backgroundColor: "#ffffff",
                      padding: "9px 10px",
                      fontSize: 14,
                      marginBottom: 8,
                    }}
                  />
                  {mergeActualInput !== "" && Number.isFinite(Number(mergeActualInput)) && (
                    <p style={{ margin: "0 0 8px", fontSize: 12, color: "#1E40AF", fontWeight: 600 }}>
                      ยอดคีย์รวมใหม่ {formatRaw(reconciledInRange.keyedTotal + keyedTotal)} บ. → ค่าคอมรวมใหม่{" "}
                      {formatRaw(
                        Math.max(
                          0,
                          reconciledInRange.keyedTotal + keyedTotal - Number(mergeActualInput)
                        )
                      )}{" "}
                      บ.
                    </p>
                  )}
                  {pendingMerge && (
                    <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: "#D62828" }}>
                      ยืนยันรวม {orders.length} บิลค้างเข้าชุดเดิม ({reconciledInRange.count + orders.length} บิลทั้งหมด) ใช่ไหม? กดอีกครั้งเพื่อยืนยัน
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={mergeLeftoverIntoReconciled}
                    style={{
                      width: "100%",
                      borderRadius: 9999,
                      border: "none",
                      backgroundColor: pendingMerge ? "#D62828" : "#1D4ED8",
                      color: "#ffffff",
                      padding: "11px 14px",
                      fontSize: 13,
                      fontWeight: 700,
                      opacity: submitting ? 0.5 : 1,
                    }}
                  >
                    {submitting
                      ? "กำลังรวมยอด..."
                      : pendingMerge
                      ? "กดอีกครั้งเพื่อยืนยันรวมเข้าชุดเดิม"
                      : `รวม ${orders.length} บิลค้างเข้าชุดเดิม (${formatRaw(Number(mergeActualInput || 0))} บ.)`}
                  </button>
                  {pendingMerge && !submitting && (
                    <button
                      type="button"
                      onClick={() => setPendingMerge(false)}
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "center",
                        marginTop: 6,
                        fontSize: 12,
                        color: "#1E40AF",
                        background: "none",
                        border: "none",
                      }}
                    >
                      ยกเลิก
                    </button>
                  )}
                </div>
              )}

              {renderOrdersList(orders, true)}

              <label className="mb-2 block text-sm font-semibold text-ink">
                {reconciledInRange && reconciledInRange.count > 0
                  ? `หรือกรอกยอดที่ได้รับจริงเฉพาะ ${orders.length} บิลค้างนี้ (บาท)`
                  : "ยอดที่ได้รับจริง (บาท)"}
              </label>
              <input
                type="number"
                inputMode="decimal"
                value={actualReceived}
                onChange={(e) => {
                  setActualReceived(e.target.value);
                  setPendingConfirm(false);
                }}
                placeholder="เช่น 4200"
                style={{
                  marginBottom: 12,
                  width: "100%",
                  boxSizing: "border-box",
                  borderRadius: 8,
                  border: "1px solid #0F6B3D26",
                  padding: "10px 12px",
                  fontSize: 14,
                }}
              />

              {actualReceived && (
                <p className="mb-4 text-sm text-ink/60">
                  ส่วนต่าง (ค่าคอมมิชชั่นรวมโดยประมาณ):{" "}
                  <span className="font-semibold text-red-600">{formatRaw(diff)} บาท</span>
                </p>
              )}

              {pendingConfirm && (
                <p className="mb-2 text-sm font-semibold" style={{ color: "#D62828" }}>
                  แน่ใจนะครับ? กระทบยอด {orders.length} ออเดอร์ — กดปุ่มด้านล่างอีกครั้งเพื่อยืนยันจริง
                </p>
              )}

              <button
                onClick={submitReconcile}
                disabled={submitting || orders.length === 0}
                style={{
                  width: "100%",
                  borderRadius: 9999,
                  backgroundColor: pendingConfirm ? "#D62828" : "#E8792F",
                  padding: "14px 20px",
                  fontSize: 16,
                  fontWeight: 700,
                  color: "#FCEFC0",
                  border: "none",
                  opacity: submitting || orders.length === 0 ? 0.5 : 1,
                }}
              >
                {submitting ? "กำลังบันทึก..." : pendingConfirm ? "กดอีกครั้งเพื่อยืนยันบันทึก" : "บันทึกกระทบยอด"}
              </button>
              {pendingConfirm && !submitting && (
                <button
                  onClick={() => setPendingConfirm(false)}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "center",
                    marginTop: 8,
                    fontSize: 13,
                    color: "#3A2A1899",
                    background: "none",
                    border: "none",
                  }}
                >
                  ยกเลิก ไม่บันทึก
                </button>
              )}
            </>
          )}

          {message && (
            <p
              style={{
                marginTop: 14,
                fontSize: 13,
                fontWeight: 600,
                color: message.startsWith("✅") ? "#0F6B3D" : "#3A2A18B3",
              }}
            >
              {message}
            </p>
          )}
        </>
      )}

      {channel === "thaichuaythai" && (
        <>
          <p className="mb-4 text-sm text-ink/60">
            แอป LINE MAN ไม่บอกยอดของโครงการนี้แยกให้ ก็เลยเป็นแค่สมุดจดว่าวันไหนได้เงินโครงการมาเท่าไหร่
            ไม่เชื่อมกับออเดอร์ไหนเป็นพิเศษ
          </p>

          <div
            style={{
              marginBottom: 16,
              borderRadius: 12,
              border: "1px solid #E8792F1A",
              backgroundColor: "#ffffff",
              padding: 16,
            }}
          >
            <label style={{ marginBottom: 8, display: "block", fontSize: 12, color: "#3A2A1880" }}>
              วันที่ได้รับเงินโอน
            </label>
            <input
              type="date"
              value={tctDate}
              onChange={(e) => setTctDate(e.target.value)}
              style={{ ...dateInputStyle, marginBottom: 12 }}
            />
            <label style={{ marginBottom: 8, display: "block", fontSize: 12, color: "#3A2A1880" }}>
              จำนวนเงิน (บาท)
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={tctAmount}
              onChange={(e) => setTctAmount(e.target.value)}
              placeholder="เช่น 1500"
              style={{
                marginBottom: 12,
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 8,
                border: "1px solid #E8792F26",
                padding: "10px 12px",
                fontSize: 14,
              }}
            />
            <label style={{ marginBottom: 8, display: "block", fontSize: 12, color: "#3A2A1880" }}>
              โน้ต (ไม่บังคับ)
            </label>
            <input
              type="text"
              value={tctNote}
              onChange={(e) => setTctNote(e.target.value)}
              placeholder="เช่น ยอดขาย 5-7 ก.ย."
              style={{
                marginBottom: 12,
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 8,
                border: "1px solid #E8792F26",
                padding: "10px 12px",
                fontSize: 14,
              }}
            />
            <button
              onClick={submitThaiChuayThai}
              disabled={tctSubmitting}
              style={{
                width: "100%",
                borderRadius: 9999,
                backgroundColor: "#E8792F",
                padding: "14px 20px",
                fontSize: 16,
                fontWeight: 700,
                color: "#FCEFC0",
                border: "none",
                boxShadow: "0 4px 10px rgba(0,0,0,0.15)",
                opacity: tctSubmitting ? 0.5 : 1,
              }}
            >
              {tctSubmitting ? "กำลังบันทึก..." : "บันทึก"}
            </button>
          </div>

          {tctMessage && <p className="mb-3 text-sm text-red-600">{tctMessage}</p>}

          <div className="mb-3 rounded-xl border border-forest/10 bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink/60">ยอดสะสมทั้งหมดที่เคยได้รับ</span>
              <span className="text-lg font-semibold text-forestDark">{formatRaw(tctTotal)} บาท</span>
            </div>
          </div>

          {tctLoading && <p className="text-sm text-ink/50">กำลังโหลด...</p>}

          {tctEntries && tctEntries.length === 0 && (
            <p className="text-sm text-ink/50">ยังไม่มีบันทึก</p>
          )}

          {tctEntries && tctEntries.length > 0 && (
            <div className="space-y-2">
              {tctEntries.map((e) => (
                <div key={e.id} className="rounded-xl border border-forest/10 bg-white p-3">
                  {editingId === e.id ? (
                    <div>
                      <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                        วันที่
                      </label>
                      <input
                        type="date"
                        value={editDate}
                        onChange={(ev) => setEditDate(ev.target.value)}
                        style={{ ...dateInputStyle, marginBottom: 8, padding: "8px 10px", height: 38 }}
                      />
                      <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                        จำนวนเงิน (บาท)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        value={editAmount}
                        onChange={(ev) => setEditAmount(ev.target.value)}
                        style={{
                          marginBottom: 8,
                          width: "100%",
                          boxSizing: "border-box",
                          borderRadius: 8,
                          border: "1px solid #E8792F26",
                          padding: "8px 10px",
                          fontSize: 14,
                        }}
                      />
                      <label style={{ marginBottom: 4, display: "block", fontSize: 12, color: "#3A2A1880" }}>
                        โน้ต (ไม่บังคับ)
                      </label>
                      <input
                        type="text"
                        value={editNote}
                        onChange={(ev) => setEditNote(ev.target.value)}
                        style={{
                          marginBottom: 10,
                          width: "100%",
                          boxSizing: "border-box",
                          borderRadius: 8,
                          border: "1px solid #E8792F26",
                          padding: "8px 10px",
                          fontSize: 14,
                        }}
                      />

                      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                        <button
                          onClick={saveEdit}
                          disabled={editSubmitting}
                          style={{
                            flex: 1,
                            borderRadius: 9999,
                            backgroundColor: "#E8792F",
                            padding: "10px 14px",
                            fontSize: 14,
                            fontWeight: 700,
                            color: "#FCEFC0",
                            border: "none",
                            opacity: editSubmitting ? 0.5 : 1,
                          }}
                        >
                          {editSubmitting ? "กำลังบันทึก..." : "บันทึกการแก้ไข"}
                        </button>
                        <button
                          onClick={cancelEdit}
                          disabled={editSubmitting}
                          style={{
                            flex: 1,
                            borderRadius: 9999,
                            backgroundColor: "#ffffff",
                            padding: "10px 14px",
                            fontSize: 14,
                            fontWeight: 600,
                            color: "#3A2A18",
                            border: "1px solid #E8792F26",
                            opacity: editSubmitting ? 0.5 : 1,
                          }}
                        >
                          ยกเลิก
                        </button>
                      </div>

                      {editPendingDelete && (
                        <p className="mb-2 text-xs font-semibold" style={{ color: "#D62828" }}>
                          แน่ใจนะครับ? ลบรายการนี้ทิ้งถาวร — กดปุ่มด้านล่างอีกครั้งเพื่อยืนยัน
                        </p>
                      )}
                      <button
                        onClick={deleteEntry}
                        disabled={editSubmitting}
                        style={{
                          width: "100%",
                          borderRadius: 9999,
                          backgroundColor: "#D62828",
                          padding: "10px 14px",
                          fontSize: 14,
                          fontWeight: 700,
                          color: "#fff",
                          border: "none",
                          opacity: editSubmitting ? 0.5 : 1,
                        }}
                      >
                        {editPendingDelete ? "กดอีกครั้งเพื่อยืนยันลบ" : "ลบรายการนี้"}
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-ink">{e.entry_date}</p>
                        {e.note && <p className="text-xs text-ink/50">{e.note}</p>}
                      </div>
                      <div className="flex items-center gap-3">
                        <p className="font-semibold text-[#8B3A2B]">{formatRaw(Number(e.amount))} บาท</p>
                        <button
                          onClick={() => startEdit(e)}
                          style={{
                            borderRadius: 9999,
                            backgroundColor: "#3A2A1812",
                            padding: "6px 12px",
                            fontSize: 12,
                            fontWeight: 600,
                            color: "#3A2A18",
                            border: "none",
                          }}
                        >
                          แก้ไข
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
