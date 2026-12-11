import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOwner } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const THAI_DAY_LABELS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const THAI_MONTH_SHORT = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

type OrderTrendRow = {
  id: number;
  total_amount: number | null;
  status: string;
  created_at: string;
  channel: string | null;
  fee: number | null;
};

type ThaiChuayThaiRow = {
  id: string;
  entry_date: string;
  amount: number | string | null;
};

function getBangkokYMD(utcMs: number) {
  const bkk = new Date(utcMs + BANGKOK_OFFSET_MS);
  return {
    y: bkk.getUTCFullYear(),
    m: bkk.getUTCMonth(), // 0-11
    d: bkk.getUTCDate(),
  };
}

function startOfBangkokDayUtcMs(y: number, m: number, d: number) {
  return Date.UTC(y, m, d) - BANGKOK_OFFSET_MS;
}

function shiftMonth(y: number, m: number, delta: number) {
  const total = y * 12 + m + delta;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  return { y: ny, m: nm };
}

function daysInMonth(y: number, m: number) {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function formatYM(y: number, m: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

function formatYMD(y: number, m: number, d: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  // บังคับไม่ให้ Next.js แคชการดึงข้อมูลจาก Supabase ทุกครั้ง
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );

  const nowMs = Date.now();
  const today = getBangkokYMD(nowMs);
  const todayStr = formatYMD(today.y, today.m, today.d);
  const todayStartMs = startOfBangkokDayUtcMs(today.y, today.m, today.d);
  const tomorrowStartMs = todayStartMs + DAY_MS;

  const prevMonth = shiftMonth(today.y, today.m, -1);
  const start5MonthsAgo = shiftMonth(today.y, today.m, -5);
  const fetchStartDateStr = formatYMD(start5MonthsAgo.y, start5MonthsAgo.m, 1);
  const fetchStartMs = startOfBangkokDayUtcMs(start5MonthsAgo.y, start5MonthsAgo.m, 1);
  const fetchStartIso = new Date(fetchStartMs).toISOString();
  const tomorrowStartIso = new Date(tomorrowStartMs).toISOString();

  // 1) ดึงออเดอร์ที่รับเงินแล้ว ย้อนหลัง 6 เดือน (แบ่งหน้าทีละ 1,000 แถว)
  const orders: OrderTrendRow[] = [];
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from("orders")
      .select("id, total_amount, status, created_at, channel, fee")
      .eq("status", "accepted")
      .gte("created_at", fetchStartIso)
      .lt("created_at", tomorrowStartIso)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const batch = (data ?? []) as OrderTrendRow[];
    orders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // 2) ดึงยอดเงินโครงการ "ไทยช่วยไทย" ย้อนหลัง 6 เดือน เพื่อนำไปหักออกจากค่าคอมเดลิเวอรี่
  const tctRows: ThaiChuayThaiRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from("thai_chuay_thai_log")
      .select("id, entry_date, amount")
      .gte("entry_date", fetchStartDateStr)
      .lte("entry_date", todayStr)
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const batch = (data ?? []) as ThaiChuayThaiRow[];
    tctRows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  // รวมยอดขาย + ค่าคอมดิบจาก orders แยกตามวันและเดือน
  const dailyTotals = new Map<string, number>();
  const dailyRawFees = new Map<string, number>();
  const monthlyIncome = new Map<string, number>();
  const monthlyRawFee = new Map<string, number>();
  const monthlyOrderCount = new Map<string, number>();

  for (const o of orders) {
    const createdMs = new Date(o.created_at).getTime();
    const { y, m, d } = getBangkokYMD(createdMs);
    const dayKey = `${y}-${m}-${d}`;
    const ymKey = formatYM(y, m);
    const amount = Number(o.total_amount ?? 0);
    const fee = Number(o.fee ?? 0);

    dailyTotals.set(dayKey, (dailyTotals.get(dayKey) ?? 0) + amount);
    dailyRawFees.set(dayKey, (dailyRawFees.get(dayKey) ?? 0) + fee);

    monthlyIncome.set(ymKey, (monthlyIncome.get(ymKey) ?? 0) + amount);
    monthlyRawFee.set(ymKey, (monthlyRawFee.get(ymKey) ?? 0) + fee);
    monthlyOrderCount.set(ymKey, (monthlyOrderCount.get(ymKey) ?? 0) + 1);
  }

  // รวมยอดเงินโอน "ไทยช่วยไทย" แยกตามวันและเดือน
  const dailyTct = new Map<string, number>();
  const monthlyTct = new Map<string, number>();
  for (const r of tctRows) {
    const dateStr = String(r.entry_date ?? "").slice(0, 10);
    const parts = dateStr.split("-");
    if (parts.length !== 3) continue;
    const y = Number(parts[0]);
    const m = Number(parts[1]) - 1;
    const d = Number(parts[2]);
    if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(d)) continue;
    const dayKey = `${y}-${m}-${d}`;
    const ymKey = formatYM(y, m);
    const amount = Number(r.amount ?? 0);

    dailyTct.set(dayKey, (dailyTct.get(dayKey) ?? 0) + amount);
    monthlyTct.set(ymKey, (monthlyTct.get(ymKey) ?? 0) + amount);
  }

  // กราฟ 7 วันล่าสุด (ค่าคอมสุทธิรายวัน = max(0, ค่าคอมดิบ - ไทยช่วยไทย))
  const dailySales: { date: string; label: string; total: number; fee: number }[] = [];
  let rawThisWeekFee = 0;
  let thisWeekTct = 0;
  for (let offset = 6; offset >= 0; offset--) {
    const dayStartMs = todayStartMs - offset * DAY_MS;
    const { y, m, d } = getBangkokYMD(dayStartMs);
    const key = `${y}-${m}-${d}`;
    const weekday = new Date(Date.UTC(y, m, d)).getUTCDay();
    const dayRawFee = dailyRawFees.get(key) ?? 0;
    const dayTct = dailyTct.get(key) ?? 0;
    rawThisWeekFee += dayRawFee;
    thisWeekTct += dayTct;
    dailySales.push({
      date: formatYMD(y, m, d),
      label: THAI_DAY_LABELS[weekday],
      total: dailyTotals.get(key) ?? 0,
      fee: Math.max(0, dayRawFee - dayTct),
    });
  }

  const thisWeekTotal = dailySales.reduce((sum, day) => sum + day.total, 0);
  const todayKey = `${today.y}-${today.m}-${today.d}`;
  const todayFee = Math.max(0, (dailyRawFees.get(todayKey) ?? 0) - (dailyTct.get(todayKey) ?? 0));
  const thisWeekFee = Math.max(0, rawThisWeekFee - thisWeekTct);

  // ยอดขายแยกช่องทาง สัปดาห์นี้ & เดือนนี้
  const weekStartMs = todayStartMs - 6 * DAY_MS;
  const monthStartMs = startOfBangkokDayUtcMs(today.y, today.m, 1);
  const weekByChannel: Record<string, number> = {};
  const monthByChannel: Record<string, number> = {};
  let rawThisMonthFee = 0;
  for (const o of orders) {
    const createdMs = new Date(o.created_at).getTime();
    const ch = o.channel ?? "online_menu";
    const amount = Number(o.total_amount ?? 0);
    const fee = Number(o.fee ?? 0);
    if (createdMs >= weekStartMs) {
      weekByChannel[ch] = (weekByChannel[ch] ?? 0) + amount;
    }
    if (createdMs >= monthStartMs) {
      monthByChannel[ch] = (monthByChannel[ch] ?? 0) + amount;
      rawThisMonthFee += fee;
    }
  }

  // สัปดาห์ก่อนหน้า (วันที่ 8-14 วันก่อนวันนี้)
  let lastWeekTotal = 0;
  let rawLastWeekFee = 0;
  let lastWeekTct = 0;
  for (let offset = 13; offset >= 7; offset--) {
    const dayStartMs = todayStartMs - offset * DAY_MS;
    const { y, m, d } = getBangkokYMD(dayStartMs);
    const key = `${y}-${m}-${d}`;
    lastWeekTotal += dailyTotals.get(key) ?? 0;
    rawLastWeekFee += dailyRawFees.get(key) ?? 0;
    lastWeekTct += dailyTct.get(key) ?? 0;
  }
  const lastWeekFee = Math.max(0, rawLastWeekFee - lastWeekTct);

  // เดือนนี้ (วันที่ 1 ถึงวันนี้) เทียบกับเดือนก่อนหน้าช่วงจำนวนวันเท่ากัน
  let thisMonthTotal = 0;
  let lastMonthSamePeriodTotal = 0;
  let rawLastMonthSamePeriodFee = 0;
  let thisMonthTct = 0;
  let lastMonthSamePeriodTct = 0;
  const lastMonthDayCap = Math.min(today.d, daysInMonth(prevMonth.y, prevMonth.m));

  for (const [key, amount] of dailyTotals.entries()) {
    const [yStr, mStr, dStr] = key.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (y === today.y && m === today.m && d <= today.d) {
      thisMonthTotal += amount;
    } else if (y === prevMonth.y && m === prevMonth.m && d <= lastMonthDayCap) {
      lastMonthSamePeriodTotal += amount;
      rawLastMonthSamePeriodFee += dailyRawFees.get(key) ?? 0;
    }
  }
  for (const [key, amount] of dailyTct.entries()) {
    const [yStr, mStr, dStr] = key.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (y === today.y && m === today.m && d <= today.d) {
      thisMonthTct += amount;
    } else if (y === prevMonth.y && m === prevMonth.m && d <= lastMonthDayCap) {
      lastMonthSamePeriodTct += amount;
    }
  }

  const thisMonthFee = Math.max(0, rawThisMonthFee - thisMonthTct);
  const lastMonthSamePeriodFee = Math.max(0, rawLastMonthSamePeriodFee - lastMonthSamePeriodTct);

  // สรุปรายเดือนย้อนหลัง 6 เดือน (เดือนล่าสุดขึ้นก่อน) พร้อมหักไทยช่วยไทยออกจากค่าคอม
  const monthlyHistory: {
    month: string;
    label: string;
    incomeTotal: number;
    feeTotal: number;
    rawFeeTotal: number;
    thaiChuayThaiTotal: number;
    orderCount: number;
  }[] = [];

  for (let delta = 0; delta >= -5; delta--) {
    const { y, m } = shiftMonth(today.y, today.m, delta);
    const month = formatYM(y, m);
    const rawFeeTotal = monthlyRawFee.get(month) ?? 0;
    const thaiChuayThaiTotal = monthlyTct.get(month) ?? 0;
    const feeTotal = Math.max(0, rawFeeTotal - thaiChuayThaiTotal);
    monthlyHistory.push({
      month,
      label: `${THAI_MONTH_SHORT[m]} ${y}`,
      incomeTotal: monthlyIncome.get(month) ?? 0,
      feeTotal,
      rawFeeTotal,
      thaiChuayThaiTotal,
      orderCount: monthlyOrderCount.get(month) ?? 0,
    });
  }

  return NextResponse.json(
    {
      dailySales,
      thisWeekTotal,
      lastWeekTotal,
      weekChangePct: pctChange(thisWeekTotal, lastWeekTotal),
      thisMonthTotal,
      lastMonthSamePeriodTotal,
      monthChangePct: pctChange(thisMonthTotal, lastMonthSamePeriodTotal),
      monthCompareDayCount: lastMonthDayCap,
      weekByChannel,
      monthByChannel,
      todayFee,
      thisWeekFee,
      lastWeekFee,
      thisMonthFee,
      lastMonthSamePeriodFee,
      thisMonthThaiChuayThai: thisMonthTct,
      monthlyHistory,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
      },
    }
  );
}
