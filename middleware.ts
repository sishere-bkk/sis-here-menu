import { NextRequest, NextResponse } from "next/server";
import { getValidStaffNameFromCookie, isOwnerStaff } from "./lib/session";

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
};

// เส้นทาง API ที่เปิดให้ลูกค้า/หน้าล็อกอินเรียกได้โดยไม่ต้องมี session
const PUBLIC_API_PATHS = new Set([
  "/api/order",
  "/api/staff-login",
  "/api/staff-logout",
]);

// หน้าเว็บเฉพาะเจ้าของร้าน
const OWNER_ONLY_PAGE_PREFIXES = ["/staff/upload-image", "/test-order"];

// API ที่อนุญาตให้พนักงานทั่วไปเรียกได้ (ต้องผ่าน staff_session + requireStaff)
const STAFF_API_PREFIXES = [
  "/api/manual-order", // รวม /api/manual-order/parse-image ด้วย
  "/api/staff-orders",
  "/api/stock",
];

// API เฉพาะเจ้าของร้าน (การเงิน, แดชบอร์ด, รายจ่าย, สลิป, อัปโหลดรูป, ส่งออกบัญชี)
const OWNER_ONLY_API_PREFIXES = [
  "/api/accounting-export",
  "/api/dashboard-summary",
  "/api/dashboard-trends",
  "/api/dashboard-top-items",
  "/api/expenses",
  "/api/expense-summary",
  "/api/expense-trends",
  "/api/reconcile",
  "/api/thai-chuay-thai",
  "/api/upload-menu-image",
  "/api/upload-stock-image",
];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // หน้า login และ API สาธารณะ (สั่งอาหารหน้าลูกค้า / ล็อกอิน / ล็อกเอาต์) เข้าได้เสมอ
  if (pathname === "/staff/login" || PUBLIC_API_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  const cookie = request.cookies.get("staff_session")?.value;
  const secret = process.env.STAFF_SESSION_SECRET;
  const staffName = await getValidStaffNameFromCookie(cookie, secret);

  if (!staffName) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { error: "กรุณาเข้าสู่ระบบใหม่" },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }
    const loginUrl = new URL("/staff/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  // ตรวจสิทธิ์เฉพาะเจ้าของร้าน (รวม deny-by-default สำหรับ /api/* ที่ไม่ได้อยู่ในรายการพนักงาน)
  if (
    pathname.startsWith("/api/") &&
    (matchesPrefix(pathname, OWNER_ONLY_API_PREFIXES) ||
      !matchesPrefix(pathname, STAFF_API_PREFIXES)) &&
    !isOwnerStaff(staffName)
  ) {
    return NextResponse.json(
      { error: "สิทธิ์นี้สำหรับเจ้าของร้านเท่านั้น" },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  if (matchesPrefix(pathname, OWNER_ONLY_PAGE_PREFIXES) && !isOwnerStaff(staffName)) {
    const staffUrl = new URL("/staff", request.url);
    return NextResponse.redirect(staffUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/staff/:path*", "/test-order/:path*", "/api/:path*"],
};
