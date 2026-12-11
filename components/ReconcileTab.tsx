"use client";

import { useEffect, useState } from "react";

type OrderRow = {
  id: number;
  created_at: string;
  total_amount: number;
  platform_order_no: string | null;
  status: string;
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
  // โหมดดูของที่ "ยังไม่กระทบยอด" (ปกติ) หรือ "กระทบยอดไปแล้ว" (ไว้เช็ค/ยกเลิกช่วงที่กรอกผิด)
  const [viewMode, setViewMode] = useState<"unreconciled" | "reconciled">("unreconciled");

  // --- Grab / LINE MAN ปกติ ---
  const [from, setFrom] = useState(todayBangkok());
  const [to, setTo] = useState(todayBangkok());
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [keyedTotal, setKeyedTotal] = useState(0);
  const [feeTotal, setFeeTotal] = useState(0);
  const [actualReceived, setActualReceived] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  // ยืนยัน 2 ขั้นในหน้าเว็บเอง แทนการพึ่ง window.confirm() ของเบราว์เซอร์
  const [pendingConfirm, setPendingConfirm] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);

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

  async function loadOrders() {
    setLoading(true);
    setMessage("");
    setOrders(null);
    setPendingConfirm(false);
    setPendingCancel(false);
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
      setOrders(data.orders ?? []);
      setKeyedTotal(data.keyedTotal ?? 0);
      setFeeTotal(data.feeTotal ?? 0);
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
      setActualReceived("");
    } catch {
      setMessage("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setSubmitting(false);
      setPendingConfirm(false);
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

  return (
    <div style={{ maxWidth: 448, paddingBottom: 40 }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button
          onClick={() => {
            setChannel("grab");
            setTo(from);
            setOrders(null);
            setMessage("");
            setPendingConfirm(false);
            setPendingCancel(false);
          }}
          style={{
            flex: 1,
            borderRadius: 9999,
            padding: "10px 8px",
            fontSize: 14,
            fontWeight: 600,
            border: "1px solid",
            ...(channel === "grab"
              ? { backgroundColor: "#0F6B3D", color: "#ffffff", borderColor: "#0F6B3D" }
              : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#E8792F26" }),
          }}
        >
          Grab
        </button>
        <button
          onClick={() => {
            setChannel("lineman");
            setOrders(null);
            setMessage("");
            setPendingConfirm(false);
            setPendingCancel(false);
          }}
          style={{
            flex: 1,
            borderRadius: 9999,
            padding: "10px 8px",
            fontSize: 14,
            fontWeight: 600,
            border: "1px solid",
            ...(channel === "lineman"
              ? { backgroundColor: "#16A34A", color: "#ffffff", borderColor: "#16A34A" }
              : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#E8792F26" }),
          }}
        >
          LINE MAN
        </button>
        <button
          onClick={() => {
            setChannel("thaichuaythai");
            setPendingConfirm(false);
            setPendingCancel(false);
          }}
          style={{
            flex: 1,
            borderRadius: 9999,
            padding: "10px 8px",
            fontSize: 14,
            fontWeight: 600,
            border: "1px solid",
            ...(channel === "thaichuaythai"
              ? { backgroundColor: "#2563EB", color: "#ffffff", borderColor: "#2563EB" }
              : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#E8792F26" }),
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
                setMessage("");
                setPendingConfirm(false);
                setPendingCancel(false);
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
                setMessage("");
                setPendingConfirm(false);
                setPendingCancel(false);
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
              ? "เลือกช่วงวันที่ที่เคยกระทบยอดไปแล้ว เพื่อดูสรุปและยกเลิกได้ ถ้ากรอกยอดผิดไป"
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
                  setPendingConfirm(false);
                  setPendingCancel(false);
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
                    setPendingConfirm(false);
                    setPendingCancel(false);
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
                    setPendingConfirm(false);
                    setPendingCancel(false);
                  }}
                  style={dateInputStyle}
                />
              </div>
            </div>
          )}

          <button
            onClick={loadOrders}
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
                <div className="flex items-center justify-between">
                  <span className="text-sm text-ink/60">ค่าคอมมิชชั่นที่เคยคำนวณไว้</span>
                  <span className="text-sm font-semibold text-red-600">{formatRaw(feeTotal)} บาท</span>
                </div>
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

              <label className="mb-2 block text-sm font-semibold text-ink">ยอดที่ได้รับจริง (บาท)</label>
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

          {message && <p className="mt-4 text-sm text-ink/70">{message}</p>}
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
