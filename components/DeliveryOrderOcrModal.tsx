"use client";

import type React from "react";
import type { MenuItem } from "../lib/supabaseClient";
import { CHANNEL_STYLES, getChannelStyle } from "../lib/channels";
import type {
  DeliveryChannel,
  DuplicateOrderMatch,
} from "../lib/deliveryOrderParser";
import { todayBangkok } from "../lib/slipParser";

export type PreparedImage = {
  imageBase64: string;
  mimeType: string;
};

export type OcrDraftItem = {
  id: string;
  menuId: number | null;
  name: string;
  rawName: string;
  matched: boolean;
  qty: number;
  unitPrice: string;
  options: string;
  note: string;
};

export type OcrDraft = {
  channel: DeliveryChannel;
  channelWasUncertain: boolean;
  platformOrderNo: string;
  bookingId: string | null;
  orderDate: string;
  orderTime: string;
  dateWasDetected: boolean;
  dateWarning: string | null;
  autoAccept: boolean;
  needsUtensils: boolean;
  items: OcrDraftItem[];
  discount: string;
  aiTotalAmount: number | null;
  amountMismatchWarning: string | null;
  duplicates: DuplicateOrderMatch[];
  aiProvider: string | null;
  imageCount: number;
};

// สไตล์กันล้นจอสำหรับ <input type="date"> และ <input type="time"> บน iPhone
export const dateInputStyle: React.CSSProperties = {
  display: "block",
  width: "100%",
  minWidth: 0,
  maxWidth: "100%",
  boxSizing: "border-box",
  WebkitAppearance: "none",
  appearance: "none",
  backgroundColor: "#ffffff",
  borderRadius: 10,
  border: "1.5px solid #D6C7B2",
  padding: "9px 10px",
  fontSize: 14,
  height: 42,
  color: "#3A2A18",
};

// ย่อรูปฝั่งหน้าเว็บก่อนส่ง (เร็วขึ้น ไม่เกินขนาดเซิร์ฟเวอร์ และแปลง HEIC ของ iPhone เป็น JPEG)
export async function prepareOrderImage(file: File): Promise<PreparedImage> {
  const readOriginal = (): Promise<PreparedImage> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const base64 = result.includes(",") ? result.split(",")[1] : result;
        resolve({ imageBase64: base64, mimeType: file.type || "image/jpeg" });
      };
      reader.onerror = () => reject(new Error("อ่านไฟล์รูปไม่สำเร็จ"));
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
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { imageBase64: dataUrl.split(",")[1] ?? "", mimeType: "image/jpeg" };
  } catch {
    return readOriginal();
  }
}

export function formatBangkokDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const datePart = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    year: "2-digit",
  }).format(d);
  const timePart = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${datePart} ${timePart} น.`;
}

export function formatOrderNoBadge(orderNo: string): string {
  const trimmed = orderNo.trim();
  if (!trimmed) return "";
  return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

export function orderStatusLabelTh(status: string): string {
  if (status === "accepted") return "รับเงินแล้ว";
  if (status === "new") return "ยังไม่รับเงิน";
  if (status === "cancelled") return "ยกเลิก";
  return status;
}

type Props = {
  draft: OcrDraft;
  menuItems: MenuItem[];
  getEffectiveName: (item: MenuItem) => string;
  saving: boolean;
  modalError: string | null;
  confirmDuplicate: boolean;
  onChangeDraft: (updater: (prev: OcrDraft) => OcrDraft) => void;
  onCancelConfirmDuplicate: () => void;
  onClose: () => void;
  onApplyToForm: () => void;
  onSaveDirectly: (allowDuplicate: boolean) => void;
};

export default function DeliveryOrderOcrModal({
  draft,
  menuItems,
  getEffectiveName,
  saving,
  modalError,
  confirmDuplicate,
  onChangeDraft,
  onCancelConfirmDuplicate,
  onClose,
  onApplyToForm,
  onSaveDirectly,
}: Props) {
  const subtotal = draft.items.reduce(
    (sum, it) => sum + Math.max(1, it.qty) * Math.max(0, Number(it.unitPrice) || 0),
    0
  );
  const discountVal = Math.max(0, Number(draft.discount) || 0);
  const total = Math.max(0, subtotal - discountVal);
  const isPastDate = Boolean(draft.orderDate && draft.orderDate < todayBangkok());

  function updateItem(itemId: string, patch: Partial<OcrDraftItem>) {
    onChangeDraft((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
    }));
  }

  function removeItem(itemId: string) {
    onChangeDraft((prev) => ({
      ...prev,
      items: prev.items.filter((it) => it.id !== itemId),
    }));
  }

  function addBlankItem() {
    onChangeDraft((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `ocr-item-${Date.now()}-${prev.items.length}`,
          menuId: null,
          name: "",
          rawName: "",
          matched: false,
          qty: 1,
          unitPrice: "0",
          options: "",
          note: "",
        },
      ],
    }));
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        backgroundColor: "rgba(31, 22, 13, 0.58)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 540,
          maxHeight: "92vh",
          backgroundColor: "#FAF6F0",
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          boxShadow: "0 -6px 24px rgba(0,0,0,0.22)",
        }}
      >
        {/* หัวหน้าต่าง */}
        <div
          style={{
            padding: "14px 18px",
            backgroundColor: "#ffffff",
            borderBottom: "1px solid #E8DDD0",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#3A2A18" }}>
              📸 ตรวจทานออเดอร์จากภาพ
            </h3>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "#785A3A" }}>
              อ่านจาก {draft.imageCount} รูป · แก้ไขได้ทุกช่องก่อนบันทึก
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              borderRadius: 9999,
              padding: "6px 12px",
              fontSize: 13,
              fontWeight: 700,
              backgroundColor: "#F3ECE3",
              color: "#3A2A18",
              border: "none",
            }}
          >
            ปิด
          </button>
        </div>

        {/* เนื้อหาเลื่อนได้ */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "14px 16px 20px",
            WebkitOverflowScrolling: "touch",
          }}
        >
          {/* ป้ายเตือนสีแดงเมื่อพบเลขออเดอร์ซ้ำใน Supabase */}
          {draft.duplicates.length > 0 && (
            <div
              style={{
                marginBottom: 12,
                borderRadius: 14,
                padding: "12px 14px",
                backgroundColor: "#FEE2E2",
                border: "2px solid #DC2626",
                color: "#991B1B",
              }}
            >
              <p style={{ margin: "0 0 6px", fontSize: 14, fontWeight: 800 }}>
                🚨 พบเลขออเดอร์ซ้ำในระบบแล้ว!
              </p>
              <p style={{ margin: "0 0 6px", fontSize: 12, lineHeight: 1.45 }}>
                ระบบพบออเดอร์ที่เลขตรงกันบันทึกไว้แล้ว กรุณาตรวจสอบก่อนบันทึกเพื่อป้องกันยอดซ้ำ:
              </p>
              {draft.duplicates.slice(0, 3).map((dup) => (
                <div
                  key={dup.id}
                  style={{
                    marginTop: 4,
                    padding: "6px 8px",
                    borderRadius: 8,
                    backgroundColor: "#ffffff",
                    border: "1px solid #FCA5A5",
                    fontSize: 12,
                    color: "#7F1D1D",
                  }}
                >
                  <strong>ออเดอร์ #{dup.id}</strong> · {getChannelStyle(dup.channel).label}{" "}
                  {dup.platform_order_no ? formatOrderNoBadge(dup.platform_order_no) : ""} ·{" "}
                  {formatBangkokDateTime(dup.created_at)} ·{" "}
                  <strong>{Number(dup.total_amount ?? 0).toFixed(0)} บาท</strong> (
                  {orderStatusLabelTh(dup.status)})
                </div>
              ))}
            </div>
          )}

          {/* ป้ายเตือนช่องทาง/วันที่/ยอดรวม */}
          {(draft.channelWasUncertain ||
            draft.dateWarning ||
            draft.amountMismatchWarning) && (
            <div
              style={{
                marginBottom: 12,
                borderRadius: 12,
                padding: "10px 12px",
                backgroundColor: "#FEF3C7",
                border: "1.5px solid #F59E0B",
                color: "#92400E",
                fontSize: 12,
                lineHeight: 1.45,
              }}
            >
              {draft.channelWasUncertain && (
                <p style={{ margin: "0 0 4px" }}>
                  ⚠️ แยกช่องทางจากภาพไม่ชัดเจน กรุณาตรวจเลือก Grab / LINE MAN ด้านล่างครับ
                </p>
              )}
              {draft.dateWarning && (
                <p style={{ margin: "0 0 4px" }}>📅 {draft.dateWarning}</p>
              )}
              {draft.amountMismatchWarning && (
                <p style={{ margin: 0 }}>💰 {draft.amountMismatchWarning}</p>
              )}
            </div>
          )}

          {/* การ์ดข้อมูลหลัก: ช่องทาง + เลขออเดอร์ + วันเวลา + ช้อนส้อม */}
          <div
            style={{
              backgroundColor: "#ffffff",
              borderRadius: 14,
              padding: 14,
              border: "1px solid #E8DDD0",
              marginBottom: 12,
            }}
          >
            <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#785A3A" }}>
              ช่องทางเดลิเวอรี่
            </p>
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              {(["grab", "lineman"] as DeliveryChannel[]).map((ch) => {
                const st = CHANNEL_STYLES[ch];
                const selected = draft.channel === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => onChangeDraft((prev) => ({ ...prev, channel: ch }))}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      borderRadius: 12,
                      padding: "10px 8px",
                      fontSize: 14,
                      fontWeight: 800,
                      whiteSpace: "nowrap",
                      border: selected ? `2px solid ${st.border}` : `1.5px solid ${st.border}55`,
                      backgroundColor: selected ? st.bg : st.tint,
                      color: selected ? st.textOnBg : st.textOnTint,
                    }}
                  >
                    {selected ? `✓ ${st.label}` : st.label}
                  </button>
                );
              })}
            </div>

            <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#785A3A" }}>
              เลขออเดอร์ (platform_order_no)
            </p>
            <input
              type="text"
              value={draft.platformOrderNo}
              onChange={(e) => {
                const val = e.target.value;
                onChangeDraft((prev) => ({ ...prev, platformOrderNo: val, duplicates: [] }));
                onCancelConfirmDuplicate();
              }}
              placeholder={draft.channel === "grab" ? "เช่น GF-586" : "เช่น #2388"}
              style={{
                width: "100%",
                boxSizing: "border-box",
                borderRadius: 10,
                border: "1.5px solid #D6C7B2",
                padding: "9px 12px",
                fontSize: 14,
                fontWeight: 700,
                color: "#3A2A18",
                backgroundColor: "#ffffff",
              }}
            />
            {draft.bookingId && (
              <div
                style={{
                  marginTop: 6,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  fontSize: 12,
                  color: "#785A3A",
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  รหัสใบสั่งซื้อ: {draft.bookingId}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeDraft((prev) =>
                      prev.bookingId
                        ? {
                            ...prev,
                            platformOrderNo: prev.bookingId,
                            bookingId: prev.platformOrderNo.trim() || null,
                          }
                        : prev
                    )
                  }
                  style={{
                    flexShrink: 0,
                    borderRadius: 8,
                    padding: "3px 8px",
                    fontSize: 11,
                    fontWeight: 700,
                    backgroundColor: "#F3ECE3",
                    color: "#3A2A18",
                    border: "1px solid #D6C7B2",
                  }}
                >
                  สลับใช้เลขนี้
                </button>
              </div>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#785A3A" }}>
                  วันที่สั่ง (เวลาไทย)
                </p>
                <input
                  type="date"
                  value={draft.orderDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    onChangeDraft((prev) => ({
                      ...prev,
                      orderDate: nextDate,
                      autoAccept: Boolean(nextDate && nextDate < todayBangkok()),
                    }));
                  }}
                  style={dateInputStyle}
                />
              </div>
              <div style={{ width: 120, flexShrink: 0, minWidth: 0 }}>
                <p style={{ margin: "0 0 6px", fontSize: 12, fontWeight: 700, color: "#785A3A" }}>
                  เวลาสั่ง
                </p>
                <input
                  type="time"
                  value={draft.orderTime}
                  onChange={(e) =>
                    onChangeDraft((prev) => ({ ...prev, orderTime: e.target.value }))
                  }
                  style={dateInputStyle}
                />
              </div>
            </div>

            {isPastDate && (
              <label
                style={{
                  marginTop: 10,
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 10,
                  backgroundColor: "#ECFDF3",
                  border: "1px solid #86EFAC",
                  fontSize: 12,
                  color: "#14532D",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={draft.autoAccept}
                  onChange={(e) =>
                    onChangeDraft((prev) => ({ ...prev, autoAccept: e.target.checked }))
                  }
                  style={{ marginTop: 2, width: 16, height: 16, flexShrink: 0 }}
                />
                <span>
                  <strong>บันทึกเป็น &ldquo;รับเงินแล้วทันที&rdquo;</strong> (ออเดอร์ย้อนหลัง จะได้เข้ายอดขายแดชบอร์ดและหน้าเช็กยอดเดลิเวอรี่ทันที)
                </span>
              </label>
            )}

            <p style={{ margin: "12px 0 6px", fontSize: 12, fontWeight: 700, color: "#785A3A" }}>
              ช้อนส้อม
            </p>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                onClick={() => onChangeDraft((prev) => ({ ...prev, needsUtensils: true }))}
                style={{
                  flex: 1,
                  borderRadius: 9999,
                  padding: "8px 10px",
                  fontSize: 13,
                  fontWeight: 700,
                  border: "1.5px solid",
                  ...(draft.needsUtensils
                    ? { backgroundColor: "#0D9488", color: "#ffffff", borderColor: "#0D9488" }
                    : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#D6C7B2" }),
                }}
              >
                รับช้อนส้อม
              </button>
              <button
                type="button"
                onClick={() => onChangeDraft((prev) => ({ ...prev, needsUtensils: false }))}
                style={{
                  flex: 1,
                  borderRadius: 9999,
                  padding: "8px 10px",
                  fontSize: 13,
                  fontWeight: 700,
                  border: "1.5px solid",
                  ...(!draft.needsUtensils
                    ? { backgroundColor: "#D62828", color: "#ffffff", borderColor: "#D62828" }
                    : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#D6C7B2" }),
                }}
              >
                ไม่รับช้อนส้อม
              </button>
            </div>
          </div>

          {/* การ์ดรายการอาหารที่อ่านได้ */}
          <div
            style={{
              backgroundColor: "#ffffff",
              borderRadius: 14,
              padding: 14,
              border: "1px solid #E8DDD0",
              marginBottom: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 10,
              }}
            >
              <p style={{ margin: 0, fontSize: 13, fontWeight: 800, color: "#3A2A18" }}>
                รายการอาหาร ({draft.items.length} รายการ)
              </p>
              <button
                type="button"
                onClick={addBlankItem}
                style={{
                  borderRadius: 9999,
                  padding: "5px 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  backgroundColor: "#FFF3E6",
                  color: "#C2410C",
                  border: "1px solid #FDBA74",
                }}
              >
                ＋ เพิ่มรายการ
              </button>
            </div>

            {draft.items.length === 0 && (
              <p style={{ margin: "0 0 8px", fontSize: 13, color: "#991B1B" }}>
                อ่านรายการอาหารจากภาพไม่ได้ กด &ldquo;＋ เพิ่มรายการ&rdquo; ด้านบนเพื่อเพิ่มเองได้เลยครับ
              </p>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {draft.items.map((item, idx) => {
                const priceVal = Math.max(0, Number(item.unitPrice) || 0);
                const lineTotal = priceVal * Math.max(1, item.qty);
                return (
                  <div
                    key={item.id}
                    style={{
                      borderRadius: 12,
                      padding: 10,
                      backgroundColor: "#FAF6F0",
                      border: item.menuId !== null ? "1px solid #BBF7D0" : "1px solid #FCD34D",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: 9999,
                          backgroundColor: item.menuId !== null ? "#DCFCE7" : "#FEF3C7",
                          color: item.menuId !== null ? "#166534" : "#92400E",
                        }}
                      >
                        {item.menuId !== null
                          ? `✓ ตรงเมนูร้าน (#${idx + 1})`
                          : `⚠️ พิมพ์เอง / เลือกเมนูร้าน (#${idx + 1})`}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeItem(item.id)}
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          color: "#DC2626",
                          backgroundColor: "transparent",
                          border: "none",
                          padding: "2px 4px",
                        }}
                      >
                        ลบ
                      </button>
                    </div>

                    {item.rawName && item.rawName !== item.name && (
                      <p style={{ margin: "0 0 6px", fontSize: 11, color: "#785A3A" }}>
                        ในภาพ: {item.rawName}
                      </p>
                    )}

                    <select
                      value={item.menuId !== null ? String(item.menuId) : "__custom__"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "__custom__") {
                          updateItem(item.id, { menuId: null, matched: false });
                          return;
                        }
                        const found = menuItems.find((m) => String(m.id) === val);
                        if (found) {
                          updateItem(item.id, {
                            menuId: found.id,
                            name: getEffectiveName(found),
                            matched: true,
                          });
                        }
                      }}
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        borderRadius: 8,
                        border: "1px solid #D6C7B2",
                        backgroundColor: "#ffffff",
                        padding: "8px 10px",
                        fontSize: 13,
                        fontWeight: 700,
                        color: "#3A2A18",
                        marginBottom: 6,
                      }}
                    >
                      <option value="__custom__">✏️ ใช้ชื่อที่พิมพ์เอง (ไม่อยู่ในลิสต์เมนู)</option>
                      {menuItems.map((m) => (
                        <option key={m.id} value={String(m.id)}>
                          {getEffectiveName(m)}
                        </option>
                      ))}
                    </select>

                    {item.menuId === null && (
                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateItem(item.id, { name: e.target.value })}
                        placeholder="พิมพ์ชื่อเมนู"
                        style={{
                          width: "100%",
                          boxSizing: "border-box",
                          borderRadius: 8,
                          border: "1px solid #D6C7B2",
                          backgroundColor: "#ffffff",
                          padding: "7px 10px",
                          fontSize: 13,
                          color: "#3A2A18",
                          marginBottom: 6,
                        }}
                      />
                    )}

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => updateItem(item.id, { qty: Math.max(1, item.qty - 1) })}
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 9999,
                            border: "1px solid #D6C7B2",
                            backgroundColor: "#ffffff",
                            fontSize: 15,
                            fontWeight: 700,
                            color: "#3A2A18",
                          }}
                        >
                          −
                        </button>
                        <span
                          style={{
                            minWidth: 20,
                            textAlign: "center",
                            fontSize: 14,
                            fontWeight: 700,
                            color: "#3A2A18",
                          }}
                        >
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateItem(item.id, { qty: item.qty + 1 })}
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 9999,
                            border: "1px solid #D6C7B2",
                            backgroundColor: "#ffffff",
                            fontSize: 15,
                            fontWeight: 700,
                            color: "#3A2A18",
                          }}
                        >
                          +
                        </button>
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={item.unitPrice}
                          onChange={(e) => updateItem(item.id, { unitPrice: e.target.value })}
                          placeholder="ราคา/หน่วย"
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            borderRadius: 8,
                            border: "1px solid #D6C7B2",
                            backgroundColor: "#ffffff",
                            padding: "6px 8px",
                            fontSize: 13,
                            color: "#3A2A18",
                          }}
                        />
                      </div>

                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 800,
                          color: "#8B3A2B",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {lineTotal.toFixed(0)} บ.
                      </span>
                    </div>

                    <input
                      type="text"
                      value={item.options}
                      onChange={(e) => updateItem(item.id, { options: e.target.value })}
                      placeholder="ตัวเลือกเสริม/ท็อปปิ้ง (เช่น อกไก่, เพิ่มข้าว)"
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        borderRadius: 8,
                        border: "1px solid #E5D9C8",
                        backgroundColor: "#ffffff",
                        padding: "6px 8px",
                        fontSize: 12,
                        color: "#3A2A18",
                        marginBottom: 4,
                      }}
                    />

                    <input
                      type="text"
                      value={item.note}
                      onChange={(e) => updateItem(item.id, { note: e.target.value })}
                      placeholder="หมายเหตุเพิ่มเติม (ไม่บังคับ)"
                      style={{
                        width: "100%",
                        boxSizing: "border-box",
                        borderRadius: 8,
                        border: "1px solid #E5D9C8",
                        backgroundColor: "#ffffff",
                        padding: "6px 8px",
                        fontSize: 12,
                        color: "#3A2A18",
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </div>

          {/* สรุปยอดและส่วนลด */}
          <div
            style={{
              backgroundColor: "#ffffff",
              borderRadius: 14,
              padding: 14,
              border: "1px solid #E8DDD0",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 13, color: "#785A3A" }}>ส่วนลดท้ายบิล (บาท)</span>
              <input
                type="number"
                inputMode="decimal"
                value={draft.discount}
                onChange={(e) =>
                  onChangeDraft((prev) => ({ ...prev, discount: e.target.value }))
                }
                placeholder="0"
                style={{
                  width: 100,
                  boxSizing: "border-box",
                  borderRadius: 8,
                  border: "1px solid #D6C7B2",
                  padding: "6px 8px",
                  fontSize: 13,
                  textAlign: "right",
                  color: "#3A2A18",
                }}
              />
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "baseline",
                justifyContent: "space-between",
                borderTop: "1px solid #EFE6DA",
                paddingTop: 8,
              }}
            >
              <span style={{ fontSize: 14, fontWeight: 700, color: "#3A2A18" }}>
                ยอดรวมสุทธิ
              </span>
              <div style={{ textAlign: "right" }}>
                <span style={{ fontSize: 20, fontWeight: 800, color: "#0F6B3D" }}>
                  {total.toFixed(0)} บาท
                </span>
                {draft.aiTotalAmount !== null && draft.aiTotalAmount > 0 && (
                  <p style={{ margin: "2px 0 0", fontSize: 11, color: "#785A3A" }}>
                    ยอดสุทธิที่อ่านจากภาพ: {draft.aiTotalAmount.toFixed(0)} บาท
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ปุ่มด้านล่างติดจอตลอด (ยืนยัน 2 ขั้นใน UI หากพบออเดอร์ซ้ำ) */}
        <div
          style={{
            padding: "12px 16px 16px",
            backgroundColor: "#ffffff",
            borderTop: "1px solid #E8DDD0",
          }}
        >
          {modalError && (
            <p
              style={{
                margin: "0 0 8px",
                fontSize: 13,
                fontWeight: 700,
                color: "#DC2626",
                textAlign: "center",
              }}
            >
              ⚠️ {modalError}
            </p>
          )}

          {confirmDuplicate ? (
            <div
              style={{
                borderRadius: 12,
                padding: "10px 12px",
                backgroundColor: "#FEE2E2",
                border: "1.5px solid #DC2626",
              }}
            >
              <p
                style={{
                  margin: "0 0 8px",
                  fontSize: 13,
                  fontWeight: 800,
                  color: "#991B1B",
                  textAlign: "center",
                }}
              >
                ⚠️ ยืนยันว่าจะบันทึกออเดอร์ซ้ำนี้ใช่ไหม?
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => onSaveDirectly(true)}
                  style={{
                    flex: 1,
                    borderRadius: 9999,
                    padding: "11px 12px",
                    fontSize: 14,
                    fontWeight: 800,
                    backgroundColor: "#DC2626",
                    color: "#ffffff",
                    border: "none",
                    opacity: saving ? 0.6 : 1,
                  }}
                >
                  {saving ? "กำลังบันทึก..." : "ยืนยันบันทึกซ้ำ"}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={onCancelConfirmDuplicate}
                  style={{
                    borderRadius: 9999,
                    padding: "11px 16px",
                    fontSize: 14,
                    fontWeight: 700,
                    backgroundColor: "#ffffff",
                    color: "#991B1B",
                    border: "1.5px solid #DC2626",
                  }}
                >
                  ยกเลิก
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button
                type="button"
                disabled={saving}
                onClick={() => onSaveDirectly(false)}
                style={{
                  width: "100%",
                  borderRadius: 9999,
                  padding: "13px 16px",
                  fontSize: 15,
                  fontWeight: 800,
                  backgroundColor: CHANNEL_STYLES[draft.channel].bg,
                  color: CHANNEL_STYLES[draft.channel].textOnBg,
                  border: "none",
                  boxShadow: "0 4px 10px rgba(0,0,0,0.16)",
                  opacity: saving ? 0.6 : 1,
                }}
              >
                {saving
                  ? "กำลังบันทึก..."
                  : draft.duplicates.length > 0
                  ? `⚠️ บันทึกออเดอร์ (${CHANNEL_STYLES[draft.channel].label}) — พบเลขซ้ำ`
                  : `บันทึกออเดอร์ทันที (${CHANNEL_STYLES[draft.channel].label})`}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={onApplyToForm}
                style={{
                  width: "100%",
                  borderRadius: 9999,
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: 700,
                  backgroundColor: "#F3ECE3",
                  color: "#3A2A18",
                  border: "1px solid #D6C7B2",
                }}
              >
                นำไปแก้ต่อในหน้าคีย์ออเดอร์
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
