const SLIP_BUCKET_MARKER = "/expense-slips/";
const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]+$/;

/**
 * แปลงค่าที่เก็บในคอลัมน์ expenses.slip_image_url ให้เป็นชื่อไฟล์ใน bucket `expense-slips`
 * รองรับทั้ง:
 * - แบบใหม่: เก็บเป็นชื่อไฟล์ตรงๆ เช่น "slip-1734567890-a1b2c3d4.jpg"
 * - แบบเก่า: เก็บเป็นลิงก์สาธารณะเต็ม เช่น "https://.../storage/v1/object/public/expense-slips/slip-123.jpg"
 */
export function extractSlipStoragePath(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (candidate.startsWith("http://") || candidate.startsWith("https://")) {
    const idx = candidate.indexOf(SLIP_BUCKET_MARKER);
    if (idx === -1) return null;
    candidate = candidate.slice(idx + SLIP_BUCKET_MARKER.length);
  }

  const queryIdx = candidate.indexOf("?");
  if (queryIdx !== -1) {
    candidate = candidate.slice(0, queryIdx);
  }

  try {
    candidate = decodeURIComponent(candidate);
  } catch {
    return null;
  }

  // กัน path traversal (ห้ามมี / หรือ \ หรือ ..)
  if (
    candidate.includes("..") ||
    candidate.includes("/") ||
    candidate.includes("\\") ||
    !SAFE_FILENAME_REGEX.test(candidate)
  ) {
    return null;
  }

  return candidate;
}

export function getSlipMimeTypeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export function getSlipExtFromMimeType(mimeType: string | undefined): string {
  const lower = (mimeType ?? "").toLowerCase();
  if (lower === "image/png") return "png";
  if (lower === "image/webp") return "webp";
  return "jpg";
}
