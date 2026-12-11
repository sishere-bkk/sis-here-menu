const PERSONAL_CATEGORY = "ส่วนตัว";

// ป้องกันสูตรอันตรายใน Excel (Formula Injection) เฉพาะค่าที่เป็นข้อความ
// หมายเหตุ: ตัวเลขติดลบที่เป็น number เช่น -150 จะไม่ถูกครอบด้วย ' เพื่อให้ Excel SUM ต่อได้
export function csvEscapeCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = "'" + text;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

// ใส่ UTF-8 BOM (\uFEFF) เพื่อให้ Microsoft Excel เปิดภาษาไทยได้ถูกต้องทันทีไม่เป็นภาษาต่างดาว
export function buildCsvString(
  rows: (string | number | null | undefined)[][]
): string {
  return "\uFEFF" + rows.map((row) => row.map(csvEscapeCell).join(",")).join("\r\n");
}

export type ExpenseCsvRow = {
  expense_date: string;
  amount: number | string;
  category: string;
  note: string | null;
  source: string;
  slip_image_url?: string | null;
  original_slip_amount?: number | string | null;
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function buildExpensesCsv(
  entries: ExpenseCsvRow[],
  periodLabel: string
): string {
  const sorted = [...entries].sort((a, b) =>
    a.expense_date < b.expense_date ? -1 : a.expense_date > b.expense_date ? 1 : 0
  );

  const rows: (string | number | null)[][] = [
    ["รายงานรายจ่ายร้าน SiS HERE", periodLabel],
    [],
    [
      "วันที่",
      "ประเภท",
      "หมวดหมู่",
      "จำนวนเงิน (บาท)",
      "ยอดเต็มบนสลิป (บาท)",
      "หมายเหตุ",
      "ช่องทางบันทึก",
      "มีรูปสลิป",
    ],
  ];

  let storeTotal = 0;
  let personalTotal = 0;
  const byCategory: Record<string, number> = {};

  for (const e of sorted) {
    const amt = round2(Number(e.amount ?? 0));
    const origAmt =
      e.original_slip_amount != null && Number(e.original_slip_amount) > 0
        ? round2(Number(e.original_slip_amount))
        : null;
    const isPersonal = e.category === PERSONAL_CATEGORY;
    if (isPersonal) {
      personalTotal += amt;
    } else {
      storeTotal += amt;
      byCategory[e.category] = (byCategory[e.category] ?? 0) + amt;
    }

    rows.push([
      String(e.expense_date ?? "").slice(0, 10),
      isPersonal ? "ส่วนตัว" : "รายจ่ายร้าน",
      e.category,
      amt,
      origAmt,
      e.note ?? "",
      e.source === "slip" ? "อัปโหลดสลิป" : "บันทึกด้วยมือ",
      e.slip_image_url ? "มี" : "ไม่มี",
    ]);
  }

  rows.push([]);
  rows.push(["สรุปยอดรายจ่าย", "", "", "จำนวนเงิน (บาท)"]);
  rows.push(["รวมรายจ่ายร้าน (ไม่รวมส่วนตัว)", "", "", round2(storeTotal)]);
  rows.push(["รวมหมวดส่วนตัว", "", "", round2(personalTotal)]);
  rows.push(["รวมทั้งหมดทุกหมวด", "", "", round2(storeTotal + personalTotal)]);

  const catEntries = Object.entries(byCategory).sort((a, b) => b[1] - a[1]);
  if (catEntries.length > 0) {
    rows.push([]);
    rows.push(["สรุปรายจ่ายร้านแยกตามหมวด", "", "", "จำนวนเงิน (บาท)"]);
    for (const [cat, total] of catEntries) {
      rows.push([cat, "", "", round2(total)]);
    }
  }

  return buildCsvString(rows);
}

export type AccountingDailyRow = {
  date: string;
  orderCount: number;
  storeSales: number;
  onlineMenuSales: number;
  grabSales: number;
  linemanSales: number;
  totalIncome: number;
  rawFee: number;
  thaiChuayThai: number;
  netFee: number;
  storeExpense: number;
  totalStoreCost: number;
  storeProfit: number;
  personalExpense: number;
};

export type AccountingMonthlyReport = {
  periodLabel: string;
  month: string;
  dailyRows: AccountingDailyRow[];
  totals: Omit<AccountingDailyRow, "date">;
  expenseByCategory: Record<string, number>;
  unreconciledDeliveryCount: number;
  unreconciledDeliveryAmount: number;
};

export function buildMonthlyAccountingCsv(report: AccountingMonthlyReport): string {
  const rows: (string | number | null)[][] = [
    ["สรุปรายรับ-รายจ่ายร้าน SiS HERE (สำหรับทำบัญชี)", report.periodLabel],
    [
      "หมายเหตุ",
      "รายรับนับเฉพาะบิลที่รับเงินแล้ว · ค่าคอมสุทธิ = max(0, ค่าคอมดิบ - โครงการไทยช่วยไทย) · หมวดส่วนตัวแยกไว้ต่างหากไม่หักกำไรร้าน",
    ],
  ];

  if (report.unreconciledDeliveryCount > 0) {
    rows.push([
      "คำเตือน",
      `ยังมีบิลเดลิเวอรี่รอเช็กยอด ${report.unreconciledDeliveryCount} บิล (ยอดขาย ${round2(report.unreconciledDeliveryAmount)} บาท) ค่าคอมของบิลกลุ่มนี้ยังไม่ถูกหัก`,
    ]);
  }

  rows.push([]);
  rows.push([
    "วันที่",
    "จำนวนบิล",
    "หน้าร้าน (บาท)",
    "เมนูออนไลน์ (บาท)",
    "Grab (บาท)",
    "LINE MAN (บาท)",
    "รวมรายรับ (บาท)",
    "ค่าคอมดิบ (บาท)",
    "หักไทยช่วยไทย (บาท)",
    "ค่าคอมสุทธิ (บาท)",
    "รายจ่ายร้าน (บาท)",
    "รวมต้นทุนร้าน (บาท)",
    "กำไรร้าน (บาท)",
    "ยอดส่วนตัว (บาท)",
  ]);

  for (const d of report.dailyRows) {
    rows.push([
      d.date,
      d.orderCount,
      round2(d.storeSales),
      round2(d.onlineMenuSales),
      round2(d.grabSales),
      round2(d.linemanSales),
      round2(d.totalIncome),
      round2(d.rawFee),
      round2(d.thaiChuayThai),
      round2(d.netFee),
      round2(d.storeExpense),
      round2(d.totalStoreCost),
      round2(d.storeProfit),
      round2(d.personalExpense),
    ]);
  }

  const t = report.totals;
  rows.push([]);
  rows.push([
    `รวมทั้งเดือน (${report.periodLabel})`,
    t.orderCount,
    round2(t.storeSales),
    round2(t.onlineMenuSales),
    round2(t.grabSales),
    round2(t.linemanSales),
    round2(t.totalIncome),
    round2(t.rawFee),
    round2(t.thaiChuayThai),
    round2(t.netFee),
    round2(t.storeExpense),
    round2(t.totalStoreCost),
    round2(t.storeProfit),
    round2(t.personalExpense),
  ]);

  const catEntries = Object.entries(report.expenseByCategory ?? {}).sort((a, b) => b[1] - a[1]);
  if (catEntries.length > 0) {
    rows.push([]);
    rows.push(["สรุปรายจ่ายร้านแยกตามหมวด", "จำนวนเงิน (บาท)"]);
    for (const [cat, amount] of catEntries) {
      rows.push([cat, round2(amount)]);
    }
  }

  return buildCsvString(rows);
}

export type AccountingYearlyMonthRow = Omit<AccountingDailyRow, "date"> & {
  month: string;
  label: string;
};

export type AccountingYearlyReport = {
  year: string;
  periodLabel: string;
  monthlyRows: AccountingYearlyMonthRow[];
  totals: Omit<AccountingDailyRow, "date">;
  expenseByCategory: Record<string, number>;
  unreconciledDeliveryCount: number;
  unreconciledDeliveryAmount: number;
};

export function buildYearlyAccountingCsv(report: AccountingYearlyReport): string {
  const rows: (string | number | null)[][] = [
    ["สรุปรายรับ-รายจ่ายประจำปี ร้าน SiS HERE (สำหรับทำบัญชี/ยื่นภาษี)", report.periodLabel],
    [
      "หมายเหตุ",
      "รายรับนับเฉพาะบิลที่รับเงินแล้ว · ค่าคอมสุทธิ = max(0, ค่าคอมดิบ - โครงการไทยช่วยไทย) · หมวดส่วนตัวแยกไว้ต่างหากไม่หักกำไรร้าน",
    ],
  ];

  if (report.unreconciledDeliveryCount > 0) {
    rows.push([
      "คำเตือน",
      `ยังมีบิลเดลิเวอรี่รอเช็กยอด ${report.unreconciledDeliveryCount} บิล (ยอดขาย ${round2(report.unreconciledDeliveryAmount)} บาท)`,
    ]);
  }

  rows.push([]);
  rows.push([
    "เดือน",
    "จำนวนบิล",
    "หน้าร้าน (บาท)",
    "เมนูออนไลน์ (บาท)",
    "Grab (บาท)",
    "LINE MAN (บาท)",
    "รวมรายรับ (บาท)",
    "ค่าคอมดิบ (บาท)",
    "หักไทยช่วยไทย (บาท)",
    "ค่าคอมสุทธิ (บาท)",
    "รายจ่ายร้าน (บาท)",
    "รวมต้นทุนร้าน (บาท)",
    "กำไรร้าน (บาท)",
    "ยอดส่วนตัว (บาท)",
  ]);

  for (const m of report.monthlyRows) {
    rows.push([
      m.label,
      m.orderCount,
      round2(m.storeSales),
      round2(m.onlineMenuSales),
      round2(m.grabSales),
      round2(m.linemanSales),
      round2(m.totalIncome),
      round2(m.rawFee),
      round2(m.thaiChuayThai),
      round2(m.netFee),
      round2(m.storeExpense),
      round2(m.totalStoreCost),
      round2(m.storeProfit),
      round2(m.personalExpense),
    ]);
  }

  const t = report.totals;
  rows.push([]);
  rows.push([
    `รวมทั้งปี ${report.year}`,
    t.orderCount,
    round2(t.storeSales),
    round2(t.onlineMenuSales),
    round2(t.grabSales),
    round2(t.linemanSales),
    round2(t.totalIncome),
    round2(t.rawFee),
    round2(t.thaiChuayThai),
    round2(t.netFee),
    round2(t.storeExpense),
    round2(t.totalStoreCost),
    round2(t.storeProfit),
    round2(t.personalExpense),
  ]);

  const catEntries = Object.entries(report.expenseByCategory ?? {}).sort((a, b) => b[1] - a[1]);
  if (catEntries.length > 0) {
    rows.push([]);
    rows.push(["สรุปรายจ่ายร้านแยกตามหมวด (ทั้งปี)", "จำนวนเงิน (บาท)"]);
    for (const [cat, amount] of catEntries) {
      rows.push([cat, round2(amount)]);
    }
  }

  return buildCsvString(rows);
}
