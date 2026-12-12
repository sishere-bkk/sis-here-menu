import { parseMonth, parseYear, todayBangkok } from "./slipParser";

export type DeliveryChannel = "grab" | "lineman";

export type MenuCatalogItem = {
  id: number;
  name: string;
  delivery_name: string | null;
  category: string | null;
  price: number;
  delivery_price: number | null;
};

export type ParsedOrderItemRaw = {
  rawName?: string | null;
  matchedMenuId?: number | string | null;
  matchedMenuName?: string | null;
  quantity?: number | string | null;
  unitPrice?: number | string | null;
  lineTotal?: number | string | null;
  options?: string | string[] | null;
  note?: string | null;
};

export type DeliveryOrderAiRawResult = {
  channel?: string | null;
  platformOrderNo?: string | null;
  bookingId?: string | null;
  day?: number | string | null;
  monthText?: string | null;
  yearText?: string | number | null;
  timeText?: string | null;
  needsUtensils?: boolean | null;
  items?: ParsedOrderItemRaw[] | null;
  subtotal?: number | string | null;
  discount?: number | string | null;
  totalAmount?: number | string | null;
  orderNote?: string | null;
};

export type ResolvedDeliveryOrderItem = {
  menuId: number | null;
  name: string;
  rawName: string;
  matched: boolean;
  qty: number;
  unitPrice: number;
  options: string;
  note: string;
};

export type DuplicateOrderMatch = {
  id: number;
  channel: string | null;
  platform_order_no: string | null;
  total_amount: number | null;
  status: string;
  created_at: string;
};

export type ResolvedDeliveryOrder = {
  channel: DeliveryChannel | null;
  platformOrderNo: string | null;
  bookingId: string | null;
  orderDate: string; // YYYY-MM-DD (Asia/Bangkok)
  orderTime: string; // HH:mm (Asia/Bangkok)
  createdAtIso: string; // YYYY-MM-DDTHH:mm:00+07:00
  dateWasDetected: boolean;
  dateWarning: string | null;
  needsUtensils: boolean;
  items: ResolvedDeliveryOrderItem[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  aiTotalAmount: number | null;
  amountMismatchWarning: string | null;
  orderNote: string | null;
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isRealDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function nowTimeBangkok(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${hour === "24" ? "00" : hour}:${minute}`;
}

export function toBangkokIso(dateYmd: string, timeHm: string): string | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateYmd.trim());
  if (!dateMatch) return null;
  const y = Number(dateMatch[1]);
  const m = Number(dateMatch[2]);
  const d = Number(dateMatch[3]);
  if (!isRealDate(y, m, d)) return null;

  const timeMatch = /^(\d{1,2}):(\d{2})$/.exec(timeHm.trim());
  const h = timeMatch ? Number(timeMatch[1]) : 12;
  const min = timeMatch ? Number(timeMatch[2]) : 0;
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;

  return `${y}-${pad2(m)}-${pad2(d)}T${pad2(h)}:${pad2(min)}:00+07:00`;
}

export function parseTimeText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/น\.?/g, "").trim();
  const m = /(\d{1,2})[:.](\d{2})(?:\s*(am|pm))?/i.exec(cleaned);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const meridiem = m[3]?.toLowerCase();
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    return null;
  }
  if (meridiem === "pm" && hour < 12) hour += 12;
  if (meridiem === "am" && hour === 12) hour = 0;
  if (hour < 0 || hour > 23) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

// ดึงวันที่สำรองจากรหัสใบสั่งซื้อ LINE MAN เช่น LMF-261211-443892388 -> 2026-12-11
function parseDateFromLinemanBookingId(bookingId: string | null): string | null {
  if (!bookingId) return null;
  const m = /^LMF-(\d{2})(\d{2})(\d{2})-/i.exec(bookingId.trim());
  if (!m) return null;
  const y = 2000 + Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!isRealDate(y, mo, d)) return null;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

function cleanOrderCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/^(?:ข้อมูลออเดอร์|รหัสใบสั่งซื้อ|เลขออเดอร์|booking\s*id|order\s*(?:id|no\.?))\s*[:：]?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || /^(?:null|none|-+|ไม่มี)$/i.test(cleaned)) return null;
  return cleaned.slice(0, 64);
}

export function normalizeChannel(
  rawChannel: unknown,
  platformOrderNo: string | null,
  bookingId: string | null
): DeliveryChannel | null {
  if (typeof rawChannel === "string") {
    const c = rawChannel.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (c === "grab" || c === "grabfood") return "grab";
    if (c === "lineman" || c === "lm") return "lineman";
  }

  const combined = `${platformOrderNo ?? ""} ${bookingId ?? ""}`.toUpperCase();
  if (/\bGF-\d+/.test(combined) || /\bA-[A-Z0-9]{8,}\b/.test(combined)) {
    return "grab";
  }
  if (/\bLMF-\d{6}-/.test(combined) || /\bLM-\d+/.test(combined)) {
    return "lineman";
  }
  return null;
}

function parsePositiveNumber(val: unknown): number | null {
  if (typeof val === "number") {
    return Number.isFinite(val) && val >= 0 ? val : null;
  }
  if (typeof val === "string") {
    const cleaned = val.replace(/[฿,\sบาท]/g, "").trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function normalizeMenuKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\-_.,()[\]{}'"`/\\+]+/g, "")
    .trim();
}

export function getCatalogDisplayName(item: MenuCatalogItem): string {
  const dn = item.delivery_name?.trim();
  return dn ? dn : item.name.trim();
}

function findMenuFallback(
  rawName: string,
  catalog: MenuCatalogItem[]
): MenuCatalogItem | null {
  const target = normalizeMenuKey(rawName);
  if (!target || target.length < 2) return null;

  // 1) ตรงเป๊ะหลังตัดช่องว่าง (เช่น "ข้าว ไข่เจียว" กับ "ข้าวไข่เจียว")
  for (const item of catalog) {
    const dnKey = item.delivery_name ? normalizeMenuKey(item.delivery_name) : "";
    const nKey = normalizeMenuKey(item.name);
    if ((dnKey && dnKey === target) || nKey === target) {
      return item;
    }
  }

  // 2) ชื่อหนึ่งเป็นส่วนหนึ่งของอีกชื่อ (เฉพาะคำที่ยาวพอ เพื่อลดโอกาสจับผิดเมนู)
  if (target.length >= 4) {
    let best: { item: MenuCatalogItem; score: number } | null = null;
    for (const item of catalog) {
      const keys = [
        item.delivery_name ? normalizeMenuKey(item.delivery_name) : "",
        normalizeMenuKey(item.name),
      ].filter((k) => k.length >= 4);

      for (const key of keys) {
        if (key.includes(target) || target.includes(key)) {
          const score = Math.min(key.length, target.length) / Math.max(key.length, target.length);
          if (score >= 0.55 && (!best || score > best.score)) {
            best = { item, score };
          }
        }
      }
    }
    if (best) return best.item;
  }

  return null;
}

function cleanOptionsText(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((s) => (typeof s === "string" ? s.replace(/^[•\-–—*]\s*/, "").trim() : ""))
      .filter(Boolean)
      .join(", ");
  }
  if (typeof raw === "string") {
    return raw
      .split(/\r?\n|,/)
      .map((s) => s.replace(/^[•\-–—*]\s*/, "").trim())
      .filter(Boolean)
      .join(", ");
  }
  return "";
}

export function resolveDeliveryOrder(
  parsed: DeliveryOrderAiRawResult,
  catalog: MenuCatalogItem[],
  now: Date = new Date()
): ResolvedDeliveryOrder {
  const today = todayBangkok(now);
  const currentYear = Number(today.slice(0, 4));
  const currentTime = nowTimeBangkok(now);

  const platformOrderNo = cleanOrderCode(parsed.platformOrderNo);
  const bookingId = cleanOrderCode(parsed.bookingId);
  const primaryOrderNo = platformOrderNo ?? bookingId;

  const channel = normalizeChannel(parsed.channel, primaryOrderNo, bookingId);

  // --- แปลงวันที่และเวลาสั่งเป็นเวลาไทย (รองรับ พ.ศ. 2 หลัก เช่น "11 ธ.ค. 69, 11:16") ---
  const dayNum = Number(parsed.day);
  const dayOk = Number.isInteger(dayNum) && dayNum >= 1 && dayNum <= 31;
  const monthNum = parseMonth(parsed.monthText);
  let yearNum = parseYear(parsed.yearText, currentYear);

  let orderDate = today;
  let dateWasDetected = false;
  let dateWarning: string | null = null;

  if (dayOk && monthNum) {
    if (!yearNum) {
      yearNum = currentYear;
      // กันเคสต้นปี ม.ค. แสกนบิลเดือน ธ.ค. ปีก่อน
      if (isRealDate(yearNum, monthNum, dayNum)) {
        const candidate = `${yearNum}-${pad2(monthNum)}-${pad2(dayNum)}`;
        if (candidate > today && monthNum >= 11 && Number(today.slice(5, 7)) <= 2) {
          yearNum = currentYear - 1;
        }
      }
    }
    if (isRealDate(yearNum, monthNum, dayNum)) {
      orderDate = `${yearNum}-${pad2(monthNum)}-${pad2(dayNum)}`;
      dateWasDetected = true;
    }
  }

  // ถ้าบนภาพไม่เห็นวันที่ชัดเจน ลองแกะจากรหัสใบสั่งซื้อ LINE MAN (LMF-YYMMDD-...)
  if (!dateWasDetected) {
    const fromLmCode = parseDateFromLinemanBookingId(bookingId ?? primaryOrderNo);
    if (fromLmCode) {
      orderDate = fromLmCode;
      dateWasDetected = true;
    }
  }

  const parsedTime = parseTimeText(parsed.timeText);
  const orderTime = parsedTime ?? currentTime;

  if (!dateWasDetected) {
    dateWarning = "ในภาพไม่แสดงวันที่สั่ง ระบบตั้งเป็นวันนี้ไว้ให้ — ตรวจสอบหรือแก้ไขได้ก่อนบันทึกครับ";
  } else if (orderDate > today) {
    dateWarning = `วันที่ที่อ่านได้ (${orderDate}) อยู่ในอนาคต — กรุณาตรวจสอบวันที่ก่อนบันทึกครับ`;
  }

  const createdAtIso =
    toBangkokIso(orderDate, orderTime) ?? `${today}T${currentTime}:00+07:00`;

  // --- จับคู่รายการเมนู ---
  const catalogById = new Map<number, MenuCatalogItem>();
  for (const m of catalog) catalogById.set(m.id, m);

  const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  const items: ResolvedDeliveryOrderItem[] = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const rawName = typeof raw.rawName === "string" ? raw.rawName.trim() : "";
    const matchedNameHint =
      typeof raw.matchedMenuName === "string" ? raw.matchedMenuName.trim() : "";

    const rawMenuId =
      raw.matchedMenuId !== null && raw.matchedMenuId !== undefined
        ? Number(raw.matchedMenuId)
        : NaN;
    let matchedItem: MenuCatalogItem | null =
      Number.isInteger(rawMenuId) && catalogById.has(rawMenuId)
        ? catalogById.get(rawMenuId)!
        : null;

    if (!matchedItem && rawName) {
      matchedItem = findMenuFallback(rawName, catalog);
    }
    if (!matchedItem && matchedNameHint) {
      matchedItem = findMenuFallback(matchedNameHint, catalog);
    }

    const displayName = matchedItem
      ? getCatalogDisplayName(matchedItem)
      : rawName || matchedNameHint;
    if (!displayName) continue;

    const qtyRaw = Number(raw.quantity);
    const qty = Number.isFinite(qtyRaw) && qtyRaw >= 1 ? Math.round(qtyRaw) : 1;

    const parsedUnit = parsePositiveNumber(raw.unitPrice);
    const parsedLineTotal = parsePositiveNumber(raw.lineTotal);
    let unitPrice = 0;
    if (parsedUnit !== null && parsedUnit > 0) {
      unitPrice = Math.round(parsedUnit * 100) / 100;
    } else if (parsedLineTotal !== null && parsedLineTotal > 0) {
      unitPrice = Math.round((parsedLineTotal / qty) * 100) / 100;
    } else if (matchedItem) {
      unitPrice = matchedItem.delivery_price ?? matchedItem.price ?? 0;
    }

    const options = cleanOptionsText(raw.options);
    const note = typeof raw.note === "string" ? raw.note.trim() : "";

    items.push({
      menuId: matchedItem ? matchedItem.id : null,
      name: displayName,
      rawName: rawName || displayName,
      matched: matchedItem !== null,
      qty,
      unitPrice,
      options,
      note,
    });
  }

  const itemsSubtotal =
    Math.round(items.reduce((sum, it) => sum + it.qty * it.unitPrice, 0) * 100) / 100;
  const aiDiscount = parsePositiveNumber(parsed.discount) ?? 0;
  const aiTotal = parsePositiveNumber(parsed.totalAmount);
  const aiSubtotal = parsePositiveNumber(parsed.subtotal);

  let discount = aiDiscount;
  // ถ้า AI อ่านยอดสุทธิได้ต่ำกว่ายอดรวมรายการ แต่ไม่ได้แยกช่อง discount ให้สังเกตไว้
  const computedTotal = Math.max(0, Math.round((itemsSubtotal - discount) * 100) / 100);

  let amountMismatchWarning: string | null = null;
  if (aiTotal !== null && aiTotal > 0 && items.length > 0) {
    const diff = Math.abs(computedTotal - aiTotal);
    if (diff >= 1) {
      amountMismatchWarning = `ยอดรวมรายการ (${computedTotal.toLocaleString("en-US")} บาท) ต่างจากยอดสุทธิในภาพ (${aiTotal.toLocaleString("en-US")} บาท) — กรุณาตรวจราคาหรือส่วนลดก่อนบันทึกครับ`;
    }
  } else if (aiSubtotal !== null && aiSubtotal > 0 && items.length > 0) {
    const diff = Math.abs(itemsSubtotal - aiSubtotal);
    if (diff >= 1) {
      amountMismatchWarning = `ยอดรวมรายการ (${itemsSubtotal.toLocaleString("en-US")} บาท) ต่างจากยอดรวมย่อยในภาพ (${aiSubtotal.toLocaleString("en-US")} บาท) — กรุณาตรวจราคาแต่ละรายการครับ`;
    }
  }

  const needsUtensils = parsed.needsUtensils === false ? false : true;
  const orderNote =
    typeof parsed.orderNote === "string" && parsed.orderNote.trim()
      ? parsed.orderNote.trim()
      : null;

  return {
    channel,
    platformOrderNo: primaryOrderNo,
    bookingId: bookingId && bookingId !== primaryOrderNo ? bookingId : null,
    orderDate,
    orderTime,
    createdAtIso,
    dateWasDetected,
    dateWarning,
    needsUtensils,
    items,
    subtotal: itemsSubtotal,
    discount,
    totalAmount: computedTotal,
    aiTotalAmount: aiTotal,
    amountMismatchWarning,
    orderNote,
  };
}

// สร้างชุดคำสำหรับค้นหาเลขออเดอร์ซ้ำในตาราง orders (รองรับทั้งแบบมี/ไม่มี #, รหัสสั้น/รหัสเต็ม)
export function buildDuplicateOrderCandidates(
  platformOrderNo: string | null,
  bookingId: string | null
): { exactCandidates: string[]; longIds: string[] } {
  const exactSet = new Set<string>();
  const longSet = new Set<string>();

  const addCode = (raw: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    exactSet.add(trimmed);
    exactSet.add(trimmed.toUpperCase());

    const withoutHash = trimmed.replace(/^#+/, "").trim();
    if (withoutHash) {
      exactSet.add(withoutHash);
      exactSet.add(withoutHash.toUpperCase());
      exactSet.add(`#${withoutHash}`);
      exactSet.add(`#${withoutHash.toUpperCase()}`);
    }

    if (withoutHash.length >= 10) {
      longSet.add(withoutHash);
    }

    // ถ้าเป็นรหัสเต็ม LINE MAN (LMF-261211-443892388) เลข 4 หลักท้ายมักตรงกับเลขสั้น #2388
    const lmTail = /^LMF-\d{6}-\d*(\d{4})$/i.exec(withoutHash);
    if (lmTail) {
      exactSet.add(lmTail[1]);
      exactSet.add(`#${lmTail[1]}`);
    }
  };

  addCode(platformOrderNo);
  addCode(bookingId);

  return {
    exactCandidates: Array.from(exactSet),
    longIds: Array.from(longSet),
  };
}

// ตรวจสอบว่าออเดอร์เดิมที่เจอใน DB ตรงกับเลขออเดอร์ที่กำลังจะบันทึกจริงหรือไม่
export function filterMatchingDuplicateOrders(
  rows: DuplicateOrderMatch[],
  platformOrderNo: string | null,
  bookingId: string | null,
  channel: DeliveryChannel | null,
  orderDateYmd: string
): DuplicateOrderMatch[] {
  const { exactCandidates, longIds } = buildDuplicateOrderCandidates(
    platformOrderNo,
    bookingId
  );
  if (exactCandidates.length === 0) return [];

  const exactLower = new Set(exactCandidates.map((c) => c.toLowerCase()));
  const longLower = longIds.map((id) => id.toLowerCase());
  const targetDateMs = Date.parse(`${orderDateYmd}T12:00:00+07:00`);

  return rows.filter((row) => {
    if (row.status === "cancelled") return false;
    if (channel && row.channel && row.channel !== channel) return false;

    const stored = (row.platform_order_no ?? "").trim();
    if (!stored) return false;
    const storedLower = stored.toLowerCase();
    const storedNoHash = storedLower.replace(/^#+/, "");

    // 1) ถ้ารหัสยาว (>=10 ตัว เช่น LMF-... หรือ A-...) ตรงกัน -> ซ้ำแน่นอนทุกช่วงเวลา
    if (
      longLower.some(
        (lid) =>
          storedLower === lid ||
          storedNoHash === lid ||
          storedLower.includes(lid)
      )
    ) {
      return true;
    }

    // 2) ถ้ารหัสสั้น (#2388, GF-586) ตรงกัน -> เช็กว่าอยู่ในช่วง ±30 วันรอบวันที่สั่ง (กันเลขซ้ำข้ามปี)
    const isShortMatch =
      exactLower.has(storedLower) || exactLower.has(storedNoHash);
    if (!isShortMatch) return false;

    const rowMs = Date.parse(row.created_at);
    if (!Number.isFinite(targetDateMs) || !Number.isFinite(rowMs)) return true;
    const diffDays = Math.abs(rowMs - targetDateMs) / (24 * 60 * 60 * 1000);
    return diffDays <= 30;
  });
}
