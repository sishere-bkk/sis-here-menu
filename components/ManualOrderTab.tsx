"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase, MenuItem, OptionGroup } from "../lib/supabaseClient";
import {
  CHANNEL_STYLES,
  MANUAL_CHANNEL_LIST,
  type ManualChannel,
} from "../lib/channels";

type QuickPreset = {
  id: string;
  category: string;
  selection_type: "single" | "multi";
  name: string;
  price: number;
  sort_order: number;
};

type OrderLine = {
  key: string;
  name: string;
  qty: number;
  unitPrice: number;
  options: string;
  note: string;
  isCustom: boolean;
  sourceItem?: MenuItem;
  selections?: Record<string, string[]>;
};

// หน้านี้ใช้คีย์ออเดอร์ Grab/LINE MAN/หน้าร้าน เลยต้องใช้ชื่อ/ราคา/ตัวเลือก/รูป
// เวอร์ชัน "delivery_*" แทนของเมนูออนไลน์ปกติเสมอ (ถ้าไม่ได้ตั้งไว้ ค่อย fallback ไปใช้ของเดิม)
// ยกเว้นรูป (delivery_image_url) ที่ตั้งใจ "ไม่" fallback ไปใช้รูปเมนูออนไลน์ เพราะอยากแยกกันเด็ดขาด

const EXTRAS_CATEGORY = "ของทานเล่น ราคาพิเศษ";
// หมวดที่ไม่ต้องมี popup ตัวเลือกเลย (กด + แล้วเพิ่มลงออเดอร์ทันที)
const NO_OPTIONS_CATEGORIES = ["เครื่องดื่ม", "สลัดและของทานเล่น"];

type Channel = ManualChannel;

function getEffectivePrice(item: MenuItem): number {
  const deliveryPrice = (item as any).delivery_price;
  return deliveryPrice !== null && deliveryPrice !== undefined ? deliveryPrice : item.price;
}

function getEffectiveName(item: MenuItem): string {
  const deliveryName = (item as any).delivery_name;
  return deliveryName !== null && deliveryName !== undefined && deliveryName !== ""
    ? deliveryName
    : item.name;
}

function getEffectiveOptions(item: MenuItem): { groups: OptionGroup[] } | null {
  const deliveryOptions = (item as any).delivery_options;
  if (deliveryOptions && deliveryOptions.groups) return deliveryOptions;
  return item.options ?? null;
}

// รูปสำหรับหน้าคีย์ออเดอร์เท่านั้น ไม่ fallback ไปใช้รูปเมนูออนไลน์ (แยกกันเด็ดขาดตามที่ต้องการ)
function getDeliveryImage(item: MenuItem): string | null {
  const url = (item as any).delivery_image_url;
  return url ? url : null;
}

export default function ManualOrderTab({ staffName }: { staffName: string }) {
  const [channel, setChannel] = useState<Channel>("grab");
  const [platformOrderNo, setPlatformOrderNo] = useState("");
  const [needsUtensils, setNeedsUtensils] = useState(true);
  const [discountInput, setDiscountInput] = useState("");
  const [appliedDiscount, setAppliedDiscount] = useState(0);

  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [presets, setPresets] = useState<QuickPreset[]>([]);
  const [lines, setLines] = useState<OrderLine[]>([]);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState<"menu" | "quick">("menu");

  const [optionItem, setOptionItem] = useState<MenuItem | null>(null);
  const [modalSelections, setModalSelections] = useState<Record<string, string[]>>({});
  const [modalNote, setModalNote] = useState("");

  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [optionError, setOptionError] = useState("");
  const [customError, setCustomError] = useState("");

  useEffect(() => {
    async function load() {
      // ดึงเมนูทั้งหมดที่ available=true มาให้ครบ (รวมเมนู delivery_only ด้วย)
      // หน้าลูกค้า (app/page.tsx) ต่างหากที่กรอง delivery_only ออก ไม่ใช่หน้านี้
      const [{ data: menuData }, { data: presetData }] = await Promise.all([
        supabase.from("menu").select("*").eq("available", true),
        supabase.from("quick_add_presets").select("*").eq("active", true).order("sort_order")
      ]);
      if (menuData) setMenuItems(menuData as MenuItem[]);
      if (presetData) setPresets(presetData as QuickPreset[]);
    }
    load();
  }, []);

  // จัดกลุ่มเมนูตามหมวด (บาง category ใน DB มีช่องว่างนำหน้าติดมา เลย trim() ก่อนจัดกลุ่ม กันแตกกลุ่มโดยไม่ตั้งใจ)
  // ลำดับหมวดที่ต้องการให้เรียงตอนเลือกเมนู หมวดที่ไม่ได้ระบุไว้จะต่อท้ายตามลำดับที่เจอ
  const CATEGORY_ORDER = [
    "อร่อยซ่ากับโค้ก",
    "เซตสุดฮิต",
    "อาหารเช้า",
    "สปาเก็ตตี้",
    "ข้าวผัด",
    "ข้าว",
    "สลัดและของทานเล่น"
  ];

  const menuGroups = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const item of menuItems) {
      const cat = (item.category || "อื่นๆ").trim();
      const list = map.get(cat) ?? [];
      list.push(item);
      map.set(cat, list);
    }
    const entries = Array.from(map.entries());
    entries.sort((a, b) => {
      const ia = CATEGORY_ORDER.indexOf(a[0]);
      const ib = CATEGORY_ORDER.indexOf(b[0]);
      const ra = ia === -1 ? CATEGORY_ORDER.length : ia;
      const rb = ib === -1 ? CATEGORY_ORDER.length : ib;
      return ra - rb;
    });
    return entries;
  }, [menuItems]);

  // "ของทานเล่น ราคาพิเศษ" แนบเป็นกลุ่มตัวเลือกท้าย popup ของเมนูแทน เลยตัดออกจากแท็บ "รายการเพิ่มเติม"
  const presetGroups = useMemo(() => {
    const map = new Map<string, QuickPreset[]>();
    for (const p of presets) {
      if (p.category === EXTRAS_CATEGORY) continue;
      const list = map.get(p.category) ?? [];
      list.push(p);
      map.set(p.category, list);
    }
    return Array.from(map.entries());
  }, [presets]);

  const extrasGroup: OptionGroup | null = useMemo(() => {
    const extras = presets.filter((p) => p.category === EXTRAS_CATEGORY);
    if (extras.length === 0) return null;
    return {
      name: EXTRAS_CATEGORY,
      type: "multi",
      required: false,
      choices: extras.map((p) => ({ label: p.name, price_diff: p.price }))
    };
  }, [presets]);

  function getModalGroups(item: MenuItem): OptionGroup[] {
    const own = getEffectiveOptions(item)?.groups ?? [];
    const category = (item.category || "").trim();
    if (NO_OPTIONS_CATEGORIES.includes(category)) return own;
    // เซตสุดฮิต ใส่ "ของทานเล่น ราคาพิเศษ" ต่อรายการในเซตไว้ใน delivery_options โดยตรงแล้ว (ทำ SQL แยก)
    // เลยไม่ให้ระบบแนบกลุ่มนี้ซ้ำเข้าไปอีกชั้นสำหรับหมวดนี้
    if (category === "เซตสุดฮิต") return own;
    return extrasGroup ? [...own, extrasGroup] : own;
  }

  function hasOptions(item: MenuItem) {
    return getModalGroups(item).length > 0;
  }

  function openMenuItem(item: MenuItem) {
    if (!hasOptions(item)) {
      addOrIncrementLine({
        key: `menu-${item.id}-{}`,
        name: getEffectiveName(item),
        qty: 1,
        unitPrice: getEffectivePrice(item),
        options: "",
        note: "",
        isCustom: false,
        sourceItem: item,
        selections: {}
      });
      setPickerOpen(false);
      return;
    }
    const initial: Record<string, string[]> = {};
    for (const g of getModalGroups(item)) initial[g.name] = [];
    setModalSelections(initial);
    setModalNote("");
    setOptionError("");
    setOptionItem(item);
  }

  function toggleChoice(group: OptionGroup, label: string) {
    setModalSelections((prev) => {
      const current = prev[group.name] ?? [];
      if (group.type === "single") return { ...prev, [group.name]: [label] };
      const isSelected = current.includes(label);
      return {
        ...prev,
        [group.name]: isSelected
          ? current.filter((l) => l !== label)
          : [...current, label]
      };
    });
  }

  function confirmOptions() {
    if (!optionItem) return;
    const groups = getModalGroups(optionItem);
    for (const g of groups) {
      if (g.required && (modalSelections[g.name] ?? []).length === 0) {
        setOptionError(`กรุณาเลือก "${g.name}" ก่อนครับ`);
        return;
      }
    }
    setOptionError("");
    let priceDiff = 0;
    for (const g of groups) {
      const selected = modalSelections[g.name] ?? [];
      for (const c of g.choices) if (selected.includes(c.label)) priceDiff += c.price_diff;
    }
    const optionText = Object.values(modalSelections).flat().join(", ");
    addOrIncrementLine({
      key: `menu-${optionItem.id}-${JSON.stringify(modalSelections)}-${modalNote}`,
      name: getEffectiveName(optionItem),
      qty: 1,
      unitPrice: getEffectivePrice(optionItem) + priceDiff,
      options: optionText,
      note: modalNote,
      isCustom: false,
      sourceItem: optionItem,
      selections: modalSelections
    });
    setOptionItem(null);
    setPickerOpen(false);
  }

  function addOrIncrementLine(newLine: OrderLine) {
    setLines((prev) => {
      const existing = prev.find((l) => l.key === newLine.key);
      if (existing) {
        return prev.map((l) =>
          l.key === newLine.key ? { ...l, qty: l.qty + 1 } : l
        );
      }
      return [...prev, newLine];
    });
  }

  function addPreset(p: QuickPreset) {
    addOrIncrementLine({
      key: `preset-${p.id}`,
      name: p.name,
      qty: 1,
      unitPrice: p.price,
      options: "",
      note: "",
      isCustom: true
    });
  }

  function addCustomManual() {
    if (!customName.trim() || !customPrice) {
      setCustomError("กรอกชื่อและราคาก่อนครับ");
      return;
    }
    setCustomError("");
    addOrIncrementLine({
      key: `custom-${Date.now()}`,
      name: customName.trim(),
      qty: 1,
      unitPrice: Number(customPrice),
      options: "",
      note: "",
      isCustom: true
    });
    setCustomName("");
    setCustomPrice("");
    setPickerOpen(false);
  }

  function duplicateLine(line: OrderLine) {
    if (!line.sourceItem) {
      changeQty(line.key, 1);
      return;
    }
    setModalSelections(line.selections ?? {});
    setModalNote(line.note);
    setOptionItem(line.sourceItem);
    setPickerOpen(true);
  }

  function changeQty(key: string, delta: number) {
    setLines((prev) => {
      const next = prev
        .map((l) => (l.key === key ? { ...l, qty: l.qty + delta } : l))
        .filter((l) => l.qty > 0);
      return next;
    });
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
  const discountValue = appliedDiscount;
  const total = Math.max(0, subtotal - discountValue);

  function confirmDiscount() {
    setAppliedDiscount(Number(discountInput) || 0);
    setPickerOpen(false);
  }

  async function submitOrder() {
    if (lines.length === 0) {
      setStatusBanner({ type: "error", text: "ยังไม่มีรายการในออเดอร์ครับ กรุณาเพิ่มรายการก่อน" });
      return;
    }
    setSubmitting(true);
    setStatusBanner(null);
    const submittedChannelLabel = CHANNEL_STYLES[channel].label;
    try {
      const res = await fetch("/api/manual-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          platformOrderNo: platformOrderNo || null,
          keyedBy: staffName || null,
          needsUtensils: channel === "store" ? true : needsUtensils,
          discount: discountValue,
          items: lines.map((l) => ({
            name: l.name,
            qty: l.qty,
            unitPrice: l.unitPrice,
            options: l.options,
            note: l.note,
            isCustom: l.isCustom
          })),
          total: subtotal
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusBanner({
          type: "error",
          text: "บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ")
        });
        return;
      }
      setStatusBanner({
        type: "success",
        text: `บันทึกออเดอร์สำเร็จ #${data.orderId} (${submittedChannelLabel}) — ไปพิมพ์บิลได้ที่แท็บออเดอร์`
      });
      setLines([]);
      setPlatformOrderNo("");
      setNeedsUtensils(true);
      setDiscountInput("");
      setAppliedDiscount(0);
    } catch {
      setStatusBanner({ type: "error", text: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้งครับ" });
    } finally {
      setSubmitting(false);
    }
  }

  const activeChannelStyle = CHANNEL_STYLES[channel];

  return (
    <div style={{ paddingBottom: 40 }}>
      {/* สีปุ่มช่องทางแยกขาดจากกันชัดเจน: Grab เขียวเข้ม / LINE MAN น้ำเงินสด / หน้าร้าน น้ำตาลเข้ม */}
      <p style={{ margin: "0 0 8px", fontSize: 13, fontWeight: 700, color: "#3A2A18" }}>
        เลือกช่องทางออเดอร์
      </p>
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        {MANUAL_CHANNEL_LIST.map((ch) => {
          const st = CHANNEL_STYLES[ch];
          const isSelected = channel === ch;
          return (
            <button
              key={ch}
              type="button"
              onClick={() => {
                setChannel(ch);
                setStatusBanner(null);
              }}
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 12,
                padding: "10px 6px",
                fontSize: 13,
                fontWeight: 700,
                lineHeight: 1.2,
                whiteSpace: "nowrap",
                border: isSelected ? `2px solid ${st.border}` : `1.5px solid ${st.border}55`,
                backgroundColor: isSelected ? st.bg : st.tint,
                color: isSelected ? st.textOnBg : st.textOnTint,
                boxShadow: isSelected ? "0 3px 8px rgba(0,0,0,0.14)" : "none",
                transition: "all 0.12s ease",
              }}
            >
              {isSelected ? `✓ ${st.label}` : st.label}
            </button>
          );
        })}
      </div>

      {/* แถบสีเตือนสติช่องทางที่กำลังคีย์อยู่ด้านบนสุด */}
      <div
        style={{
          marginBottom: 12,
          borderRadius: 12,
          padding: "8px 12px",
          backgroundColor: activeChannelStyle.tint,
          border: `1.5px solid ${activeChannelStyle.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <span style={{ fontSize: 12, color: activeChannelStyle.textOnTint, fontWeight: 600 }}>
          กำลังคีย์ออเดอร์ช่องทาง:
        </span>
        <span
          style={{
            borderRadius: 9999,
            backgroundColor: activeChannelStyle.bg,
            color: activeChannelStyle.textOnBg,
            padding: "3px 12px",
            fontSize: 13,
            fontWeight: 800,
          }}
        >
          {activeChannelStyle.dot} {activeChannelStyle.label}
        </span>
      </div>

      {statusBanner && (
        <div
          style={{
            marginBottom: 12,
            borderRadius: 12,
            padding: "10px 14px",
            fontSize: 13,
            fontWeight: 600,
            backgroundColor: statusBanner.type === "success" ? "#E6F4EC" : "#FCEAEA",
            color: statusBanner.type === "success" ? "#0F6B3D" : "#D62828",
            border: `1.5px solid ${statusBanner.type === "success" ? "#0F6B3D55" : "#D6282855"}`,
          }}
        >
          {statusBanner.type === "success" ? "✅ " : "⚠️ "}
          {statusBanner.text}
        </div>
      )}

      <input
        type="text"
        value={platformOrderNo}
        onChange={(e) => setPlatformOrderNo(e.target.value)}
        placeholder={
          channel === "store"
            ? "หมายเลขโต๊ะ/ชื่อลูกค้า (ไม่บังคับ)"
            : channel === "grab"
            ? "เลขออเดอร์ Grab (ไม่บังคับ) เช่น GF-123"
            : "เลขออเดอร์ LINE MAN (ไม่บังคับ) เช่น LM-456"
        }
        style={{
          marginBottom: 16,
          width: "100%",
          boxSizing: "border-box",
          borderRadius: 12,
          border: `1.5px solid ${activeChannelStyle.border}55`,
          padding: "10px 12px",
          fontSize: 14,
          backgroundColor: "#ffffff",
        }}
      />

      <p className="mb-2 text-sm font-semibold text-ink">รายการ ({lines.length})</p>
      {lines.length === 0 && (
        <p className="mb-3 text-sm text-ink/40">ยังไม่มีรายการ กด "เพิ่มรายการจากเมนู" ด้านล่าง</p>
      )}
      <div className="mb-3 space-y-2">
        {lines.map((line) => (
          <div key={line.key} className="rounded-xl bg-white border border-forest/10 p-3">
            <div className="flex justify-between">
              <p className="text-sm text-ink">{line.name}</p>
              <p className="text-sm font-semibold text-[#8B3A2B]">
                {(line.unitPrice * line.qty).toFixed(0)} บาท
              </p>
            </div>
            {line.options && <p className="text-xs text-ink/50 mt-0.5">{line.options}</p>}
            {line.note && <p className="text-xs text-ink/50">+ {line.note}</p>}
            <div className="mt-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button onClick={() => changeQty(line.key, -1)} className="h-7 w-7 rounded-full border border-forest/20 text-forestDark text-sm">−</button>
                <span className="w-4 text-center text-sm">{line.qty}</span>
                <button onClick={() => changeQty(line.key, 1)} className="h-7 w-7 rounded-full border border-forest/20 text-forestDark text-sm">+</button>
              </div>
              <div className="flex gap-3 text-xs">
                <button onClick={() => duplicateLine(line)} className="text-forestDark">คัดลอกรายการนี้</button>
                <button onClick={() => removeLine(line.key)} className="text-red-700">ลบ</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* ข้อ 2/3: ปุ่มเพิ่มรายการจากเมนู อยู่ติดใต้รายการก่อน แล้วค่อยเป็นช้อนส้อม */}
      <button
        onClick={() => { setPickerMode("menu"); setPickerOpen(true); }}
        style={{
          display: "flex",
          width: "100%",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          marginBottom: 16,
          borderRadius: 9999,
          backgroundColor: "#E8792F",
          padding: "14px 20px",
          fontSize: 16,
          fontWeight: 700,
          color: "#FCEFC0",
          boxShadow: "0 4px 10px rgba(0,0,0,0.15)",
          border: "none"
        }}
      >
        <span style={{ fontSize: 22, lineHeight: 1 }}>＋</span> เพิ่มรายการจากเมนู
      </button>

      {/* หน้าร้าน = ลูกค้ากินที่ร้าน ไม่ต้องถามเรื่องช้อนส้อม เลยซ่อนส่วนนี้ */}
      {channel !== "store" && (
        <>
          <p className="mb-2 text-sm font-semibold text-ink">ช้อนส้อม</p>
          <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
            <button
              onClick={() => setNeedsUtensils(true)}
              style={{
                flex: 1,
                borderRadius: 9999,
                padding: "12px 14px",
                fontSize: 15,
                fontWeight: 600,
                border: "1px solid",
                ...(needsUtensils
                  ? { backgroundColor: "#0D9488", color: "#ffffff", borderColor: "#0D9488" }
                  : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#E8792F26" })
              }}
            >
              รับช้อนส้อม
            </button>
            <button
              onClick={() => setNeedsUtensils(false)}
              style={{
                flex: 1,
                borderRadius: 9999,
                padding: "12px 14px",
                fontSize: 15,
                fontWeight: 600,
                border: "1px solid",
                ...(!needsUtensils
                  ? { backgroundColor: "#D62828", color: "#ffffff", borderColor: "#D62828" }
                  : { backgroundColor: "#ffffff", color: "#3A2A18", borderColor: "#E8792F26" })
              }}
            >
              ไม่รับช้อนส้อม
            </button>
          </div>
        </>
      )}

      <div className="flex items-center justify-between border-t border-forest/10 pt-3 mb-1">
        <span className="text-sm text-ink/60">ยอดรวมรายการ</span>
        <span className="text-base text-ink">{subtotal.toFixed(0)} บาท</span>
      </div>
      {discountValue > 0 && (
        <div className="flex items-center justify-between pb-1">
          <span className="text-sm text-red-600">ส่วนลด</span>
          <span className="text-base text-red-600">−{discountValue.toFixed(0)} บาท</span>
        </div>
      )}
      <div className="flex items-center justify-between pb-3 mb-3">
        <span className="text-sm text-ink/60">รวมทั้งหมด</span>
        <span className="text-xl font-semibold text-forestDark">{total.toFixed(0)} บาท</span>
      </div>

      {/* บรรทัดทวนช่องทางก่อนกดบันทึก — ป้องกันคีย์ Grab / LINE MAN สลับกัน */}
      <div
        style={{
          marginBottom: 12,
          borderRadius: 14,
          padding: "12px 14px",
          backgroundColor: activeChannelStyle.tint,
          border: `2px solid ${activeChannelStyle.border}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            marginBottom: 4,
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 700, color: activeChannelStyle.textOnTint }}>
            ตรวจช่องทางก่อนบันทึก:
          </span>
          <span
            style={{
              borderRadius: 9999,
              backgroundColor: activeChannelStyle.bg,
              color: activeChannelStyle.textOnBg,
              padding: "4px 14px",
              fontSize: 14,
              fontWeight: 800,
            }}
          >
            {activeChannelStyle.dot} {activeChannelStyle.label}
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 12, color: activeChannelStyle.textOnTint }}>
          {lines.length} รายการ · รวม {total.toFixed(0)} บาท
          {platformOrderNo.trim() ? ` · #${platformOrderNo.trim()}` : ""}
          {channel !== "store"
            ? needsUtensils
              ? " · รับช้อนส้อม"
              : " · ไม่รับช้อนส้อม"
            : ""}
        </p>
      </div>

      <button
        disabled={submitting}
        onClick={submitOrder}
        style={{
          width: "100%",
          borderRadius: 9999,
          backgroundColor: activeChannelStyle.bg,
          padding: "14px 20px",
          fontSize: 16,
          fontWeight: 700,
          color: activeChannelStyle.textOnBg,
          border: "none",
          boxShadow: "0 4px 10px rgba(0,0,0,0.16)",
          opacity: submitting ? 0.5 : 1
        }}
      >
        {submitting
          ? "กำลังบันทึก..."
          : `บันทึกออเดอร์ (${activeChannelStyle.label})`}
      </button>

      {pickerOpen && !optionItem && (
        <div className="fixed inset-0 z-20 flex items-end bg-ink/40">
          <div className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white">
            <div className="flex items-center justify-between p-6 pb-4">
              <h3 className="text-lg font-semibold text-forestDark">เพิ่มรายการ</h3>
              <button onClick={() => setPickerOpen(false)} className="text-sm text-ink/50">ปิด</button>
            </div>

            <div className="px-6">
              <div className="mb-4 flex gap-2">
                <button
                  onClick={() => setPickerMode("menu")}
                  className={`flex-1 rounded-full py-2 text-sm font-medium ${pickerMode === "menu" ? "bg-forest text-sand" : "bg-forest/5 text-ink/60"}`}
                >
                  เลือกจากเมนู
                </button>
                <button
                  onClick={() => setPickerMode("quick")}
                  className={`flex-1 rounded-full py-2 text-sm font-medium ${pickerMode === "quick" ? "bg-forest text-sand" : "bg-forest/5 text-ink/60"}`}
                >
                  รายการเพิ่มเติม
                </button>
              </div>
            </div>

            <div className="overflow-y-auto px-6 pb-6">
              {pickerMode === "menu" && (
                <div>
                  {menuGroups.map(([category, items]) => (
                    <div key={category} className="mb-5">
                      {/* ข้อ 6: หัวข้อหมวดหมู่ ให้โดดเด่นขึ้น เป็นแถบสีคั่นชัดเจน + sticky ตอนเลื่อน */}
                      <p
                        className="sticky top-0 z-10 mb-2 -mx-6 px-6 py-2 text-sm font-bold uppercase tracking-wide"
                        style={{ backgroundColor: "#3A2A18", color: "#FCEFC0" }}
                      >
                        {category}
                      </p>
                      <div className="space-y-2">
                        {items.map((item) => {
                          const img = getDeliveryImage(item);
                          return (
                            <div key={item.id} className="flex items-center justify-between rounded-xl border border-forest/10 p-3">
                              <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                                {img && (
                                  // ข้อ 7: รูปเฉพาะหน้าคีย์ออเดอร์ แยกจากรูปเมนูออนไลน์
                                  // เดิมใช้ Tailwind class (h-12 w-12) กำหนดขนาด แต่ class ขนาดรูปไม่ขึ้นหลัง deploy
                                  // (ปัญหาเดิมของโปรเจกต์นี้) เลยเปลี่ยนมากำหนดขนาดตรงๆ แทนให้ชัวร์
                                  <img
                                    src={img}
                                    alt={getEffectiveName(item)}
                                    style={{
                                      height: 48,
                                      width: 48,
                                      flexShrink: 0,
                                      borderRadius: 8,
                                      objectFit: "cover"
                                    }}
                                  />
                                )}
                                <div style={{ minWidth: 0 }}>
                                  <p className="text-sm text-ink">{getEffectiveName(item)}</p>
                                  <p className="text-xs text-[#8B3A2B]">{getEffectivePrice(item).toFixed(0)} บาท</p>
                                </div>
                              </div>
                              <button
                                onClick={() => openMenuItem(item)}
                                className="rounded-full bg-forest px-4 py-1.5 text-sm text-sand"
                              >
                                +
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {pickerMode === "quick" && (
                <div>
                  {/* ข้อ 9: ส่วนลด อยู่ในแท็บ "รายการเพิ่มเติม" */}
                  <div className="mb-4 rounded-xl border border-dashed border-forest/30 p-3">
                    <p className="mb-2 text-xs font-medium text-ink">ส่วนลด (บาท)</p>
                    <input
                      type="number"
                      value={discountInput}
                      onChange={(e) => setDiscountInput(e.target.value)}
                      placeholder="เช่น 20"
                      className="mb-2 w-full rounded-lg border border-forest/15 px-2 py-1.5 text-sm"
                    />
                    <button
                      onClick={confirmDiscount}
                      style={{
                        width: "100%",
                        borderRadius: 9999,
                        backgroundColor: "#E8792F",
                        padding: "12px 14px",
                        fontSize: 15,
                        fontWeight: 600,
                        color: "#FCEFC0",
                        border: "none"
                      }}
                    >
                      ยืนยันส่วนลด
                    </button>
                    {appliedDiscount > 0 && (
                      <p className="mt-2 text-xs text-red-600">ใช้ส่วนลดอยู่ {appliedDiscount.toFixed(0)} บาท</p>
                    )}
                  </div>

                  {presetGroups.map(([category, items]) => (
                    <div key={category} className="mb-4">
                      <p className="mb-2 text-sm font-medium text-ink">{category}</p>
                      <div className="flex flex-wrap gap-2">
                        {items.map((p) => (
                          <button
                            key={p.id}
                            onClick={() => addPreset(p)}
                            className="rounded-xl bg-forest/5 px-3 py-2 text-xs text-ink"
                          >
                            {p.name} {p.price > 0 ? `+${p.price}` : ""}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  {presetGroups.length === 0 && (
                    <p className="mb-3 text-xs text-ink/40">
                      ยังไม่มีรายการด่วนตั้งไว้ — พิมพ์เองด้านล่างไปก่อนได้ครับ
                    </p>
                  )}
                  <div className="rounded-xl border border-dashed border-forest/30 p-3">
                    <p className="mb-2 text-xs font-medium text-ink">
                      พิมพ์เอง (สำหรับเมนูที่ลูกค้าสั่งแต่ไม่มีในระบบ)
                    </p>
                    <input
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="ชื่อรายการ"
                      className="mb-2 w-full rounded-lg border border-forest/15 px-2 py-1.5 text-sm"
                    />
                    <input
                      type="number"
                      value={customPrice}
                      onChange={(e) => {
                        setCustomPrice(e.target.value);
                        setCustomError("");
                      }}
                      placeholder="ราคา (บาท)"
                      className="mb-2 w-full rounded-lg border border-forest/15 px-2 py-1.5 text-sm"
                    />
                    {customError && (
                      <p style={{ margin: "0 0 8px", fontSize: 12, fontWeight: 600, color: "#D62828" }}>
                        ⚠️ {customError}
                      </p>
                    )}
                    <button
                      onClick={addCustomManual}
                      className="w-full rounded-full bg-forest py-2 text-sm text-sand"
                    >
                      เพิ่มลงออเดอร์
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {optionItem && (
        <div className="fixed inset-0 z-30 flex items-end bg-ink/40">
          {/* ข้อ 4: สไลด์ขวาเพื่อปิด (ไม่บันทึก) / ข้อ 8: ปุ่มยืนยันลอยอยู่ล่างเสมอ ไม่จมไปกับเนื้อหา */}
          <div className="flex max-h-[85vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white">
            <div className="flex items-center justify-between p-6 pb-4">
              <h3 className="text-lg font-semibold text-forestDark">{getEffectiveName(optionItem)}</h3>
              <button onClick={() => setOptionItem(null)} className="text-sm text-ink/50">ปิด</button>
            </div>

            <div className="flex-1 overflow-y-auto px-6">
              <div className="space-y-6">
                {getModalGroups(optionItem).map((group) => (
                  <div key={group.name}>
                    <p className="mb-2 font-medium text-ink">
                      {group.name}
                      {group.required && <span className="ml-1 text-sm text-turmeric">(ต้องเลือก)</span>}
                    </p>
                    <div className="space-y-2">
                      {group.choices.map((choice) => {
                        const selected = (modalSelections[group.name] ?? []).includes(choice.label);
                        return (
                          <button
                            key={choice.label}
                            onClick={() => toggleChoice(group, choice.label)}
                            className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left ${
                              selected ? "border-forest bg-forest/10" : "border-forest/15"
                            }`}
                          >
                            <span>{choice.label}</span>
                            <span className="text-sm text-ink/50">
                              {choice.price_diff > 0 ? `+${choice.price_diff}` : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 mb-4">
                <p className="mb-2 text-sm font-medium text-ink">โน้ตเพิ่มเติม (ไม่บังคับ)</p>
                <input
                  value={modalNote}
                  onChange={(e) => setModalNote(e.target.value)}
                  placeholder="เช่น ไม่เผ็ด, แยกน้ำจิ้ม"
                  className="w-full rounded-lg border border-forest/15 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="border-t border-forest/10 p-4">
              {optionError && (
                <p style={{ margin: "0 0 8px", fontSize: 13, fontWeight: 600, color: "#D62828", textAlign: "center" }}>
                  ⚠️ {optionError}
                </p>
              )}
              <button
                onClick={confirmOptions}
                style={{
                  width: "100%",
                  borderRadius: 9999,
                  backgroundColor: "#E8792F",
                  padding: "14px 20px",
                  fontSize: 16,
                  fontWeight: 700,
                  color: "#FCEFC0",
                  border: "none",
                  boxShadow: "0 4px 10px rgba(0,0,0,0.15)"
                }}
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
