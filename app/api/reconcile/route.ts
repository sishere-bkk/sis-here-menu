import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

const PAGE_SIZE = 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

type ReconcileOrderRow = {
  id: number;
  created_at: string;
  total_amount: number | null;
  platform_order_no: string | null;
  status: string;
  fee: number | null;
};

type OrderAmountRow = {
  id: number;
  total_amount: number | null;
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

// GET: คืนออเดอร์ที่ "รับเงินแล้ว" ของช่องทาง+ช่วงวันที่ (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// mode=unreconciled (ค่าเริ่มต้น) = ยังไม่กระทบยอด, mode=reconciled = ดูของที่กระทบยอดไปแล้ว (ไว้เช็คก่อนยกเลิก)
export async function GET(request: NextRequest) {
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
  const allOrders: ReconcileOrderRow[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await admin
      .from("orders")
      .select("id, created_at, total_amount, platform_order_no, status, fee")
      .eq("channel", channel)
      .eq("reconciled", mode === "reconciled")
      .eq("status", "accepted")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (data ?? []) as ReconcileOrderRow[];
    allOrders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const keyedTotal = allOrders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
  const feeTotal = allOrders.reduce((sum, o) => sum + Number(o.fee ?? 0), 0);

  return NextResponse.json(
    { orders: allOrders, keyedTotal, feeTotal },
    { headers: NO_CACHE_HEADERS }
  );
}

// POST: กรอกยอดรวมที่ได้รับจริงของช่วงที่เลือก (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// -> เฉลี่ย fee ลงแต่ละออเดอร์ที่ "รับเงินแล้ว" ตามสัดส่วนยอดที่คีย์ไว้ แล้ว mark reconciled = true ทั้งหมด
export async function POST(request: NextRequest) {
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
  const orders: OrderAmountRow[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await admin
      .from("orders")
      .select("id, total_amount")
      .eq("channel", channel)
      .eq("reconciled", false)
      .eq("status", "accepted")
      .gte("created_at", startIso)
      .lt("created_at", endIso)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (data ?? []) as OrderAmountRow[];
    orders.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  if (orders.length === 0) {
    return NextResponse.json(
      { error: "ไม่พบออเดอร์ที่รับเงินแล้วในช่วงที่เลือก" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const keyedTotal = orders.reduce((sum, o) => sum + Number(o.total_amount ?? 0), 0);
  const totalFee = Math.max(0, keyedTotal - Number(actualReceived));

  let assignedSoFar = 0;
  const updates = orders.map((o, idx) => {
    const isLast = idx === orders.length - 1;
    const share = keyedTotal > 0 ? Number(o.total_amount ?? 0) / keyedTotal : 0;
    const fee = isLast ? totalFee - assignedSoFar : Math.round(totalFee * share);
    assignedSoFar += fee;
    return { id: o.id, fee };
  });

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

// DELETE: ยกเลิกกระทบยอดของช่องทาง+ช่วงวันที่ที่เลือก (ปฏิทินกรุงเทพ, รวมทั้ง from และ to)
// -> รีเซ็ตเฉพาะออเดอร์ในช่วงนั้นกลับเป็น reconciled = false, fee = 0
// ไม่แตะ total_amount หรือออเดอร์ช่วงวันอื่นเลย
export async function DELETE(request: NextRequest) {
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
