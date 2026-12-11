import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../../lib/auth";
import {
  deleteRecipientOnServer,
  loadRecipientsFromServer,
  upsertRecipientOnServer,
} from "../../../../lib/recipientMemory";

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

export async function GET(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const { recipients, storage } = await loadRecipientsFromServer(supabase);
  return NextResponse.json(
    { recipients, storage },
    { headers: NO_CACHE_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  try {
    const body = await req.json();
    const displayName = typeof body?.displayName === "string" ? body.displayName : "";
    const category = typeof body?.category === "string" ? body.category : "";
    const note = typeof body?.note === "string" ? body.note : null;

    if (!displayName.trim() || !category.trim()) {
      return NextResponse.json(
        { error: "ข้อมูลเจ้าประจำไม่ครบ (ชื่อผู้รับโอน / หมวด)" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const result = await upsertRecipientOnServer(supabase, {
      displayName,
      category,
      note,
    });

    if (!result.recipient) {
      return NextResponse.json(
        { error: "ไม่สามารถบันทึกชื่อผู้รับโอนนี้ได้" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(
      { recipient: result.recipient, storage: result.storage },
      { headers: NO_CACHE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "บันทึกข้อมูลเจ้าประจำไม่สำเร็จ" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();
  const { searchParams } = new URL(req.url);
  const key = searchParams.get("key") ?? "";
  if (!key.trim()) {
    return NextResponse.json(
      { error: "ไม่พบคีย์เจ้าประจำที่ต้องการลบ" },
      { status: 400, headers: NO_CACHE_HEADERS }
    );
  }

  const result = await deleteRecipientOnServer(supabase, key);
  return NextResponse.json(
    { success: result.deleted, storage: result.storage },
    { headers: NO_CACHE_HEADERS }
  );
}
