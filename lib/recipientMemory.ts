import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cleanRecipientName,
  isValidExpenseCategory,
  normalizeRecipientKey,
} from "./slipParser";

export type RememberedRecipient = {
  key: string;
  displayName: string;
  category: string;
  note: string | null;
  updatedAt: string;
  useCount: number;
};

type RecipientRow = {
  recipient_key: string;
  display_name: string;
  default_category: string;
  default_note: string | null;
  updated_at: string | null;
  use_count: number | null;
};

const RECIPIENT_TABLE = "expense_recipients";
const BUCKET_NAME = "expense-slips";
const FALLBACK_STORAGE_PATH = "_meta/recipient-memory.json";
const PAGE_SIZE = 1000;

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find the table")
  );
}

// หาเจ้าประจำที่ตรงกับชื่อผู้รับโอน (ใช้ร่วมกันได้ทั้งฝั่งเซิร์ฟเวอร์และหน้าเว็บ)
export function matchRememberedRecipient(
  recipients: RememberedRecipient[],
  recipientName: string | null | undefined
): RememberedRecipient | null {
  const cleaned = cleanRecipientName(recipientName);
  if (!cleaned) return null;
  const targetKey = normalizeRecipientKey(cleaned);
  if (!targetKey || targetKey.length < 2) return null;

  // 1) ตรงกันเป๊ะหลังตัดคำนำหน้า/ช่องว่าง
  const exact = recipients.find((r) => r.key === targetKey);
  if (exact) return exact;

  // 2) กรณีชื่อบนสลิปถูกตัดสั้นลงหรือมีคำต่อท้าย (ต้องยาวพอ >= 5 ตัวอักษร เพื่อกันจับผิด)
  if (targetKey.length >= 5) {
    const partial = recipients.find((r) => {
      if (r.key.length < 5) return false;
      return targetKey.includes(r.key) || r.key.includes(targetKey);
    });
    if (partial) return partial;
  }

  return null;
}

async function readFromBucket(supabase: SupabaseClient): Promise<RememberedRecipient[]> {
  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_NAME)
      .download(FALLBACK_STORAGE_PATH);
    if (error || !data) return [];
    const text = await data.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RememberedRecipient =>
          item &&
          typeof item.key === "string" &&
          typeof item.displayName === "string" &&
          typeof item.category === "string"
      )
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  } catch {
    return [];
  }
}

async function writeToBucket(
  supabase: SupabaseClient,
  recipients: RememberedRecipient[]
): Promise<boolean> {
  try {
    const body = Buffer.from(JSON.stringify(recipients, null, 2), "utf-8");
    const { error } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(FALLBACK_STORAGE_PATH, body, {
        contentType: "application/json",
        upsert: true,
      });
    return !error;
  } catch {
    return false;
  }
}

export async function loadRecipientsFromServer(
  supabase: SupabaseClient
): Promise<{ recipients: RememberedRecipient[]; storage: "table" | "bucket" }> {
  const fromTable: RememberedRecipient[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(RECIPIENT_TABLE)
      .select("recipient_key, display_name, default_category, default_note, updated_at, use_count")
      .order("updated_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      if (isMissingTableError(error)) {
        const bucketItems = await readFromBucket(supabase);
        return { recipients: bucketItems, storage: "bucket" };
      }
      const bucketItems = await readFromBucket(supabase);
      return { recipients: bucketItems, storage: "bucket" };
    }

    const batch = (data ?? []) as RecipientRow[];
    for (const row of batch) {
      fromTable.push({
        key: row.recipient_key,
        displayName: row.display_name,
        category: row.default_category,
        note: row.default_note ?? null,
        updatedAt: row.updated_at ?? new Date().toISOString(),
        useCount: Number(row.use_count ?? 1),
      });
    }
    if (batch.length < PAGE_SIZE) break;
  }

  return { recipients: fromTable, storage: "table" };
}

export async function findRememberedRecipientOnServer(
  supabase: SupabaseClient,
  recipientName: string | null | undefined
): Promise<RememberedRecipient | null> {
  const cleaned = cleanRecipientName(recipientName);
  if (!cleaned) return null;
  const { recipients } = await loadRecipientsFromServer(supabase);
  return matchRememberedRecipient(recipients, cleaned);
}

export async function upsertRecipientOnServer(
  supabase: SupabaseClient,
  input: { displayName: string; category: string; note?: string | null }
): Promise<{
  recipient: RememberedRecipient | null;
  storage: "table" | "bucket" | "none";
}> {
  const cleanedName = cleanRecipientName(input.displayName);
  if (!cleanedName || !isValidExpenseCategory(input.category)) {
    return { recipient: null, storage: "none" };
  }
  const key = normalizeRecipientKey(cleanedName);
  if (!key || key.length < 2) {
    return { recipient: null, storage: "none" };
  }

  const trimmedNote = (input.note ?? "").trim() || null;
  const nowIso = new Date().toISOString();

  // 1) ลองบันทึกในตาราง expense_recipients ก่อน (ถ้าสร้างตารางไว้แล้ว)
  const { data: existingRow, error: checkErr } = await supabase
    .from(RECIPIENT_TABLE)
    .select("use_count")
    .eq("recipient_key", key)
    .maybeSingle();

  if (!checkErr) {
    const nextCount = Number((existingRow as { use_count?: number } | null)?.use_count ?? 0) + 1;
    const { error: upsertErr } = await supabase.from(RECIPIENT_TABLE).upsert(
      {
        recipient_key: key,
        display_name: cleanedName,
        default_category: input.category,
        default_note: trimmedNote,
        updated_at: nowIso,
        use_count: nextCount,
      },
      { onConflict: "recipient_key" }
    );

    if (!upsertErr) {
      return {
        recipient: {
          key,
          displayName: cleanedName,
          category: input.category,
          note: trimmedNote,
          updatedAt: nowIso,
          useCount: nextCount,
        },
        storage: "table",
      };
    }
  } else if (!isMissingTableError(checkErr)) {
    // ถ้า error อื่น ลอง fallback ลง bucket ต่อ
  }

  // 2) Fallback: เก็บเป็นไฟล์ JSON ในถังส่วนตัว expense-slips (ไม่ต้องรัน SQL ก็ใช้งานข้ามเครื่องได้ทันที)
  const current = await readFromBucket(supabase);
  const existingIdx = current.findIndex((r) => r.key === key);
  const nextCount = existingIdx >= 0 ? (current[existingIdx].useCount ?? 1) + 1 : 1;
  const nextRecord: RememberedRecipient = {
    key,
    displayName: cleanedName,
    category: input.category,
    note: trimmedNote,
    updatedAt: nowIso,
    useCount: nextCount,
  };

  const nextList = [
    nextRecord,
    ...current.filter((r) => r.key !== key),
  ].slice(0, 500);

  const ok = await writeToBucket(supabase, nextList);
  return {
    recipient: nextRecord,
    storage: ok ? "bucket" : "none",
  };
}

export async function deleteRecipientOnServer(
  supabase: SupabaseClient,
  key: string
): Promise<{ deleted: boolean; storage: "table" | "bucket" | "none" }> {
  const cleanKey = key.trim().toLowerCase();
  if (!cleanKey) return { deleted: false, storage: "none" };

  const { error: tableErr } = await supabase
    .from(RECIPIENT_TABLE)
    .delete()
    .eq("recipient_key", cleanKey);

  if (!tableErr) {
    return { deleted: true, storage: "table" };
  }

  const current = await readFromBucket(supabase);
  const filtered = current.filter((r) => r.key !== cleanKey);
  if (filtered.length === current.length) {
    return { deleted: true, storage: "bucket" };
  }
  const ok = await writeToBucket(supabase, filtered);
  return { deleted: ok, storage: ok ? "bucket" : "none" };
}
