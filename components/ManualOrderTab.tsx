"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { supabase, MenuItem, OptionGroup } from "../lib/supabaseClient";
import {
  CHANNEL_STYLES,
  MANUAL_CHANNEL_LIST,
  getChannelStyle,
  type ManualChannel,
} from "../lib/channels";
import {
  toBangkokIso,
  type DeliveryChannel,
  type DuplicateOrderMatch,
  type ResolvedDeliveryOrder,
} from "../lib/deliveryOrderParser";
import { todayBangkok } from "../lib/slipParser";
import DeliveryOrderOcrModal, {
  formatBangkokDateTime,
  formatOrderNoBadge,
  orderStatusLabelTh,
  prepareOrderImage,
  type OcrDraft,
  type OcrDraftItem,
  type PreparedImage,
} from "./DeliveryOrderOcrModal";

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

  // --- ระบบอ่านออเดอร์เดลิเวอรี่จากภาพหน้าจอ (AI OCR 1-2 รูป) ---
  const ocrInputRef = useRef<HTMLInputElement>(null);
  const [ocrReading, setOcrReading] = useState(false);
  const [ocrStatusText, setOcrStatusText] = useState("");
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [lastPreparedImages, setLastPreparedImages] = useState<PreparedImage[]>([]);
  const [ocrDraft, setOcrDraft] = useState<OcrDraft | null>(null);
  const [ocrSaving, setOcrSaving] = useState(false);
  const [ocrModalError, setOcrModalError] = useState<string | null>(null);
  const [ocrConfirmDuplicate, setOcrConfirmDuplicate] = useState(false);

  // วันเวลาสั่งย้อนหลัง (กรณีนำข้อมูลจาก OCR มาแก้ต่อในหน้าคีย์ออเดอร์หลัก)
  const [customOrderDate, setCustomOrderDate] = useState<string | null>(null);
  const [customOrderTime, setCustomOrderTime] = useState<string | null>(null);
  const [customBookingId, setCustomBookingId] = useState<string | null>(null);
  const [customAutoAccept, setCustomAutoAccept] = useState(false);
  const [manualDuplicates, setManualDuplicates] = useState<DuplicateOrderMatch[]>([]);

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

  async function runOcrRequest(prepared: PreparedImage[]) {
    setOcrReading(true);
    setOcrError(null);
    setOcrModalError(null);
    setOcrConfirmDuplicate(false);
    setStatusBanner(null);
    setOcrStatusText(
      `กำลังอ่านออเดอร์จากภาพ (${prepared.length} รูป)...`
    );

    try {
      const res = await fetch("/api/manual-order/parse-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ images: prepared }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setOcrError(
          typeof data.error === "string" && data.error
            ? data.error
            : "อ่านภาพออเดอร์ไม่สำเร็จ ลองใหม่อีกครั้งครับ"
        );
        return;
      }

      const resolved = data.order as ResolvedDeliveryOrder | undefined;
      if (!resolved) {
        setOcrError("ไม่พบข้อมูลออเดอร์ในภาพ กรุณาลองเลือกภาพที่ชัดเจนขึ้นครับ");
        return;
      }

      const today = todayBangkok();
      const detectedChannel: DeliveryChannel = resolved.channel ?? "grab";
      const draftItems: OcrDraftItem[] = (resolved.items ?? []).map((it, idx) => ({
        id: `ocr-item-${Date.now()}-${idx}`,
        menuId: it.menuId,
        name: it.name,
        rawName: it.rawName,
        matched: it.matched,
        qty: Math.max(1, it.qty || 1),
        unitPrice: String(it.unitPrice ?? 0),
        options: it.options ?? "",
        note: it.note ?? "",
      }));

      setOcrDraft({
        channel: detectedChannel,
        channelWasUncertain: resolved.channel === null,
        platformOrderNo: resolved.platformOrderNo ?? "",
        bookingId: resolved.bookingId ?? null,
        orderDate: resolved.orderDate || today,
        orderTime: resolved.orderTime || "12:00",
        dateWasDetected: Boolean(resolved.dateWasDetected),
        dateWarning: resolved.dateWarning ?? null,
        autoAccept: Boolean(resolved.orderDate && resolved.orderDate < today),
        needsUtensils: resolved.needsUtensils !== false,
        items: draftItems,
        discount: resolved.discount > 0 ? String(resolved.discount) : "",
        aiTotalAmount: resolved.aiTotalAmount ?? null,
        amountMismatchWarning: resolved.amountMismatchWarning ?? null,
        duplicates: Array.isArray(data.duplicates)
          ? (data.duplicates as DuplicateOrderMatch[])
          : [],
        aiProvider: typeof data.aiProvider === "string" ? data.aiProvider : null,
        imageCount: typeof data.imageCount === "number" ? data.imageCount : prepared.length,
      });
      setLastPreparedImages([]);
    } catch {
      setOcrError("เชื่อมต่อระบบอ่านภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้งครับ");
    } finally {
      setOcrReading(false);
      setOcrStatusText("");
    }
  }

  async function handleOcrFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    // รีเซ็ต input เพื่อให้เลือกรูปเดิมซ้ำได้หากต้องการ
    e.target.value = "";

    if (files.length > 2) {
      setOcrError(
        `เลือกมา ${files.length} รูป — อัปโหลดได้สูงสุด 2 รูปต่อ 1 ออเดอร์ครับ (เช่น ท่อนบน + ท่อนล่างของบิลเดียวกัน)`
      );
      return;
    }

    setOcrReading(true);
    setOcrError(null);
    setOcrStatusText(`กำลังย่อขนาดรูป (${files.length} รูป)...`);

    try {
      const prepared = await Promise.all(files.map((f) => prepareOrderImage(f)));
      setLastPreparedImages(prepared);
      await runOcrRequest(prepared);
    } catch {
      setOcrReading(false);
      setOcrStatusText("");
      setOcrError("ย่อขนาดรูปไม่สำเร็จ กรุณาลองเลือกไฟล์รูปใหม่อีกครั้งครับ");
    }
  }

  function applyOcrDraftToForm() {
    if (!ocrDraft) return;
    const validItems = ocrDraft.items.filter((it) => it.name.trim() !== "");
    if (validItems.length === 0) {
      setOcrModalError("กรุณามีอย่างน้อย 1 รายการอาหารที่มีชื่อเมนูก่อนนำไปใส่หน้าคีย์ครับ");
      return;
    }

    const menuById = new Map<number, MenuItem>();
    for (const m of menuItems) menuById.set(m.id, m);

    const newLines: OrderLine[] = validItems.map((it, idx) => {
      const matchedSource = it.menuId !== null ? menuById.get(it.menuId) : undefined;
      const priceNum = Math.max(0, Number(it.unitPrice) || 0);
      return {
        key: `ocr-${Date.now()}-${idx}`,
        name: it.name.trim(),
        qty: Math.max(1, it.qty),
        unitPrice: priceNum,
        options: it.options.trim(),
        note: it.note.trim(),
        isCustom: it.menuId === null,
        sourceItem: matchedSource,
      };
    });

    const discNum = Math.max(0, Number(ocrDraft.discount) || 0);
    setChannel(ocrDraft.channel);
    setPlatformOrderNo(ocrDraft.platformOrderNo.trim());
    setNeedsUtensils(ocrDraft.needsUtensils);
    setAppliedDiscount(discNum);
    setDiscountInput(discNum > 0 ? String(discNum) : "");
    setLines(newLines);
    setCustomOrderDate(ocrDraft.orderDate);
    setCustomOrderTime(ocrDraft.orderTime);
    setCustomBookingId(ocrDraft.bookingId);
    setCustomAutoAccept(ocrDraft.autoAccept);
    setManualDuplicates(ocrDraft.duplicates);
    setOcrDraft(null);
    setOcrModalError(null);
    setOcrConfirmDuplicate(false);
    setStatusBanner({
      type: "success",
      text: "นำข้อมูลจากภาพมาใส่หน้าคีย์ออเดอร์แล้ว ตรวจสอบหรือเพิ่มรายการแล้วกดบันทึกได้เลยครับ",
    });
  }

  async function saveOcrDraftDirectly(allowDuplicate: boolean) {
    if (!ocrDraft) return;
    const validItems = ocrDraft.items.filter((it) => it.name.trim() !== "");
    if (validItems.length === 0) {
      setOcrModalError("ยังไม่มีรายการอาหาร กรุณาเพิ่มหรือระบุชื่อเมนูก่อนบันทึกครับ");
      return;
    }

    // ถ้าตรวจพบออเดอร์ซ้ำ และยังไม่ได้กดยืนยันขั้นที่ 2 -> เปิดกล่องยืนยัน 2 ขั้นใน UI (ห้ามใช้ window.confirm)
    if (ocrDraft.duplicates.length > 0 && !allowDuplicate) {
      setOcrConfirmDuplicate(true);
      setOcrModalError(null);
      return;
    }

    const ocrSubtotal = validItems.reduce(
      (sum, it) => sum + Math.max(1, it.qty) * Math.max(0, Number(it.unitPrice) || 0),
      0
    );
    const ocrDiscount = Math.max(0, Number(ocrDraft.discount) || 0);
    const createdAtIso = toBangkokIso(ocrDraft.orderDate, ocrDraft.orderTime);

    setOcrSaving(true);
    setOcrModalError(null);
    const submittedChannelLabel = CHANNEL_STYLES[ocrDraft.channel].label;
    const submittedAutoAccept = ocrDraft.autoAccept;

    try {
      const res = await fetch("/api/manual-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          channel: ocrDraft.channel,
          platformOrderNo: ocrDraft.platformOrderNo.trim() || null,
          bookingId: ocrDraft.bookingId,
          keyedBy: staffName || null,
          needsUtensils: ocrDraft.needsUtensils,
          discount: ocrDiscount,
          createdAt: createdAtIso,
          autoAccept: submittedAutoAccept,
          allowDuplicate,
          items: validItems.map((it) => ({
            name: it.name.trim(),
            qty: Math.max(1, it.qty),
            unitPrice: Math.max(0, Number(it.unitPrice) || 0),
            options: it.options.trim(),
            note: it.note.trim(),
            isCustom: it.menuId === null,
          })),
          total: ocrSubtotal,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409 && data.duplicate) {
        const dupList = Array.isArray(data.duplicates)
          ? (data.duplicates as DuplicateOrderMatch[])
          : [];
        setOcrDraft((prev) => (prev ? { ...prev, duplicates: dupList } : prev));
        setOcrConfirmDuplicate(true);
        return;
      }

      if (!res.ok) {
        setOcrModalError("บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ"));
        return;
      }

      setStatusBanner({
        type: "success",
        text: submittedAutoAccept
          ? `บันทึกออเดอร์ย้อนหลังสำเร็จ #${data.orderId} (${submittedChannelLabel} · รับเงินแล้ว)`
          : `บันทึกออเดอร์สำเร็จ #${data.orderId} (${submittedChannelLabel}) — ไปพิมพ์บิลได้ที่แท็บออเดอร์`,
      });
      setOcrDraft(null);
      setOcrModalError(null);
      setOcrConfirmDuplicate(false);
    } catch {
      setOcrModalError("บันทึกไม่สำเร็จ ลองใหม่อีกครั้งครับ");
    } finally {
      setOcrSaving(false);
    }
  }

  async function submitOrder(allowDuplicate = false) {
    if (lines.length === 0) {
      setStatusBanner({ type: "error", text: "ยังไม่มีรายการในออเดอร์ครับ กรุณาเพิ่มรายการก่อน" });
      return;
    }
    setSubmitting(true);
    setStatusBanner(null);
    const submittedChannelLabel = CHANNEL_STYLES[channel].label;
    const createdAtIso =
      customOrderDate && customOrderTime
        ? toBangkokIso(customOrderDate, customOrderTime)
        : null;
    try {
      const res = await fetch("/api/manual-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          channel,
          platformOrderNo: platformOrderNo || null,
          bookingId: customBookingId,
          keyedBy: staffName || null,
          needsUtensils: channel === "store" ? true : needsUtensils,
          discount: discountValue,
          createdAt: createdAtIso,
          autoAccept: customAutoAccept,
          allowDuplicate,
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
      if (res.status === 409 && data.duplicate) {
        setManualDuplicates(
          Array.isArray(data.duplicates) ? (data.duplicates as DuplicateOrderMatch[]) : []
        );
        return;
      }
      if (!res.ok) {
        setStatusBanner({
          type: "error",
          text: "บันทึกไม่สำเร็จ: " + (data.error ?? "ไม่ทราบสาเหตุ")
        });
        return;
      }
      setStatusBanner({
        type: "success",
        text: customAutoAccept
          ? `บันทึกออเดอร์ย้อนหลังสำเร็จ #${data.orderId} (${submittedChannelLabel} · รับเงินแล้ว)`
          : `บันทึกออเดอร์สำเร็จ #${data.orderId} (${submittedChannelLabel}) — ไปพิมพ์บิลได้ที่แท็บออเดอร์`
      });
      setLines([]);
      setPlatformOrderNo("");
      setNeedsUtensils(true);
      setDiscountInput("");
      setAppliedDiscount(0);
      setCustomOrderDate(null);
      setCustomOrderTime(null);
      setCustomBookingId(null);
      setCustomAutoAccept(false);
      setManualDuplicates([]);
    } catch {
      setStatusBanner({ type: "error", text: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้งครับ" });
    } finally {
      setSubmitting(false);
    }
  }

  const activeChannelStyle = CHANNEL_STYLES[channel];

  return (
    <div style={{ paddingBottom: 40 }}>
      {/* ปุ่มอ่านออเดอร์เดลิเวอรี่จากภาพหน้าจอ (ไม่ใส่ capture="environment" เพื่อให้เลือก 1-2 รูปจากอัลบั้มได้) */}
      <input
        ref={ocrInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleOcrFileChange}
        style={{ display: "none" }}
      />
      <div style={{ marginBottom: 14 }}>
        <button
          type="button"
          disabled={ocrReading}
          onClick={() => {
            setOcrError(null);
            ocrInputRef.current?.click();
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            width: "100%",
            boxSizing: "border-box",
            borderRadius: 14,
            padding: "12px 14px",
            backgroundColor: "#FFF8EB",
            border: "2px dashed #E8792F",
            color: "#3A2A18",
            cursor: ocrReading ? "not-allowed" : "pointer",
            opacity: ocrReading ? 0.7 : 1,
          }}
        >
          <span style={{ fontSize: 15, fontWeight: 800, color: "#B45309" }}>
            {ocrReading ? "⏳ " + (ocrStatusText || "กำลังอ่านภาพออเดอร์...") : "📸 อ่านจากภาพออเดอร์"}
          </span>
          <span style={{ fontSize: 12, color: "#785A3A", marginTop: 2 }}>
            เลือกภาพหน้าจอ Grab / LINE MAN ได้ 1–2 รูปต่อ 1 ออเดอร์
          </span>
        </button>

        {ocrError && (
          <div
            style={{
              marginTop: 8,
              borderRadius: 12,
              padding: "10px 12px",
              backgroundColor: "#FCEAEA",
              border: "1.5px solid #D6282855",
              color: "#991B1B",
              fontSize: 13,
            }}
          >
            <p style={{ margin: 0, fontWeight: 600 }}>⚠️ {ocrError}</p>
            {lastPreparedImages.length > 0 && !ocrReading && (
              <button
                type="button"
                onClick={() => runOcrRequest(lastPreparedImages)}
                style={{
                  marginTop: 8,
                  borderRadius: 9999,
                  padding: "7px 14px",
                  fontSize: 13,
                  fontWeight: 700,
                  backgroundColor: "#D62828",
                  color: "#ffffff",
                  border: "none",
                }}
              >
                🔄 ลองอ่านรูปเดิมอีกครั้ง
              </button>
            )}
          </div>
        )}
      </div>

      {/* สีปุ่มช่องทางแยกขาดจากกันชัดเจน: Grab เขียวเข้ม / LINE MAN เขียวสว่าง / หน้าร้าน น้ำตาลเข้ม */}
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
        onChange={(e) => {
          setPlatformOrderNo(e.target.value);
          setManualDuplicates([]);
        }}
        placeholder={
          channel === "store"
            ? "หมายเลขโต๊ะ/ชื่อลูกค้า (ไม่บังคับ)"
            : channel === "grab"
            ? "เลขออเดอร์ Grab (ไม่บังคับ) เช่น GF-123"
            : "เลขออเดอร์ LINE MAN (ไม่บังคับ) เช่น #2388"
        }
        style={{
          marginBottom: customOrderDate ? 8 : 16,
          width: "100%",
          boxSizing: "border-box",
          borderRadius: 12,
          border: `1.5px solid ${activeChannelStyle.border}55`,
          padding: "10px 12px",
          fontSize: 14,
          backgroundColor: "#ffffff",
        }}
      />

      {customOrderDate && customOrderTime && (
        <div
          style={{
            marginBottom: 14,
            borderRadius: 12,
            padding: "8px 12px",
            backgroundColor: "#FFF7ED",
            border: "1.5px solid #FDBA74",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            fontSize: 12,
            color: "#9A3412",
          }}
        >
          <span>
            🕒 วันเวลาจากภาพ: <strong>{customOrderDate} {customOrderTime} น.</strong>
            {customAutoAccept ? " · รับเงินแล้วทันที" : ""}
          </span>
          <button
            type="button"
            onClick={() => {
              setCustomOrderDate(null);
              setCustomOrderTime(null);
              setCustomBookingId(null);
              setCustomAutoAccept(false);
            }}
            style={{
              borderRadius: 8,
              padding: "4px 8px",
              fontSize: 11,
              fontWeight: 700,
              backgroundColor: "#ffffff",
              border: "1px solid #FDBA74",
              color: "#9A3412",
              whiteSpace: "nowrap",
            }}
          >
            ใช้เวลาปัจจุบัน
          </button>
        </div>
      )}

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
          {platformOrderNo.trim() ? ` · ${formatOrderNoBadge(platformOrderNo)}` : ""}
          {channel !== "store"
            ? needsUtensils
              ? " · รับช้อนส้อม"
              : " · ไม่รับช้อนส้อม"
            : ""}
        </p>
      </div>

      {manualDuplicates.length > 0 && (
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
            ⚠️ พบเลขออเดอร์ซ้ำในระบบแล้ว!
          </p>
          {manualDuplicates.slice(0, 3).map((dup) => (
            <p key={dup.id} style={{ margin: "0 0 4px", fontSize: 12 }}>
              • ออเดอร์ #{dup.id} ({getChannelStyle(dup.channel).label}{" "}
              {dup.platform_order_no ? formatOrderNoBadge(dup.platform_order_no) : ""}) ·{" "}
              {formatBangkokDateTime(dup.created_at)} · ยอด{" "}
              {Number(dup.total_amount ?? 0).toFixed(0)} บ. ({orderStatusLabelTh(dup.status)})
            </p>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitOrder(true)}
              style={{
                flex: 1,
                borderRadius: 9999,
                padding: "10px 12px",
                fontSize: 13,
                fontWeight: 700,
                backgroundColor: "#DC2626",
                color: "#ffffff",
                border: "none",
              }}
            >
              {submitting ? "กำลังบันทึก..." : "ยืนยันบันทึกซ้ำ"}
            </button>
            <button
              type="button"
              onClick={() => setManualDuplicates([])}
              style={{
                borderRadius: 9999,
                padding: "10px 14px",
                fontSize: 13,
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
      )}

      <button
        disabled={submitting}
        onClick={() => submitOrder(false)}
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

      {/* หน้าต่างตรวจทานและแก้ไขออเดอร์ที่อ่านจากภาพ (ไม่ปิดเมื่อกดฉากหลัง กันกดพลาด) */}
      {ocrDraft && (
        <DeliveryOrderOcrModal
          draft={ocrDraft}
          menuItems={menuItems}
          getEffectiveName={getEffectiveName}
          saving={ocrSaving}
          modalError={ocrModalError}
          confirmDuplicate={ocrConfirmDuplicate}
          onChangeDraft={(updater) => setOcrDraft((prev) => (prev ? updater(prev) : prev))}
          onCancelConfirmDuplicate={() => setOcrConfirmDuplicate(false)}
          onClose={() => {
            setOcrDraft(null);
            setOcrModalError(null);
            setOcrConfirmDuplicate(false);
          }}
          onApplyToForm={applyOcrDraftToForm}
          onSaveDirectly={saveOcrDraftDirectly}
        />
      )}
    </div>
  );
}
