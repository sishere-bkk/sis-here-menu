import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireStaff } from "../../../lib/auth";
import { isOwnerStaff } from "../../../lib/session";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const ALLOWED_MANUAL_CHANNELS = new Set(["grab", "lineman", "store"]);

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

function getTodayRangeBangkok() {
  const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
  const nowUtcMs = Date.now();
  const bangkokNowMs = nowUtcMs + BANGKOK_OFFSET_MS;
  const bangkokNow = new Date(bangkokNowMs);
  const startOfDayBangkokMs =
    Date.UTC(
      bangkokNow.getUTCFullYear(),
      bangkokNow.getUTCMonth(),
      bangkokNow.getUTCDate()
    ) - BANGKOK_OFFSET_MS;
  const endOfDayBangkokMs = startOfDayBangkokMs + 24 * 60 * 60 * 1000;
  return {
    startOfDay: new Date(startOfDayBangkokMs),
    endOfDay: new Date(endOfDayBangkokMs),
  };
}

export async function GET(request: NextRequest) {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth.response;

  const admin = getAdmin();
  const { startOfDay, endOfDay } = getTodayRangeBangkok();
  const { searchParams } = new URL(request.url);
  // status: "new" (ค่าเริ่มต้น, ยังไม่รับ) หรือ "accepted" (รับเงินแล้ว ไว้ดูย้อนหลัง/void คืนได้)
  const status = searchParams.get("status") ?? "new";

  const { data, error } = await admin
    .from("orders")
    .select("*")
    .eq("status", status)
    .gte("created_at", startOfDay.toISOString())
    .lt("created_at", endOfDay.toISOString())
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ orders: data ?? [] }, { headers: NO_CACHE_HEADERS });
}

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth.response;

  const body = await request.json();
  const { id, action, newChannel, platformOrderNo } = body as {
    id: number;
    action?: "print" | "accept" | "cancel" | "unaccept" | "change_channel";
    newChannel?: string;
    platformOrderNo?: string | null;
  };

  if (!id) {
    return NextResponse.json(
      { error: "ไม่พบรหัสออเดอร์" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const staffName = auth.staffName;
  const admin = getAdmin();
  // ไม่ส่ง action มา = ของเดิม (เผื่อโค้ดฝั่งอื่นยังเรียกแบบเก่าอยู่) ถือเป็น "print"
  const effectiveAction = action ?? "print";

  if (effectiveAction === "print") {
    // แค่บันทึกว่าพิมพ์แล้ว ไม่เปลี่ยนสถานะ ไม่เอาออกจากคิว
    const { error } = await admin
      .from("orders")
      .update({ printed_by: staffName, printed_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  }

  if (effectiveAction === "accept") {
    const { error } = await admin
      .from("orders")
      .update({ status: "accepted", accepted_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  }

  if (effectiveAction === "unaccept") {
    // ยกเลิกการรับเงิน คืนกลับไปเป็นออเดอร์ใหม่เหมือนเดิม (เผื่อรับผิด/กดพลาด)
    const { error } = await admin
      .from("orders")
      .update({ status: "new", accepted_at: null })
      .eq("id", id);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  }

  if (effectiveAction === "cancel") {
    const { error } = await admin
      .from("orders")
      .update({ status: "cancelled", cancelled_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
  }

  if (effectiveAction === "change_channel") {
    if (!newChannel || !ALLOWED_MANUAL_CHANNELS.has(newChannel)) {
      return NextResponse.json(
        { error: "ช่องทางใหม่ไม่ถูกต้อง (ต้องเป็น Grab, LINE MAN หรือ หน้าร้าน)" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: existing, error: fetchError } = await admin
      .from("orders")
      .select("id, channel, reconciled, fee, status, platform_order_no")
      .eq("id", id)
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

    const isChannelChanged = existing.channel !== newChannel;
    if (existing.reconciled === true && isChannelChanged && !isOwnerStaff(staffName)) {
      return NextResponse.json(
        { error: "ออเดอร์นี้กระทบยอดแล้ว กรุณาให้เจ้าของร้านแก้ไขครับ" },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const updatePayload: Record<string, any> = {
      channel: newChannel,
    };

    if (platformOrderNo !== undefined) {
      const cleaned = typeof platformOrderNo === "string" ? platformOrderNo.trim() : "";
      updatePayload.platform_order_no = cleaned || null;
    }

    // ถ้าเปลี่ยนช่องทางของบิลที่เคยกระทบยอดไว้ หรือย้ายไปหน้าร้าน → รีเซ็ตค่าคอมและสถานะกระทบยอด
    // เพื่อไม่ให้ค่าคอมของอีกแพลตฟอร์มติดข้ามมาด้วย
    const wasReconciled = existing.reconciled === true && isChannelChanged;
    if (isChannelChanged && (existing.reconciled === true || newChannel === "store")) {
      updatePayload.reconciled = false;
      updatePayload.fee = 0;
    }

    const { error: updateError } = await admin
      .from("orders")
      .update(updatePayload)
      .eq("id", id);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        previousChannel: existing.channel,
        newChannel,
        wasReconciled,
      },
      { headers: NO_CACHE_HEADERS }
    );
  }

  return NextResponse.json(
    { error: "unknown action" },
    { status: 400, headers: NO_CACHE_HEADERS }
  );
}
