import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOwner } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

const DRINKS_CATEGORY = "เครื่องดื่ม";
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;

type AllTimeOrderRow = {
  id: number;
  channel: string | null;
  total_amount: number | null;
};

type MonthDeliveryOrderRow = {
  id: number;
  channel: string | null;
  total_amount: number | null;
  reconciled: boolean | null;
};

function getBangkokRanges() {
  const todayStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
  }).format(new Date());
  const todayStartMs = Date.parse(todayStr + "T00:00:00Z") - BANGKOK_OFFSET_MS;
  const tomorrowStartMs = todayStartMs + 24 * 60 * 60 * 1000;
  const monthStartStr = todayStr.slice(0, 7) + "-01";
  const monthStartMs = Date.parse(monthStartStr + "T00:00:00Z") - BANGKOK_OFFSET_MS;
  return {
    startUtc: new Date(todayStartMs).toISOString(),
    tomorrowUtc: new Date(tomorrowStartMs).toISOString(),
    monthStartUtc: new Date(monthStartMs).toISOString(),
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );

  const { startUtc, tomorrowUtc, monthStartUtc } = getBangkokRanges();

  const { data: orders, error: ordersError } = await supabaseAdmin
    .from("orders")
    .select("id, channel, total_amount, status, created_at, platform_order_no, order_type, table_number")
    .gte("created_at", startUtc)
    .lt("created_at", tomorrowUtc);

  if (ordersError) {
    return NextResponse.json(
      { error: ordersError.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  // นับเฉพาะออเดอร์ที่ "รับเงินแล้ว" เท่านั้น (ไม่นับออเดอร์ใหม่ที่ยังไม่รับเงิน และที่ยกเลิกไปแล้ว)
  const validOrders = (orders ?? []).filter((o) => o.status === "accepted");
  const orderIds = validOrders.map((o) => o.id);

  const { data: orderItems } = orderIds.length
    ? await supabaseAdmin
        .from("order_items")
        .select("item_name, quantity, order_id")
        .in("order_id", orderIds)
    : { data: [] as { item_name: string; quantity: number; order_id: number }[] };

  // ดึงเมนูมาไว้เช็คหมวดหมู่ (ตัดเครื่องดื่มออกจาก Top 5)
  const { data: menuRows } = await supabaseAdmin
    .from("menu")
    .select("name, category, delivery_name");
  const categoryByName = new Map<string, string | null>();
  for (const m of menuRows ?? []) {
    categoryByName.set(m.name, m.category);
    if (m.delivery_name) categoryByName.set(m.delivery_name, m.category);
  }

  const totalSales = validOrders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
  const orderCount = validOrders.length;
  const avgOrderValue = orderCount ? totalSales / orderCount : 0;

  const byChannel: Record<string, number> = {};
  for (const o of validOrders) {
    const ch = o.channel ?? "online_menu";
    byChannel[ch] = (byChannel[ch] ?? 0) + Number(o.total_amount ?? 0);
  }

  // ยอดขายแยกช่องทางแบบสะสมทั้งหมด (แบ่งดึงทีละ 1,000 แถว กันข้อมูลถูกตัดหาย)
  const allTimeOrders: AllTimeOrderRow[] = [];
  let allTimeOffset = 0;
  while (true) {
    const { data: batchData, error: allTimeError } = await supabaseAdmin
      .from("orders")
      .select("id, channel, total_amount")
      .eq("status", "accepted")
      .order("id", { ascending: true })
      .range(allTimeOffset, allTimeOffset + PAGE_SIZE - 1);

    if (allTimeError) {
      return NextResponse.json(
        { error: allTimeError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (batchData ?? []) as AllTimeOrderRow[];
    allTimeOrders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    allTimeOffset += PAGE_SIZE;
  }

  const allTimeByChannel: Record<string, number> = {};
  let allTimeTotalSales = 0;
  for (const o of allTimeOrders) {
    const ch = o.channel ?? "online_menu";
    const amt = Number(o.total_amount ?? 0);
    allTimeByChannel[ch] = (allTimeByChannel[ch] ?? 0) + amt;
    allTimeTotalSales += amt;
  }

  // เช็กบิลเดลิเวอรี่ (Grab / LINE MAN) ของเดือนนี้ที่รับเงินแล้ว แต่ยังไม่ได้เช็กยอด
  const monthDeliveryOrders: MonthDeliveryOrderRow[] = [];
  let deliveryOffset = 0;
  while (true) {
    const { data: batchData, error: deliveryError } = await supabaseAdmin
      .from("orders")
      .select("id, channel, total_amount, reconciled")
      .eq("status", "accepted")
      .in("channel", ["grab", "lineman"])
      .gte("created_at", monthStartUtc)
      .lt("created_at", tomorrowUtc)
      .order("id", { ascending: true })
      .range(deliveryOffset, deliveryOffset + PAGE_SIZE - 1);

    if (deliveryError) {
      return NextResponse.json(
        { error: deliveryError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (batchData ?? []) as MonthDeliveryOrderRow[];
    monthDeliveryOrders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    deliveryOffset += PAGE_SIZE;
  }

  const unreconciledGrab = { count: 0, amount: 0 };
  const unreconciledLineman = { count: 0, amount: 0 };
  for (const o of monthDeliveryOrders) {
    if (o.reconciled === true) continue;
    const amt = Number(o.total_amount ?? 0);
    if (o.channel === "grab") {
      unreconciledGrab.count += 1;
      unreconciledGrab.amount += amt;
    } else if (o.channel === "lineman") {
      unreconciledLineman.count += 1;
      unreconciledLineman.amount += amt;
    }
  }
  const unreconciledDeliveryThisMonth = {
    totalCount: unreconciledGrab.count + unreconciledLineman.count,
    totalAmount: unreconciledGrab.amount + unreconciledLineman.amount,
    byChannel: {
      grab: unreconciledGrab,
      lineman: unreconciledLineman,
    },
  };

  const byItem: Record<string, number> = {};
  for (const item of orderItems ?? []) {
    if (categoryByName.get(item.item_name) === DRINKS_CATEGORY) continue; // ตัดหมวดเครื่องดื่มออก
    byItem[item.item_name] = (byItem[item.item_name] ?? 0) + item.quantity;
  }
  const topItems = Object.entries(byItem)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const totalItemQty = Object.values(byItem).reduce((sum, qty) => sum + qty, 0);

  // รายละเอียดออเดอร์วันนี้ทีละบิล ให้เจ้าของร้านกดดูได้ว่ายอดรวมมาจากบิลไหนบ้าง (เรียงเวลาล่าสุดก่อน)
  const orderDetails = validOrders
    .map((o) => ({
      id: o.id,
      channel: o.channel ?? "online_menu",
      totalAmount: Number(o.total_amount ?? 0),
      createdAt: o.created_at,
      platformOrderNo: o.platform_order_no ?? null,
      orderType: o.order_type ?? null,
      tableNumber: o.table_number ?? null,
    }))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return NextResponse.json(
    {
      totalSales,
      orderCount,
      avgOrderValue,
      byChannel,
      topItems,
      totalItemQty,
      allTimeByChannel,
      allTimeTotalSales,
      orderDetails,
      unreconciledDeliveryThisMonth,
    },
    { headers: NO_CACHE_HEADERS }
  );
}
