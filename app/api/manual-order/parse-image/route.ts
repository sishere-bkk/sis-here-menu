import { NextRequest, NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireStaff } from "../../../../lib/auth";
import { todayBangkok } from "../../../../lib/slipParser";
import {
  buildDuplicateOrderCandidates,
  filterMatchingDuplicateOrders,
  getCatalogDisplayName,
  resolveDeliveryOrder,
  type DeliveryOrderAiRawResult,
  type DuplicateOrderMatch,
  type MenuCatalogItem,
} from "../../../../lib/deliveryOrderParser";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 2;
const PAGE_SIZE = 1000;

type AiProvider = "gemini" | "claude";

type EncodedImage = {
  base64: string;
  mimeType: string;
};

type AiCallResult =
  | { ok: true; rawText: string; provider: AiProvider }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number };

function getAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      global: {
        fetch: (url, options) => fetch(url, { ...options, cache: "no-store" }),
      },
    }
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  const defaultDelays = [2500, 5000, 8000];
  const fallback = defaultDelays[Math.min(attempt, defaultDelays.length - 1)];
  if (!headerVal) return fallback;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(Math.max(secs * 1000, 1500), 10000);
  }
  return fallback;
}

function selectAiProvider(): {
  primary: AiProvider | null;
  fallback: AiProvider | null;
  error?: string;
} {
  const configured = (
    process.env.ORDER_AI_PROVIDER ??
    process.env.SLIP_AI_PROVIDER ??
    ""
  )
    .trim()
    .toLowerCase();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  if (configured === "claude") {
    if (hasClaude) return { primary: "claude", fallback: hasGemini ? "gemini" : null };
    if (hasGemini) return { primary: "gemini", fallback: null };
    return {
      primary: null,
      fallback: null,
      error: "ยังไม่ได้ตั้งค่า ANTHROPIC_API_KEY หรือ GEMINI_API_KEY ในระบบ",
    };
  }

  if (configured === "gemini") {
    if (hasGemini) return { primary: "gemini", fallback: hasClaude ? "claude" : null };
    return {
      primary: null,
      fallback: null,
      error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ในระบบ (ขอคีย์ฟรีได้ที่ aistudio.google.com)",
    };
  }

  // ค่าเริ่มต้น: ใช้ Google Gemini (แผนฟรี) ก่อน และสำรองด้วย Claude อัตโนมัติถ้ามีคีย์
  if (hasGemini) return { primary: "gemini", fallback: hasClaude ? "claude" : null };
  if (hasClaude) return { primary: "claude", fallback: null };
  return {
    primary: null,
    fallback: null,
    error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ในระบบ (ขอคีย์ฟรีได้ที่ aistudio.google.com)",
  };
}

function getGeminiModel(): string {
  const explicit =
    process.env.GEMINI_ORDER_MODEL?.trim() || process.env.GEMINI_SLIP_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.SLIP_MODEL?.trim();
  if (legacy && legacy.toLowerCase().startsWith("gemini-")) return legacy;
  return "gemini-3.5-flash-lite";
}

function getClaudeModel(): string {
  const explicit =
    process.env.CLAUDE_ORDER_MODEL?.trim() || process.env.CLAUDE_SLIP_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.SLIP_MODEL?.trim();
  if (legacy && legacy.toLowerCase().startsWith("claude-")) return legacy;
  return "claude-haiku-4-5-20251001";
}

function buildDeliveryOrderPrompt(
  today: string,
  imageCount: number,
  catalog: MenuCatalogItem[]
): string {
  const menuLines = catalog
    .map((m) => {
      const deliveryName = getCatalogDisplayName(m);
      const storeNamePart =
        m.delivery_name && m.delivery_name.trim() !== m.name.trim()
          ? ` | ชื่อหน้าร้าน: ${m.name.trim()}`
          : "";
      const catPart = m.category ? ` (${m.category.trim()})` : "";
      return `- id:${m.id} | ${deliveryName}${storeNamePart}${catPart}`;
    })
    .join("\n");

  const multiImageRule =
    imageCount > 1
      ? `คุณได้รับภาพหน้าจอ ${imageCount} รูป ซึ่งเป็นภาพของ "ออเดอร์เดียวกัน 1 ออเดอร์" (เช่น แคปท่อนบนและท่อนล่างของบิลยาว ซึ่งอาจมีรายการอาหารบางรายการซ้ำ/ซ้อนทับกันระหว่าง 2 รูป)
- ให้รวมข้อมูลจากทั้ง ${imageCount} รูปเป็น "1 ออเดอร์เดียว"
- ห้ามคีย์รายการอาหารซ้ำ/เบิ้ล หากเห็นรายการเดียวกัน (ชื่อ+ตัวเลือก+ราคาเดียวกัน) ปรากฏซ้อนกันในรูปที่ 1 และรูปที่ 2 ให้นับแค่ครั้งเดียวเท่านั้น!`
      : `คุณได้รับภาพหน้าจอ 1 รูปของออเดอร์เดลิเวอรี่`;

  return `นี่คือภาพหน้าจอรายละเอียดออเดอร์เดลิเวอรี่ (GrabFood หรือ LINE MAN) ของร้าน SiS HERE (วันนี้คือ ${today} เวลาไทย)
${multiImageRule}

ช่วยอ่านข้อมูลให้ครบถ้วนแล้วตอบเป็น JSON อย่างเดียว ห้ามมีข้อความอื่น รูปแบบนี้:
{
  "channel": "grab" หรือ "lineman" (ถ้าไม่แน่ใจให้เป็น null),
  "platformOrderNo": "เลขออเดอร์หลักที่โชว์บนหัวหน้าจอ เช่น '#2388' สำหรับ LINE MAN หรือ 'GF-586' สำหรับ Grab (ถ้าไม่มีให้ใส่รหัสใบสั่งซื้อ/Booking ID แทน)",
  "bookingId": "รหัสใบสั่งซื้อ/Booking ID เต็มๆ ถ้าปรากฏในภาพ เช่น 'LMF-261211-443892388' หรือ 'A-A6KQ75DWXB9AAV' ถ้าไม่มีให้เป็น null",
  "day": เลขวันที่สั่งซื้อ (number 1-31) ถ้าในภาพไม่มีวันที่สั่งให้เป็น null,
  "monthText": "ชื่อเดือนตามที่พิมพ์ในภาพเป๊ะๆ เช่น 'ธ.ค.' หรือ 'Dec' ห้ามแปลง ถ้าไม่มีให้เป็น null",
  "yearText": "ปีตามที่พิมพ์ในภาพเป๊ะๆ เช่น '69' หรือ '2569' หรือ '2026' ห้ามแปลงปี ถ้าไม่มีให้เป็น null",
  "timeText": "เวลาที่สั่งในรูปแบบ HH:mm เช่น '11:16' (ถ้าในภาพไม่มีเวลาสั่งซื้อโดยตรง แต่มีเวลาบนแถบสถานะของหน้าจอตอนรับออเดอร์ Grab สามารถใช้เวลานั้นได้ หรือ null ถ้าไม่เห็น)",
  "needsUtensils": true หรือ false (ถ้าเห็นคำว่า "ไม่รับช้อนส้อมพลาสติก", "ไม่รับช้อนส้อม", "No cutlery" ให้ตอบ false มิฉะนั้นตอบ true),
  "items": [
    {
      "rawName": "ชื่อเมนูหลักตามที่เห็นในภาพ",
      "matchedMenuId": เลข id (number) จากรายชื่อเมนูร้านด้านล่างที่ตรงกับเมนูนี้มากที่สุด ถ้าไม่มีเมนูที่ตรงเลยให้เป็น null,
      "matchedMenuName": "ชื่อเมนูร้านที่จับคู่ได้ (ถ้ามี)",
      "quantity": จำนวน (number >= 1 เช่น 1 หรือ 2),
      "unitPrice": ราคาต่อ 1 หน่วยเป็นตัวเลข (number) ที่รวมราคาตัวเลือกเสริม/ท็อปปิ้ง/เมนูทานคู่ของรายการนี้แล้ว และเป็นราคาสุทธิหลังลดราคาของรายการนั้น (ไม่รวมราคาขีดฆ่า),
      "lineTotal": ราคารวมของบรรทัดนี้ (quantity * unitPrice),
      "options": ["ตัวเลือกเนื้อสัตว์/ท็อปปิ้ง/เพิ่มเติม/เพิ่มข้าว/เมนูทานคู่ ทั้งหมดของรายการนี้เป็นรายการย่อย เช่น 'เพิ่ม อกไก่ย่าง', 'อกไก่', 'เพิ่มข้าว (แนะนำ)', 'แฮชบราวน์ + มันฝรั่งทอด'"],
      "note": "หมายเหตุเพิ่มเติมของลูกค้ารายการนั้นๆ ถ้าไม่มีให้เป็น ''"
    }
  ],
  "subtotal": ยอดรวมรายการก่อนหักส่วนลดท้ายบิล (number หรือ null),
  "discount": ส่วนลดท้ายบิลระดับออเดอร์ถ้ามี (number >= 0, ถ้าไม่มีให้เป็น 0),
  "totalAmount": ยอดรวมสุทธิของทั้งออเดอร์ (number เช่น 253 หรือ 263),
  "orderNote": "หมายเหตุรวมของออเดอร์ (ถ้ามี, ไม่รวมข้อความระบบเช่น 'If unavailable, contact customer for replacement' หรือ 'ไม่รับช้อนส้อม') ถ้าไม่มีให้เป็น null"
}

กติกาสำคัญเรื่องราคา (ห้ามคำนวณผิด):
1. บน **Grab**: ราคาเมนูหลัก (เช่น 119.00) กับราคาตัวเลือกเสริมด้านล่าง (เช่น เพิ่ม อกไก่ 25.00 หรือ แฮชบราวน์ + มันฝรั่งทอด 69.00) มักแสดงแยกบรรทัดกัน -> ให้บวกราคาตัวเลือกเสริมเข้าไปใน \`unitPrice\` ของเมนูนั้น (เช่น 119 + 25 = 144, 50 + 69 = 119) เพื่อให้ผลรวมของ \`quantity * unitPrice\` ตรงกับ Subtotal / Total (เช่น 144 + 119 = 263)
2. บน **LINE MAN**: ราคาด้านขวาของชื่อเมนู (เช่น 75.00) มักรวมตัวเลือกเสริมและหักส่วนลดรายการนั้นแล้ว (หากมีราคาขีดฆ่าเช่น 80.00 ให้ใช้ราคาสุทธิ 75.00 ไม่ต้องบวกเพิ่มซ้ำ)
3. ตรวจสอบให้ผลรวมของ \`quantity * unitPrice\` ลบ \`discount\` ตรงกับ \`totalAmount\` บนบิลเสมอ (หากยอดรวมสุทธิด้านล่างถูกไอคอนบัง ให้ดูจาก "รวมเป็นเงิน" / "Subtotal" และผลบวกของทุกรายการ)
4. วิธีแยกช่องทาง:
   - มีโลโก้ M / "สั่งเดลิเวอรี่" / "ข้อมูลออเดอร์ #..." / "รหัสใบสั่งซื้อ: LMF-..." / "ออเดอร์จัดส่งเรียบร้อย" -> "lineman"
   - มีรหัส "GF-..." / "Booking ID: A-..." / "Upload proof of preparation" / "Get it ready in" / "No cutlery" -> "grab"
5. อย่าใส่ข้อความระบบเช่น "If unavailable, contact customer for replacement", "New customer", "Ads" เข้าไปใน options หรือ note

รายชื่อเมนูทั้งหมดของร้าน SiS HERE (ใช้จับคู่ matchedMenuId):
${menuLines || "(ยังไม่มีรายการเมนู)"}`;
}

async function callGeminiWithRetry(
  images: EncodedImage[],
  prompt: string
): Promise<AiCallResult> {
  const apiKey = process.env.GEMINI_API_KEY!.trim();
  const model = getGeminiModel();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const generationConfig: Record<string, unknown> = {
    temperature: 0.1,
    responseMimeType: "application/json",
    maxOutputTokens: 3072,
  };
  if (model.toLowerCase().startsWith("gemini-2.5")) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const parts: Array<Record<string, unknown>> = images.map((img) => ({
    inlineData: { mimeType: img.mimeType, data: img.base64 },
  }));
  parts.push({ text: prompt });

  const payload = JSON.stringify({
    contents: [{ parts }],
    generationConfig,
  });

  const MAX_ATTEMPTS = 3;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const aiRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: payload,
      cache: "no-store",
    });

    if (aiRes.status === 429 || aiRes.status === 503) {
      if (attempt < MAX_ATTEMPTS - 1) {
        const delayMs = parseRetryAfterMs(aiRes.headers.get("retry-after"), attempt);
        await sleep(delayMs);
        continue;
      }
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: 20,
        error:
          "ส่งภาพถี่เกินโควต้าต่อนาทีของ AI ฟรี ระบบลองใหม่ให้แล้วแต่ยังเต็มอยู่ รอประมาณ 15-20 วินาทีแล้วกดลองใหม่อีกครั้งนะครับ",
      };
    }

    const aiData = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      const reason = aiData?.error?.message ?? `HTTP ${aiRes.status}`;
      return {
        ok: false,
        status: 502,
        error: "AI (Gemini) อ่านภาพออเดอร์ไม่สำเร็จ: " + reason,
      };
    }

    const resParts: { text?: string; thought?: boolean }[] =
      aiData?.candidates?.[0]?.content?.parts ?? [];
    // กรอง thought: true ออกก่อนแปลง JSON (สำคัญสำหรับ Gemini 3.5)
    const rawText = resParts
      .filter((p) => !p?.thought)
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .join("")
      .trim();

    return { ok: true, rawText: rawText || "{}", provider: "gemini" };
  }

  return {
    ok: false,
    status: 502,
    error: "AI (Gemini) ไม่ตอบกลับ ลองใหม่อีกครั้งนะครับ",
  };
}

async function callClaudeWithRetry(
  images: EncodedImage[],
  prompt: string
): Promise<AiCallResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY!.trim();
  const model = getClaudeModel();

  const content: Array<Record<string, unknown>> = images.map((img) => ({
    type: "image",
    source: { type: "base64", media_type: img.mimeType, data: img.base64 },
  }));
  content.push({ type: "text", text: prompt });

  const payload = JSON.stringify({
    model,
    max_tokens: 1500,
    messages: [{ role: "user", content }],
  });

  const MAX_ATTEMPTS = 2;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const aiRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: payload,
      cache: "no-store",
    });

    if (aiRes.status === 429 || aiRes.status === 529) {
      if (attempt < MAX_ATTEMPTS - 1) {
        const delayMs = parseRetryAfterMs(aiRes.headers.get("retry-after"), attempt);
        await sleep(delayMs);
        continue;
      }
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: 15,
        error: "ระบบ AI กำลังใช้งานหนาแน่น รอประมาณ 15 วินาทีแล้วกดลองใหม่อีกครั้งนะครับ",
      };
    }

    const aiData = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      const reason = aiData?.error?.message ?? "AI ไม่ตอบกลับ";
      return {
        ok: false,
        status: 502,
        error: "AI (Claude) อ่านภาพออเดอร์ไม่สำเร็จ: " + reason,
      };
    }

    const rawText: string = aiData?.content?.[0]?.text ?? "{}";
    return { ok: true, rawText, provider: "claude" };
  }

  return {
    ok: false,
    status: 502,
    error: "AI (Claude) ไม่ตอบกลับ ลองใหม่อีกครั้งนะครับ",
  };
}

function parseAiJson(rawText: string): DeliveryOrderAiRawResult {
  try {
    const cleaned = rawText.replace(/```json|```/gi, "").trim();
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    const slice =
      firstBrace !== -1 && lastBrace > firstBrace
        ? cleaned.slice(firstBrace, lastBrace + 1)
        : cleaned;
    const obj = JSON.parse(slice);
    return obj && typeof obj === "object" ? (obj as DeliveryOrderAiRawResult) : {};
  } catch {
    return {};
  }
}

async function fetchMenuCatalog(admin: SupabaseClient): Promise<MenuCatalogItem[]> {
  const all: MenuCatalogItem[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await admin
      .from("menu")
      .select("id, name, delivery_name, category, price, delivery_price")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) {
      console.error("fetchMenuCatalog error:", error.message);
      break;
    }
    const batch = (data ?? []) as MenuCatalogItem[];
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all;
}

async function findDuplicateOrders(
  admin: SupabaseClient,
  platformOrderNo: string | null,
  bookingId: string | null,
  channel: "grab" | "lineman" | null,
  orderDateYmd: string
): Promise<DuplicateOrderMatch[]> {
  const { exactCandidates } = buildDuplicateOrderCandidates(platformOrderNo, bookingId);
  if (exactCandidates.length === 0) return [];

  const seenIds = new Set<number>();
  const collected: DuplicateOrderMatch[] = [];

  // 1) ค้นหาตรงจาก platform_order_no ทุกช่วงเวลา (เผื่อเป็นรหัสยาวหรือซ้ำย้อนหลัง)
  const { data: exactRows, error: exactErr } = await admin
    .from("orders")
    .select("id, channel, platform_order_no, total_amount, status, created_at")
    .neq("status", "cancelled")
    .in("platform_order_no", exactCandidates)
    .order("created_at", { ascending: false })
    .limit(30);

  if (!exactErr && Array.isArray(exactRows)) {
    for (const r of exactRows as DuplicateOrderMatch[]) {
      if (!seenIds.has(r.id)) {
        seenIds.add(r.id);
        collected.push(r);
      }
    }
  }

  // 2) ค้นหาในหน้าต่าง ±30 วันรอบวันที่สั่ง (รองรับกรณีตัวพิมพ์เล็ก/ใหญ่ต่างกัน หรือมี/ไม่มีเครื่องหมาย #)
  const centerMs = Date.parse(`${orderDateYmd}T12:00:00+07:00`);
  if (Number.isFinite(centerMs)) {
    const windowMs = 31 * 24 * 60 * 60 * 1000;
    const startIso = new Date(centerMs - windowMs).toISOString();
    const endIso = new Date(centerMs + windowMs).toISOString();

    for (let offset = 0; ; offset += PAGE_SIZE) {
      let q = admin
        .from("orders")
        .select("id, channel, platform_order_no, total_amount, status, created_at")
        .neq("status", "cancelled")
        .not("platform_order_no", "is", null)
        .gte("created_at", startIso)
        .lte("created_at", endIso)
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);

      if (channel) {
        q = q.eq("channel", channel);
      } else {
        q = q.in("channel", ["grab", "lineman"]);
      }

      const { data: windowRows, error: windowErr } = await q;
      if (windowErr) break;
      const batch = (windowRows ?? []) as DuplicateOrderMatch[];
      for (const r of batch) {
        if (!seenIds.has(r.id)) {
          seenIds.add(r.id);
          collected.push(r);
        }
      }
      if (batch.length < PAGE_SIZE) break;
    }
  }

  return filterMatchingDuplicateOrders(
    collected,
    platformOrderNo,
    bookingId,
    channel,
    orderDateYmd
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireStaff(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const rawImages = Array.isArray(body?.images)
      ? body.images
      : body?.imageBase64
      ? [{ imageBase64: body.imageBase64, mimeType: body.mimeType }]
      : [];

    if (rawImages.length === 0) {
      return NextResponse.json(
        { error: "กรุณาเลือกรูปภาพหน้าจอออเดอร์อย่างน้อย 1 รูป" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    if (rawImages.length > MAX_IMAGES) {
      return NextResponse.json(
        { error: `อัปโหลดได้สูงสุด ${MAX_IMAGES} รูปต่อ 1 ออเดอร์ครับ` },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const encodedImages: EncodedImage[] = [];
    for (const item of rawImages) {
      const base64 = typeof item?.imageBase64 === "string" ? item.imageBase64 : "";
      const mimeRaw = typeof item?.mimeType === "string" ? item.mimeType : "image/jpeg";
      if (!base64) {
        return NextResponse.json(
          { error: "ข้อมูลรูปภาพไม่สมบูรณ์ กรุณาลองใหม่อีกครั้ง" },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const safeMime = ALLOWED_MIME_TYPES.has(mimeRaw) ? mimeRaw : "image/jpeg";
      const buf = Buffer.from(base64, "base64");
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        return NextResponse.json(
          { error: "ขนาดไฟล์รูปไม่ถูกต้อง (ต้องไม่เกิน 10 MB ต่อรูป)" },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      encodedImages.push({ base64, mimeType: safeMime });
    }

    const selection = selectAiProvider();
    if (!selection.primary) {
      return NextResponse.json(
        { error: selection.error ?? "ยังไม่ได้ตั้งค่าคีย์ AI ในระบบ" },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 1) ดึงรายชื่อเมนูทั้งหมดของร้านจากตาราง menu (ไม่บันทึกรูปภาพลง Storage)
    const admin = getAdmin();
    const catalog = await fetchMenuCatalog(admin);

    // 2) ส่งรูป 1–2 รูปพร้อมบริบทเมนูร้านให้ AI อ่านและรวมเป็น 1 ออเดอร์เดียว
    const today = todayBangkok();
    const prompt = buildDeliveryOrderPrompt(today, encodedImages.length, catalog);

    let aiResult =
      selection.primary === "gemini"
        ? await callGeminiWithRetry(encodedImages, prompt)
        : await callClaudeWithRetry(encodedImages, prompt);

    // ถ้าตัวหลักไม่ผ่านและมีตัวสำรอง ให้ fallback อัตโนมัติ (เช่น Gemini 429/error -> Claude)
    if (!aiResult.ok && selection.fallback) {
      const fallbackResult =
        selection.fallback === "claude"
          ? await callClaudeWithRetry(encodedImages, prompt)
          : await callGeminiWithRetry(encodedImages, prompt);
      if (fallbackResult.ok) {
        aiResult = fallbackResult;
      }
    }

    if (!aiResult.ok) {
      return NextResponse.json(
        {
          error: aiResult.error,
          retryAfterSeconds: aiResult.retryAfterSeconds ?? null,
        },
        { status: aiResult.status, headers: NO_CACHE_HEADERS }
      );
    }

    const parsed = parseAiJson(aiResult.rawText);
    const resolved = resolveDeliveryOrder(parsed, catalog);

    // 3) เช็กออเดอร์ซ้ำในตาราง orders จาก platform_order_no / bookingId
    const duplicates = await findDuplicateOrders(
      admin,
      resolved.platformOrderNo,
      resolved.bookingId,
      resolved.channel,
      resolved.orderDate
    );

    return NextResponse.json(
      {
        order: resolved,
        duplicates,
        isDuplicate: duplicates.length > 0,
        aiProvider: aiResult.provider,
        imageCount: encodedImages.length,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error && err.message
        ? err.message
        : "อ่านภาพออเดอร์ไม่สำเร็จ ลองใหม่อีกครั้งครับ";
    return NextResponse.json(
      { error: message },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
