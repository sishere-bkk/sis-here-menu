import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../lib/auth";
import { extractSlipStoragePath } from "../../../lib/slipPath";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const PAGE_SIZE = 1000;

function getAdmin() {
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

export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const { searchParams } = new URL(req.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");

  // แบ่งหน้าทีละ 1,000 แถว กันข้อมูลถูกตัดหายเมื่อรายการเยอะขึ้น
  const entries: any[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = supabase
      .from("expenses")
      .select("*")
      .order("expense_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (from) query = query.gte("expense_date", from);
    if (to) query = query.lte("expense_date", to);

    const { data, error } = await query;
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const batch = data ?? [];
    entries.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  return NextResponse.json({ entries }, { headers: NO_CACHE_HEADERS });
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const body = await req.json();
  const { expenseDate, amount, category, note, source, slipImageUrl, originalSlipAmount } = body;

  if (!expenseDate || !amount || !category) {
    return NextResponse.json(
      { error: "ข้อมูลไม่ครบ (วันที่/จำนวนเงิน/หมวด)" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const normalizedSlipPath = slipImageUrl
    ? extractSlipStoragePath(slipImageUrl) ?? slipImageUrl
    : null;

  const { data, error } = await supabase
    .from("expenses")
    .insert({
      expense_date: expenseDate,
      amount: Number(amount),
      category,
      note: note || null,
      source: source || "manual",
      slip_image_url: normalizedSlipPath,
      original_slip_amount: originalSlipAmount || null,
    })
    .select()
    .single();

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ entry: data }, { headers: NO_CACHE_HEADERS });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const body = await req.json();
  const { id, expenseDate, amount, category, note } = body;
  if (!id) {
    return NextResponse.json(
      { error: "ไม่มี id" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const { data, error } = await supabase
    .from("expenses")
    .update({
      expense_date: expenseDate,
      amount: Number(amount),
      category,
      note: note || null,
    })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ entry: data }, { headers: NO_CACHE_HEADERS });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const { searchParams } = new URL(req.url);
  const id = searchParams.get("id");
  if (!id) {
    return NextResponse.json(
      { error: "ไม่มี id" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  // เช็กว่ามีรูปสลิปผูกอยู่ไหมก่อนลบรายการ
  const { data: existing } = await supabase
    .from("expenses")
    .select("slip_image_url")
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase.from("expenses").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }

  // ลบรูปสลิปใน Storage แบบ best-effort (เฉพาะกรณีไม่มีรายการอื่นใช้อยู่)
  const storagePath = extractSlipStoragePath(existing?.slip_image_url);
  if (storagePath && existing?.slip_image_url) {
    try {
      const { count } = await supabase
        .from("expenses")
        .select("id", { count: "exact", head: true })
        .eq("slip_image_url", existing.slip_image_url);
      if ((count ?? 0) === 0) {
        await supabase.storage.from("expense-slips").remove([storagePath]);
      }
    } catch {
      // ไม่ทำให้การลบรายการล้มเหลว ถ้าลบไฟล์ใน storage ไม่ได้
    }
  }

  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}
