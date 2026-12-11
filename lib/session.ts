const encoder = new TextEncoder();

export const OWNER_NAME = "พี่ดี๋";

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function getKey(secret: string) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

export async function signValue(value: string, secret: string): Promise<string> {
  if (!secret) {
    throw new Error("Missing STAFF_SESSION_SECRET");
  }
  const key = await getKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return bufferToBase64Url(signature);
}

export async function verifyValue(
  value: string,
  signature: string,
  secret: string
): Promise<boolean> {
  if (!value || !signature || !secret) return false;
  const expected = await signValue(value, secret);
  return timingSafeEqual(expected, signature);
}

export async function getValidStaffNameFromCookie(
  cookieValue: string | undefined,
  secret: string | undefined
): Promise<string | null> {
  if (!cookieValue || !secret) return null;

  const separatorIndex = cookieValue.lastIndexOf(".");
  if (separatorIndex === -1) return null;

  const payload = cookieValue.slice(0, separatorIndex);
  const signature = cookieValue.slice(separatorIndex + 1);

  const valid = await verifyValue(payload, signature, secret);
  if (!valid) return null;

  const parts = payload.split("|");
  if (parts.length !== 2) return null;

  const [name, expiresAtStr] = parts;
  const expiresAt = parseInt(expiresAtStr, 10);
  if (!name || !Number.isFinite(expiresAt) || Date.now() > expiresAt) {
    return null;
  }

  return name;
}

export function isOwnerStaff(staffName: string | null | undefined): boolean {
  if (!staffName) return false;
  const customOwners = (process.env.OWNER_STAFF_NAME ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (customOwners.length > 0) {
    return customOwners.includes(staffName);
  }
  return staffName === OWNER_NAME;
}
