import { NextRequest, NextResponse } from "next/server";
import { getValidStaffNameFromCookie, isOwnerStaff } from "./session";

export const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

export type AuthResult =
  | { ok: true; staffName: string }
  | { ok: false; response: NextResponse };

export async function getAuthenticatedStaffName(
  request: NextRequest
): Promise<string | null> {
  const cookie = request.cookies.get("staff_session")?.value;
  const secret = process.env.STAFF_SESSION_SECRET;
  return getValidStaffNameFromCookie(cookie, secret);
}

export async function requireStaff(request: NextRequest): Promise<AuthResult> {
  const staffName = await getAuthenticatedStaffName(request);
  if (!staffName) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "กรุณาเข้าสู่ระบบใหม่" },
        { status: 401, headers: NO_CACHE_HEADERS }
      ),
    };
  }
  return { ok: true, staffName };
}

export async function requireOwner(request: NextRequest): Promise<AuthResult> {
  const auth = await requireStaff(request);
  if (!auth.ok) return auth;
  if (!isOwnerStaff(auth.staffName)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "สิทธิ์นี้สำหรับเจ้าของร้านเท่านั้น" },
        { status: 403, headers: NO_CACHE_HEADERS }
      ),
    };
  }
  return auth;
}
