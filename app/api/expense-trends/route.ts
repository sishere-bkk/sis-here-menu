import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOwner } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PERSONAL_CATEGORY = "ส่วนตัว";
const THAI_MONTH_SHORT = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

type ExpenseRow = {
  id: number;
  amount: number | string;
  category: string;
  expense_date: string;
};

function getBangkokYMD(utcMs: number) {
  const bkk = new Date(utcMs + BANGKOK_OFFSET_MS);
  return {
    y: bkk.getUTCFullYear(),
    m: bkk.getUTCMonth(), // 0-11
    d: bkk.getUTCDate(),
  };
}

function formatYMD(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function formatYM(y: number, m: number): string {
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

function shiftMonth(y: number, m: number, delta: number) {
  const total = y * 12 + m + delta;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  return { y: ny, m: nm };
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function labelTh(dateStr: string): string {
  const d = new Date(dateStr + "T12:00:00+07:00");
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
  }).format(d);
}

export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  // บังคับไม่ให้ Next.js แคชการดึงข้อมูลจาก Supabase ทุกครั้ง
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );

  const nowMs = Date.now();
  const today = getBangkokYMD(nowMs);
  const todayStr = formatYMD(today.y, today.m, today.d);
  const todayStartMs = Date.UTC(today.y, today.m, today.d) - BANGKOK_OFFSET_MS;

  const monthPrefix = formatYM(today.y, today.m);
  const prevMonth = shiftMonth(today.y, today.m, -1);
  const lastMonthPrefix = formatYM(prevMonth.y, prevMonth.m);
  const lastMonthDayCap = Math.min(today.d, daysInMonth(prevMonth.y, prevMonth.m));

  // ดึงย้อนหลัง 6 เดือน (เดือนนี้ + 5 เดือนก่อนหน้า) แบบแบ่งหน้า กันกรณีแถวเกิน 1,000
  const start5MonthsAgo = shiftMonth(today.y, today.m, -5);
  const fromDate = formatYMD(start5MonthsAgo.y, start5MonthsAgo.m, 1);

  const allRows: ExpenseRow[] = [];
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("expenses")
      .select("id, amount, category, expense_date")
      .gte("expense_date", fromDate)
      .lte("expense_date", todayStr)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const batch = ((data ?? []) as ExpenseRow[]).map((r) => ({
      ...r,
      expense_date: String(r.expense_date ?? "").slice(0, 10),
    }));
    allRows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // แยกรายจ่ายร้าน กับ หมวดส่วนตัว ออกจากกันตั้งแต่ต้นทาง
  const businessRows = allRows.filter((r) => r.category !== PERSONAL_CATEGORY);
  const personalRows = allRows.filter((r) => r.category === PERSONAL_CATEGORY);

  const dateOffsetStr = (daysBack: number) => {
    const { y, m, d } = getBangkokYMD(todayStartMs - daysBack * DAY_MS);
    return formatYMD(y, m, d);
  };

  const thisWeekDates = Array.from({ length: 7 }, (_, i) => dateOffsetStr(6 - i));
  const lastWeekDates = Array.from({ length: 7 }, (_, i) => dateOffsetStr(13 - i));
  const thisWeekSet = new Set(thisWeekDates);
  const lastWeekSet = new Set(lastWeekDates);

  // รายจ่ายร้าน 7 วันล่าสุด (ไม่รวมส่วนตัว)
  const dailyExpenses = thisWeekDates.map((date) => ({
    date,
    label: labelTh(date),
    total: businessRows
      .filter((r) => r.expense_date === date)
      .reduce((s, r) => s + Number(r.amount), 0),
  }));

  const thisWeekTotal = businessRows
    .filter((r) => thisWeekSet.has(r.expense_date))
    .reduce((s, r) => s + Number(r.amount), 0);
  const lastWeekTotal = businessRows
    .filter((r) => lastWeekSet.has(r.expense_date))
    .reduce((s, r) => s + Number(r.amount), 0);
  const weekChangePct =
    lastWeekTotal > 0 ? ((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100 : null;

  const thisMonthTotal = businessRows
    .filter((r) => r.expense_date.slice(0, 7) === monthPrefix)
    .reduce((s, r) => s + Number(r.amount), 0);
  const lastMonthSamePeriodTotal = businessRows
    .filter(
      (r) =>
        r.expense_date.slice(0, 7) === lastMonthPrefix &&
        Number(r.expense_date.slice(8, 10)) <= lastMonthDayCap
    )
    .reduce((s, r) => s + Number(r.amount), 0);
  const monthChangePct =
    lastMonthSamePeriodTotal > 0
      ? ((thisMonthTotal - lastMonthSamePeriodTotal) / lastMonthSamePeriodTotal) * 100
      : null;

  const weekByCategory: Record<string, number> = {};
  for (const r of businessRows) {
    if (thisWeekSet.has(r.expense_date)) {
      weekByCategory[r.category] = (weekByCategory[r.category] ?? 0) + Number(r.amount);
    }
  }
  const monthByCategory: Record<string, number> = {};
  for (const r of businessRows) {
    if (r.expense_date.slice(0, 7) === monthPrefix) {
      monthByCategory[r.category] = (monthByCategory[r.category] ?? 0) + Number(r.amount);
    }
  }

  // ยอดส่วนตัวแยกต่างหาก
  const personalTodayTotal = personalRows
    .filter((r) => r.expense_date === todayStr)
    .reduce((s, r) => s + Number(r.amount), 0);
  const personalThisWeekTotal = personalRows
    .filter((r) => thisWeekSet.has(r.expense_date))
    .reduce((s, r) => s + Number(r.amount), 0);
  const personalThisMonthTotal = personalRows
    .filter((r) => r.expense_date.slice(0, 7) === monthPrefix)
    .reduce((s, r) => s + Number(r.amount), 0);
  const personalLastMonthTotal = personalRows
    .filter((r) => r.expense_date.slice(0, 7) === lastMonthPrefix)
    .reduce((s, r) => s + Number(r.amount), 0);

  // สรุปรายเดือนย้อนหลัง 6 เดือน (เดือนล่าสุดขึ้นก่อน)
  const monthlyBusinessMap = new Map<string, number>();
  const monthlyPersonalMap = new Map<string, number>();
  for (const r of businessRows) {
    const ym = r.expense_date.slice(0, 7);
    monthlyBusinessMap.set(ym, (monthlyBusinessMap.get(ym) ?? 0) + Number(r.amount));
  }
  for (const r of personalRows) {
    const ym = r.expense_date.slice(0, 7);
    monthlyPersonalMap.set(ym, (monthlyPersonalMap.get(ym) ?? 0) + Number(r.amount));
  }

  const monthlyHistory: {
    month: string;
    label: string;
    businessTotal: number;
    personalTotal: number;
  }[] = [];

  for (let delta = 0; delta >= -5; delta--) {
    const { y, m } = shiftMonth(today.y, today.m, delta);
    const month = formatYM(y, m);
    monthlyHistory.push({
      month,
      label: `${THAI_MONTH_SHORT[m]} ${y}`,
      businessTotal: monthlyBusinessMap.get(month) ?? 0,
      personalTotal: monthlyPersonalMap.get(month) ?? 0,
    });
  }

  return NextResponse.json(
    {
      dailyExpenses,
      thisWeekTotal,
      lastWeekTotal,
      weekChangePct,
      thisMonthTotal,
      lastMonthSamePeriodTotal,
      monthChangePct,
      monthCompareDayCount: lastMonthDayCap,
      weekByCategory,
      monthByCategory,
      personalTodayTotal,
      personalThisWeekTotal,
      personalThisMonthTotal,
      personalLastMonthTotal,
      monthlyHistory,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
