import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireOwner } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DRINKS_CATEGORY = "เครื่องดื่ม";
const THAI_MONTH_SHORT = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

// หมวดที่เป็น "เซต" (รวมหลายเมนูไว้ในชื่อเดียว) — ไม่นับยอดเป็นชื่อเซตเอง
// ทั้งฝั่งขายดีและขายน้อย เพราะจะถูกแตกไปนับที่เมนูย่อยแทนทั้งหมด
const SET_CATEGORIES = ["เซตสุดฮิต", "อร่อยซ่ากับโค้ก"];

// ตารางแตกเซต: menu id ของเซต -> menu id ของเมนูย่อยที่นับแทน (ตัดเครื่องดื่มที่ติดมากับเซตออกแล้ว)
const SET_EXPANSIONS: Record<number, number[]> = {
  85: [66, 67], // ข้าวไก่ทอด + ข้าวยำไก่แซ่บ
  84: [61, 65], // ทงคัตสึ ข้าวคลุกกะเพรากรอบ + ข้าวหมูทอด ทงคัตสึ
  81: [66],     // ข้าวไก่ทอด ไข่ดาวเป็ดลาวา + โค้ก
  82: [64],     // ข้าวคลุกกะเพรา อกไก่ ไข่เป็ดลาวา + โค้ก
  80: [62],     // ข้าวผัดคลาสสิก อเมริกัน ไข่ดาว + โค้ก
  79: [67],     // ข้าวยำไก่แซ่บ ไข่ดาวเป็ดลาวา + โค้ก
  77: [65],     // ข้าวหมูทอด ทงคัตสึ + โค้ก
  76: [61],     // ทงคัตสึ ข้าวคลุกกะเพรากรอบ + โค้ก
  78: [59],     // สปาเก็ตตี้ คั่วพริกแห้ง + โค้ก
};

type MenuRow = {
  id: number;
  name: string;
  category: string | null;
  delivery_name: string | null;
  available: boolean;
};

type OrderRow = {
  id: number;
  created_at: string;
};

type OrderItemRow = {
  item_name: string;
  quantity: number;
  order_id: number;
};

type TopItem = [string, number];

function getBangkokYMD(utcMs: number) {
  const bkk = new Date(utcMs + BANGKOK_OFFSET_MS);
  return { y: bkk.getUTCFullYear(), m: bkk.getUTCMonth(), d: bkk.getUTCDate() };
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

function formatYM(y: number, m: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

async function fetchAcceptedOrders(
  admin: SupabaseClient,
  startIso?: string,
  endIso?: string
): Promise<{ orders: OrderRow[]; error: string | null }> {
  const orders: OrderRow[] = [];
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    let q = admin
      .from("orders")
      .select("id, created_at")
      .eq("status", "accepted")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (startIso) q = q.gte("created_at", startIso);
    if (endIso) q = q.lt("created_at", endIso);

    const { data, error } = await q;
    if (error) return { orders: [], error: error.message };
    const batch = (data ?? []) as OrderRow[];
    orders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return { orders, error: null };
}

async function fetchOrderItems(
  admin: SupabaseClient,
  orderIds: number[]
): Promise<{ items: OrderItemRow[]; error: string | null }> {
  const items: OrderItemRow[] = [];
  // ดึงทีละ 50 ออเดอร์ เพื่อไม่ให้ติดขีดจำกัดความยาว URL หรือ 1,000 แถวของ Supabase
  const CHUNK_SIZE = 50;
  for (let i = 0; i < orderIds.length; i += CHUNK_SIZE) {
    const chunk = orderIds.slice(i, i + CHUNK_SIZE);
    const { data, error } = await admin
      .from("order_items")
      .select("item_name, quantity, order_id")
      .in("order_id", chunk);

    if (error) return { items: [], error: error.message };
    items.push(...((data ?? []) as OrderItemRow[]));
  }
  return { items, error: null };
}

export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );

  const { searchParams } = new URL(req.url);
  const isExport = searchParams.get("export") === "1";
  const monthParam = searchParams.get("month") ?? "all";

  const nowMs = Date.now();
  const today = getBangkokYMD(nowMs);
  const todayStartMs = startOfBangkokDayUtcMs(today.y, today.m, today.d);
  const tomorrowStartMs = todayStartMs + DAY_MS;

  // 1) ดึงรายการเมนูทั้งหมดไว้จับคู่ชื่อออนไลน์/เดลิเวอรี่ และแตกเซต
  const { data: menuData, error: menuError } = await admin
    .from("menu")
    .select("id, name, category, delivery_name, available");
  if (menuError) {
    return NextResponse.json(
      { error: menuError.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  const menuRows = (menuData ?? []) as MenuRow[];

  type MenuAlias = { menuId: number; canonicalName: string; category: string | null };
  const aliasToMenu = new Map<string, MenuAlias>();
  const menuById = new Map<number, MenuRow>();
  for (const row of menuRows) {
    const alias: MenuAlias = { menuId: row.id, canonicalName: row.name, category: row.category };
    aliasToMenu.set(row.name, alias);
    if (row.delivery_name) aliasToMenu.set(row.delivery_name, alias);
    menuById.set(row.id, row);
  }

  const activeNonDrinkMenu = menuRows.filter(
    (r) =>
      r.available &&
      r.category !== DRINKS_CATEGORY &&
      !SET_CATEGORIES.includes(r.category ?? "")
  );

  // =====================================================================
  // โหมดดาวน์โหลดไฟล์ .json ไปคุยกับ AI (?export=1&month=YYYY-MM หรือ all)
  // =====================================================================
  if (isExport) {
    let startIso: string | undefined;
    let endIso: string | undefined;
    let scopeLabel = "ข้อมูลทั้งหมด";

    if (monthParam !== "all") {
      const mMatch = /^(\d{4})-(\d{2})$/.exec(monthParam);
      if (!mMatch) {
        return NextResponse.json(
          { error: "รูปแบบเดือนไม่ถูกต้อง (ต้องเป็น YYYY-MM หรือ all)" },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const year = Number(mMatch[1]);
      const monthIdx = Number(mMatch[2]) - 1;
      if (monthIdx < 0 || monthIdx > 11) {
        return NextResponse.json(
          { error: "เลขเดือนไม่ถูกต้อง" },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const startMs = startOfBangkokDayUtcMs(year, monthIdx, 1);
      const nextMonth = shiftMonth(year, monthIdx, 1);
      const endMs = startOfBangkokDayUtcMs(nextMonth.y, nextMonth.m, 1);
      startIso = new Date(startMs).toISOString();
      endIso = new Date(endMs).toISOString();
      scopeLabel = `${THAI_MONTH_SHORT[monthIdx]} ${year}`;
    }

    const { orders, error: ordersError } = await fetchAcceptedOrders(admin, startIso, endIso);
    if (ordersError) {
      return NextResponse.json(
        { error: ordersError },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const orderMonthById = new Map<number, string>();
    const ordersPerMonth = new Map<string, number>();
    for (const o of orders) {
      const { y, m } = getBangkokYMD(new Date(o.created_at).getTime());
      const ym = formatYM(y, m);
      orderMonthById.set(o.id, ym);
      ordersPerMonth.set(ym, (ordersPerMonth.get(ym) ?? 0) + 1);
    }

    const { items: orderItems, error: itemsError } = await fetchOrderItems(
      admin,
      orders.map((o) => o.id)
    );
    if (itemsError) {
      return NextResponse.json(
        { error: itemsError },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const foodSums = new Map<string, number>();
    const drinkSums = new Map<string, number>();
    const nameForKey = new Map<string, string>();
    const metaForKey = new Map<string, { category: string | null; available: boolean | null }>();
    const monthFoodSums = new Map<string, Map<string, number>>();

    for (const item of orderItems) {
      const ym = orderMonthById.get(item.order_id);
      if (!ym) continue;

      const alias = aliasToMenu.get(item.item_name);
      if (alias?.category === DRINKS_CATEGORY) {
        const dKey = `m:${alias.menuId}`;
        nameForKey.set(dKey, alias.canonicalName);
        drinkSums.set(dKey, (drinkSums.get(dKey) ?? 0) + item.quantity);
        continue;
      }

      const expansionIds = alias ? SET_EXPANSIONS[alias.menuId] : undefined;
      const targets = expansionIds
        ? expansionIds.map((id) => {
            const mRow = menuById.get(id);
            return {
              key: `m:${id}`,
              name: mRow?.name ?? `menu-${id}`,
              category: mRow?.category ?? null,
              available: mRow ? mRow.available : null,
            };
          })
        : [
            {
              key: alias ? `m:${alias.menuId}` : `c:${item.item_name}`,
              name: alias ? alias.canonicalName : item.item_name,
              category: alias?.category ?? null,
              available: alias ? (menuById.get(alias.menuId)?.available ?? null) : null,
            },
          ];

      for (const t of targets) {
        nameForKey.set(t.key, t.name);
        metaForKey.set(t.key, { category: t.category, available: t.available });
        foodSums.set(t.key, (foodSums.get(t.key) ?? 0) + item.quantity);

        if (monthParam === "all") {
          let mMap = monthFoodSums.get(ym);
          if (!mMap) {
            mMap = new Map<string, number>();
            monthFoodSums.set(ym, mMap);
          }
          mMap.set(t.key, (mMap.get(t.key) ?? 0) + item.quantity);
        }
      }
    }

    // เติมเมนูอาหารที่เปิดขายอยู่แต่ขายได้ 0 ชิ้น เพื่อให้ AI เห็นภาพรวมทั้งหมด
    for (const m of activeNonDrinkMenu) {
      const key = `m:${m.id}`;
      if (!foodSums.has(key)) {
        foodSums.set(key, 0);
        nameForKey.set(key, m.name);
        metaForKey.set(key, { category: m.category, available: m.available });
      }
    }

    const totalFoodQty = [...foodSums.values()].reduce((s, v) => s + v, 0);
    const totalDrinkQty = [...drinkSums.values()].reduce((s, v) => s + v, 0);

    const foodItems = [...foodSums.entries()]
      .map(([key, quantity]) => {
        const meta = metaForKey.get(key);
        return {
          name: nameForKey.get(key) ?? key,
          category: meta?.category ?? "อื่นๆ",
          quantity,
          sharePct: totalFoodQty > 0 ? Number(((quantity / totalFoodQty) * 100).toFixed(1)) : 0,
          available: meta?.available ?? null,
        };
      })
      .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, "th"));

    const drinkItems = [...drinkSums.entries()]
      .map(([key, quantity]) => ({
        name: nameForKey.get(key) ?? key,
        quantity,
        sharePct: totalDrinkQty > 0 ? Number(((quantity / totalDrinkQty) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name, "th"));

    const bottomActiveFood = activeNonDrinkMenu
      .map((m) => ({
        name: m.name,
        category: m.category ?? "อื่นๆ",
        quantity: foodSums.get(`m:${m.id}`) ?? 0,
      }))
      .sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, "th"));

    const zeroSoldActiveMenus = bottomActiveFood.filter((x) => x.quantity === 0).map((x) => x.name);

    const monthlyBreakdown =
      monthParam === "all"
        ? [...ordersPerMonth.keys()]
            .sort((a, b) => b.localeCompare(a))
            .map((ym) => {
              const [yStr, mStr] = ym.split("-");
              const mIdx = Number(mStr) - 1;
              const mMap = monthFoodSums.get(ym) ?? new Map<string, number>();
              const mFoodQty = [...mMap.values()].reduce((s, v) => s + v, 0);
              const top5 = [...mMap.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 5)
                .map(([key, qty]) => ({ name: nameForKey.get(key) ?? key, quantity: qty }));
              return {
                month: ym,
                label: `${THAI_MONTH_SHORT[mIdx] ?? mStr} ${yStr}`,
                orderCount: ordersPerMonth.get(ym) ?? 0,
                totalFoodQty: mFoodQty,
                top5Food: top5,
              };
            })
        : undefined;

    return NextResponse.json(
      {
        generatedAt: new Date().toISOString(),
        scope: monthParam,
        scopeLabel,
        summary: {
          totalOrders: orders.length,
          totalFoodQty,
          totalDrinkQty,
          activeFoodMenusCount: activeNonDrinkMenu.length,
          zeroSoldActiveCount: zeroSoldActiveMenus.length,
        },
        top5Food: foodItems.filter((x) => x.quantity > 0).slice(0, 5),
        bottom5ActiveFood: bottomActiveFood.slice(0, 5),
        zeroSoldActiveMenus,
        foodItems,
        drinkItems,
        ...(monthlyBreakdown ? { monthlyBreakdown } : {}),
        note: "นับเฉพาะออเดอร์ที่รับเงินแล้ว (accepted) เมนูเซตถูกแตกยอดไปนับที่เมนูอาหารหลักแล้ว และแยกหมวดเครื่องดื่มไว้ต่างหาก",
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // =====================================================================
  // โหมดแสดงผลปกติบนหน้าแดชบอร์ด แท็บ "เมนู"
  // =====================================================================
  const weekStartMs = todayStartMs - 6 * DAY_MS; // 7 วันล่าสุดรวมวันนี้
  const monthStartMs = startOfBangkokDayUtcMs(today.y, today.m, 1);
  const fetchStartMs = Math.min(weekStartMs, monthStartMs);

  const { orders, error: ordersError } = await fetchAcceptedOrders(
    admin,
    new Date(fetchStartMs).toISOString(),
    new Date(tomorrowStartMs).toISOString()
  );
  if (ordersError) {
    return NextResponse.json(
      { error: ordersError },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  const orderMetaById = new Map<number, number>();
  for (const o of orders) {
    orderMetaById.set(o.id, new Date(o.created_at).getTime());
  }
  const orderIds = [...orderMetaById.keys()];

  const { items: orderItems, error: itemsError } = await fetchOrderItems(admin, orderIds);
  if (itemsError) {
    return NextResponse.json(
      { error: itemsError },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  const weekSums = new Map<string, number>();
  const monthSums = new Map<string, number>();
  const nameForKey = new Map<string, string>();

  for (const item of orderItems) {
    const createdMs = orderMetaById.get(item.order_id);
    if (createdMs === undefined) continue;

    const alias = aliasToMenu.get(item.item_name);
    if (alias?.category === DRINKS_CATEGORY) continue;

    const expansionIds = alias ? SET_EXPANSIONS[alias.menuId] : undefined;
    const targets = expansionIds
      ? expansionIds.map((id) => ({
          key: `m:${id}`,
          name: menuById.get(id)?.name ?? `menu-${id}`,
        }))
      : [
          {
            key: alias ? `m:${alias.menuId}` : `c:${item.item_name}`,
            name: alias ? alias.canonicalName : item.item_name,
          },
        ];

    for (const t of targets) {
      nameForKey.set(t.key, t.name);
      if (createdMs >= weekStartMs) {
        weekSums.set(t.key, (weekSums.get(t.key) ?? 0) + item.quantity);
      }
      if (createdMs >= monthStartMs) {
        monthSums.set(t.key, (monthSums.get(t.key) ?? 0) + item.quantity);
      }
    }
  }

  function topN(sums: Map<string, number>, n: number): TopItem[] {
    return [...sums.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([key, qty]) => [nameForKey.get(key) ?? key, qty]);
  }

  const topWeekItems = topN(weekSums, 5);
  const topMonthItems = topN(monthSums, 5);
  const totalWeekQty = [...weekSums.values()].reduce((s, v) => s + v, 0);
  const totalMonthQty = [...monthSums.values()].reduce((s, v) => s + v, 0);

  const bottomCandidates = activeNonDrinkMenu.map((m) => {
    const qty = monthSums.get(`m:${m.id}`) ?? 0;
    return { name: m.name, qty };
  });
  bottomCandidates.sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name, "th"));
  const bottomMonthItems: TopItem[] = bottomCandidates.slice(0, 5).map((r) => [r.name, r.qty]);
  const zeroSoldCount = bottomCandidates.filter((r) => r.qty === 0).length;

  // หาเดือนเก่าสุดที่มีออเดอร์ เพื่อสร้างรายการเดือนในตัวเลือกดาวน์โหลด
  const { data: earliestRow } = await admin
    .from("orders")
    .select("created_at")
    .eq("status", "accepted")
    .order("created_at", { ascending: true })
    .limit(1);

  const availableMonths: { value: string; label: string }[] = [];
  const earliest = earliestRow?.[0] as { created_at: string } | undefined;
  const oldestYMD = earliest ? getBangkokYMD(new Date(earliest.created_at).getTime()) : today;
  const totalMonthSpan = Math.min(
    24,
    Math.max(0, (today.y - oldestYMD.y) * 12 + (today.m - oldestYMD.m))
  );
  for (let delta = 0; delta >= -totalMonthSpan; delta--) {
    const { y, m } = shiftMonth(today.y, today.m, delta);
    availableMonths.push({
      value: formatYM(y, m),
      label: `${THAI_MONTH_SHORT[m]} ${y}`,
    });
  }

  return NextResponse.json(
    {
      topWeekItems,
      topMonthItems,
      bottomMonthItems,
      zeroSoldCount,
      monthDayCount: today.d,
      totalWeekQty,
      totalMonthQty,
      availableMonths,
    },
    { headers: NO_CACHE_HEADERS }
  );
}
