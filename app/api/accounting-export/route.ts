import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../lib/auth";
import type {
  AccountingDailyRow,
  AccountingMonthlyReport,
  AccountingYearlyMonthRow,
  AccountingYearlyReport,
  ExpenseCsvRow,
} from "../../../lib/csvExport";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const PERSONAL_CATEGORY = "ส่วนตัว";
const THAI_MONTH_SHORT = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

type OrderRow = {
  id: number;
  channel: string | null;
  total_amount: number | null;
  fee: number | null;
  reconciled: boolean | null;
  created_at: string;
};

type TctRow = {
  id: string | number;
  entry_date: string;
  amount: number | string | null;
};

type ExpenseDbRow = {
  id: number;
  expense_date: string;
  amount: number | string;
  category: string;
  note: string | null;
  source: string;
  slip_image_url: string | null;
  original_slip_amount: number | string | null;
};

function getAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );
}

function getBangkokYMD(utcMs: number) {
  const bkk = new Date(utcMs + BANGKOK_OFFSET_MS);
  return {
    y: bkk.getUTCFullYear(),
    m: bkk.getUTCMonth(), // 0-11
    d: bkk.getUTCDate(),
  };
}

function startOfBangkokDayUtcMs(y: number, m: number, d: number): number {
  return Date.UTC(y, m, d) - BANGKOK_OFFSET_MS;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatYM(y: number, m: number): string {
  return `${y}-${pad2(m + 1)}`;
}

function formatYMD(y: number, m: number, d: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(d)}`;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function monthLabelTh(ym: string): string {
  const [yStr, mStr] = ym.split("-");
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 0 || m > 11) return ym;
  return `${THAI_MONTH_SHORT[m]} ${y}`;
}

function emptyBucket(): Omit<AccountingDailyRow, "date"> {
  return {
    orderCount: 0,
    storeSales: 0,
    onlineMenuSales: 0,
    grabSales: 0,
    linemanSales: 0,
    totalIncome: 0,
    rawFee: 0,
    thaiChuayThai: 0,
    netFee: 0,
    storeExpense: 0,
    totalStoreCost: 0,
    storeProfit: 0,
    personalExpense: 0,
  };
}

function finalizeBucket(b: Omit<AccountingDailyRow, "date">): Omit<AccountingDailyRow, "date"> {
  const netFee = Math.max(0, b.rawFee - b.thaiChuayThai);
  const totalStoreCost = b.storeExpense + netFee;
  const storeProfit = b.totalIncome - totalStoreCost;
  return {
    ...b,
    netFee,
    totalStoreCost,
    storeProfit,
  };
}

async function fetchOrdersInRange(
  supabase: SupabaseClient,
  startIso: string,
  endIso: string
): Promise<{ rows: OrderRow[]; error: string | null }> {
  const rows: OrderRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("orders")
      .select("id, channel, total_amount, fee, reconciled, created_at")
      .eq("status", "accepted")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) return { rows: [], error: error.message };
    const batch = (data ?? []) as OrderRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

async function fetchTctInRange(
  supabase: SupabaseClient,
  startDate: string,
  endDate: string
): Promise<{ rows: TctRow[]; error: string | null }> {
  const rows: TctRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("thai_chuay_thai_log")
      .select("id, entry_date, amount")
      .gte("entry_date", startDate)
      .lte("entry_date", endDate)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) return { rows: [], error: error.message };
    const batch = (data ?? []) as TctRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

async function fetchExpensesInRange(
  supabase: SupabaseClient,
  startDate: string,
  endDate: string
): Promise<{ rows: ExpenseDbRow[]; error: string | null }> {
  const rows: ExpenseDbRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("expenses")
      .select("id, expense_date, amount, category, note, source, slip_image_url, original_slip_amount")
      .gte("expense_date", startDate)
      .lte("expense_date", endDate)
      .order("expense_date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) return { rows: [], error: error.message };
    const batch = (data ?? []) as ExpenseDbRow[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return { rows, error: null };
}

async function handleMeta(supabase: SupabaseClient) {
  const today = getBangkokYMD(Date.now());
  const currentYM = formatYM(today.y, today.m);
  const monthSet = new Set<string>([currentYM]);

  // เก็บเดือนที่มีออเดอร์ (แบ่งหน้าทีละ 1,000 แถว)
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("orders")
      .select("created_at")
      .eq("status", "accepted")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    const batch = (data ?? []) as { created_at: string }[];
    for (const row of batch) {
      if (!row.created_at) continue;
      const bkk = getBangkokYMD(new Date(row.created_at).getTime());
      monthSet.add(formatYM(bkk.y, bkk.m));
    }
    if (batch.length < PAGE_SIZE) break;
  }

  // เก็บเดือนที่มีรายจ่าย (แบ่งหน้าทีละ 1,000 แถว)
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("expenses")
      .select("expense_date")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    const batch = (data ?? []) as { expense_date: string }[];
    for (const row of batch) {
      const ym = String(row.expense_date ?? "").slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) monthSet.add(ym);
    }
    if (batch.length < PAGE_SIZE) break;
  }

  const sortedMonths = Array.from(monthSet).sort((a, b) => (a < b ? 1 : -1));
  const availableMonths = sortedMonths.map((ym) => ({
    value: ym,
    label: monthLabelTh(ym),
  }));
  const yearSet = new Set<string>(sortedMonths.map((ym) => ym.slice(0, 4)));
  const availableYears = Array.from(yearSet).sort((a, b) => (a < b ? 1 : -1));

  return NextResponse.json(
    { availableMonths, availableYears, currentMonth: currentYM },
    { headers: NO_CACHE_HEADERS }
  );
}

export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const { searchParams } = new URL(req.url);

  if (searchParams.get("meta") === "1") {
    return handleMeta(supabase);
  }

  const monthParam = searchParams.get("month");
  const yearParam = searchParams.get("year");

  const isMonthMode = Boolean(monthParam && /^\d{4}-\d{2}$/.test(monthParam));
  const isYearMode = Boolean(!isMonthMode && yearParam && /^\d{4}$/.test(yearParam));

  if (!isMonthMode && !isYearMode) {
    return NextResponse.json(
      { error: "ระบุพารามิเตอร์ month (YYYY-MM) หรือ year (YYYY) ให้ถูกต้อง" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  let startDate: string;
  let endDate: string;
  let startIso: string;
  let endIso: string;

  if (isMonthMode && monthParam) {
    const [y, m1] = monthParam.split("-").map(Number);
    const m = m1 - 1;
    if (m < 0 || m > 11) {
      return NextResponse.json(
        { error: "รูปแบบเดือนไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }
    const lastDay = daysInMonth(y, m);
    startDate = formatYMD(y, m, 1);
    endDate = formatYMD(y, m, lastDay);
    startIso = new Date(startOfBangkokDayUtcMs(y, m, 1)).toISOString();
    const nextMonthY = m === 11 ? y + 1 : y;
    const nextMonthM = m === 11 ? 0 : m + 1;
    endIso = new Date(startOfBangkokDayUtcMs(nextMonthY, nextMonthM, 1)).toISOString();
  } else {
    const y = Number(yearParam);
    startDate = `${y}-01-01`;
    endDate = `${y}-12-31`;
    startIso = new Date(startOfBangkokDayUtcMs(y, 0, 1)).toISOString();
    endIso = new Date(startOfBangkokDayUtcMs(y + 1, 0, 1)).toISOString();
  }

  const [ordersRes, tctRes, expensesRes] = await Promise.all([
    fetchOrdersInRange(supabase, startIso, endIso),
    fetchTctInRange(supabase, startDate, endDate),
    fetchExpensesInRange(supabase, startDate, endDate),
  ]);

  const firstErr = ordersRes.error || tctRes.error || expensesRes.error;
  if (firstErr) {
    return NextResponse.json(
      { error: firstErr },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  const orders = ordersRes.rows;
  const tctRows = tctRes.rows;
  const expenses = expensesRes.rows;

  // คำนวณยอดรวม + บิลเดลิเวอรี่ที่ยังไม่กระทบยอด + แยกรายจ่ายตามหมวด
  let unreconciledDeliveryCount = 0;
  let unreconciledDeliveryAmount = 0;
  const expenseByCategory: Record<string, number> = {};

  const bucketMap = new Map<string, Omit<AccountingDailyRow, "date">>();
  const getBucket = (key: string) => {
    let b = bucketMap.get(key);
    if (!b) {
      b = emptyBucket();
      bucketMap.set(key, b);
    }
    return b;
  };

  for (const o of orders) {
    const bkk = getBangkokYMD(new Date(o.created_at).getTime());
    const key = isMonthMode ? formatYMD(bkk.y, bkk.m, bkk.d) : formatYM(bkk.y, bkk.m);
    const b = getBucket(key);
    const amount = Number(o.total_amount ?? 0);
    const fee = Number(o.fee ?? 0);
    const ch = o.channel ?? "online_menu";

    b.orderCount += 1;
    b.totalIncome += amount;
    b.rawFee += fee;

    if (ch === "store") b.storeSales += amount;
    else if (ch === "grab") b.grabSales += amount;
    else if (ch === "lineman") b.linemanSales += amount;
    else b.onlineMenuSales += amount;

    if ((ch === "grab" || ch === "lineman") && !o.reconciled) {
      unreconciledDeliveryCount += 1;
      unreconciledDeliveryAmount += amount;
    }
  }

  for (const r of tctRows) {
    const dateStr = String(r.entry_date ?? "").slice(0, 10);
    if (dateStr.length < 10) continue;
    const key = isMonthMode ? dateStr : dateStr.slice(0, 7);
    const b = getBucket(key);
    b.thaiChuayThai += Number(r.amount ?? 0);
  }

  for (const e of expenses) {
    const dateStr = String(e.expense_date ?? "").slice(0, 10);
    if (dateStr.length < 10) continue;
    const key = isMonthMode ? dateStr : dateStr.slice(0, 7);
    const b = getBucket(key);
    const amt = Number(e.amount ?? 0);
    if (e.category === PERSONAL_CATEGORY) {
      b.personalExpense += amt;
    } else {
      b.storeExpense += amt;
      expenseByCategory[e.category] = (expenseByCategory[e.category] ?? 0) + amt;
    }
  }

  const csvExpenses: ExpenseCsvRow[] = expenses.map((e) => ({
    expense_date: String(e.expense_date ?? "").slice(0, 10),
    amount: Number(e.amount ?? 0),
    category: e.category,
    note: e.note ?? null,
    source: e.source,
    slip_image_url: e.slip_image_url ?? null,
    original_slip_amount:
      e.original_slip_amount != null ? Number(e.original_slip_amount) : null,
  }));

  if (isMonthMode && monthParam) {
    const sortedDates = Array.from(bucketMap.keys()).sort();
    const dailyRows: AccountingDailyRow[] = sortedDates.map((date) => ({
      date,
      ...finalizeBucket(bucketMap.get(date)!),
    }));

    // ยอดรวมทั้งเดือน: หักไทยช่วยไทยออกจากค่าคอมดิบระดับเดือนตรงกับแดชบอร์ด
    const rawTotals = emptyBucket();
    for (const d of dailyRows) {
      rawTotals.orderCount += d.orderCount;
      rawTotals.storeSales += d.storeSales;
      rawTotals.onlineMenuSales += d.onlineMenuSales;
      rawTotals.grabSales += d.grabSales;
      rawTotals.linemanSales += d.linemanSales;
      rawTotals.totalIncome += d.totalIncome;
      rawTotals.rawFee += d.rawFee;
      rawTotals.thaiChuayThai += d.thaiChuayThai;
      rawTotals.storeExpense += d.storeExpense;
      rawTotals.personalExpense += d.personalExpense;
    }

    const report: AccountingMonthlyReport = {
      month: monthParam,
      periodLabel: monthLabelTh(monthParam),
      dailyRows,
      totals: finalizeBucket(rawTotals),
      expenseByCategory,
      unreconciledDeliveryCount,
      unreconciledDeliveryAmount,
    };

    return NextResponse.json(
      { mode: "month", report, expenses: csvExpenses },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // โหมดรายปี: แสดงครบทั้ง 12 เดือน (หรือเฉพาะเดือนที่มีข้อมูล/ถึงเดือนปัจจุบัน)
  const y = Number(yearParam);
  const monthlyRows: AccountingYearlyMonthRow[] = [];
  const grandTotals = emptyBucket();

  for (let m = 0; m < 12; m++) {
    const ym = formatYM(y, m);
    const rawBucket = bucketMap.get(ym);
    if (!rawBucket) continue;
    const finalized = finalizeBucket(rawBucket);
    monthlyRows.push({
      month: ym,
      label: monthLabelTh(ym),
      ...finalized,
    });
    grandTotals.orderCount += finalized.orderCount;
    grandTotals.storeSales += finalized.storeSales;
    grandTotals.onlineMenuSales += finalized.onlineMenuSales;
    grandTotals.grabSales += finalized.grabSales;
    grandTotals.linemanSales += finalized.linemanSales;
    grandTotals.totalIncome += finalized.totalIncome;
    grandTotals.rawFee += finalized.rawFee;
    grandTotals.thaiChuayThai += finalized.thaiChuayThai;
    grandTotals.netFee += finalized.netFee;
    grandTotals.storeExpense += finalized.storeExpense;
    grandTotals.totalStoreCost += finalized.totalStoreCost;
    grandTotals.storeProfit += finalized.storeProfit;
    grandTotals.personalExpense += finalized.personalExpense;
  }

  const report: AccountingYearlyReport = {
    year: String(y),
    periodLabel: `ปี ${y}`,
    monthlyRows,
    totals: grandTotals,
    expenseByCategory,
    unreconciledDeliveryCount,
    unreconciledDeliveryAmount,
  };

  return NextResponse.json(
    { mode: "year", report, expenses: csvExpenses },
    { headers: NO_CACHE_HEADERS }
  );
}
