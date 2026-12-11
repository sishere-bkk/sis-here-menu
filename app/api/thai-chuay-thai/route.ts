import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireOwner } from "../../../lib/auth";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

const PAGE_SIZE = 1000;

type ThaiChuayThaiRow = {
  id: string;
  entry_date: string;
  amount: number | null;
  note: string | null;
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

// GET: คืนบันทึกทั้งหมด (ใหม่ไปเก่า) พร้อมยอดรวมสะสม
export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const admin = getAdmin();
  const entries: ThaiChuayThaiRow[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await admin
      .from("thai_chuay_thai_log")
      .select("*")
      .order("entry_date", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = (data ?? []) as ThaiChuayThaiRow[];
    entries.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const total = entries.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
  return NextResponse.json({ entries, total }, { headers: NO_CACHE_HEADERS });
}

// POST: เพิ่มบันทึก 1 รายการ
export async function POST(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { entryDate, amount, note } = body as {
    entryDate: string;
    amount: number;
    note?: string;
  };

  if (!entryDate || amount === undefined) {
    return NextResponse.json(
      { error: "missing entryDate/amount" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const admin = getAdmin();
  const { error } = await admin
    .from("thai_chuay_thai_log")
    .insert({ entry_date: entryDate, amount, note: note || null });

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}

// PATCH: แก้ไขบันทึกที่มีอยู่แล้ว 1 รายการ (ใช้ตอนคีย์วันที่/ยอด/โน้ตผิด)
export async function PATCH(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { id, entryDate, amount, note } = body as {
    id: string;
    entryDate: string;
    amount: number;
    note?: string;
  };

  if (!id || !entryDate || amount === undefined) {
    return NextResponse.json(
      { error: "missing id/entryDate/amount" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const admin = getAdmin();
  const { error } = await admin
    .from("thai_chuay_thai_log")
    .update({ entry_date: entryDate, amount, note: note || null })
    .eq("id", id);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}

// DELETE: ลบบันทึก 1 รายการทิ้งเลย (เผื่อคีย์ซ้ำ/ผิดจนต้องลบ ไม่ใช่แค่แก้)
export async function DELETE(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const id = request.nextUrl.searchParams.get("id");

  if (!id) {
    return NextResponse.json(
      { error: "missing id" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const admin = getAdmin();
  const { error } = await admin
    .from("thai_chuay_thai_log")
    .delete()
    .eq("id", id);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}
