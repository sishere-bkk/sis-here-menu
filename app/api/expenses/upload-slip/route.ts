import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { NO_CACHE_HEADERS, requireOwner } from "../../../../lib/auth";
import { getSlipExtFromMimeType } from "../../../../lib/slipPath";
import {
  EXPENSE_CATEGORIES,
  resolveSlipMetadata,
  todayBangkok,
  type SlipAiRawResult,
} from "../../../../lib/slipParser";
import { findRememberedRecipientOnServer } from "../../../../lib/recipientMemory";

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

// ชนิดไฟล์รูปที่อนุญาต และขนาดสูงสุด (10 MB)
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

type AiProvider = "gemini" | "claude";

type AiCallResult =
  | { ok: true; rawText: string; provider: AiProvider }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  const defaultDelays = [2500, 5000, 8000];
  const fallback = defaultDelays[Math.min(attempt, defaultDelays.length - 1)];
  if (!headerVal) return fallback;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs > 0) {
    // จำกัดเวลารอต่อครั้งไม่เกิน 10 วินาที เพื่อไม่ให้เกิน timeout ของ Vercel
    return Math.min(Math.max(secs * 1000, 1500), 10000);
  }
  return fallback;
}

function selectAiProvider(): { provider: AiProvider | null; error?: string } {
  const configured = (process.env.SLIP_AI_PROVIDER ?? "").trim().toLowerCase();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasClaude = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  if (configured === "claude") {
    if (hasClaude) return { provider: "claude" };
    if (hasGemini) return { provider: "gemini" };
    return {
      provider: null,
      error: "ยังไม่ได้ตั้งค่า ANTHROPIC_API_KEY หรือ GEMINI_API_KEY ในระบบ",
    };
  }

  if (configured === "gemini") {
    if (hasGemini) return { provider: "gemini" };
    return {
      provider: null,
      error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ในระบบ (ขอคีย์ฟรีได้ที่ aistudio.google.com)",
    };
  }

  // ค่าเริ่มต้น: ใช้ Google Gemini (แผนฟรี) ก่อน ถ้ายังไม่ได้ใส่คีย์ให้สลับใช้ Claude อัตโนมัติเพื่อให้ร้านใช้งานต่อได้ไม่สะดุด
  if (hasGemini) return { provider: "gemini" };
  if (hasClaude) return { provider: "claude" };
  return {
    provider: null,
    error: "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ในระบบ (ขอคีย์ฟรีได้ที่ aistudio.google.com)",
  };
}

function getGeminiModel(): string {
  const explicit = process.env.GEMINI_SLIP_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.SLIP_MODEL?.trim();
  if (legacy && legacy.toLowerCase().startsWith("gemini-")) return legacy;
  return "gemini-3.5-flash-lite";
}

function getClaudeModel(): string {
  const explicit = process.env.CLAUDE_SLIP_MODEL?.trim();
  if (explicit) return explicit;
  const legacy = process.env.SLIP_MODEL?.trim();
  if (legacy && legacy.toLowerCase().startsWith("claude-")) return legacy;
  return "claude-haiku-4-5-20251001";
}

function buildSlipPrompt(today: string): string {
  return `นี่คือรูปสลิปโอนเงินจากแอปธนาคารไทย (วันนี้คือ ${today}) ช่วยอ่านทั้งรูป รวมตัวหนังสือเล็กๆ สีจางๆ ด้านล่างสุดของสลิปด้วย แล้วตอบเป็น JSON อย่างเดียว ห้ามมีข้อความอื่น รูปแบบนี้:
{
  "amount": ตัวเลขยอดเงินที่โอน (number เช่น 450 หรือ 1250.5),
  "day": เลขวันที่ของวันที่โอน (number 1-31) อ่านจากวันที่/เวลาที่ทำรายการบนสลิป,
  "monthText": "ชื่อเดือนตามที่พิมพ์อยู่บนสลิปเป๊ะๆ เช่น ต.ค. หรือ ธ.ค. หรือ ตุลาคม ห้ามแปลงเป็นเลข ถ้าอ่านไม่ได้ให้เป็น null",
  "yearText": "ปีตามที่พิมพ์อยู่บนสลิปเป๊ะๆ เช่น 69 หรือ 2569 ห้ามแปลงปี ถ้าอ่านไม่ได้ให้เป็น null",
  "recipientName": "ชื่อบุคคล ชื่อร้าน หรือชื่อบริษัทฝั่งผู้รับโอน (ไปยัง / To / ผู้รับเงิน) เท่านั้น ห้ามเอาชื่อผู้โอน (จาก / From) ห้ามใส่เลขบัญชี xxx-x-x1234-x หรือชื่อธนาคาร ถ้าไม่มีหรืออ่านไม่ได้ให้เป็น null",
  "note": "เฉพาะข้อความที่คนโอนพิมพ์เองในช่องบันทึกช่วยจำ/หมายเหตุ/ข้อความถึงผู้รับ ถ้าไม่มีให้เป็น null",
  "suggestedCategory": "เลือก 1 หมวดจากลิสต์นี้: ${EXPENSE_CATEGORIES.join(", ")} — ดูจากหมายเหตุและชื่อร้านผู้รับโอน เช่น 'ซื้อผัก' 'ร้านหมู' 'แม็คโคร' → วัตถุดิบ, 'แก๊ส' → ค่าแก๊ส, 'ส่วนตัว' → ส่วนตัว, 'น้ำมัน' → ค่าเดินทาง ถ้าไม่มั่นใจให้เป็น null (ห้ามเดามั่ว)"
}

ตำแหน่งช่องหมายเหตุของแอปธนาคารไทยที่พบบ่อย (ต้องมองหาให้ครบ):
- K PLUS (กสิกรไทย): ช่อง "บันทึกช่วยจำ" อยู่ด้านล่างสุด ใต้เลขที่รายการ (ตัวหนังสือมักเล็กและสีเทา)
- SCB EASY (ไทยพาณิชย์): ช่อง "บันทึกช่วยจำ" หรือ "หมายเหตุ" อยู่ด้านล่าง ใต้ยอดเงินและค่าธรรมเนียม
- Krungthai NEXT (กรุงไทย): ช่อง "บันทึกช่วยจำ" อยู่ส่วนล่างของสลิป
- กรุงเทพ (BBL) / กรุงศรี (KMA) / ttb touch: ช่อง "บันทึกช่วยจำ" หรือ "หมายเหตุ" อยู่ด้านล่าง
- ออมสิน (MyMo) / TrueMoney: ช่อง "ข้อความถึงผู้รับ" หรือ "หมายเหตุ" หรือ "บันทึกช่วยจำ"

กติกาสำคัญ:
- "note" ต้องเอาเฉพาะข้อความที่คนพิมพ์เองเท่านั้น ตัดคำป้ายหัวข้ออย่าง "บันทึกช่วยจำ:" หรือ "หมายเหตุ:" ออก และห้ามเอาข้อความของแอป เช่น "สแกนตรวจสอบสลิป", "แชร์", "บันทึกภาพ", "ค่าธรรมเนียม", "รหัสอ้างอิง", "เลขที่รายการ" มาใส่
- "recipientName" แยกออกมาต่างหาก ห้ามเอาชื่อผู้รับโอนไปใส่ใน "note"
- ถ้าหมายเหตุพิมพ์ผิดหรืออ่านยาก ให้แก้เป็นคำที่ถูกต้อง เช่น สวนตัว → ส่วนตัว, วตถุดิบ → วัตถุดิบ, แกส → แก๊ส, ค่าดินทาง → ค่าเดินทาง`;
}

async function callGeminiWithRetry(
  imageBase64: string,
  safeMime: string,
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
    maxOutputTokens: 2048,
  };
  // ปิด thinking token เฉพาะรุ่น Gemini 2.5 เพื่อให้ตอบเร็วและไม่กินโควต้า token ของ JSON
  if (model.toLowerCase().startsWith("gemini-2.5")) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const payload = JSON.stringify({
    contents: [
      {
        parts: [
          { inlineData: { mimeType: safeMime, data: imageBase64 } },
          { text: prompt },
        ],
      },
    ],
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
          "ส่งรูปถี่เกินโควต้าต่อนาทีของ AI ฟรี ระบบลองใหม่ให้แล้วแต่ยังเต็มอยู่ รอประมาณ 15-20 วินาทีแล้วลองกดใหม่อีกครั้งนะครับ",
      };
    }

    const aiData = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      const reason = aiData?.error?.message ?? `HTTP ${aiRes.status}`;
      return {
        ok: false,
        status: 502,
        error: "AI (Gemini) อ่านสลิปไม่สำเร็จ: " + reason,
      };
    }

    const parts: { text?: string; thought?: boolean }[] =
      aiData?.candidates?.[0]?.content?.parts ?? [];
    const rawText = parts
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
  imageBase64: string,
  safeMime: string,
  prompt: string
): Promise<AiCallResult> {
  const apiKey = process.env.ANTHROPIC_API_KEY!.trim();
  const model = getClaudeModel();

  const payload = JSON.stringify({
    model,
    max_tokens: 500,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: { type: "base64", media_type: safeMime, data: imageBase64 },
          },
          { type: "text", text: prompt },
        ],
      },
    ],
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
        error: "ระบบ AI กำลังใช้งานหนาแน่น รอประมาณ 15 วินาทีแล้วลองกดใหม่อีกครั้งนะครับ",
      };
    }

    const aiData = await aiRes.json().catch(() => null);
    if (!aiRes.ok) {
      const reason = aiData?.error?.message ?? "AI ไม่ตอบกลับ";
      return {
        ok: false,
        status: 502,
        error: "AI (Claude) อ่านสลิปไม่สำเร็จ: " + reason,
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

function parseAiJson(rawText: string): SlipAiRawResult {
  try {
    const cleaned = rawText.replace(/```json|```/gi, "").trim();
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    const slice =
      firstBrace !== -1 && lastBrace > firstBrace
        ? cleaned.slice(firstBrace, lastBrace + 1)
        : cleaned;
    const obj = JSON.parse(slice);
    return obj && typeof obj === "object" ? (obj as SlipAiRawResult) : {};
  } catch {
    return {};
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireOwner(req);
  if (!auth.ok) return auth.response;

  const supabase = getAdmin();

  try {
    const { imageBase64, mimeType } = await req.json();
    if (!imageBase64 || typeof imageBase64 !== "string") {
      return NextResponse.json(
        { error: "ไม่มีรูปส่งมา" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const safeMime = ALLOWED_MIME_TYPES.has(mimeType) ? mimeType : "image/jpeg";
    const buffer = Buffer.from(imageBase64, "base64");
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      return NextResponse.json(
        { error: "ขนาดไฟล์รูปไม่ถูกต้อง (ต้องไม่เกิน 10 MB)" },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const selection = selectAiProvider();
    if (!selection.provider) {
      return NextResponse.json(
        { error: selection.error ?? "ยังไม่ได้ตั้งค่าคีย์ AI อ่านสลิป" },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    // 1) เก็บรูปไว้ใน Supabase Storage แบบส่วนตัว (เก็บเฉพาะชื่อไฟล์ ไม่ใช้ public URL)
    const ext = getSlipExtFromMimeType(safeMime);
    const randomSuffix = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
    const fileName = `slip-${Date.now()}-${randomSuffix}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from("expense-slips")
      .upload(fileName, buffer, { contentType: safeMime });

    if (uploadError) {
      return NextResponse.json(
        { error: "อัปโหลดรูปไม่สำเร็จ: " + uploadError.message },
        { status: 500, headers: NO_CACHE_HEADERS }
      );
    }

    const slipImageUrl = fileName;

    // 2) เรียก AI อ่านสลิป (ค่าเริ่มต้นเป็น Google Gemini แผนฟรี พร้อมระบบลองใหม่อัตโนมัติกันชนลิมิต)
    const today = todayBangkok();
    const prompt = buildSlipPrompt(today);

    const aiResult =
      selection.provider === "gemini"
        ? await callGeminiWithRetry(imageBase64, safeMime, prompt)
        : await callClaudeWithRetry(imageBase64, safeMime, prompt);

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

    // 3) เทียบชื่อผู้รับโอนกับรายการ "เจ้าประจำ" ที่ร้านเคยบันทึกไว้
    const remembered = await findRememberedRecipientOnServer(
      supabase,
      typeof parsed.recipientName === "string" ? parsed.recipientName : null
    );

    const resolved = resolveSlipMetadata(parsed, today, remembered);

    return NextResponse.json(
      {
        amount: resolved.amount,
        date: resolved.date,
        dateWarning: resolved.dateWarning,
        note: resolved.note,
        rawAiNote: resolved.rawAiNote,
        recipientName: resolved.recipientName,
        suggestedCategory: resolved.suggestedCategory,
        matchedRecipient: resolved.matchedRecipient,
        slipImageUrl,
        aiProvider: aiResult.provider,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: "อ่านสลิปไม่สำเร็จ ลองใหม่อีกครั้ง" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
