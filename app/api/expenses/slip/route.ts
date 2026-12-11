import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../../lib/auth";
import {
  extractSlipStoragePath,
  getSlipMimeTypeFromPath,
} from "../../../../lib/slipPath";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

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

/**
 * ส่งรูปสลิปจาก private bucket `expense-slips` ให้เฉพาะเจ้าของร้านที่ล็อกอินแล้วเท่านั้น
 * รองรับทั้ง:
 * - ?id=<expenseId> สำหรับดูรูปของรายจ่ายที่บันทึกไว้แล้ว (รองรับทั้งข้อมูลเก่าที่เป็น URL และแบบใหม่ที่เป็นชื่อไฟล์)
 * - ?path=<fileName> สำหรับดูรูปสลิปที่เพิ่งอัปโหลดในหน้าจอยืนยัน (ก่อนกดบันทึกลงตาราง expenses)
 */
export async function GET(request: NextRequest) {
  const auth = await requireOwner(request);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const idParam = searchParams.get("id");
  const pathParam = searchParams.get("path");

  const supabase = getAdmin();
  let storagePath: string | null = null;

  if (idParam) {
    const idNum = Number(idParam);
    if (!Number.isInteger(idNum) || idNum <= 0) {
      return NextResponse.json(
        { error: "รหัสรายการไม่ถูกต้อง" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const { data, error } = await supabase
      .from("expenses")
      .select("slip_image_url")
      .eq("id", idNum)
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { error: error.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }
    if (!data?.slip_image_url) {
      return NextResponse.json(
        { error: "ไม่พบรูปสลิปของรายการนี้" },
        { status: 404, headers: NO_CACHE_HEADERS }
      );
    }

    storagePath = extractSlipStoragePath(data.slip_image_url);
  } else if (pathParam) {
    storagePath = extractSlipStoragePath(pathParam);
  } else {
    return NextResponse.json(
      { error: "ต้องระบุ id หรือ path ของสลิป" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  if (!storagePath) {
    return NextResponse.json(
      { error: "ชื่อไฟล์สลิปไม่ถูกต้อง" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const { data: blob, error: downloadError } = await supabase.storage
    .from("expense-slips")
    .download(storagePath);

  if (downloadError || !blob) {
    return NextResponse.json(
      { error: "เปิดรูปสลิปไม่สำเร็จ" },
      { status: 404, headers: NO_CACHE_HEADERS }
    );
  }

  const arrayBuffer = await blob.arrayBuffer();
  const contentType = blob.type || getSlipMimeTypeFromPath(storagePath);

  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
    },
  });
}
