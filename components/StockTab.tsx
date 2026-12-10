"use client";

import { useEffect, useRef, useState } from "react";

type StockItem = {
  id: string;
  category: string;
  name: string;
  count_method: "level" | "count";
  unit: string | null;
  min_value: number | null;
  target_value: number | null;
  level_value: string | null;
  level_scale: "stock" | "reserve";
  count_value: number | null;
  status: string;
  photo_url: string | null;
  last_checked_at: string | null;
  checked_by: string | null;
};

const CATEGORY_ORDER = [
  "เนื้อสัตว์",
  "ผัก",
  "ของแห้ง",
  "แช่เย็น",
  "แช่แข็ง",
  "เครื่องปรุง",
  "แพคเกจจิ้ง",
  "ของใช้อื่นๆ"
];

const LEVELS_STOCK = ["เยอะ", "ครึ่ง", "ใกล้หมด", "หมด"];
const LEVELS_RESERVE = ["มีสำรอง", "ไม่มีสำรอง", "ใกล้หมด", "หมด"];
const FILTERS = ["ทั้งหมด", "ยังไม่เช็ค", "เฝ้าดู", "ใกล้หมด"] as const;
type Filter = (typeof FILTERS)[number];

const FILTER_STYLES: Record<
  Filter,
  { dotBg: string; dotBorder: string; activeText: string; activeLine: string }
> = {
  "ทั้งหมด": {
    dotBg: "#4ade80",
    dotBorder: "#16a34a",
    activeText: "#B85A1F",
    activeLine: "#E8792F"
  },
  "ยังไม่เช็ค": {
    dotBg: "#d1d5db",
    dotBorder: "#9ca3af",
    activeText: "#4b5563",
    activeLine: "#6b7280"
  },
  "เฝ้าดู": {
    dotBg: "#facc15",
    dotBorder: "#ca8a04",
    activeText: "#854d0e",
    activeLine: "#eab308"
  },
  "ใกล้หมด": {
    dotBg: "#f87171",
    dotBorder: "#dc2626",
    activeText: "#b91c1c",
    activeLine: "#ef4444"
  }
};

type StatusColors = { bg: string; border: string; text: string };

function statusColors(status: string): StatusColors {
  switch (status) {
    case "ปกติ":
      return { bg: "#dcfce7", border: "#4ade80", text: "#166534" };
    case "เฝ้าดู":
      return { bg: "#fef9c3", border: "#facc15", text: "#854d0e" };
    case "ใกล้หมด":
      return { bg: "#ffedd5", border: "#fb923c", text: "#9a3412" };
    case "หมด":
      return { bg: "#fee2e2", border: "#f87171", text: "#991b1b" };
    default:
      return { bg: "#f9fafb", border: "#e5e7eb", text: "#374151" };
  }
}

function bangkokDateStr(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(d);
}

function isCheckedToday(lastCheckedAt: string | null): boolean {
  if (!lastCheckedAt) return false;
  return bangkokDateStr(new Date(lastCheckedAt)) === bangkokDateStr(new Date());
}

function resolvePhotoUrl(url: string | null): string | null {
  if (!url) return null;
  // ถ้าเป็นลิงก์ Google Drive แบบเก่า ให้แปลงเป็นลิงก์ thumbnail
  const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/) || url.match(/id=([a-zA-Z0-9_-]+)/);
  if (match) {
    return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w200`;
  }
  // ถ้าไม่ใช่ลิงก์ Drive (เช่นลิงก์จาก Supabase Storage) ใช้ตรงๆ ได้เลย
  return url;
}

function StockThumb({ url, name }: { url: string | null; name: string }) {
  const [error, setError] = useState(false);
  const src = !error ? resolvePhotoUrl(url) : null;

  if (!src) {
    return (
      <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-lg bg-forest/10 text-lg">
        📦
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      width={48}
      height={48}
      onError={() => setError(true)}
      className="h-12 w-12 flex-shrink-0 rounded-lg bg-forest/5 object-cover"
    />
  );
}

export default function StockTab() {
  const [items, setItems] = useState<StockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState<string>("ทั้งหมด");
  const [activeFilter, setActiveFilter] = useState<Filter>("ทั้งหมด");
  const [notifying, setNotifying] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  async function loadItems() {
    try {
      const res = await fetch("/api/stock", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.items) {
        setItems((prev) => {
          const prevMap = new Map(prev.map((it) => [it.id, it]));
          return (data.items as StockItem[]).map((it) =>
            pendingIdsRef.current.has(it.id) ? prevMap.get(it.id) ?? it : it
          );
        });
      }
    } catch (err) {
      // ignore, will retry on next load
    } finally {
      setLoading(false);
    }
  }

  const editingIdRef = useRef<string | null>(null);
  const pendingIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    editingIdRef.current = editingId;
  }, [editingId]);

  useEffect(() => {
    loadItems();
    const interval = setInterval(() => {
      // ถ้าพนักงานกำลังพิมพ์จำนวนอยู่ ข้ามรอบนี้ไปก่อน กันข้อมูลที่พิมพ์ค้างหาย
      if (!editingIdRef.current) loadItems();
    }, 7000);
    return () => clearInterval(interval);
  }, []);

  // อัปเดตหน้าจอทันที (optimistic) แล้วค่อยยิง request ไปเบื้องหลัง ไม่ต้องรอ
  function updateItem(id: string, action: string, value: any) {
    const prevItem = items.find((it) => it.id === id);
    pendingIdsRef.current.add(id);
    const nowIso = new Date().toISOString();
    let computedStatus = "";

    setItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;

        if (action === "confirm") {
          return { ...it, last_checked_at: nowIso };
        }

        if (action === "set_level") {
          const map: Record<string, string> = {
            เยอะ: "ปกติ",
            มีสำรอง: "ปกติ",
            ครึ่ง: "เฝ้าดู",
            ไม่มีสำรอง: "เฝ้าดู",
            ใกล้หมด: "ใกล้หมด",
            หมด: "หมด"
          };
          computedStatus = map[value] || it.status;
          return { ...it, level_value: value, status: computedStatus, last_checked_at: nowIso };
        }

        const newCount =
          action === "delta" ? Math.max(0, (it.count_value ?? 0) + value) : Math.max(0, Number(value));
        computedStatus =
          newCount <= 0 ? "หมด" : it.min_value !== null && newCount <= it.min_value ? "ใกล้หมด" : "ปกติ";
        return { ...it, count_value: newCount, status: computedStatus, last_checked_at: nowIso };
      })
    );

    // ยิงไปเซิร์ฟเวอร์เบื้องหลัง — เช็คผลจริงด้วย ถ้าพลาดจะดีดกลับ + แจ้งเตือน
    fetch("/api/stock/update", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action, value })
    })
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          if (prevItem) {
            setItems((prev) => prev.map((it) => (it.id === id ? prevItem : it)));
          }
          alert("บันทึกไม่สำเร็จ: " + (data.error || `HTTP ${res.status}`));
        }
        setTimeout(() => pendingIdsRef.current.delete(id), 3000);
      })
      .catch(() => {
        if (prevItem) {
          setItems((prev) => prev.map((it) => (it.id === id ? prevItem : it)));
        }
        alert("บันทึกไม่สำเร็จ: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
        setTimeout(() => pendingIdsRef.current.delete(id), 3000);
      });
  }

  function startEdit(item: StockItem) {
    setEditingId(item.id);
    setEditValue(String(item.count_value ?? 0));
  }

  function commitEdit(id: string) {
    const num = Number(editValue);
    if (!Number.isNaN(num)) {
      updateItem(id, "set_count", num);
    }
    setEditingId(null);
  }

  async function sendNotify() {
    setNotifying(true);
    try {
      const res = await fetch("/api/stock/notify", { method: "POST" });
      const data = await res.json();
      if (res.ok) {
        alert(`ส่งแจ้งเตือนไป Discord แล้ว (${data.count} รายการ)`);
      } else {
        alert("ส่งไม่สำเร็จ: " + (data.error || ""));
      }
    } catch (err) {
      alert("ส่งไม่สำเร็จ");
    } finally {
      setNotifying(false);
    }
  }

  const categories = [
    "ทั้งหมด",
    ...CATEGORY_ORDER.filter((c) => items.some((it) => it.category === c))
  ];

  const watchCount = items.filter((it) => it.status === "เฝ้าดู").length;
  const lowCount = items.filter((it) => it.status === "ใกล้หมด" || it.status === "หมด").length;
  const uncheckedCount = items.filter((it) => !isCheckedToday(it.last_checked_at)).length;

  const filterCounts: Record<Filter, number> = {
    "ทั้งหมด": items.length,
    "ยังไม่เช็ค": uncheckedCount,
    "เฝ้าดู": watchCount,
    "ใกล้หมด": lowCount
  };

  const visibleItems = items.filter((it) => {
    if (activeCategory !== "ทั้งหมด" && it.category !== activeCategory) return false;
    if (activeFilter === "ยังไม่เช็ค" && isCheckedToday(it.last_checked_at)) return false;
    if (activeFilter === "เฝ้าดู" && it.status !== "เฝ้าดู") return false;
    if (activeFilter === "ใกล้หมด" && it.status !== "ใกล้หมด" && it.status !== "หมด") return false;
    return true;
  });

  if (loading) {
    return <p className="text-ink/50">กำลังโหลดข้อมูลสต็อก...</p>;
  }

  return (
    <div>
      {/* แถบกรอง 4 ช่องเท่ากัน สมมาตรเต็มความกว้างจอ พร้อมจุดสีทุกหัวข้อ */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          gap: 2,
          marginBottom: 16,
          borderBottom: "1px solid #E8792F22"
        }}
      >
        {FILTERS.map((f) => {
          const isActive = activeFilter === f;
          const st = FILTER_STYLES[f];
          const count = filterCounts[f];
          return (
            <button
              key={f}
              onClick={() => setActiveFilter(f)}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
                padding: "8px 2px 9px",
                background: "none",
                border: "none",
                borderBottomWidth: 3,
                borderBottomStyle: "solid",
                borderBottomColor: isActive ? st.activeLine : "transparent",
                color: isActive ? st.activeText : "#3A2A1877"
              }}
            >
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 12.5,
                  fontWeight: 700,
                  whiteSpace: "nowrap"
                }}
              >
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: 9999,
                    backgroundColor: st.dotBg,
                    border: `1px solid ${st.dotBorder}`,
                    flexShrink: 0
                  }}
                />
                <span>{f}</span>
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: isActive ? 700 : 500,
                  opacity: isActive ? 0.95 : 0.65
                }}
              >
                ({count})
              </span>
            </button>
          );
        })}
      </div>

      {activeFilter === "ใกล้หมด" && lowCount > 0 && (
        <button
          onClick={sendNotify}
          disabled={notifying}
          style={{ backgroundColor: "#8B3A2B" }}
          className="mb-4 rounded-full px-4 py-2 text-sm font-medium text-white"
        >
          {notifying ? "กำลังส่ง..." : `🔔 ส่งแจ้งเตือน ${lowCount} รายการไป Discord`}
        </button>
      )}

      {/* แถบหมวดหมู่ */}
      <div
        style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10, marginBottom: 16 }}
      >
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setActiveCategory(cat)}
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              borderRadius: 9999,
              border: "1px solid",
              padding: "12px 8px",
              fontSize: 14,
              fontWeight: 600,
              ...(activeCategory === cat
                ? { borderColor: "#E8792F", backgroundColor: "#E8792F", color: "#FCEFC0" }
                : { borderColor: "#E8792F33", backgroundColor: "#ffffff", color: "#B85A1F" })
            }}
          >
            {cat}
          </button>
        ))}
      </div>

      {visibleItems.length === 0 && (
        <p className="text-ink/50">ไม่มีรายการในหมวดนี้</p>
      )}

      <div className="space-y-3">
        {visibleItems.map((item) => {
          const checked = isCheckedToday(item.last_checked_at);
          const colors = statusColors(item.status);

          return (
            <div
              key={item.id}
              className="rounded-xl border p-3 transition-colors"
              style={{
                backgroundColor: checked ? colors.bg : "#ffffff",
                borderColor: checked ? colors.border : "#e5e7eb"
              }}
            >
              <div className="flex items-start gap-3">
                <StockThumb url={item.photo_url} name={item.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{item.name}</p>
                  <p className="text-xs text-ink/40">{item.category}</p>
                </div>
                <div className="flex flex-shrink-0 flex-col items-end gap-3 pr-1">
                  {checked ? (
                    <span
                      className="rounded-full border-2 px-3.5 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: colors.bg,
                        borderColor: colors.border,
                        color: colors.text
                      }}
                    >
                      {item.status}
                    </span>
                  ) : (
                    <span className="rounded-full border-2 border-gray-300 bg-gray-100 px-3.5 py-1.5 text-xs font-medium text-gray-500">
                      ยังไม่เช็ค
                    </span>
                  )}
                  <button
                    onClick={() => updateItem(item.id, "confirm", null)}
                    className="rounded-full border border-forest/30 bg-forest/5 px-3 py-1 text-xs font-medium text-forestDark"
                  >
                    ✓ ยืนยัน
                  </button>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-2">
                {item.count_method === "level" ? (
                  <div className="flex flex-wrap gap-1">
                    {(item.level_scale === "reserve" ? LEVELS_RESERVE : LEVELS_STOCK).map((lv) => (
                      <button
                        key={lv}
                        onClick={() => updateItem(item.id, "set_level", lv)}
                        className={`rounded-full border px-3 py-1 text-xs ${
                          item.level_value === lv
                            ? "border-forest bg-forest text-sand"
                            : "border-forest/20 text-ink/60"
                        }`}
                      >
                        {lv}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => updateItem(item.id, "delta", -1)}
                      className="h-8 w-8 rounded-full border border-forest/20 text-lg text-forestDark"
                    >
                      −
                    </button>

                    {editingId === item.id ? (
                      <input
                        type="number"
                        autoFocus
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onBlur={() => commitEdit(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") commitEdit(item.id);
                        }}
                        className="w-16 rounded-lg border border-forest/30 px-1 py-0.5 text-center text-sm"
                      />
                    ) : (
                      <button
                        onClick={() => startEdit(item)}
                        className="w-16 rounded-lg border border-transparent text-center text-sm text-ink underline decoration-dotted"
                      >
                        {item.count_value ?? 0} {item.unit}
                      </button>
                    )}

                    <button
                      onClick={() => updateItem(item.id, "delta", 1)}
                      className="h-8 w-8 rounded-full border border-forest/20 text-lg text-forestDark"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              {checked && item.checked_by && (
                <p
                  className="mt-1 text-right text-ink/30"
                  style={{ fontSize: "9px" }}
                >
                  เช็คโดย {item.checked_by}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
