"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import StockTab from "../../components/StockTab";
import UploadImageTab from "../../components/UploadImageTab";
import DashboardTab from "../../components/DashboardTab";
import TestOrderTab from "../../components/TestOrderTab";
import ManualOrderTab from "../../components/ManualOrderTab";
import FinanceTab from "../../components/FinanceTab";
import {
  CHANNEL_STYLES,
  MANUAL_CHANNEL_LIST,
  getChannelStyle,
  isManualEditableChannel,
  type ManualChannel,
} from "../../lib/channels";

// เห็นแท็บ Dashboard / ทดสอบ ได้เฉพาะชื่อนี้เท่านั้น
const OWNER_NAME = "พี่ดี๋";

type OrderRow = {
  id: number;
  order_type: string;
  table_number: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  channel: string | null;
  platform_order_no: string | null;
  needs_utensils: boolean;
  items: any[];
  status: string;
  created_at: string;
  discount: number | null;
  total_amount: number | null;
  reconciled?: boolean | null;
  fee?: number | null;
};

function formatDateTime(iso: string) {
  const d = new Date(iso);
  const dateFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
  const timeFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
  return `${dateFmt.format(d)} ${timeFmt.format(d)} น.`;
}

function sourceLabel(o: OrderRow) {
  if (o.channel === "grab")
    return `Grab${o.platform_order_no ? " · " + o.platform_order_no : ""}`;
  if (o.channel === "lineman")
    return `LINE MAN${o.platform_order_no ? " · " + o.platform_order_no : ""}`;
  if (o.channel === "store")
    return `หน้าร้าน${o.platform_order_no ? " · " + o.platform_order_no : ""}`;
  if (o.order_type === "table") return `โต๊ะ ${o.table_number}`;
  if (o.order_type === "takeaway")
    return `กลับบ้าน - ${o.customer_name} (${o.customer_phone})`;
  return "อื่นๆ";
}

// เฉพาะบิลปริ้น: รวมประเภทออเดอร์ + เลขออเดอร์ไว้บรรทัดเดียว ตามฟอร์แมตบิลที่ต้องการ
function formatPrintOrderRef(platformOrderNo: string | null, id: number) {
  const raw = (platformOrderNo ?? "").trim();
  if (!raw) return `#${id}`;
  return raw.startsWith("#") ? raw : `#${raw}`;
}

function printHeaderLabel(o: OrderRow) {
  const ref = formatPrintOrderRef(o.platform_order_no, o.id);
  if (o.channel === "grab") return `Grab / ${ref}`;
  if (o.channel === "lineman") return `LINE MAN / ${ref}`;
  if (o.channel === "store") return `หน้าร้าน / ${ref}`;
  if (o.order_type === "table") return `โต๊ะ ${o.table_number} / #${o.id}`;
  if (o.order_type === "takeaway") return `Take Away / #${o.id}`;
  return `#${o.id}`;
}

function orderTotal(o: OrderRow) {
  return o.items.reduce(
    (sum: number, line: any) => sum + line.unitPrice * line.qty,
    0
  );
}

// ออเดอร์ "เมนูออนไลน์" คือออเดอร์ที่ไม่ใช่ Grab และไม่ใช่ LINE MAN
// (พนักงานคีย์ Grab/LINE MAN เองอยู่แล้ว รู้อยู่แล้วว่ามีออเดอร์ ไม่ต้องแจ้งเตือนซ้ำ)
function isOnlineMenuOrder(o: OrderRow) {
  return o.channel !== "grab" && o.channel !== "lineman";
}

function getCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : "";
}

// ข้อ 12: มือถือ/แท็บเล็ตบางรุ่นค้างซูมหลังสั่งพิมพ์ ลองบังคับรีเซ็ต viewport
// เป็น workaround ที่คนอื่นใช้กันบ่อย ไม่ได้การันตีว่าหายทุกเครื่อง
function resetZoomAfterPrint() {
  const viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport) return;
  const original = viewport.getAttribute("content");
  viewport.setAttribute(
    "content",
    "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"
  );
  window.scrollTo(0, 0);
  setTimeout(() => {
    if (original) viewport.setAttribute("content", original);
  }, 300);
}

export default function StaffPage() {
  const router = useRouter();
  const [tab, setTab] = useState<"orders" | "manualorder" | "stock" | "upload" | "dashboard" | "test" | "finance">("orders");
  const [menuOpen, setMenuOpen] = useState(false);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [acceptedOrders, setAcceptedOrders] = useState<OrderRow[]>([]);
  const [ordersView, setOrdersView] = useState<"new" | "accepted">("new");
  const [printOrder, setPrintOrder] = useState<OrderRow | null>(null);
  const [staffName, setStaffName] = useState("");
  const isOwner = staffName === OWNER_NAME;

  // แก้ช่องทางออเดอร์ที่บันทึกไปแล้ว (ยืนยัน 2 ขั้นใน UI ไม่ใช้ window.confirm/alert)
  const [editingChannelOrderId, setEditingChannelOrderId] = useState<number | null>(null);
  const [editTargetChannel, setEditTargetChannel] = useState<ManualChannel>("grab");
  const [editPlatformOrderNo, setEditPlatformOrderNo] = useState("");
  const [editChannelConfirming, setEditChannelConfirming] = useState(false);
  const [editChannelSaving, setEditChannelSaving] = useState(false);
  const [channelNotice, setChannelNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // ---- ส่วนใหม่: เสียงเตือนวนซ้ำ + ป๊อปอัพ สำหรับออเดอร์เมนูออนไลน์ ----
  // เก็บ id ออเดอร์เมนูออนไลน์ที่ "ยังไม่ถูกจัดการ" (ยังไม่กดพิมพ์/รับเงิน/ยกเลิก) -> ใช้คุมทั้งเสียงและป้ายแจ้งเตือน
  const [alertOrderIds, setAlertOrderIds] = useState<Set<number>>(new Set());
  // จำ id ออเดอร์ที่เคยเห็นแล้ว เพื่อรู้ว่าอันไหน "ใหม่จริง" (null = ยังไม่โหลดครั้งแรก)
  const seenOrderIdsRef = useRef<Set<number> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // มือถือ/เบราว์เซอร์บางตัวไม่ยอมเล่นเสียงเองจนกว่าจะมีคนแตะหน้าจอก่อน 1 ครั้ง
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  // กันจอดับเองอัตโนมัติระหว่างเปิดหน้านี้ค้างไว้ (ช่วยให้เสียงเตือนมีโอกาสทำงานต่อเนื่องมากขึ้น)
  const wakeLockRef = useRef<any>(null);
  // "unsupported" = เครื่อง/เบราว์เซอร์นี้ไม่รองรับฟีเจอร์กันจอดับเลย (ต้องไปตั้งค่าที่ตัวเครื่องแทน)
  const [wakeLockStatus, setWakeLockStatus] = useState<"unknown" | "active" | "unsupported">("unknown");

  async function requestWakeLock() {
    try {
      const nav = navigator as any;
      if (!nav.wakeLock) {
        setWakeLockStatus("unsupported");
        return;
      }
      const sentinel = await nav.wakeLock.request("screen");
      wakeLockRef.current = sentinel;
      setWakeLockStatus("active");
      // บางเครื่อง (พบมากบน Android บางรุ่น) ระบบจะยึดคืนสิทธิ์กันจอดับเองโดยไม่แจ้งล่วงหน้า
      // ต้องคอยฟัง event นี้ไว้ แล้วรีบขอใหม่ทันที ไม่งั้นจอจะดับได้ทั้งที่โค้ดคิดว่ายังกันอยู่
      sentinel.addEventListener?.("release", () => {
        setWakeLockStatus("unknown");
        if (document.visibilityState === "visible") requestWakeLock();
      });
    } catch (err) {
      // เครื่อง/เบราว์เซอร์บางรุ่นไม่รองรับ หรือถูกปฏิเสธสิทธิ์ ไม่ทำให้หน้าอื่นพัง
      setWakeLockStatus("unknown");
    }
  }

  useEffect(() => {
    requestWakeLock();
    // ถ้าจอถูกปิดแล้วเปิดกลับมา (เช่น สลับแอปแล้วกลับมา) ต้องขอกันจอดับใหม่อีกครั้ง
    function handleVisibilityChange() {
      if (document.visibilityState === "visible") requestWakeLock();
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    // เผื่อไว้อีกชั้น: บางเครื่อง Android ปล่อยสิทธิ์คืนแบบเงียบๆ โดยไม่ยิง event ใดๆ เลย
    // เลยตั้งเช็ค+ขอใหม่ซ้ำเป็นระยะ กันหลุดแบบไม่รู้ตัว
    const safetyInterval = setInterval(() => {
      if (document.visibilityState === "visible") requestWakeLock();
    }, 60000);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearInterval(safetyInterval);
      wakeLockRef.current?.release?.().catch(() => {});
    };
  }, []);

  useEffect(() => {
    setStaffName(getCookie("staff_display_name"));
  }, []);

  async function loadOrders() {
    try {
      const [newRes, acceptedRes] = await Promise.all([
        fetch("/api/staff-orders?status=new", { cache: "no-store" }),
        fetch("/api/staff-orders?status=accepted", { cache: "no-store" })
      ]);
      if (newRes.status === 401 || acceptedRes.status === 401) {
        router.push("/staff/login");
        return;
      }
      const newData = await newRes.json();
      const acceptedData = await acceptedRes.json();
      if (newRes.ok && newData.orders) {
        const freshOrders = newData.orders as OrderRow[];
        setOrders(freshOrders);

        // เช็คว่ามีออเดอร์เมนูออนไลน์ "ใหม่จริง" เข้ามาไหม (เทียบกับที่เคยเห็นแล้ว)
        const onlineOrders = freshOrders.filter(isOnlineMenuOrder);
        const currentIds = new Set(onlineOrders.map((o) => o.id));

        if (seenOrderIdsRef.current === null) {
          // โหลดครั้งแรกที่เปิดหน้า: ถือว่าที่เห็นอยู่ตอนนี้เป็นของเดิม ยังไม่ตีเสียงเตือน
          seenOrderIdsRef.current = currentIds;
        } else {
          const freshIds = [...currentIds].filter(
            (id) => !seenOrderIdsRef.current!.has(id)
          );
          if (freshIds.length > 0) {
            setAlertOrderIds((prev) => {
              const next = new Set(prev);
              freshIds.forEach((id) => next.add(id));
              return next;
            });
          }
          seenOrderIdsRef.current = currentIds;
        }
      }
      if (acceptedRes.ok && acceptedData.orders) setAcceptedOrders(acceptedData.orders as OrderRow[]);
    } catch (err) {
      // ignore, will retry on next poll
    }
  }

  useEffect(() => {
    loadOrders();
    const interval = setInterval(loadOrders, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!printOrder) return;
    const timer = setTimeout(() => window.print(), 200);

    function handleAfterPrint() {
      markPrinted(printOrder!.id);
      clearAlert(printOrder!.id);
      setPrintOrder(null);
      resetZoomAfterPrint();
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", handleAfterPrint);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printOrder]);

  // เอา id ออกจากรายการที่กำลังแจ้งเตือนอยู่ (ถือว่าพนักงาน "รับรู้" ออเดอร์นี้แล้ว)
  // เรียกตอนกดพิมพ์บิล / กดรับเงินแล้ว / กดยกเลิกออเดอร์ — ทั้ง 3 ปุ่มนี้หยุดเสียงได้หมด
  function clearAlert(id: number) {
    setAlertOrderIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }

  // เล่นเสียง "ติ๊ง" หนึ่งครั้ง (โทนเดียว) ด้วย Web Audio API (ไม่ต้องมีไฟล์เสียงเพิ่ม)
  function playTone(freq: number, startAt: number, ctx: AudioContext) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime + startAt);
    gain.gain.exponentialRampToValueAtTime(0.6, ctx.currentTime + startAt + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startAt + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + startAt);
    osc.stop(ctx.currentTime + startAt + 0.3);
  }

  // เล่นเสียงเตือนแบบ "ติ๊ง-ติ๊ง" 2 จังหวะ ให้สะดุดหูกว่าโทนเดียว
  function playBeep() {
    try {
      const ctx = audioCtxRef.current;
      if (!ctx) return;
      if (ctx.state === "suspended") ctx.resume();
      playTone(880, 0, ctx);
      playTone(1040, 0.15, ctx);
    } catch (err) {
      // ไม่ทำให้หน้าอื่นพัง ถ้าเล่นเสียงไม่ได้ด้วยเหตุผลอะไรก็ตาม
    }
  }

  // ต้องให้พนักงานแตะปุ่มนี้ก่อน 1 ครั้ง (กฎของ iPhone/iPad และเบราว์เซอร์ส่วนใหญ่
  // ที่ไม่ยอมให้เว็บเล่นเสียงเองโดยไม่มีคนแตะจอก่อน) แตะครั้งเดียวใช้ได้ทั้งวันจนกว่าจะปิดหน้านี้
  function unlockAudio() {
    try {
      if (!audioCtxRef.current) {
        const AC = window.AudioContext || (window as any).webkitAudioContext;
        audioCtxRef.current = new AC();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") ctx.resume();
      playTone(880, 0, ctx);
      setAudioUnlocked(true);
    } catch (err) {
      // ถ้าเล่นไม่ได้จริงๆ ก็ปล่อยผ่าน อย่างน้อยยังมีป๊อปอัพช่วยแจ้งเตือนอยู่
      setAudioUnlocked(true);
    }
  }

  // คุมเสียงเตือนแบบวนซ้ำ: ดังทุก 3 วิ ตราบใดที่ยังมีออเดอร์ค้างแจ้งเตือนอยู่อย่างน้อย 1 รายการ
  // (เล่นได้ก็ต่อเมื่อพนักงานแตะปุ่ม "เปิดเสียงแจ้งเตือน" ไปแล้วอย่างน้อย 1 ครั้ง)
  useEffect(() => {
    if (alertOrderIds.size > 0 && audioUnlocked) {
      if (!soundIntervalRef.current) {
        playBeep();
        soundIntervalRef.current = setInterval(playBeep, 3000);
      }
    } else if (soundIntervalRef.current) {
      clearInterval(soundIntervalRef.current);
      soundIntervalRef.current = null;
    }
    return () => {
      if (soundIntervalRef.current) {
        clearInterval(soundIntervalRef.current);
        soundIntervalRef.current = null;
      }
    };
  }, [alertOrderIds, audioUnlocked]);
  // ---- จบส่วนใหม่ ----

  async function markPrinted(id: number) {
    await fetch("/api/staff-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "print" })
    });
  }

  async function handleAccept(id: number) {
    await fetch("/api/staff-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "accept" })
    });
    clearAlert(id);
    loadOrders();
  }

  async function handleUnaccept(id: number) {
    if (!confirm("ยกเลิกการรับเงินออเดอร์นี้ กลับไปเป็นออเดอร์ใหม่ใช่ไหม?")) return;
    await fetch("/api/staff-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "unaccept" })
    });
    loadOrders();
  }

  async function handleCancel(id: number) {
    if (!confirm("ยืนยันยกเลิกออเดอร์นี้?")) return;
    await fetch("/api/staff-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "cancel" })
    });
    clearAlert(id);
    setOrders((prev) => prev.filter((o) => o.id !== id));
  }

  async function handleLogout() {
    await fetch("/api/staff-logout", { method: "POST" });
    router.push("/staff/login");
  }

  function openChannelEditor(o: OrderRow) {
    const initial: ManualChannel =
      o.channel === "lineman" || o.channel === "store" ? o.channel : "grab";
    setEditingChannelOrderId(o.id);
    setEditTargetChannel(initial);
    setEditPlatformOrderNo(o.platform_order_no ?? "");
    setEditChannelConfirming(false);
    setChannelNotice(null);
  }

  function closeChannelEditor() {
    setEditingChannelOrderId(null);
    setEditChannelConfirming(false);
  }

  async function saveChannelChange(o: OrderRow) {
    const channelChanged = o.channel !== editTargetChannel;
    const orderNoChanged = (o.platform_order_no ?? "") !== editPlatformOrderNo.trim();
    if (!channelChanged && !orderNoChanged) {
      closeChannelEditor();
      return;
    }
    if (!editChannelConfirming) {
      setEditChannelConfirming(true);
      return;
    }
    setEditChannelSaving(true);
    setChannelNotice(null);
    try {
      const res = await fetch("/api/staff-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: o.id,
          action: "change_channel",
          newChannel: editTargetChannel,
          platformOrderNo: editPlatformOrderNo.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setChannelNotice({
          type: "error",
          text: data.error ?? "เปลี่ยนช่องทางไม่สำเร็จ",
        });
        return;
      }
      const targetLabel = CHANNEL_STYLES[editTargetChannel].label;
      setChannelNotice({
        type: "success",
        text: data.wasReconciled
          ? `เปลี่ยนออเดอร์ #${o.id} เป็น ${targetLabel} แล้ว (รีเซ็ตค่าคอมเดิมเป็น 0 สามารถไปปิดยอดต่อที่หน้าเช็กยอดเดลิเวอรี่ได้เลย)`
          : `เปลี่ยนออเดอร์ #${o.id} เป็น ${targetLabel} เรียบร้อยแล้ว`,
      });
      closeChannelEditor();
      await loadOrders();
    } catch {
      setChannelNotice({ type: "error", text: "เปลี่ยนช่องทางไม่สำเร็จ ลองใหม่อีกครั้งครับ" });
    } finally {
      setEditChannelSaving(false);
      setEditChannelConfirming(false);
    }
  }

  function renderChannelBadge(o: OrderRow) {
    const st = getChannelStyle(o.channel);
    return (
      <span
        style={{
          display: "inline-block",
          borderRadius: 9999,
          backgroundColor: st.bg,
          color: st.textOnBg,
          padding: "2px 10px",
          fontSize: 12,
          fontWeight: 700,
          marginRight: 6,
        }}
      >
        {st.dot} {st.label}
      </span>
    );
  }

  function renderChannelEditor(o: OrderRow) {
    if (editingChannelOrderId !== o.id) return null;
    const lockedByReconcile = o.reconciled === true && !isOwner;
    const targetStyle = CHANNEL_STYLES[editTargetChannel];
    const channelChanged = o.channel !== editTargetChannel;

    return (
      <div
        style={{
          marginTop: 10,
          marginBottom: 10,
          borderRadius: 12,
          border: `1.5px solid ${targetStyle.border}66`,
          backgroundColor: "#FAF8F4",
          padding: 12,
        }}
      >
        <p style={{ margin: "0 0 8px", fontSize: 13, fontWeight: 700, color: "#3A2A18" }}>
          🔄 แก้ช่องทางของออเดอร์ #{o.id}
        </p>

        {lockedByReconcile ? (
          <div>
            <p style={{ margin: "0 0 8px", fontSize: 12, color: "#D62828", fontWeight: 600 }}>
              ออเดอร์นี้กระทบยอดไปแล้ว กรุณาให้เจ้าของร้านเป็นผู้แก้ไขครับ
            </p>
            <button
              type="button"
              onClick={closeChannelEditor}
              style={{
                borderRadius: 9999,
                border: "1px solid #3A2A1833",
                backgroundColor: "#fff",
                color: "#3A2A18",
                padding: "6px 14px",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              ปิด
            </button>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
              {MANUAL_CHANNEL_LIST.map((ch) => {
                const st = CHANNEL_STYLES[ch];
                const selected = editTargetChannel === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => {
                      setEditTargetChannel(ch);
                      setEditChannelConfirming(false);
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      borderRadius: 10,
                      padding: "8px 4px",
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

            <input
              type="text"
              value={editPlatformOrderNo}
              onChange={(e) => {
                setEditPlatformOrderNo(e.target.value);
                setEditChannelConfirming(false);
              }}
              placeholder={
                editTargetChannel === "store"
                  ? "หมายเลขโต๊ะ/ชื่อลูกค้า (ไม่บังคับ)"
                  : "เลขออเดอร์แพลตฟอร์ม (ไม่บังคับ)"
              }
              style={{
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 8,
                border: "1px solid #3A2A1833",
                backgroundColor: "#fff",
                padding: "8px 10px",
                fontSize: 13,
                marginBottom: 8,
              }}
            />

            {o.reconciled === true && channelChanged && (
              <p
                style={{
                  margin: "0 0 8px",
                  borderRadius: 8,
                  backgroundColor: "#FEF3C7",
                  color: "#92400E",
                  padding: "8px 10px",
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                ⚠️ บิลนี้เคยกระทบยอดไว้แล้ว (ค่าคอม {Number(o.fee ?? 0)} บ.) — ถ้าเปลี่ยนช่องทาง ระบบจะรีเซ็ตค่าคอมบิลนี้เป็น 0 เพื่อให้ไปจัดการต่อในหน้าเช็กยอดเดลิเวอรี่
              </p>
            )}

            {editChannelConfirming && (
              <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 700, color: "#D62828" }}>
                ยืนยันเปลี่ยนออเดอร์ #{o.id} เป็น {targetStyle.label} ใช่ไหม? กดปุ่มด้านล่างอีกครั้งเพื่อบันทึก
              </p>
            )}

            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                disabled={editChannelSaving}
                onClick={() => saveChannelChange(o)}
                style={{
                  flex: 1,
                  borderRadius: 9999,
                  backgroundColor: editChannelConfirming ? "#D62828" : targetStyle.bg,
                  color: editChannelConfirming ? "#fff" : targetStyle.textOnBg,
                  border: "none",
                  padding: "9px 12px",
                  fontSize: 13,
                  fontWeight: 700,
                  opacity: editChannelSaving ? 0.5 : 1,
                }}
              >
                {editChannelSaving
                  ? "กำลังบันทึก..."
                  : editChannelConfirming
                  ? `กดอีกครั้งเพื่อยืนยัน (${targetStyle.label})`
                  : `บันทึกเป็น ${targetStyle.label}`}
              </button>
              <button
                type="button"
                disabled={editChannelSaving}
                onClick={closeChannelEditor}
                style={{
                  borderRadius: 9999,
                  border: "1px solid #3A2A1833",
                  backgroundColor: "#fff",
                  color: "#3A2A18",
                  padding: "9px 14px",
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                ยกเลิก
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  const printTotal = printOrder ? orderTotal(printOrder) : 0;
  const isDeliveryPrint =
    !!printOrder && (printOrder.channel === "grab" || printOrder.channel === "lineman");

  return (
    <div>
      {!audioUnlocked && (
        <button
          onClick={unlockAudio}
          aria-label="เปิดเสียงแจ้งเตือน"
          className="no-print"
          style={{
            position: "fixed",
            bottom: 20,
            right: 16,
            zIndex: 50,
            width: 52,
            height: 52,
            borderRadius: "50%",
            background: "#F2B705",
            color: "#3A2A18",
            border: "2px solid #3A2A18",
            fontSize: 22,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 2px 8px rgba(0,0,0,0.25)"
          }}
        >
          🔕
        </button>
      )}

      {alertOrderIds.size > 0 && (
        <div
          className="no-print"
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 50,
            background: "#D62828",
            color: "#fff",
            textAlign: "center",
            padding: "10px 16px",
            fontWeight: 700,
            fontSize: 14
          }}
        >
          🔔 มีออเดอร์เมนูออนไลน์ใหม่ {alertOrderIds.size} รายการ — กำลังแจ้งเตือน (กดพิมพ์บิล / รับเงินแล้ว / ยกเลิก เพื่อหยุดเสียง)
        </div>
      )}

      <div
        className="no-print p-6"
        style={{ paddingTop: alertOrderIds.size > 0 ? 48 : undefined }}
      >
        <div className="mb-1 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {isOwner && (
              <button
                onClick={() => setMenuOpen(true)}
                aria-label="เมนู"
                className="flex h-9 w-9 flex-none items-center justify-center rounded-full border border-forest/20 text-lg text-forestDark"
              >
                ☰
              </button>
            )}
            <h1 className="text-lg font-semibold text-forestDark sm:text-2xl">
              หน้าพนักงาน
            </h1>
          </div>
          <div className="flex items-center gap-3">
            {staffName && (
              <span className="text-sm text-ink/60">สวัสดี {staffName}</span>
            )}
            <button
              onClick={handleLogout}
              className="rounded-full border border-forest/20 px-4 py-1.5 text-sm text-forestDark"
            >
              ออกจากระบบ
            </button>
          </div>
        </div>

        <div className="mb-2 flex gap-1 rounded-2xl bg-forest/10 p-1">
          <button
            onClick={() => setTab("orders")}
            className={`flex-1 rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors sm:py-2.5 sm:text-sm ${
              tab === "orders" ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"
            }`}
          >
            📋 ออเดอร์
          </button>
          <button
            onClick={() => setTab("manualorder")}
            className={`flex-1 rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors sm:py-2.5 sm:text-sm ${
              tab === "manualorder" ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"
            }`}
          >
            ⌨️ คีย์ออเดอร์
          </button>
          <button
            onClick={() => setTab("stock")}
            className={`flex-1 rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors sm:py-2.5 sm:text-sm ${
              tab === "stock" ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"
            }`}
          >
            📦 สต็อก
          </button>
        </div>

        {isOwner && menuOpen && (
          <div className="fixed inset-0 z-40 flex items-end bg-ink/40" onClick={() => setMenuOpen(false)}>
            <div
              className="w-full rounded-t-3xl bg-white p-6"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-lg font-semibold text-forestDark">เมนูเจ้าของร้าน</h3>
                <button onClick={() => setMenuOpen(false)} className="text-sm text-ink/50">ปิด</button>
              </div>
              <div className="space-y-2">
                <button
                  onClick={() => { setTab("dashboard"); setMenuOpen(false); }}
                  className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${
                    tab === "dashboard" ? "bg-[#8B3A2B] text-sand" : "bg-[#8B3A2B]/10 text-[#8B3A2B]"
                  }`}
                >
                  📊 Dashboard
                </button>
                <button
                  onClick={() => { setTab("finance"); setMenuOpen(false); }}
                  className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${
                    tab === "finance" ? "bg-[#8B3A2B] text-sand" : "bg-[#8B3A2B]/10 text-[#8B3A2B]"
                  }`}
                >
                  💰 การเงิน
                </button>
                <button
                  onClick={() => { setTab("upload"); setMenuOpen(false); }}
                  className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${
                    tab === "upload" ? "bg-[#8B3A2B] text-sand" : "bg-[#8B3A2B]/10 text-[#8B3A2B]"
                  }`}
                >
                  📷 อัปโหลดรูป
                </button>
                <button
                  onClick={() => { setTab("test"); setMenuOpen(false); }}
                  className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${
                    tab === "test" ? "bg-[#8B3A2B] text-sand" : "bg-[#8B3A2B]/10 text-[#8B3A2B]"
                  }`}
                >
                  🧪 ทดสอบ
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "orders" && (
          <>
            <ul className="mb-1 list-disc space-y-0.5 pl-4 text-xs text-ink/50">
              <li>เปิดหน้านี้ค้างไว้บนคอม/แท็บเล็ตที่ต่อเครื่องพิมพ์ (อัปเดตเองทุก 5 วิ)</li>
              <li>ออเดอร์เมนูออนไลน์ใหม่ = มีเสียงเตือนดังวน จนกว่าจะพิมพ์บิล/รับเงิน/ยกเลิก</li>
              <li>แตะปุ่ม 🔕 มุมล่างขวา ตอนเปิดหน้าครั้งแรกของวัน เพื่อเปิดเสียง</li>
            </ul>
            <p className="mb-4 text-xs text-ink/30">
              กันจอดับ:{" "}
              {wakeLockStatus === "active"
                ? "เปิดอยู่"
                : wakeLockStatus === "unsupported"
                ? "เครื่องนี้ไม่รองรับ (ไปตั้งค่า \"จอไม่ดับตอนชาร์จ\" ที่ตัวเครื่องแทน)"
                : "กำลังเช็ค..."}
            </p>

            <div className="mb-4 flex gap-1 rounded-2xl bg-forest/10 p-1">
              <button
                onClick={() => setOrdersView("new")}
                className={`flex-1 rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors sm:text-sm ${
                  ordersView === "new" ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"
                }`}
              >
                ออเดอร์ใหม่ ({orders.length})
              </button>
              <button
                onClick={() => setOrdersView("accepted")}
                className={`flex-1 rounded-xl px-3 py-2 text-center text-xs font-semibold transition-colors sm:text-sm ${
                  ordersView === "accepted" ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"
                }`}
              >
                รับเงินแล้ว ({acceptedOrders.length})
              </button>
            </div>

            {channelNotice && (
              <div
                style={{
                  marginBottom: 12,
                  borderRadius: 12,
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: 600,
                  backgroundColor: channelNotice.type === "success" ? "#E6F4EC" : "#FCEAEA",
                  color: channelNotice.type === "success" ? "#0F6B3D" : "#D62828",
                  border: `1.5px solid ${channelNotice.type === "success" ? "#0F6B3D55" : "#D6282855"}`,
                }}
              >
                {channelNotice.type === "success" ? "✅ " : "⚠️ "}
                {channelNotice.text}
              </div>
            )}

            {ordersView === "new" && (
              <>
                {orders.length === 0 && (
                  <p className="text-ink/50">ยังไม่มีออเดอร์ใหม่</p>
                )}
                <div className="space-y-3">
                  {orders.map((o) => (
                    <div
                      key={o.id}
                      className="rounded-xl border border-forest/15 bg-white p-4"
                      style={
                        alertOrderIds.has(o.id)
                          ? { borderColor: "#D62828", borderWidth: 2 }
                          : undefined
                      }
                    >
                      <div className="mb-2 flex items-start justify-between">
                        <div>
                          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4, marginBottom: 4 }}>
                            {renderChannelBadge(o)}
                            <span className="font-semibold text-ink">ออเดอร์ #{o.id}</span>
                          </div>
                          <p className="text-sm text-ink/60">{sourceLabel(o)}</p>
                          <p className="text-xs text-ink/40">{formatDateTime(o.created_at)}</p>
                        </div>
                        {isManualEditableChannel(o.channel, o.order_type) && (
                          <button
                            type="button"
                            onClick={() =>
                              editingChannelOrderId === o.id
                                ? closeChannelEditor()
                                : openChannelEditor(o)
                            }
                            style={{
                              borderRadius: 9999,
                              backgroundColor: "#3A2A1812",
                              color: "#3A2A18",
                              border: "1px solid #3A2A1822",
                              padding: "5px 10px",
                              fontSize: 12,
                              fontWeight: 600,
                              flexShrink: 0,
                            }}
                          >
                            🔄 เปลี่ยนช่องทาง
                          </button>
                        )}
                      </div>

                      {renderChannelEditor(o)}

                      <div className="mt-2 space-y-1 border-t border-forest/10 pt-2 text-sm">
                        {o.items.map((line: any, idx: number) => (
                          <div key={idx}>
                            <p className="text-ink">
                              {line.qty} x {line.name}{" "}
                              <span className="text-[#8B3A2B]">
                                {(line.unitPrice * line.qty).toFixed(0)} บาท
                              </span>
                            </p>
                            {line.options &&
                              String(line.options)
                                .split(",")
                                .map((opt: string) => opt.trim())
                                .filter(Boolean)
                                .map((opt: string, i: number) => (
                                  <p key={i} className="pl-4 text-xs text-ink/60">
                                    + {opt}
                                  </p>
                                ))}
                            {line.note && (
                              <p className="ml-4 mt-1 rounded-md border border-dashed border-forest/30 px-2 py-1 text-xs text-ink/60">
                                {line.note}
                              </p>
                            )}
                          </div>
                        ))}
                        <p className="pt-1 text-right">
                          {o.discount != null && o.discount > 0 && (
                            <>
                              <span className="block text-xs text-ink/50">
                                ยอดรวมรายการ {orderTotal(o).toFixed(0)} บาท
                              </span>
                              <span className="block text-xs text-red-600">
                                ส่วนลด −{o.discount.toFixed(0)} บาท
                              </span>
                            </>
                          )}
                          <span className="font-semibold text-[#8B3A2B]">
                            รวม {(o.total_amount ?? orderTotal(o)).toFixed(0)} บาท
                          </span>
                        </p>
                      </div>

                      <div className="mt-3 flex gap-2">
                        <button
                          onClick={() => setPrintOrder(o)}
                          className="flex-1 rounded-full bg-forest px-3 py-2 text-xs font-medium text-sand sm:text-sm"
                        >
                          🖨️ พิมพ์บิล
                        </button>
                        <button
                          onClick={() => handleAccept(o.id)}
                          className="flex-1 rounded-full bg-green-700 px-3 py-2 text-xs font-medium text-white sm:text-sm"
                        >
                          ✅ รับเงินแล้ว
                        </button>
                        <button
                          onClick={() => handleCancel(o.id)}
                          className="flex-1 rounded-full bg-red-700 px-3 py-2 text-xs font-medium text-white sm:text-sm"
                        >
                          ❌ ยกเลิก
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {ordersView === "accepted" && (
              <>
                {acceptedOrders.length === 0 && (
                  <p className="text-ink/50">ยังไม่มีออเดอร์ที่รับเงินแล้ววันนี้</p>
                )}
                <div className="space-y-3">
                  {acceptedOrders.map((o) => (
                    <div key={o.id} className="rounded-xl border border-forest/15 bg-white p-4">
                      <div className="mb-2 flex items-start justify-between">
                        <div>
                          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4, marginBottom: 4 }}>
                            {renderChannelBadge(o)}
                            <span className="font-semibold text-ink">ออเดอร์ #{o.id}</span>
                          </div>
                          <p className="text-sm text-ink/60">{sourceLabel(o)}</p>
                          <p className="text-xs text-ink/40">{formatDateTime(o.created_at)}</p>
                        </div>
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <p className="font-semibold text-[#8B3A2B]">{(o.total_amount ?? orderTotal(o)).toFixed(0)} บาท</p>
                          {isManualEditableChannel(o.channel, o.order_type) && (
                            <button
                              type="button"
                              onClick={() =>
                                editingChannelOrderId === o.id
                                  ? closeChannelEditor()
                                  : openChannelEditor(o)
                              }
                              style={{
                                marginTop: 4,
                                borderRadius: 9999,
                                backgroundColor: "#3A2A1812",
                                color: "#3A2A18",
                                border: "1px solid #3A2A1822",
                                padding: "5px 10px",
                                fontSize: 12,
                                fontWeight: 600,
                              }}
                            >
                              🔄 เปลี่ยนช่องทาง
                            </button>
                          )}
                        </div>
                      </div>
                      {renderChannelEditor(o)}
                      <button
                        onClick={() => handleUnaccept(o.id)}
                        className="w-full rounded-full bg-red-700 px-3 py-2 text-xs font-medium text-white sm:text-sm"
                      >
                        ↩️ ยกเลิกการรับเงิน (คืนเป็นออเดอร์ใหม่)
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}

        {tab === "manualorder" && <ManualOrderTab staffName={staffName} />}
        {tab === "stock" && <StockTab />}
        {tab === "upload" && isOwner && <UploadImageTab />}
        {tab === "dashboard" && isOwner && <DashboardTab />}
        {tab === "test" && isOwner && <TestOrderTab />}
        {tab === "finance" && isOwner && <FinanceTab />}
      </div>

      {printOrder && (
        <>
          <style>{`
            @media print {
              @page { size: 58mm auto; margin: 0; }
            }
          `}</style>
          <div className="print-area hidden">
            <div
              style={{
                fontFamily: "monospace",
                width: "58mm",
                boxSizing: "border-box",
                padding: "0 2mm",
                fontWeight: 900,
                lineHeight: 1.4,
                fontSize: 16,
                color: "#000"
              }}
            >
              {/* หัวบิล: โลโก้ + ชื่อร้าน อยู่บรรทัดเดียวกัน กึ่งกลาง */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  margin: "0 0 2px"
                }}
              >
                {/* ไฟล์โลโก้ต้องวางไว้ที่ public/logo.png ในโปรเจกต์ ถ้ายังไม่มีไฟล์ รูปจะถูกซ่อนอัตโนมัติ ไม่พังหน้าจอ */}
                <img
                  src="/logo.png"
                  alt=""
                  style={{ height: 26, width: "auto", display: "block" }}
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
                <span style={{ fontWeight: 900, fontSize: 24 }}>SiS HERE</span>
              </div>

              <p style={{ textAlign: "center", fontSize: 17, margin: "0 0 1px" }}>
                {printHeaderLabel(printOrder)}
              </p>
              <p style={{ textAlign: "center", fontSize: 13, fontWeight: 400, margin: "0 0 6px" }}>
                {formatDateTime(printOrder.created_at)}
              </p>

              <div style={{ borderTop: "2px solid #000", margin: "0 0 8px" }} />

              {printOrder.items.map((line: any, idx: number) => (
                <div key={idx} style={{ marginBottom: 10 }}>
                  <p style={{ fontSize: 17, margin: 0 }}>
                    {line.qty} x {line.name}
                    {!isDeliveryPrint && ` ${line.unitPrice.toFixed(0)} บาท`}
                  </p>
                  {line.options &&
                    String(line.options)
                      .split(",")
                      .map((o: string) => o.trim())
                      .filter(Boolean)
                      .map((opt: string, i: number) => (
                        <p key={i} style={{ fontSize: 14, margin: "1px 0 0", paddingLeft: 18 }}>
                          + {opt}
                        </p>
                      ))}
                  {line.note && (
                    <p
                      style={{
                        fontSize: 13,
                        margin: "3px 0 0 18px",
                        padding: "2px 6px",
                        border: "1px dashed #666",
                        display: "inline-block"
                      }}
                    >
                      {line.note}
                    </p>
                  )}
                </div>
              ))}

              <div style={{ borderTop: "1px dashed #000", margin: "2px 0 6px" }} />

              {isDeliveryPrint && (
                <>
                  <p style={{ textAlign: "center", fontSize: 16, fontWeight: 900, margin: "0 0 6px" }}>
                    ** {printOrder.needs_utensils ? "รับช้อนส้อม" : "ไม่รับช้อนส้อม"} **
                  </p>
                  <div style={{ borderTop: "1px dashed #000", margin: "0 0 6px" }} />
                </>
              )}

              {!isDeliveryPrint && (
                <p style={{ fontSize: 18, margin: "0 0 6px" }}>รวม: {printTotal.toFixed(0)} บาท</p>
              )}

              {staffName && <p style={{ fontSize: 12, fontWeight: 400, margin: 0 }}>พนักงาน: {staffName}</p>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
