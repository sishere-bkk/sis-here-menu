// หมวดรายจ่ายที่ร้านใช้ร่วมกันทั้งฝั่ง API และหน้าเว็บ
export const EXPENSE_CATEGORIES = [
  "วัตถุดิบ",
  "ค่าแรง",
  "ค่าแก๊ส",
  "ค่าบรรจุภัณฑ์",
  "ค่าซ่อมอุปกรณ์",
  "ค่าเดินทาง",
  "ส่วนตัว",
  "อื่นๆ",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export function isValidExpenseCategory(value: unknown): value is ExpenseCategory {
  return (
    typeof value === "string" &&
    (EXPENSE_CATEGORIES as readonly string[]).includes(value)
  );
}

// ---------- ช่วยเรื่องวันที่ (เวลาไทยเสมอ) ----------
export function todayBangkok(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(now);
}

function ymdToUtc(s: string): number {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export function diffDays(a: string, b: string): number {
  return Math.round((ymdToUtc(a) - ymdToUtc(b)) / 86400000);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isRealDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

const MONTHS: Record<string, number> = {
  "มค": 1, "มกราคม": 1, "jan": 1, "january": 1,
  "กพ": 2, "กุมภาพันธ์": 2, "feb": 2, "february": 2,
  "มีค": 3, "มีนาคม": 3, "mar": 3, "march": 3,
  "เมย": 4, "เมษายน": 4, "apr": 4, "april": 4,
  "พค": 5, "พฤษภาคม": 5, "may": 5,
  "มิย": 6, "มิถุนายน": 6, "jun": 6, "june": 6,
  "กค": 7, "กรกฎาคม": 7, "jul": 7, "july": 7,
  "สค": 8, "สิงหาคม": 8, "aug": 8, "august": 8,
  "กย": 9, "กันยายน": 9, "sep": 9, "sept": 9, "september": 9,
  "ตค": 10, "ตุลาคม": 10, "oct": 10, "october": 10,
  "พย": 11, "พฤศจิกายน": 11, "nov": 11, "november": 11,
  "ธค": 12, "ธันวาคม": 12, "dec": 12, "december": 12,
};

export function parseMonth(text: unknown): number | null {
  if (typeof text === "number" && Number.isInteger(text) && text >= 1 && text <= 12) {
    return text;
  }
  if (typeof text !== "string") return null;
  const key = text.toLowerCase().replace(/[\s.]/g, "");
  if (MONTHS[key]) return MONTHS[key];
  const n = Number(key);
  if (Number.isInteger(n) && n >= 1 && n <= 12) return n;
  return null;
}

// ปีบนสลิปอาจเป็น พ.ศ. 4 หลัก (2569), พ.ศ. 2 หลัก (69), หรือ ค.ศ. (2026 / 26)
export function parseYear(text: unknown, currentYear: number): number | null {
  const n = Number(String(text ?? "").replace(/[^\d]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n >= 2400) return n - 543;
  if (n >= 1900) return n;
  if (n < 100) {
    const ce = 2000 + n;
    const be = 1957 + n;
    return Math.abs(ce - currentYear) <= Math.abs(be - currentYear) ? ce : be;
  }
  return null;
}

export function recoverFromDay(day: number, today: string): string | null {
  let [y, m] = today.split("-").map(Number);
  for (let i = 0; i < 14; i++) {
    if (isRealDate(y, m, day)) {
      const cand = `${y}-${pad(m)}-${pad(day)}`;
      if (cand <= today) return cand;
    }
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return null;
}

const TRUST_WITHIN_DAYS = 14;

export function resolveDate(
  parsed: { day?: unknown; monthText?: unknown; yearText?: unknown },
  today: string
): { date: string; warning: string | null } {
  const currentYear = Number(today.slice(0, 4));
  const day = Number(parsed.day);
  const dayOk = Number.isInteger(day) && day >= 1 && day <= 31;
  const month = parseMonth(parsed.monthText);
  const year = parseYear(parsed.yearText, currentYear);

  let direct: string | null = null;
  if (dayOk && month && year && isRealDate(year, month, day)) {
    direct = `${year}-${pad(month)}-${pad(day)}`;
  }

  if (direct && direct <= today && diffDays(today, direct) <= TRUST_WITHIN_DAYS) {
    return { date: direct, warning: null };
  }

  if (dayOk) {
    const recovered = recoverFromDay(day, today);
    if (recovered) {
      if (direct && direct === recovered) return { date: direct, warning: null };
      const readAs = direct ? `อ่านได้ ${direct}` : "อ่านเดือน/ปีไม่ชัด";
      return {
        date: recovered,
        warning: `${readAs} ดูไม่น่าใช่ ระบบเดาเป็น ${recovered} (เลขวันที่ ${day}) — ถ้าไม่ตรงกับสลิปให้แก้วันที่ด้านล่าง`,
      };
    }
  }

  return {
    date: today,
    warning: "อ่านวันที่จากสลิปไม่ได้ ใส่เป็นวันนี้ไว้ให้ — ตรวจวันที่ก่อนกดบันทึกนะครับ",
  };
}

// ---------- ทำความสะอาดหมายเหตุ (ตัดเฉพาะคำป้ายหัวข้อ ไม่ลบทิ้งทั้งบรรทัด) ----------
// คำป้ายหัวข้อที่แอปธนาคารชอบพิมพ์นำหน้าข้อความหมายเหตุ
const NOTE_LABEL_PREFIX_REGEX =
  /^(?:(?:บันทึกช่วยจำ|บันทึกช่วยจํา|ชวยจำ|ช่วยจำ|หมายเหตุ|ข้อความถึงผู้รับ|รายละเอียดเพิ่มเติม|บันทึกเพิ่มเติม|คำอธิบาย)\s*[:：\-–—]*\s*|(?:บันทึก|ข้อความ|รายละเอียด|memo|note|remark|ref(?:erence)?|message)\s*[:：\-–—]+\s*|(?:memo|note|remark|message)\s+)/i;

// ข้อความระบบ/ปุ่มของแอปธนาคาร (จะตัดทิ้งเฉพาะเมื่อทั้งบรรทัดเป็นข้อความระบบเท่านั้น)
const PURE_UI_LINE_REGEX =
  /^(?:สแ+ก?น(?:\s*(?:qr|คิวอาร์))?(?:\s*เพื่อ)?\s*ตรวจสอบ(?:สลิป|รายการ)?|ตรวจสอบสลิป|แชร์สลิป|แชร์|บันทึกภาพ|บันทึกรูป(?:ภาพ)?|บันทึกสลิป|เสร็จสมบูรณ์|โอนเงินสำเร็จ|ทำรายการสำเร็จ|โอนเงินเรียบร้อย|รายการสำเร็จ|สำนักช\S*|สำนักต[รว]\S*|สำนวน\S*|ค่าธรรมเนียม(?:\s*[\d.,]+\s*บาท)?|รหัสอ้างอิง(?:\s*[:：]?\s*[a-z0-9\-]+)?|เลขที่รายการ(?:\s*[:：]?\s*[a-z0-9\-]+)?|เลขที่อ้างอิง(?:\s*[:：]?\s*[a-z0-9\-]+)?|ไม่มี|null|none|\-+|–+|—+)$/i;

export function cleanNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const cleanedLines: string[] = [];

  for (let line of lines) {
    // ตรวจปุ่ม/ข้อความระบบก่อนตัดคำนำหน้า (กันเคส "บันทึกภาพ" ถูกตัด "บันทึก" เหลือ "ภาพ")
    if (PURE_UI_LINE_REGEX.test(line)) continue;

    // ตัดเฉพาะคำป้ายหัวข้อนำหน้าออก (วนซ้ำเผื่อมีป้ายซ้อน เช่น "หมายเหตุ: บันทึกช่วยจำ: ซื้อหมู")
    let prev = "";
    while (line && line !== prev) {
      prev = line;
      line = line.replace(NOTE_LABEL_PREFIX_REGEX, "").trim();
    }
    if (!line) continue;

    // แก้คำว่า "ส่วนตัว" ที่บางทีอ่านเพี้ยน เช่น "สวนตัว" "สำนักตัว"
    if (/^ส\S{0,6}ตัว$/.test(line)) {
      cleanedLines.push("ส่วนตัว");
      continue;
    }

    // ถ้าทั้งบรรทัดเป็นปุ่มหรือข้อความระบบของแอปธนาคาร ให้ข้ามบรรทัดนี้
    if (PURE_UI_LINE_REGEX.test(line)) continue;

    // ตัดข้อความท้ายบรรทัดที่ติดมาจากปุ่มสแกนตรวจสอบสลิป
    line = line
      .replace(/\s*(?:สแ+ก?น(?:\s*เพื่อ)?\s*ตรวจสอบ(?:สลิป)?|ตรวจสอบสลิป)\s*$/g, "")
      .trim();
    if (!line) continue;

    // แก้คำที่อ่านเพี้ยนบ่อยๆ
    line = line
      .replace(/ว[ัิ]?ต[ถฤ][ุู]?ด[ิี][บป]/g, "วัตถุดิบ")
      .replace(/ค่า?ด[ิี]นทาง/g, "ค่าเดินทาง")
      .replace(/แก[็๊]?ส/g, "แก๊ส")
      .replace(/หม[ุู]ท?ง?คัตส[ิึ]/g, "หมูทงคัตสึ")
      .replace(/สวนตัว/g, "ส่วนตัว");

    if (line && !PURE_UI_LINE_REGEX.test(line)) {
      cleanedLines.push(line);
    }
  }

  const joined = cleanedLines.join(" ").replace(/\s+/g, " ").trim();
  return joined || null;
}

// ---------- ทำความสะอาดชื่อผู้รับโอน & แปลงเป็นคีย์สำหรับจำเจ้าประจำ ----------
const RECIPIENT_PREFIX_REGEX =
  /^(?:ไปยัง|ผู้รับโอน|ผู้รับเงิน|ผู้รับ|โอนไปยัง|ถึง|บัญชีปลายทาง|to|recipient)\s*[:：\-–—]*\s*/i;

// เลขบัญชีที่ถูกบัง เช่น xxx-x-x1234-x หรือ X-1234 หรือ XXX-X-X1234-X
const MASKED_ACCOUNT_REGEX = /\b(?:x{2,}|X{2,}|\*{2,})[\dxX\*\-\s]{3,}\b/g;

// ชื่อธนาคารไทยเดี่ยวๆ (ถ้า AI อ่านติดมาแค่ชื่อธนาคาร ไม่ถือว่าเป็นชื่อผู้รับ)
const BANK_ONLY_REGEX =
  /^(?:กสิกรไทย|ธนาคารกสิกรไทย|kbank|k\s*plus|ไทยพาณิชย์|ธนาคารไทยพาณิชย์|scb|กรุงไทย|ธนาคารกรุงไทย|ktb|กรุงเทพ|ธนาคารกรุงเทพ|bbl|กรุงศรี|ธนาคารกรุงศรี|bay|ออมสิน|ธนาคารออมสิน|gsb|ttb|ทีทีบี|ทหารไทยธนชาต|พร้อมเพย์|promptpay|truemoney|ทรูมันนี่)$/i;

export function cleanRecipientName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let name = raw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)[0] ?? "";

  name = name
    .replace(RECIPIENT_PREFIX_REGEX, "")
    .replace(MASKED_ACCOUNT_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!name || name.length < 2) return null;
  if (/^(?:null|none|-+|–+|—+|ไม่มี)$/i.test(name)) return null;
  if (BANK_ONLY_REGEX.test(name)) return null;

  return name.slice(0, 120);
}

// แปลงชื่อผู้รับเป็นคีย์มาตรฐานเพื่อให้ "นาย สมชาย ใจดี" กับ "สมชาย  ใจดี" จับคู่กันได้แม่นยำ
const TITLE_PREFIX_REGEX =
  /^(?:นางสาว|น\.ส\.|นส\.|นาย|นาง|คุณ|ด\.ช\.|ด\.ญ\.|ว่าที่\s*ร\.ต\.|บจก\.|หจก\.|บริษัท|ห้างหุ้นส่วนจำกัด|ร้าน|mr\.?|mrs\.?|ms\.?|miss|k\.)\s*/gi;

const COMPANY_SUFFIX_REGEX = /\s*(?:จำกัด\s*\(มหาชน\)|จำกัด|co\.?,?\s*ltd\.?|ltd\.?|inc\.?)$/gi;

export function normalizeRecipientKey(name: string): string {
  let key = name.trim().toLowerCase();
  // ลบคำนำหน้าชื่อซ้ำได้เผื่อมี 2 คำ เช่น "ร้าน คุณ..."
  let prev = "";
  while (key !== prev) {
    prev = key;
    key = key.replace(TITLE_PREFIX_REGEX, "").trim();
  }
  key = key.replace(COMPANY_SUFFIX_REGEX, "").trim();
  // ลบเครื่องหมายวรรคตอนและช่องว่างทั้งหมดเพื่อเทียบแม่นยำขึ้น
  key = key.replace(/[\s.,\-_/()'"`]+/g, "");
  return key;
}

// เดาหมวดจากหมายเหตุ (และชื่อร้านผู้รับโอน) เมื่อ AI ไม่ได้ตอบหมวดมา
export function guessCategory(
  note: string | null,
  recipientName?: string | null
): ExpenseCategory | null {
  if (note && /ส่วนตัว/.test(note)) return "ส่วนตัว";

  const combined = `${note ?? ""} ${recipientName ?? ""}`.trim();
  if (!combined) return null;

  if (/ผัก|หมู|ไก่|ไข่|เนื้อ|ปลา|กุ้ง|ของสด|วัตถุดิบ|แม็คโคร|makro|โลตัส|ตลาด|น้ำจิ้ม|เครื่องปรุง|ข้าวสาร|น้ำมันพืช/.test(combined)) {
    return "วัตถุดิบ";
  }
  if (/เงินเดือน|ค่าแรง|พนักงาน|ค่าจ้าง/.test(combined)) return "ค่าแรง";
  if (/แก๊ส|ก๊าซ|ปตท\.?\s*แก๊ส/.test(combined)) return "ค่าแก๊ส";
  if (/กล่อง|ถุง|บรรจุ|แก้ว|ช้อน|ส้อม|ฝา|กระดาษทิชชู|แพ็คเกจ/.test(combined)) {
    return "ค่าบรรจุภัณฑ์";
  }
  if (/ซ่อม|ผ่อน|อุปกรณ์|อะไหล่|ช่าง/.test(combined)) return "ค่าซ่อมอุปกรณ์";
  if (/น้ำมันรถ|เติมน้ำมัน|เดินทาง|ค่ารถ|ทางด่วน|grab|วิน|bolt|ปั๊ม/.test(combined)) {
    return "ค่าเดินทาง";
  }
  return null;
}

export type SlipAiRawResult = {
  amount?: number | string | null;
  day?: number | string | null;
  monthText?: string | null;
  yearText?: string | number | null;
  note?: string | null;
  recipientName?: string | null;
  suggestedCategory?: string | null;
};

export type RememberedRecipientHint = {
  key: string;
  displayName: string;
  category: string;
  note: string | null;
};

export type ResolvedSlipMetadata = {
  amount: number | null;
  date: string;
  dateWarning: string | null;
  note: string | null;
  rawAiNote: string | null;
  recipientName: string | null;
  suggestedCategory: ExpenseCategory | null;
  matchedRecipient: RememberedRecipientHint | null;
};

export function resolveSlipMetadata(
  parsed: SlipAiRawResult,
  today: string,
  remembered: RememberedRecipientHint | null
): ResolvedSlipMetadata {
  const { date, warning } = resolveDate(parsed, today);
  const cleanedNote = cleanNote(parsed.note);
  const recipientName = cleanRecipientName(parsed.recipientName);
  const amountNum = Number(
    typeof parsed.amount === "string" ? parsed.amount.replace(/,/g, "") : parsed.amount
  );

  // ใช้หมายเหตุที่อ่านได้จากสลิปก่อน ถ้าบนสลิปไม่มีหมายเหตุค่อยเติมจากเจ้าประจำที่จำไว้
  let finalNote = cleanedNote;
  let usedRemembered: RememberedRecipientHint | null = null;

  if (!finalNote && remembered?.note) {
    finalNote = remembered.note;
    usedRemembered = remembered;
  }

  // เลือกหมวด:
  // 1) ถ้าหมายเหตุบนสลิปคือ "ส่วนตัว" -> ส่วนตัวเสมอ
  // 2) ถ้ามีเจ้าประจำที่จำไว้:
  //    - ถ้าไม่มีหมายเหตุบนสลิป ใช้หมวดเจ้าประจำทันที
  //    - ถ้ามีหมายเหตุบนสลิป ให้ดูว่าหมายเหตุบ่งบอกหมวดชัดเจนไหม ถ้าไม่ชัด (หรือ AI เดา "อื่นๆ"/null) ใช้หมวดเจ้าประจำ
  // 3) ไม่งั้นใช้หมวดที่ AI แนะนำ หรือเดาจากคำในหมายเหตุ/ชื่อผู้รับ
  let category: ExpenseCategory | null = null;
  const aiCat = isValidExpenseCategory(parsed.suggestedCategory)
    ? parsed.suggestedCategory
    : null;
  const rememberedCat =
    remembered && isValidExpenseCategory(remembered.category)
      ? remembered.category
      : null;

  if (cleanedNote === "ส่วนตัว") {
    category = "ส่วนตัว";
  } else if (rememberedCat) {
    if (!cleanedNote) {
      category = rememberedCat;
      usedRemembered = remembered;
    } else {
      const noteGuessed = guessCategory(cleanedNote, null);
      if (noteGuessed) {
        category = noteGuessed;
      } else if (aiCat && aiCat !== "อื่นๆ") {
        category = aiCat;
      } else {
        category = rememberedCat;
        usedRemembered = remembered;
      }
    }
  } else if (aiCat) {
    category = aiCat;
  } else {
    category = guessCategory(finalNote, recipientName);
  }

  return {
    amount: Number.isFinite(amountNum) && amountNum > 0 ? amountNum : null,
    date,
    dateWarning: warning,
    note: finalNote,
    rawAiNote: cleanedNote,
    recipientName,
    suggestedCategory: category,
    matchedRecipient: usedRemembered ?? (remembered && category === rememberedCat ? remembered : null),
  };
}
