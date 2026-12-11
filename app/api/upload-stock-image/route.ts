import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../lib/auth";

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

// ดึงรายการสต๊อกทั้งหมด (ต้องใช้ service role เพราะตารางนี้เปิด RLS ไว้)
export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = getAdmin();
  const { data, error } = await supabaseAdmin
    .from("stock_items")
    .select("id,name,category,photo_url")
    .order("category");

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ items: data }, { headers: NO_CACHE_HEADERS });
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = getAdmin();
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const stockId = formData.get("stockId") as string;

    if (!file || !stockId) {
      return NextResponse.json(
        { error: "missing file or stockId" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const fileName = `${stockId}-${Date.now()}.jpg`;
    const arrayBuffer = await file.arrayBuffer();

    const { error: uploadError } = await supabaseAdmin.storage
      .from("stock-images")
      .upload(fileName, arrayBuffer, {
        contentType: "image/jpeg",
        upsert: true,
      });

    if (uploadError) {
      return NextResponse.json(
        { error: uploadError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const { data: urlData } = supabaseAdmin.storage
      .from("stock-images")
      .getPublicUrl(fileName);

    const { error: updateError } = await supabaseAdmin
      .from("stock_items")
      .update({ photo_url: urlData.publicUrl })
      .eq("id", stockId);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, url: urlData.publicUrl },
      { headers: NO_CACHE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "server error" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

// ลบรูป: เอาลิงก์รูปออกจากตาราง (ไฟล์จริงใน storage จะค้างไว้เฉยๆ ไม่กระทบอะไร)
export async function DELETE(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = getAdmin();
  const stockId = req.nextUrl.searchParams.get("id");
  if (!stockId) {
    return NextResponse.json(
      { error: "missing id" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const { error } = await supabaseAdmin
    .from("stock_items")
    .update({ photo_url: null })
    .eq("id", stockId);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}
