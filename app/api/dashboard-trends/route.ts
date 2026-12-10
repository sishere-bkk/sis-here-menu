import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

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

// แปลงเวลาปัจจุบัน (utc ms) ให้ได้ ปี/เดือน/วัน ตามเวลากรุงเทพ
function getBangkokYMD(utcMs: number) {
  const bkk = new Date(utcMs + BANGKOK_OFFSET_MS);
  return {
    y: bkk.getUTCFullYear(),
    m: bkk.getUTCMonth(), // 0-11
    d: bkk.getUTCDate(),
  };
}

// เวลาเริ่มต้นของวันนั้นๆ (เที่ยงคืนตามเวลากรุงเทพ) แปลงกลับเป็น utc ms
function startOfBangkokDayUtcMs(y: number, m: number, d: number) {
  return Date.UTC(y, m, d) - BANGKOK_OFFSET_MS;
}

// ถอยหลัง n เดือนจาก ปี/เดือน ที่กำหนด (จัดการข้ามปีให้ด้วย)
function shiftMonth(y: number, m: number, delta: number) {
  const total = y * 12 + m + delta;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12;
  return { y: ny, m: nm };
}

// จำนวนวันในเดือนนั้นๆ (m คือ 0-11)
function daysInMonth(y: number, m: number) {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

function formatYM(y: number, m: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

export async function GET() {
  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string
  );

  const nowMs = Date.now();
  const today = getBangkokYMD(nowMs);
  const todayStartMs = startOfBangkokDayUtcMs(today.y, today.m, today.d);
  const tomorrowStartMs = todayStartMs + DAY_MS;

  const prevMonth = shiftMonth(today.y, today.m, -1);
  // ดึงย้อนหลัง 6 เดือน (เดือนนี้ + 5 เดือนก่อนหน้า) เพื่อใช้ทำสรุป 6 เดือนในหน้าเปรียบเทียบด้วย
  const start5MonthsAgo = shiftMonth(today.y, today.m, -5);
  const fetchStartMs = startOfBangkokDayUtcMs(start5MonthsAgo.y, start5MonthsAgo.m, 1);
  const fetchStartIso = new Date(fetchStartMs).toISOString();
  const tomorrowStartIso = new Date(tomorrowStartMs).toISOString();

  // แบ่งหน้าดึงทีละ 1,000 แถว เพื่อไม่ให้ออเดอร์ย้อนหลัง 6 เดือนถูกตัดหาย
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

  // รวมยอดขาย + ค่าคอมมิชชั่น แยกตามวัน และแยกตามเดือน (ตามเวลากรุงเทพ)
  const dailyTotals = new Map<string, number>();
  const dailyFees = new Map<string, number>();
  const monthlyIncome = new Map<string, number>();
  const monthlyFee = new Map<string, number>();
  const monthlyOrderCount = new Map<string, number>();

  for (const o of orders) {
    const createdMs = new Date(o.created_at).getTime();
    const { y, m, d } = getBangkokYMD(createdMs);
    const dayKey = `${y}-${m}-${d}`;
    const ymKey = formatYM(y, m);
    const amount = Number(o.total_amount ?? 0);
    const fee = Number(o.fee ?? 0);

    dailyTotals.set(dayKey, (dailyTotals.get(dayKey) ?? 0) + amount);
    dailyFees.set(dayKey, (dailyFees.get(dayKey) ?? 0) + fee);

    monthlyIncome.set(ymKey, (monthlyIncome.get(ymKey) ?? 0) + amount);
    monthlyFee.set(ymKey, (monthlyFee.get(ymKey) ?? 0) + fee);
    monthlyOrderCount.set(ymKey, (monthlyOrderCount.get(ymKey) ?? 0) + 1);
  }

  // สร้างกราฟยอดขายย้อนหลัง 7 วัน (เก่าสุด -> วันนี้) พร้อมค่าคอมรายวัน
  const dailySales: { date: string; label: string; total: number; fee: number }[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dayStartMs = todayStartMs - offset * DAY_MS;
    const { y, m, d } = getBangkokYMD(dayStartMs);
    const key = `${y}-${m}-${d}`;
    const weekday = new Date(Date.UTC(y, m, d)).getUTCDay();
    dailySales.push({
      date: `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      label: THAI_DAY_LABELS[weekday],
      total: dailyTotals.get(key) ?? 0,
      fee: dailyFees.get(key) ?? 0,
    });
  }

  const thisWeekTotal = dailySales.reduce((sum, day) => sum + day.total, 0);
  const todayFee = dailyFees.get(`${today.y}-${today.m}-${today.d}`) ?? 0;

  // ยอดขายแยกตามช่องทาง ของสัปดาห์นี้ (7 วันล่าสุด) และเดือนนี้ (วันที่ 1 ถึงวันนี้)
  const weekStartMs = todayStartMs - 6 * DAY_MS;
  const monthStartMs = startOfBangkokDayUtcMs(today.y, today.m, 1);
  const weekByChannel: Record<string, number> = {};
  const monthByChannel: Record<string, number> = {};
  let thisWeekFee = 0;
  let thisMonthFee = 0;
  for (const o of orders) {
    const createdMs = new Date(o.created_at).getTime();
    const ch = o.channel ?? "online_menu";
    const amount = Number(o.total_amount ?? 0);
    const fee = Number(o.fee ?? 0);
    if (createdMs >= weekStartMs) {
      weekByChannel[ch] = (weekByChannel[ch] ?? 0) + amount;
      thisWeekFee += fee;
    }
    if (createdMs >= monthStartMs) {
      monthByChannel[ch] = (monthByChannel[ch] ?? 0) + amount;
      thisMonthFee += fee;
    }
  }

  // สัปดาห์ก่อนหน้า (วันที่ 8-14 วันก่อนวันนี้)
  let lastWeekTotal = 0;
  let lastWeekFee = 0;
  for (let offset = 13; offset >= 7; offset--) {
    const dayStartMs = todayStartMs - offset * DAY_MS;
    const { y, m, d } = getBangkokYMD(dayStartMs);
    const key = `${y}-${m}-${d}`;
    lastWeekTotal += dailyTotals.get(key) ?? 0;
    lastWeekFee += dailyFees.get(key) ?? 0;
  }

  // เดือนนี้ (วันที่ 1 ถึงวันนี้) เทียบกับเดือนก่อนหน้าช่วงจำนวนวันเท่ากัน
  let thisMonthTotal = 0;
  let lastMonthSamePeriodTotal = 0;
  let lastMonthSamePeriodFee = 0;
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
      lastMonthSamePeriodFee += dailyFees.get(key) ?? 0;
    }
  }

  // สรุปรายเดือนย้อนหลัง 6 เดือน (เดือนล่าสุดขึ้นก่อน)
  const monthlyHistory: {
    month: string;
    label: string;
    incomeTotal: number;
    feeTotal: number;
    orderCount: number;
  }[] = [];

  for (let delta = 0; delta >= -5; delta--) {
    const { y, m } = shiftMonth(today.y, today.m, delta);
    const month = formatYM(y, m);
    monthlyHistory.push({
      month,
      label: `${THAI_MONTH_SHORT[m]} ${y}`,
      incomeTotal: monthlyIncome.get(month) ?? 0,
      feeTotal: monthlyFee.get(month) ?? 0,
      orderCount: monthlyOrderCount.get(month) ?? 0,
    });
  }

  return NextResponse.json({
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
    monthlyHistory,
  });
}
