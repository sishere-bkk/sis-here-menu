import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../lib/auth";
import { distributeFees } from "../../../lib/reconcileMath";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const PAGE_SIZE = 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const ALLOWED_DELIVERY_CHANNELS = new Set(["grab", "lineman"]);
const ALLOWED_TARGET_CHANNELS = new Set(["grab", "lineman", "store"]);

type ReconcileOrderRow = {
  id: number;
  created_at: string;
  total_amount: number | null;
  platform_order_no: string | null;
  status: string;
  fee: number | null;
  reconciled?: boolean | null;
};

type OrderIdRow = {
  id: number;
};

function getAdmin() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );
}

// แปลงวันที่ปฏิทินแบบไทย (YYYY-MM-DD, รวมทั้ง from และ to) ให้เป็นช่วงเวลา UTC ที่ถูกต้อง
function bangkokRangeToUtc(fromDateStr: string, toDateStr: string) {
  const startUtcMs = Date.parse(fromDateStr + "T00:00:00Z") - BANGKOK_OFFSET_MS;
  const endUtcMs =
    Date.parse(toDateStr + "T00:00:00Z") - BANGKOK_OFFSET_MS + 24 * 60 * 60 * 1000;
  if (Number.isNaN(startUtcMs) || Number.isNaN(endUtcMs)) {
    return null;
  }
  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(endUtcMs).toISOString(),
  };
}

async function fetchAcceptedOrdersByReconciled(
  admin: SupabaseClient,
  channel: string,
  startIso: string,
  endIso: string,
  reconciled: boolean | "all"
): Promise<{ orders: ReconcileOrderRow[]; error: string | null }> {
  const allOrders: ReconcileOrderRow[] = [];
  let offset = 0;

  while (true) {
    let query = admin
      .from("orders")
      .select("id, created_at, total_amount, platform_order_no, status, fee, reconciled")
      .eq("channel", channel)
      .eq("status", "accepted")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (reconciled !== "all") {
      query = query.eq("reconciled", reconciled);
    }

    const { data, error } = await query;
    if (error) {
      return { orders: [], error: error.message };
    }

    const batch = (data ?? []) as ReconcileOrderRow[];
    allOrders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return { orders: allOrders, error: null };
}

// GET: คืนออเดอร์ที่ "รับเงินแล้ว" ของช่องทาง+ช่วงวันที่ (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// mode=unreconciled (ค่าเริ่มต้น) = ยังไม่กระทบยอด, mode=reconciled = ดูของที่กระทบยอดไปแล้ว
export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const channel = searchParams.get("channel"); // "grab" | "lineman"
  const from = searchParams.get("from"); // YYYY-MM-DD (รวมวันนี้)
  const to = searchParams.get("to"); // YYYY-MM-DD (รวมวันนี้)
  const mode = searchParams.get("mode") === "reconciled" ? "reconciled" : "unreconciled";

  if (!channel || !from || !to) {
    return NextResponse.json(
      { error: "missing channel/from/to" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const range = bangkokRangeToUtc(from, to);
  if (!range) {
    return NextResponse.json(
      { error: "รูปแบบวันที่ไม่ถูกต้อง" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }
  const { startIso, endIso } = range;

  const admin = getAdmin();
  const { orders: allOrders, error } = await fetchAcceptedOrdersByReconciled(
    admin,
    channel,
    startIso,
    endIso,
    mode === "reconciled"
  );

  if (error) {
    return NextResponse.json(
      { error },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  const keyedTotal = allOrders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
  const feeTotal = allOrders.reduce((sum, o) => sum + Number(o.fee ?? 0), 0);

  // ถ้าดูโหมด "ยังไม่กระทบยอด" ให้เช็กด้วยว่าช่วงวันที่เดียวกันนี้เคยกระทบยอดไว้แล้วกี่บิล
  // เพื่อช่วยให้รวมบิลค้าง (เช่น บิลที่เพิ่งย้ายช่องทางมา) เข้าชุดเดิมได้ใน 1 คลิก
  let reconciledInRange: {
    count: number;
    keyedTotal: number;
    feeTotal: number;
    impliedActualReceived: number;
  } | null = null;

  if (mode === "unreconciled") {
    const { orders: recOrders, error: recError } = await fetchAcceptedOrdersByReconciled(
      admin,
      channel,
      startIso,
      endIso,
      true
    );
    if (!recError && recOrders.length > 0) {
      const recKeyed = recOrders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
      const recFee = recOrders.reduce((sum, o) => sum + Number(o.fee ?? 0), 0);
      reconciledInRange = {
        count: recOrders.length,
        keyedTotal: recKeyed,
        feeTotal: recFee,
        impliedActualReceived: Math.max(0, recKeyed - recFee),
      };
    }
  }

  return NextResponse.json(
    { orders: allOrders, keyedTotal, feeTotal, reconciledInRange },
    { headers: NO_CACHE_HEADERS }
  );
}

// POST: กรอกยอดรวมที่ได้รับจริงของช่วงที่เลือก (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// -> เฉลี่ย fee ลงแต่ละออเดอร์ที่ "รับเงินแล้ว" ตามสัดส่วนยอดที่คีย์ไว้ แล้ว mark reconciled = true ทั้งหมด
export async function POST(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { channel, from, to, actualReceived } = body as {
    channel: string;
    from: string;
    to: string;
    actualReceived: number;
  };

  if (!channel || !from || !to || actualReceived === undefined) {
    return NextResponse.json(
      { error: "missing fields" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const range = bangkokRangeToUtc(from, to);
  if (!range) {
    return NextResponse.json(
      { error: "รูปแบบวันที่ไม่ถูกต้อง" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }
  const { startIso, endIso } = range;

  const admin = getAdmin();
  const { orders, error } = await fetchAcceptedOrdersByReconciled(
    admin,
    channel,
    startIso,
    endIso,
    false
  );

  if (error) {
    return NextResponse.json(
      { error },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  if (orders.length === 0) {
    return NextResponse.json(
      { error: "ไม่พบออเดอร์ที่รับเงินแล้วในช่วงที่เลือก" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const { totalFee, updates } = distributeFees(orders, Number(actualReceived));

  for (const u of updates) {
    const { error: updateError } = await admin
      .from("orders")
      .update({ fee: u.fee, reconciled: true })
      .eq("id", u.id);
    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
  }

  return NextResponse.json(
    { success: true, ordersUpdated: updates.length, totalFee },
    { headers: NO_CACHE_HEADERS }
  );
}

// PATCH: จัดการออเดอร์ค้าง/แก้ช่องทาง/รวมยอดเข้าชุดเดิมให้จบในหน้าจอเดียว ไม่ต้องยกเลิกทั้งชุด
export async function PATCH(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { action } = body as {
    action?: "change_channel" | "settle_single" | "merge_into_reconciled" | "update_reconciled_amount";
  };

  const admin = getAdmin();

  // 1) ย้ายช่องทางของออเดอร์ (Grab / LINE MAN / หน้าร้าน)
  if (action === "change_channel") {
    const { orderId, newChannel } = body as { orderId?: number; newChannel?: string };
    if (!orderId || !newChannel || !ALLOWED_TARGET_CHANNELS.has(newChannel)) {
      return NextResponse.json(
        { error: "ข้อมูลไม่ครบ หรือช่องทางปลายทางไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: existing, error: fetchError } = await admin
      .from("orders")
      .select("id, channel, reconciled, fee")
      .eq("id", orderId)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json(
        { error: fetchError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    if (!existing) {
      return NextResponse.json(
        { error: "ไม่พบออเดอร์นี้" },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    const isChanged = existing.channel !== newChannel;
    const updatePayload: Record<string, any> = { channel: newChannel };
    const wasReconciled = existing.reconciled === true && isChanged;
    if (isChanged && (existing.reconciled === true || newChannel === "store")) {
      updatePayload.reconciled = false;
      updatePayload.fee = 0;
    }

    const { error: updateError } = await admin
      .from("orders")
      .update(updatePayload)
      .eq("id", orderId);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        orderId,
        previousChannel: existing.channel,
        newChannel,
        wasReconciled,
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // 2) ปิดยอดเฉพาะบิลค้าง 1 บิล (ปิดค้างค่าคอม 0 บาท หรือระบุยอดรับจริงเฉพาะบิลนี้)
  if (action === "settle_single") {
    const { orderId, mode, actualReceived } = body as {
      orderId?: number;
      mode?: "zero_fee" | "actual_received";
      actualReceived?: number;
    };

    if (!orderId || (mode !== "zero_fee" && mode !== "actual_received")) {
      return NextResponse.json(
        { error: "ข้อมูลไม่ครบสำหรับการปิดยอดรายบิล" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: order, error: fetchError } = await admin
      .from("orders")
      .select("id, total_amount, status, reconciled")
      .eq("id", orderId)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json(
        { error: fetchError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    if (!order) {
      return NextResponse.json(
        { error: "ไม่พบออเดอร์นี้" },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }
    if (order.status !== "accepted") {
      return NextResponse.json(
        { error: "ออเดอร์นี้ยังไม่ได้รับเงิน ไม่สามารถปิดยอดได้" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    let fee = 0;
    if (mode === "actual_received") {
      const receivedNum = Number(actualReceived);
      if (!Number.isFinite(receivedNum) || receivedNum < 0) {
        return NextResponse.json(
          { error: "กรุณากรอกยอดที่ได้รับจริงเป็นตัวเลขที่ไม่ติดลบ" },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      fee = Math.max(0, Number(order.total_amount ?? 0) - receivedNum);
    }

    const { error: updateError } = await admin
      .from("orders")
      .update({ fee, reconciled: true })
      .eq("id", orderId);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, orderId, fee },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // 3) รวมบิลค้างเข้ากับชุดที่เคยกระทบยอดแล้วในช่วงเดียวกัน และกระจายค่าคอมใหม่ให้ครบทุกบิล
  if (action === "merge_into_reconciled") {
    const { channel, from, to, actualReceived } = body as {
      channel?: string;
      from?: string;
      to?: string;
      actualReceived?: number;
    };

    if (!channel || !ALLOWED_DELIVERY_CHANNELS.has(channel) || !from || !to) {
      return NextResponse.json(
        { error: "ข้อมูลไม่ครบ (channel/from/to)" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const range = bangkokRangeToUtc(from, to);
    if (!range) {
      return NextResponse.json(
        { error: "รูปแบบวันที่ไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { orders: allOrders, error } = await fetchAcceptedOrdersByReconciled(
      admin,
      channel,
      range.startIso,
      range.endIso,
      "all"
    );

    if (error) {
      return NextResponse.json(
        { error },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const reconciledOrders = allOrders.filter((o) => o.reconciled === true);
    const unreconciledOrders = allOrders.filter((o) => o.reconciled !== true);

    if (unreconciledOrders.length === 0) {
      return NextResponse.json(
        { error: "ไม่มีออเดอร์ค้างในช่วงวันที่ที่เลือก" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const existingKeyed = reconciledOrders.reduce(
      (sum, o) => sum + Number(o.total_amount ?? 0),
      0
    );
    const existingFee = reconciledOrders.reduce(
      (sum, o) => sum + Number(o.fee ?? 0),
      0
    );
    const impliedActual = Math.max(0, existingKeyed - existingFee);

    const hasExplicitActual =
      actualReceived !== undefined &&
      actualReceived !== null &&
      Number.isFinite(Number(actualReceived)) &&
      Number(actualReceived) >= 0;
    const effectiveActual = hasExplicitActual ? Number(actualReceived) : impliedActual;

    const { totalFee, updates } = distributeFees(allOrders, effectiveActual);

    for (const u of updates) {
      const { error: updateError } = await admin
        .from("orders")
        .update({ fee: u.fee, reconciled: true })
        .eq("id", u.id);
      if (updateError) {
        return NextResponse.json(
          { error: updateError.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
    }

    return NextResponse.json(
      {
        success: true,
        ordersUpdated: updates.length,
        newlySettled: unreconciledOrders.length,
        totalFee,
        actualReceived: effectiveActual,
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  // 4) ปรับยอดรับจริงของชุดที่กระทบยอดแล้วใหม่ทันที (ไม่ต้องกดยกเลิกแล้วทำใหม่)
  if (action === "update_reconciled_amount") {
    const { channel, from, to, actualReceived } = body as {
      channel?: string;
      from?: string;
      to?: string;
      actualReceived?: number;
    };

    const receivedNum = Number(actualReceived);
    if (
      !channel ||
      !ALLOWED_DELIVERY_CHANNELS.has(channel) ||
      !from ||
      !to ||
      !Number.isFinite(receivedNum) ||
      receivedNum < 0
    ) {
      return NextResponse.json(
        { error: "ข้อมูลไม่ครบ หรือยอดรับจริงไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const range = bangkokRangeToUtc(from, to);
    if (!range) {
      return NextResponse.json(
        { error: "รูปแบบวันที่ไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { orders, error } = await fetchAcceptedOrdersByReconciled(
      admin,
      channel,
      range.startIso,
      range.endIso,
      true
    );

    if (error) {
      return NextResponse.json(
        { error },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    if (orders.length === 0) {
      return NextResponse.json(
        { error: "ไม่พบออเดอร์ที่กระทบยอดไว้ในช่วงที่เลือก" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { totalFee, updates } = distributeFees(orders, receivedNum);
    for (const u of updates) {
      const { error: updateError } = await admin
        .from("orders")
        .update({ fee: u.fee, reconciled: true })
        .eq("id", u.id);
      if (updateError) {
        return NextResponse.json(
          { error: updateError.message },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }
    }

    return NextResponse.json(
      { success: true, ordersUpdated: updates.length, totalFee },
      { headers: NO_CACHE_HEADERS }
    );
  }

  return NextResponse.json(
    { error: "unknown action" },
    { status: 400, headers: NO_CACHE_HEADERS }
  );
}

// DELETE: ยกเลิกกระทบยอดของช่องทาง+ช่วงวันที่ที่เลือก (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// -> รีเซ็ตเฉพาะออเดอร์ในช่วงนั้นกลับเป็น reconciled = false, fee = 0
// ไม่แตะ total_amount หรือออเดอร์ช่วงวันอื่นเลย
export async function DELETE(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const channel = searchParams.get("channel");
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  if (!channel || !from || !to) {
    return NextResponse.json(
      { error: "missing channel/from/to" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const range = bangkokRangeToUtc(from, to);
  if (!range) {
    return NextResponse.json(
      { error: "รูปแบบวันที่ไม่ถูกต้อง" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }
  const { startIso, endIso } = range;

  const admin = getAdmin();
  const orders: OrderIdRow[] = [];
  let offset = 0;

  while (true) {
    const { data, error: findError } = await admin
      .from("orders")
      .select("id")
      .eq("channel", channel)
      .eq("reconciled", true)
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (findError) {
      return NextResponse.json(
        { error: findError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (data ?? []) as OrderIdRow[];
    orders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  if (orders.length === 0) {
    return NextResponse.json(
      { error: "ไม่พบออเดอร์ที่กระทบยอดไว้ในช่วงที่เลือก" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const ids = orders.map((o) => o.id);
  const CHUNK_SIZE = 500;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const { error: updateError } = await admin
      .from("orders")
      .update({ reconciled: false, fee: 0 })
      .in("id", chunk);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
  }

  return NextResponse.json(
    { success: true, ordersReset: orders.length },
    { headers: NO_CACHE_HEADERS }
  );
}
