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

// กันไว้ไม่ให้มีใครส่งชื่อคอลัมน์แปลกๆ มาแล้วเขียนทับฟิลด์อื่นในตาราง menu โดยไม่ตั้งใจ
const ALLOWED_IMAGE_FIELDS = ["image_url", "delivery_image_url"] as const;
type ImageField = (typeof ALLOWED_IMAGE_FIELDS)[number];

function resolveImageField(raw: string | null): ImageField {
  return ALLOWED_IMAGE_FIELDS.includes(raw as ImageField) ? (raw as ImageField) : "image_url";
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = getAdmin();
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const menuId = formData.get("menuId") as string;
    const imageField = resolveImageField(formData.get("imageField") as string | null);

    if (!file || !menuId) {
      return NextResponse.json(
        { error: "missing file or menuId" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const fileName = `${menuId}-${imageField}-${Date.now()}.jpg`;
    const arrayBuffer = await file.arrayBuffer();

    const { error: uploadError } = await supabaseAdmin.storage
      .from("menu-images")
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
      .from("menu-images")
      .getPublicUrl(fileName);

    const { error: updateError } = await supabaseAdmin
      .from("menu")
      .update({ [imageField]: urlData.publicUrl })
      .eq("id", menuId);

    if (updateError) {
      return NextResponse.json(
        { error: updateError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: true, url: urlData.publicUrl, imageField },
      { headers: NO_CACHE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "server error" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabaseAdmin = getAdmin();
  const menuId = req.nextUrl.searchParams.get("id");
  const imageField = resolveImageField(req.nextUrl.searchParams.get("imageField"));
  if (!menuId) {
    return NextResponse.json(
      { error: "missing id" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const { error } = await supabaseAdmin
    .from("menu")
    .update({ [imageField]: null })
    .eq("id", menuId);

  if (error) {
    return NextResponse.json(
      { error: error.message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
  return NextResponse.json({ success: true }, { headers: NO_CACHE_HEADERS });
}
