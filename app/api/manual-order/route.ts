import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireStaff } from "../../../lib/auth";
import { todayBangkok } from "../../../lib/slipParser";
import {
  buildDuplicateOrderCandidates,
  filterMatchingDuplicateOrders,
  type DeliveryChannel,
  type DuplicateOrderMatch,
} from "../../../lib/deliveryOrderParser";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const ALLOWED_CHANNELS = new Set(["grab", "lineman", "store"]);

function parseOptionalCreatedAt(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw.trim());
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export async function POST(request: NextRequest) {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth.response;

  try {
    const body = await request.json();
    const {
      channel,
      platformOrderNo,
      bookingId,
      keyedBy,
      needsUtensils,
      discount,
      items,
      total,
      createdAt,
      autoAccept,
      allowDuplicate,
    } = body;

    if (!ALLOWED_CHANNELS.has(channel)) {
      return NextResponse.json(
        { error: "ช่องทางไม่ถูกต้อง (ต้องเป็น Grab, LINE MAN หรือ หน้าร้าน)" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: "ยังไม่มีรายการอาหารในออเดอร์" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const discountAmount = Number(discount) || 0;
    const totalAmount = Math.max(0, Number(total) - discountAmount);
    const cleanedOrderNo =
      typeof platformOrderNo === "string" && platformOrderNo.trim()
        ? platformOrderNo.trim()
        : null;
    const cleanedBookingId =
      typeof bookingId === "string" && bookingId.trim()
        ? bookingId.trim()
        : null;
    const resolvedCreatedAt = parseOptionalCreatedAt(createdAt);

    const supabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL as string,
      process.env.SUPABASE_SERVICE_ROLE_KEY as string,
      {
        global: {
          fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
        },
      }
    );

    // กันออเดอร์เดลิเวอรี่ซ้ำ (ถ้ายังไม่ได้กดยืนยันบันทึกซ้ำจากหน้าจอ)
    if (
      (channel === "grab" || channel === "lineman") &&
      (cleanedOrderNo || cleanedBookingId) &&
      allowDuplicate !== true
    ) {
      const { exactCandidates } = buildDuplicateOrderCandidates(
        cleanedOrderNo,
        cleanedBookingId
      );
      if (exactCandidates.length > 0) {
        const { data: existingRows } = await supabaseAdmin
          .from("orders")
          .select("id, channel, platform_order_no, total_amount, status, created_at")
          .neq("status", "cancelled")
          .in("platform_order_no", exactCandidates)
          .order("created_at", { ascending: false })
          .limit(20);

        const orderDateYmd = resolvedCreatedAt
          ? todayBangkok(new Date(resolvedCreatedAt))
          : todayBangkok();
        const matches = filterMatchingDuplicateOrders(
          (existingRows ?? []) as DuplicateOrderMatch[],
          cleanedOrderNo,
          cleanedBookingId,
          channel as DeliveryChannel,
          orderDateYmd
        );

        if (matches.length > 0) {
          return NextResponse.json(
            {
              error: `พบเลขออเดอร์ ${cleanedOrderNo ?? cleanedBookingId} ซ้ำในระบบแล้ว`,
              duplicate: true,
              duplicates: matches,
            },
            { status: 409, headers: NO_CACHE_HEADERS }
          );
        }
      }
    }

    const shouldAutoAccept = autoAccept === true;
    const insertPayload: Record<string, unknown> = {
      order_type: "manual",
      channel,
      platform_order_no: cleanedOrderNo,
      keyed_by: auth.staffName || keyedBy || null,
      needs_utensils: needsUtensils ?? true,
      items,
      subtotal: total,
      discount: discountAmount,
      fee: 0,
      total_amount: totalAmount,
      reconciled: false,
      status: shouldAutoAccept ? "accepted" : "new",
    };

    if (resolvedCreatedAt) {
      insertPayload.created_at = resolvedCreatedAt;
    }
    if (shouldAutoAccept) {
      insertPayload.accepted_at = resolvedCreatedAt ?? new Date().toISOString();
    }

    const { data, error } = await supabaseAdmin
      .from("orders")
      .insert(insertPayload)
      .select()
      .single();

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const orderId = data.id;
    const orderItemsRows = (items as any[]).map((line) => ({
      order_id: orderId,
      item_name: line.name,
      quantity: line.qty,
      unit_price: line.unitPrice,
      modifiers: line.options ? { options: line.options } : null,
      note: line.note ?? null,
      line_total: line.unitPrice * line.qty,
      is_custom: line.isCustom ?? false, // true = รายการด่วน/พิมพ์เอง ไม่ผูกเมนูจริง
    }));

    const { error: itemsError } = await supabaseAdmin
      .from("order_items")
      .insert(orderItemsRows);
    if (itemsError) {
      console.error("order_items insert error:", itemsError.message);
    }

    return NextResponse.json(
      { success: true, orderId },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message ?? "บันทึกไม่สำเร็จ" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
