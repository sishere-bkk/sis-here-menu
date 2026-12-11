"use client";

import { useCallback, useEffect, useState, type ReactNode, Component } from "react";
import {
  buildExpensesCsv,
  buildMonthlyAccountingCsv,
  buildYearlyAccountingCsv,
  type AccountingMonthlyReport,
  type AccountingYearlyReport,
  type ExpenseCsvRow,
} from "../lib/csvExport";

const CHANNEL_LABELS: Record<string, string> = {
  online_menu: "เมนูออนไลน์",
  store: "หน้าร้าน",
  grab: "Grab",
  lineman: "LINE MAN",
};

const EXPENSE_CATEGORY_COLORS: Record<string, string> = {
  "วัตถุดิบ": "#8B3A2B",
  "ค่าแรง": "#E8792F",
  "ค่าแก๊ส": "#B85A1F",
  "ค่าบรรจุภัณฑ์": "#C9962F",
  "ค่าซ่อมอุปกรณ์": "#6B8E4E",
  "ค่าเดินทาง": "#4E7A8E",
  "อื่นๆ": "#C9C2B4",
};
const EXPENSE_COLOR_FALLBACK = "#A89F91";
const PERSONAL_CATEGORY = "ส่วนตัว";

type UnreconciledDeliverySummary = {
  totalCount: number;
  totalAmount: number;
  byChannel?: {
    grab?: { count: number; amount: number };
    lineman?: { count: number; amount: number };
  };
};

type Summary = {
  totalSales: number;
  orderCount: number;
  avgOrderValue: number;
  byChannel: Record<string, number>;
  topItems: [string, number][];
  totalItemQty: number;
  allTimeByChannel: Record<string, number>;
  allTimeTotalSales: number;
  orderDetails: {
    id: number;
    channel: string;
    totalAmount: number;
    createdAt: string;
    platformOrderNo: string | null;
    orderType: string | null;
    tableNumber: string | null;
  }[];
  unreconciledDeliveryThisMonth?: UnreconciledDeliverySummary;
};

type DailySale = { date: string; label: string; total: number; fee?: number };

type IncomeMonthlyItem = {
  month: string;
  label: string;
  incomeTotal: number;
  feeTotal: number;
  rawFeeTotal?: number;
  thaiChuayThaiTotal?: number;
  orderCount: number;
};

type ExpenseMonthlyItem = {
  month: string;
  label: string;
  businessTotal: number;
  personalTotal: number;
};

type Trends = {
  dailySales: DailySale[];
  thisWeekTotal: number;
  lastWeekTotal: number;
  weekChangePct: number | null;
  thisMonthTotal: number;
  lastMonthSamePeriodTotal: number;
  monthChangePct: number | null;
  monthCompareDayCount: number;
  weekByChannel: Record<string, number>;
  monthByChannel: Record<string, number>;
  todayFee?: number;
  thisWeekFee?: number;
  lastWeekFee?: number;
  thisMonthFee?: number;
  lastMonthSamePeriodFee?: number;
  thisMonthThaiChuayThai?: number;
  monthlyHistory?: IncomeMonthlyItem[];
};

type TopItemsData = {
  topWeekItems: [string, number][];
  topMonthItems: [string, number][];
  bottomMonthItems: [string, number][];
  zeroSoldCount: number;
  monthDayCount: number;
  totalWeekQty: number;
  totalMonthQty: number;
  availableMonths?: { value: string; label: string }[];
};

type ExpenseEntry = {
  id: number;
  expense_date: string;
  amount: number;
  category: string;
  note: string | null;
  source: string;
};

type ExpenseSummary = {
  todayTotal: number;
  todayCount: number;
  todayEntries: ExpenseEntry[];
  allTimeTotal: number;
  allTimeByCategory: Record<string, number>;
};

type ExpenseTrends = {
  dailyExpenses: DailySale[];
  thisWeekTotal: number;
  lastWeekTotal: number;
  weekChangePct: number | null;
  thisMonthTotal: number;
  lastMonthSamePeriodTotal: number;
  monthChangePct: number | null;
  monthCompareDayCount: number;
  weekByCategory: Record<string, number>;
  monthByCategory: Record<string, number>;
  personalTodayTotal?: number;
  personalThisWeekTotal?: number;
  personalThisMonthTotal?: number;
  personalLastMonthTotal?: number;
  monthlyHistory?: ExpenseMonthlyItem[];
};

const ITEM_PIE_COLORS = ["#8B3A2B", "#E8792F", "#B85A1F", "#F2B705", "#3A2A18"];
const OTHERS_COLOR = "#C9C2B4";
const CHANNEL_COLORS: Record<string, string> = {
  online_menu: "#E8792F",
  store: "#8B3A2B",
  grab: "#0F6B3D",
  lineman: "#16A34A",
};

class DashboardErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div style={{ borderRadius: 16, border: "1px solid #D6282833", backgroundColor: "#FCEAEA", padding: 16 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>
            หน้านี้มีปัญหา — คัดลอกข้อความด้านล่างนี้ส่งไปดูได้เลย
          </p>
          <pre style={{ fontSize: 11, color: "#3A2A18", whiteSpace: "pre-wrap", wordBreak: "break-word", margin: 0 }}>
            {String(this.state.error.stack || this.state.error.message || this.state.error)}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function DashboardTab() {
  const [mainTab, setMainTab] = useState<"income" | "menu" | "expense" | "compare">("income");

  const tabs: { id: "income" | "menu" | "expense" | "compare"; icon: string; label: string }[] = [
    { id: "income", icon: "📈", label: "รายรับ" },
    { id: "menu", icon: "🍽️", label: "เมนู" },
    { id: "expense", icon: "📉", label: "รายจ่าย" },
    { id: "compare", icon: "⚖️", label: "เปรียบเทียบ" },
  ];

  return (
    <div>
      <div
        className="bg-forest/10"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)",
          gap: 4,
          marginBottom: 16,
          borderRadius: 16,
          padding: 4,
        }}
      >
        {tabs.map((t) => {
          const active = mainTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setMainTab(t.id)}
              className={active ? "bg-forest text-sand shadow-sm" : "text-forestDark/60"}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
                borderRadius: 12,
                padding: "8px 4px",
                fontSize: 11.5,
                fontWeight: 600,
                border: "none",
                whiteSpace: "nowrap",
              }}
            >
              <span style={{ fontSize: 15, lineHeight: 1 }}>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <DashboardErrorBoundary>
        {mainTab === "income" && <IncomeDashboard />}
        {mainTab === "menu" && <MenuDashboard />}
        {mainTab === "expense" && <ExpenseDashboard />}
        {mainTab === "compare" && <CompareDashboard />}
      </DashboardErrorBoundary>
    </div>
  );
}

function IncomeDashboard() {
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [trends, setTrends] = useState<Trends | null>(null);
  const [trendsLoading, setTrendsLoading] = useState(true);
  const [showOrderDetail, setShowOrderDetail] = useState(false);

  useEffect(() => {
    function load() {
      fetch("/api/dashboard-summary", { cache: "no-store" })
        .then((res) => res.json())
        .then((json) => {
          if (!json?.error) setData(json);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    function loadTrends() {
      fetch("/api/dashboard-trends", { cache: "no-store" })
        .then((res) => res.json())
        .then((json) => {
          if (!json?.error) setTrends(json);
          setTrendsLoading(false);
        })
        .catch(() => setTrendsLoading(false));
    }
    loadTrends();
    const interval = setInterval(loadTrends, 30000);
    return () => clearInterval(interval);
  }, []);

  if (loading) return <p className="text-ink/50">กำลังโหลด...</p>;
  if (!data) return <p className="text-ink/50">โหลดข้อมูลไม่สำเร็จ</p>;

  return (
    <div>
      <div className="mb-4 flex gap-3">
        <Card label="ยอดขายวันนี้" value={`${data.totalSales.toLocaleString()} บาท`} onClick={() => setShowOrderDetail(true)} />
        <Card label="Order วันนี้" value={`${data.orderCount}`} onClick={() => setShowOrderDetail(true)} />
        <Card label="เฉลี่ย/บิล วันนี้" value={`${data.avgOrderValue.toFixed(0)} บาท`} onClick={() => setShowOrderDetail(true)} />
      </div>
      <p style={{ marginTop: -8, marginBottom: 16, fontSize: 11, color: "#3A2A18", opacity: 0.4 }}>
        แตะกล่องด้านบนเพื่อดูว่ายอดวันนี้มาจากบิลไหนบ้าง
      </p>

      {showOrderDetail && (
        <OrderDetailModal data={data} onClose={() => setShowOrderDetail(false)} />
      )}

      <Section icon="📈" title="ยอดขายย้อนหลัง 7 วัน">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && !trends && (
          <p className="text-xs text-ink/40">โหลดข้อมูลไม่สำเร็จ</p>
        )}
        {trends && <DailyBarChart days={trends.dailySales} barColor="#8B3A2B" todayColor="#E8792F" />}

        {trends && (
          <div className="mt-3 flex gap-3">
            <CompareCard
              label="สัปดาห์นี้ (7 วันล่าสุด)"
              current={trends.thisWeekTotal}
              previous={trends.lastWeekTotal}
              pct={trends.weekChangePct}
              previousLabel="สัปดาห์ก่อน"
              goodDirection="up"
            />
            <CompareCard
              label={`เดือนนี้ (${trends.monthCompareDayCount} วันแรก)`}
              current={trends.thisMonthTotal}
              previous={trends.lastMonthSamePeriodTotal}
              pct={trends.monthChangePct}
              previousLabel={`เดือนก่อน (${trends.monthCompareDayCount} วันแรกเท่ากัน)`}
              goodDirection="up"
            />
          </div>
        )}
      </Section>

      <Section icon="🛍️" title="ยอดขายแยกตามช่องทาง" subtitle="ยอดสะสมทั้งหมด">
        {Object.keys(data.allTimeByChannel ?? {}).length === 0 && <Empty />}
        {Object.entries(data.allTimeByChannel ?? {}).map(([ch, amount]) => (
          <BarRow
            key={ch}
            label={CHANNEL_LABELS[ch] ?? ch}
            value={amount}
            max={data.allTimeTotalSales || 1}
            display={`${amount.toLocaleString()} บาท`}
          />
        ))}
        {Object.keys(data.allTimeByChannel ?? {}).length > 0 && (
          <div className="mt-3">
            <DonutChart
              segments={Object.entries(data.allTimeByChannel ?? {}).map(([ch, amount]) => ({
                label: CHANNEL_LABELS[ch] ?? ch,
                value: amount,
                color: CHANNEL_COLORS[ch] ?? OTHERS_COLOR,
              }))}
            />
          </div>
        )}
      </Section>

      <Section icon="🛍️" title="ยอดขายแยกตามช่องทาง สัปดาห์นี้">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && trends && Object.keys(trends.weekByChannel ?? {}).length === 0 && <Empty />}
        {!trendsLoading &&
          trends &&
          Object.entries(trends.weekByChannel ?? {}).map(([ch, amount]) => (
            <BarRow
              key={ch}
              label={CHANNEL_LABELS[ch] ?? ch}
              value={amount}
              max={trends.thisWeekTotal || 1}
              display={`${amount.toLocaleString()} บาท`}
            />
          ))}
      </Section>

      <Section icon="🛍️" title="ยอดขายแยกตามช่องทาง เดือนนี้">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && trends && Object.keys(trends.monthByChannel ?? {}).length === 0 && <Empty />}
        {!trendsLoading &&
          trends &&
          Object.entries(trends.monthByChannel ?? {}).map(([ch, amount]) => (
            <BarRow
              key={ch}
              label={CHANNEL_LABELS[ch] ?? ch}
              value={amount}
              max={trends.thisMonthTotal || 1}
              display={`${amount.toLocaleString()} บาท`}
            />
          ))}
      </Section>
    </div>
  );
}

function MenuDashboard() {
  const [topItemsData, setTopItemsData] = useState<TopItemsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    function loadTopItems() {
      fetch("/api/dashboard-top-items", { cache: "no-store" })
        .then((res) => res.json())
        .then((json) => {
          if (json && json.error) {
            setLoadError(String(json.error));
          } else {
            setTopItemsData(json);
            setSelectedMonth((prev) => prev || json.availableMonths?.[0]?.value || "all");
          }
          setLoading(false);
        })
        .catch((err) => {
          setLoadError(String(err));
          setLoading(false);
        });
    }
    loadTopItems();
    const interval = setInterval(loadTopItems, 30000);
    return () => clearInterval(interval);
  }, []);

  async function handleDownloadMenuSales() {
    setDownloading(true);
    setDownloadError(null);
    const scope = selectedMonth || "all";
    try {
      const res = await fetch(`/api/dashboard-top-items?export=1&month=${encodeURIComponent(scope)}`, {
        cache: "no-store",
      });
      const payload = await res.json();
      if (!res.ok || payload?.error) {
        setDownloadError(String(payload?.error || "โหลดข้อมูลไม่สำเร็จ"));
        return;
      }
      const suffix = scope === "all" ? `ทั้งหมด-${todayBangkokDateStr()}` : scope;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sishere-ยอดขายเมนู-${suffix}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(String(err));
    } finally {
      setDownloading(false);
    }
  }

  if (loading) return <p className="text-ink/50">กำลังโหลด...</p>;
  if (loadError) {
    return (
      <div style={{ borderRadius: 16, border: "1px solid #D6282833", backgroundColor: "#FCEAEA", padding: 16 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>โหลดข้อมูลเมนูไม่สำเร็จ</p>
        <p style={{ fontSize: 12, color: "#3A2A18" }}>{loadError}</p>
      </div>
    );
  }
  if (!topItemsData) return <p className="text-ink/50">โหลดข้อมูลไม่สำเร็จ</p>;

  const months = topItemsData.availableMonths ?? [];

  return (
    <div>
      <Section icon="🔥" title="เมนูขายดี Top 5 สัปดาห์นี้" subtitle="ไม่รวมหมวดเครื่องดื่ม">
        <TopItemsList items={topItemsData.topWeekItems} unit="ชิ้น" />
        {(topItemsData.topWeekItems ?? []).length > 0 && (
          <div className="mt-3">
            <ItemPie items={topItemsData.topWeekItems} totalQty={topItemsData.totalWeekQty} />
          </div>
        )}
      </Section>

      <Section icon="🔥" title="เมนูขายดี Top 5 เดือนนี้" subtitle="ไม่รวมหมวดเครื่องดื่ม">
        <TopItemsList items={topItemsData.topMonthItems} unit="ชิ้น" />
        {(topItemsData.topMonthItems ?? []).length > 0 && (
          <div className="mt-3">
            <ItemPie items={topItemsData.topMonthItems} totalQty={topItemsData.totalMonthQty} />
          </div>
        )}
      </Section>

      <Section
        icon="📉"
        title="เมนูขายน้อยสุด Top 5 เดือนนี้"
        subtitle={
          "ไม่รวมหมวดเครื่องดื่ม" +
          (topItemsData.zeroSoldCount > 0
            ? ` • มีเมนูขาย 0 ชิ้นเดือนนี้ทั้งหมด ${topItemsData.zeroSoldCount} รายการ`
            : "")
        }
      >
        <TopItemsList items={topItemsData.bottomMonthItems} unit="ชิ้น" />
      </Section>

      <Section
        icon="⬇️"
        title="ดาวน์โหลดข้อมูลยอดขายเมนู (ไปคุยกับ AI)"
        subtitle="ได้ไฟล์ .json ครบทุกเมนู (ทั้งอาหารและเครื่องดื่ม) แนบถาม AI วิเคราะห์ต่อได้เลย"
      >
        <div style={{ marginBottom: 12 }}>
          <label
            htmlFor="menu-export-month"
            style={{ display: "block", fontSize: 12, color: "#3A2A18", opacity: 0.7, marginBottom: 6 }}
          >
            เลือกช่วงข้อมูลที่ต้องการดาวน์โหลด
          </label>
          <select
            id="menu-export-month"
            value={selectedMonth || "all"}
            onChange={(e) => setSelectedMonth(e.target.value)}
            style={{
              width: "100%",
              maxWidth: "100%",
              boxSizing: "border-box",
              borderRadius: 12,
              border: "1px solid #8B3A2B44",
              backgroundColor: "#FAF7F2",
              padding: "10px 12px",
              fontSize: 14,
              color: "#3A2A18",
            }}
          >
            {months.map((m, idx) => (
              <option key={m.value} value={m.value}>
                {m.label}{idx === 0 ? " (เดือนนี้)" : ""}
              </option>
            ))}
            <option value="all">ทั้งหมด (ทุกเดือนที่มีข้อมูล)</option>
          </select>
        </div>

        <button
          onClick={handleDownloadMenuSales}
          disabled={downloading}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            borderRadius: 9999,
            backgroundColor: downloading ? "#F5EFE6" : "#fff",
            border: "1.5px solid #8B3A2B",
            padding: "12px 20px",
            fontSize: 14,
            fontWeight: 700,
            color: "#8B3A2B",
            opacity: downloading ? 0.7 : 1,
          }}
        >
          {downloading ? "กำลังเตรียมไฟล์..." : "⬇️ ดาวน์โหลดยอดขายเมนู (.json)"}
        </button>

        {downloadError && (
          <p style={{ marginTop: 8, fontSize: 12, color: "#D62828" }}>
            ดาวน์โหลดไม่สำเร็จ: {downloadError}
          </p>
        )}
      </Section>
    </div>
  );
}

function ExpenseDashboard() {
  const [summary, setSummary] = useState<ExpenseSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [trends, setTrends] = useState<ExpenseTrends | null>(null);
  const [trendsLoading, setTrendsLoading] = useState(true);
  const [trendsError, setTrendsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showDetail, setShowDetail] = useState(false);

  const loadAll = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [sumRes, trRes] = await Promise.all([
        fetch("/api/expense-summary", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/expense-trends", { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (sumRes && sumRes.error) {
        setSummaryError(String(sumRes.error));
      } else {
        setSummaryError(null);
        setSummary(sumRes);
      }
      if (trRes && trRes.error) {
        setTrendsError(String(trRes.error));
      } else {
        setTrendsError(null);
        setTrends(trRes);
      }
    } catch (err) {
      setSummaryError(String(err));
    } finally {
      setSummaryLoading(false);
      setTrendsLoading(false);
      if (isManual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll(false);
    const interval = setInterval(() => loadAll(false), 15000);
    return () => clearInterval(interval);
  }, [loadAll]);

  if (summaryLoading) return <p className="text-ink/50">กำลังโหลด...</p>;
  if (summaryError) {
    return (
      <div style={{ borderRadius: 16, border: "1px solid #D6282833", backgroundColor: "#FCEAEA", padding: 16 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>โหลดข้อมูลรายจ่ายไม่สำเร็จ</p>
        <p style={{ fontSize: 12, color: "#3A2A18" }}>{summaryError}</p>
      </div>
    );
  }
  if (!summary) return <p className="text-ink/50">โหลดข้อมูลไม่สำเร็จ</p>;

  const businessCategoryEntries = Object.entries(summary.allTimeByCategory ?? {}).filter(
    ([cat]) => cat !== PERSONAL_CATEGORY
  );
  const businessAllTimeTotal = businessCategoryEntries.reduce((s, [, v]) => s + v, 0);
  const businessTodayEntries = (summary.todayEntries ?? []).filter((e) => e.category !== PERSONAL_CATEGORY);
  const businessTodayTotal = businessTodayEntries.reduce((s, e) => s + Number(e.amount), 0);

  const weekCategoryEntries = trends
    ? Object.entries(trends.weekByCategory ?? {}).filter(([cat]) => cat !== PERSONAL_CATEGORY)
    : [];
  const weekBusinessTotal = weekCategoryEntries.reduce((s, [, v]) => s + v, 0);
  const monthCategoryEntries = trends
    ? Object.entries(trends.monthByCategory ?? {}).filter(([cat]) => cat !== PERSONAL_CATEGORY)
    : [];
  const monthBusinessTotal = monthCategoryEntries.reduce((s, [, v]) => s + v, 0);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
        <button
          onClick={() => loadAll(true)}
          disabled={refreshing}
          style={{
            borderRadius: 9999,
            border: "1px solid #8B3A2B33",
            backgroundColor: "#fff",
            padding: "5px 12px",
            fontSize: 11.5,
            fontWeight: 600,
            color: "#8B3A2B",
            opacity: refreshing ? 0.6 : 1,
          }}
        >
          {refreshing ? "กำลังอัปเดต..." : "🔄 อัปเดตยอดล่าสุด"}
        </button>
      </div>

      <div className="mb-4 flex gap-3">
        <Card
          label={`รายจ่ายร้านวันนี้ (${businessTodayEntries.length} บิล)`}
          value={`${businessTodayTotal.toLocaleString()} บาท`}
          onClick={() => setShowDetail(true)}
        />
        <Card
          label="รายจ่ายร้านเดือนนี้"
          value={trends ? `${trends.thisMonthTotal.toLocaleString()} บาท` : "..."}
        />
      </div>
      <p style={{ marginTop: -8, marginBottom: 16, fontSize: 11, color: "#3A2A18", opacity: 0.45 }}>
        แตะกล่องวันนี้เพื่อดูรายการ (ไม่รวมหมวดส่วนตัว · ถ้าบันทึกย้อนหลังของวันก่อน ยอดจะอัปเดตที่ช่องเดือนนี้)
      </p>

      {showDetail && <ExpenseDetailModal entries={businessTodayEntries} onClose={() => setShowDetail(false)} />}

      <Section icon="📉" title="รายจ่ายร้านย้อนหลัง 7 วัน" subtitle="ไม่รวมหมวดส่วนตัว">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && trendsError && <p className="text-xs" style={{ color: "#D62828" }}>โหลดข้อมูลไม่สำเร็จ: {trendsError}</p>}
        {!trendsLoading && !trends && !trendsError && <p className="text-xs text-ink/40">โหลดข้อมูลไม่สำเร็จ</p>}
        {trends && <DailyBarChart days={trends.dailyExpenses} barColor="#8B3A2B" todayColor="#E8792F" />}

        {trends && (
          <div className="mt-3 flex gap-3">
            <CompareCard
              label="สัปดาห์นี้ (7 วันล่าสุด)"
              current={trends.thisWeekTotal}
              previous={trends.lastWeekTotal}
              pct={trends.weekChangePct}
              previousLabel="สัปดาห์ก่อน"
              goodDirection="down"
            />
            <CompareCard
              label={`เดือนนี้ (${trends.monthCompareDayCount} วันแรก)`}
              current={trends.thisMonthTotal}
              previous={trends.lastMonthSamePeriodTotal}
              pct={trends.monthChangePct}
              previousLabel={`เดือนก่อน (${trends.monthCompareDayCount} วันแรกเท่ากัน)`}
              goodDirection="down"
            />
          </div>
        )}
        <p style={{ marginTop: 8, fontSize: 11, color: "#3A2A18", opacity: 0.45 }}>
          ตัวเลขทั้งหมดในหน้านี้ไม่รวมหมวด &quot;ส่วนตัว&quot; และยังไม่รวมค่าคอมเดลิเวอรี่ (ดูแบบรวมค่าคอมได้ที่แท็บ เปรียบเทียบ)
        </p>
      </Section>

      <Section icon="🧾" title="รายจ่ายแยกตามหมวด" subtitle="ยอดสะสมทั้งหมด (ไม่รวมหมวดส่วนตัว)">
        {businessCategoryEntries.length === 0 && <Empty />}
        {businessCategoryEntries.map(([cat, amount]) => (
          <BarRow
            key={cat}
            label={cat}
            value={amount}
            max={businessAllTimeTotal || 1}
            display={`${amount.toLocaleString()} บาท`}
          />
        ))}
        {businessCategoryEntries.length > 0 && (
          <div className="mt-3">
            <DonutChart
              segments={businessCategoryEntries.map(([cat, amount]) => ({
                label: cat,
                value: amount,
                color: EXPENSE_CATEGORY_COLORS[cat] ?? EXPENSE_COLOR_FALLBACK,
              }))}
            />
          </div>
        )}
      </Section>

      <Section icon="🧾" title="รายจ่ายแยกตามหมวด สัปดาห์นี้">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && weekCategoryEntries.length === 0 && <Empty />}
        {!trendsLoading &&
          weekCategoryEntries.map(([cat, amount]) => (
            <BarRow key={cat} label={cat} value={amount} max={weekBusinessTotal || 1} display={`${amount.toLocaleString()} บาท`} />
          ))}
      </Section>

      <Section icon="🧾" title="รายจ่ายแยกตามหมวด เดือนนี้">
        {trendsLoading && <p className="text-xs text-ink/40">กำลังโหลด...</p>}
        {!trendsLoading && monthCategoryEntries.length === 0 && <Empty />}
        {!trendsLoading &&
          monthCategoryEntries.map(([cat, amount]) => (
            <BarRow key={cat} label={cat} value={amount} max={monthBusinessTotal || 1} display={`${amount.toLocaleString()} บาท`} />
          ))}
      </Section>
    </div>
  );
}

function CompareDashboard() {
  const [income, setIncome] = useState<Summary | null>(null);
  const [incomeTrends, setIncomeTrends] = useState<Trends | null>(null);
  const [expense, setExpense] = useState<ExpenseSummary | null>(null);
  const [expenseTrends, setExpenseTrends] = useState<ExpenseTrends | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportMonths, setExportMonths] = useState<{ value: string; label: string }[]>([]);
  const [exportYears, setExportYears] = useState<string[]>([]);
  const [exportScope, setExportScope] = useState<string>("");
  const [csvDownloading, setCsvDownloading] = useState<"summary" | "expenses" | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);

  const loadAll = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    try {
      const [incomeRes, incomeTrendsRes, expenseRes, expenseTrendsRes] = await Promise.all([
        fetch("/api/dashboard-summary", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/dashboard-trends", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/expense-summary", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/expense-trends", { cache: "no-store" }).then((r) => r.json()),
      ]);
      const firstError =
        (incomeRes && incomeRes.error) ||
        (incomeTrendsRes && incomeTrendsRes.error) ||
        (expenseRes && expenseRes.error) ||
        (expenseTrendsRes && expenseTrendsRes.error);
      if (firstError) {
        setLoadError(String(firstError));
      } else {
        setLoadError(null);
        setIncome(incomeRes);
        setIncomeTrends(incomeTrendsRes);
        setExpense(expenseRes);
        setExpenseTrends(expenseTrendsRes);
      }
    } catch (err) {
      setLoadError(String(err));
    } finally {
      setLoading(false);
      if (isManual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadAll(false);
    const interval = setInterval(() => loadAll(false), 30000);
    return () => clearInterval(interval);
  }, [loadAll]);

  useEffect(() => {
    fetch("/api/accounting-export?meta=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((meta) => {
        if (meta && !meta.error) {
          const months: { value: string; label: string }[] = meta.availableMonths ?? [];
          const years: string[] = meta.availableYears ?? [];
          setExportMonths(months);
          setExportYears(years);
          setExportScope((prev) => prev || (months[0]?.value ? `month:${months[0].value}` : ""));
        }
      })
      .catch(() => {
        // ถ้าโหลดรายการเดือนไม่สำเร็จ จะใช้รายการ 6 เดือนจาก trends แทน
      });
  }, []);

  if (loading) return <p className="text-ink/50">กำลังโหลด...</p>;
  if (loadError) {
    return (
      <div style={{ borderRadius: 16, border: "1px solid #D6282833", backgroundColor: "#FCEAEA", padding: 16 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "#D62828", margin: "0 0 6px" }}>โหลดข้อมูลไม่สำเร็จ</p>
        <p style={{ fontSize: 12, color: "#3A2A18" }}>{loadError}</p>
      </div>
    );
  }
  if (!income || !incomeTrends || !expense || !expenseTrends) {
    return <p className="text-ink/50">โหลดข้อมูลไม่สำเร็จ</p>;
  }

  const safeIncome = income;
  const safeIncomeTrends = incomeTrends;
  const safeExpense = expense;
  const safeExpenseTrends = expenseTrends;

  // บิลเดลิเวอรี่เดือนนี้ที่ยังไม่ได้เช็กยอด (แจ้งเตือนว่ากำไรที่เห็นยังไม่หักค่าคอมของบิลกลุ่มนี้)
  const unreconciled = safeIncome.unreconciledDeliveryThisMonth;
  const unreconciledCount = unreconciled?.totalCount ?? 0;
  const unreconciledAmount = unreconciled?.totalAmount ?? 0;
  const unreconciledGrabCount = unreconciled?.byChannel?.grab?.count ?? 0;
  const unreconciledLinemanCount = unreconciled?.byChannel?.lineman?.count ?? 0;
  const unreconciledParts: string[] = [];
  if (unreconciledGrabCount > 0) unreconciledParts.push(`Grab ${unreconciledGrabCount} บิล`);
  if (unreconciledLinemanCount > 0) unreconciledParts.push(`LINE MAN ${unreconciledLinemanCount} บิล`);

  // รายจ่ายร้านทั้งหมด (ไม่รวมหมวด "ส่วนตัว" + หักไทยช่วยไทยออกจากค่าคอมแล้ว)
  const businessTodayExpense = (safeExpense.todayEntries ?? [])
    .filter((e) => e.category !== PERSONAL_CATEGORY)
    .reduce((s, e) => s + Number(e.amount), 0);
  const todayFee = safeIncomeTrends.todayFee ?? 0;
  const todayExpenseWithFee = businessTodayExpense + todayFee;
  const todayProfit = safeIncome.totalSales - todayExpenseWithFee;

  // ยอดส่วนตัวแยกต่างหาก
  const personalToday =
    safeExpenseTrends.personalTodayTotal ??
    (safeExpense.todayEntries ?? [])
      .filter((e) => e.category === PERSONAL_CATEGORY)
      .reduce((s, e) => s + Number(e.amount), 0);
  const personalThisWeek = safeExpenseTrends.personalThisWeekTotal ?? 0;
  const personalThisMonth = safeExpenseTrends.personalThisMonthTotal ?? 0;
  const personalLastMonth = safeExpenseTrends.personalLastMonthTotal ?? 0;

  const weekFee = safeIncomeTrends.thisWeekFee ?? 0;
  const lastWeekFee = safeIncomeTrends.lastWeekFee ?? 0;
  const weekProfit = safeIncomeTrends.thisWeekTotal - safeExpenseTrends.thisWeekTotal - weekFee;
  const lastWeekProfit = safeIncomeTrends.lastWeekTotal - safeExpenseTrends.lastWeekTotal - lastWeekFee;
  const weekProfitPct =
    lastWeekProfit !== 0 ? ((weekProfit - lastWeekProfit) / Math.abs(lastWeekProfit)) * 100 : null;

  const monthFee = safeIncomeTrends.thisMonthFee ?? 0;
  const lastMonthFee = safeIncomeTrends.lastMonthSamePeriodFee ?? 0;
  const monthBusinessExpense = safeExpenseTrends.thisMonthTotal + monthFee;
  const lastMonthBusinessExpense = safeExpenseTrends.lastMonthSamePeriodTotal + lastMonthFee;
  const monthProfit = safeIncomeTrends.thisMonthTotal - monthBusinessExpense;
  const lastMonthProfit = safeIncomeTrends.lastMonthSamePeriodTotal - lastMonthBusinessExpense;
  const monthProfitPct =
    lastMonthProfit !== 0 ? ((monthProfit - lastMonthProfit) / Math.abs(lastMonthProfit)) * 100 : null;

  const monthIncomeForDonut = safeIncomeTrends.thisMonthTotal || 1;
  const monthProfitForDonut = Math.max(0, monthIncomeForDonut - monthBusinessExpense);

  // รวมข้อมูล 6 เดือนย้อนหลัง (รายรับ + ค่าคอมสุทธิหลังหักไทยช่วยไทย + รายจ่ายร้าน + ส่วนตัว)
  const expMonthMap = new Map(
    (safeExpenseTrends.monthlyHistory ?? []).map((item) => [item.month, item])
  );
  const incMonthMap = new Map(
    (safeIncomeTrends.monthlyHistory ?? []).map((item) => [item.month, item])
  );
  const monthKeys = (
    safeIncomeTrends.monthlyHistory?.map((m) => m.month) ??
    safeExpenseTrends.monthlyHistory?.map((m) => m.month) ??
    []
  ).slice(0, 6);

  const sixMonthsSummary = monthKeys.map((month) => {
    const inc = incMonthMap.get(month);
    const exp = expMonthMap.get(month);
    const incomeTotal = inc?.incomeTotal ?? 0;
    const feeTotal = inc?.feeTotal ?? 0;
    const rawFeeTotal = inc?.rawFeeTotal ?? feeTotal;
    const thaiChuayThaiTotal = inc?.thaiChuayThaiTotal ?? 0;
    const rawBusinessExpense = exp?.businessTotal ?? 0;
    const totalStoreExpense = rawBusinessExpense + feeTotal;
    const personalTotal = exp?.personalTotal ?? 0;
    const storeProfit = incomeTotal - totalStoreExpense;
    return {
      month,
      label: inc?.label ?? exp?.label ?? month,
      incomeTotal,
      feeTotal,
      rawFeeTotal,
      thaiChuayThaiTotal,
      rawBusinessExpense,
      totalStoreExpense,
      storeProfit,
      personalTotal,
    };
  });

  // กราฟรายวัน 7 วันล่าสุด: รวมค่าคอมสุทธิเข้าไปในแท่งรายจ่ายร้านด้วย
  const expenseDailyWithFee: DailySale[] = (safeIncomeTrends.dailySales ?? []).map((incDay) => {
    const expDay = (safeExpenseTrends.dailyExpenses ?? []).find((d) => d.date === incDay.date);
    return {
      date: incDay.date,
      label: incDay.label,
      total: (expDay?.total ?? 0) + (incDay.fee ?? 0),
    };
  });

  const fallbackMonths = sixMonthsSummary.map((m) => ({ value: m.month, label: m.label }));
  const selectableMonths = exportMonths.length > 0 ? exportMonths : fallbackMonths;
  const selectableYears =
    exportYears.length > 0
      ? exportYears
      : Array.from(new Set(selectableMonths.map((m) => m.value.slice(0, 4))));
  const effectiveExportScope =
    exportScope ||
    (selectableMonths[0]?.value
      ? `month:${selectableMonths[0].value}`
      : `month:${todayBangkokDateStr().slice(0, 7)}`);

  async function handleDownloadAccountingCsv(kind: "summary" | "expenses") {
    setCsvDownloading(kind);
    setCsvError(null);
    try {
      const isYear = effectiveExportScope.startsWith("year:");
      const value = effectiveExportScope.replace(/^(?:month|year):/, "");
      const query = isYear
        ? `year=${encodeURIComponent(value)}`
        : `month=${encodeURIComponent(value)}`;

      const res = await fetch(`/api/accounting-export?${query}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || data?.error) {
        setCsvError(String(data?.error || "โหลดข้อมูลสำหรับส่งออกไม่สำเร็จ"));
        return;
      }

      let csvText = "";
      let fileName = "";
      if (kind === "summary") {
        if (data.mode === "year") {
          const rep = data.report as AccountingYearlyReport;
          csvText = buildYearlyAccountingCsv(rep);
          fileName = `sishere-บัญชีรายปี-${rep.year}.csv`;
        } else {
          const rep = data.report as AccountingMonthlyReport;
          csvText = buildMonthlyAccountingCsv(rep);
          fileName = `sishere-บัญชีรายเดือน-${rep.month}.csv`;
        }
      } else {
        const expRows = (data.expenses ?? []) as ExpenseCsvRow[];
        const label =
          data.mode === "year"
            ? `ทั้งปี ${(data.report as AccountingYearlyReport).year}`
            : `เดือน ${(data.report as AccountingMonthlyReport).periodLabel}`;
        csvText = buildExpensesCsv(expRows, label);
        fileName = `sishere-รายจ่ายละเอียด-${value}.csv`;
      }

      const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      setCsvError(String(err));
    } finally {
      setCsvDownloading(null);
    }
  }

  function downloadData() {
    const businessAllTimeByCategory = Object.fromEntries(
      Object.entries(safeExpense.allTimeByCategory ?? {}).filter(([cat]) => cat !== PERSONAL_CATEGORY)
    );
    const payload = {
      generatedAt: new Date().toISOString(),
      unreconciledDeliveryThisMonth: {
        totalCount: unreconciledCount,
        totalAmount: unreconciledAmount,
        grabCount: unreconciledGrabCount,
        linemanCount: unreconciledLinemanCount,
        note: "จำนวนบิลเดลิเวอรี่เดือนนี้ที่ยังไม่ได้เช็กยอด (กำไรเดือนนี้จึงยังไม่หักค่าคอมของบิลกลุ่มนี้)",
      },
      income: {
        today: safeIncome.totalSales,
        todayOrderCount: safeIncome.orderCount,
        thisWeek: safeIncomeTrends.thisWeekTotal,
        lastWeek: safeIncomeTrends.lastWeekTotal,
        thisMonth: safeIncomeTrends.thisMonthTotal,
        lastMonthSamePeriod: safeIncomeTrends.lastMonthSamePeriodTotal,
        byChannelAllTime: safeIncome.allTimeByChannel ?? {},
        dailyLast7Days: safeIncomeTrends.dailySales,
      },
      storeExpense: {
        today: todayExpenseWithFee,
        thisWeek: safeExpenseTrends.thisWeekTotal + weekFee,
        lastWeek: safeExpenseTrends.lastWeekTotal + lastWeekFee,
        thisMonth: monthBusinessExpense,
        lastMonthSamePeriod: lastMonthBusinessExpense,
        byCategoryAllTime: businessAllTimeByCategory,
        dailyLast7Days: expenseDailyWithFee,
        netCommissionFee: {
          today: todayFee,
          thisWeek: weekFee,
          lastWeek: lastWeekFee,
          thisMonth: monthFee,
          lastMonthSamePeriod: lastMonthFee,
          thisMonthThaiChuayThaiDeducted: safeIncomeTrends.thisMonthThaiChuayThai ?? 0,
        },
        note: "ยอดรายจ่ายร้านทั้งหมดนี้ไม่รวมหมวด ส่วนตัว และค่าคอมมิชชั่นได้หักยอดเงินโอนโครงการไทยช่วยไทยออกให้แล้ว",
      },
      personalExpense: {
        today: personalToday,
        thisWeek: personalThisWeek,
        thisMonth: personalThisMonth,
        lastMonth: personalLastMonth,
        allTime: (safeExpense.allTimeByCategory ?? {})[PERSONAL_CATEGORY] ?? 0,
        note: "ยอดส่วนตัวแยกไว้ต่างหาก ไม่นำไปหักกำไรร้าน",
      },
      storeProfit: {
        today: todayProfit,
        thisWeek: weekProfit,
        lastWeek: lastWeekProfit,
        thisMonth: monthProfit,
        lastMonthSamePeriod: lastMonthProfit,
      },
      monthlyHistory6Months: sixMonthsSummary.map((m) => ({
        month: m.month,
        label: m.label,
        income: m.incomeTotal,
        storeExpenseWithoutFee: m.rawBusinessExpense,
        rawAppFeeBeforeThaiChuayThai: m.rawFeeTotal,
        thaiChuayThaiReceived: m.thaiChuayThaiTotal,
        netCommissionFee: m.feeTotal,
        totalStoreExpense: m.totalStoreExpense,
        storeProfit: m.storeProfit,
        personalExpense: m.personalTotal,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sishere-สรุปรายรับรายจ่าย-${todayBangkokDateStr()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
        <button
          onClick={() => loadAll(true)}
          disabled={refreshing}
          style={{
            borderRadius: 9999,
            border: "1px solid #8B3A2B33",
            backgroundColor: "#fff",
            padding: "5px 12px",
            fontSize: 11.5,
            fontWeight: 600,
            color: "#8B3A2B",
            opacity: refreshing ? 0.6 : 1,
          }}
        >
          {refreshing ? "กำลังอัปเดต..." : "🔄 อัปเดตยอดล่าสุด"}
        </button>
      </div>

      {/* กำไรร้านวันนี้ */}
      <div
        style={{
          marginBottom: 10,
          borderRadius: 14,
          padding: 16,
          backgroundColor: todayProfit >= 0 ? "#16A34A1A" : "#D628281A",
        }}
      >
        <div style={{ fontSize: 11, color: todayProfit >= 0 ? "#0F6B3D" : "#D62828", marginBottom: 4 }}>
          กำไรร้านวันนี้ (ไม่รวมส่วนตัว)
        </div>
        <div style={{ fontSize: 20, fontWeight: 700, color: todayProfit >= 0 ? "#0F6B3D" : "#D62828" }}>
          {todayProfit.toLocaleString()} บาท
        </div>
        <div style={{ fontSize: 11, color: "#3A2A1899", marginTop: 2 }}>
          รายรับ {safeIncome.totalSales.toLocaleString()} · จ่ายร้าน {todayExpenseWithFee.toLocaleString()}
          {todayFee > 0 ? ` (รวมค่าคอม ${todayFee.toLocaleString()})` : ""}
        </div>
      </div>

      {/* ยอดส่วนตัวแยกต่างหาก */}
      <div
        style={{
          marginBottom: unreconciledCount > 0 ? 10 : 16,
          borderRadius: 14,
          padding: "12px 16px",
          backgroundColor: "#F4EFF8",
          border: "1px solid #6B4E8E26",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#5B3E7A" }}>
            👛 ยอดส่วนตัวเดือนนี้
          </div>
          <div style={{ fontSize: 11, color: "#5B3E7A", opacity: 0.75, marginTop: 2 }}>
            วันนี้ {personalToday.toLocaleString()} · 7 วัน {personalThisWeek.toLocaleString()} (ไม่หักกำไรร้าน)
          </div>
        </div>
        <div style={{ fontSize: 16, fontWeight: 700, color: "#5B3E7A", flexShrink: 0 }}>
          {personalThisMonth.toLocaleString()} บาท
        </div>
      </div>

      {/* ป้ายเตือนเมื่อเดือนนี้ยังมีบิลเดลิเวอรี่รอเช็กยอด */}
      {unreconciledCount > 0 && (
        <div
          style={{
            marginBottom: 16,
            borderRadius: 14,
            padding: "12px 14px",
            backgroundColor: "#FEF3C7",
            border: "1px solid #D9770644",
          }}
        >
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#92400E" }}>
            ⏳ มีบิลเดลิเวอรี่เดือนนี้รอเช็กยอด {unreconciledCount} บิล
          </div>
          <div style={{ fontSize: 11.5, color: "#92400E", opacity: 0.9, marginTop: 2 }}>
            {unreconciledParts.join(" · ")} (ยอดขายรวม {unreconciledAmount.toLocaleString()} บาท)
          </div>
          <div style={{ fontSize: 11, color: "#92400E", opacity: 0.75, marginTop: 3 }}>
            กำไรเดือนนี้ที่เห็นยังไม่หักค่าคอมของบิลกลุ่มนี้ · ไปเช็กยอดได้ที่ การเงิน → เช็กยอดเดลิเวอรี่
          </div>
        </div>
      )}

      <Section icon="📊" title="รายรับ-รายจ่ายร้าน 7 วันล่าสุด" subtitle="ไม่รวมส่วนตัว · รวมค่าคอมสุทธิแล้ว">
        <CompareBarChart incomeDays={safeIncomeTrends.dailySales} expenseDays={expenseDailyWithFee} />
        <div className="mt-3 flex gap-3">
          <CompareCard
            label="กำไรร้านสัปดาห์นี้"
            current={weekProfit}
            previous={lastWeekProfit}
            pct={weekProfitPct}
            previousLabel="สัปดาห์ก่อน"
            goodDirection="up"
          />
          <CompareCard
            label="กำไรร้านเดือนนี้"
            current={monthProfit}
            previous={lastMonthProfit}
            pct={monthProfitPct}
            previousLabel="เดือนก่อน (ช่วงเดียวกัน)"
            goodDirection="up"
          />
        </div>
      </Section>

      <Section icon="🥧" title="รายรับ 100% ไปไหนบ้าง (เดือนนี้)" subtitle="เฉพาะยอดของร้าน ไม่รวมส่วนตัว">
        <DonutChart
          segments={[
            { label: "กำไรร้าน", value: monthProfitForDonut, color: "#16A34A" },
            { label: "รายจ่ายร้าน", value: monthBusinessExpense, color: "#8B3A2B" },
          ]}
        />
      </Section>

      {/* การ์ดสรุป 6 เดือนย้อนหลัง เรียงลงมาทีละเดือน */}
      <Section
        icon="📅"
        title="สรุปย้อนหลัง 6 เดือน"
        subtitle="เรียงจากเดือนล่าสุดลงไป (หักยอดไทยช่วยไทยออกจากค่าคอมแล้ว · แยกส่วนตัวไว้ต่างหาก)"
      >
        {sixMonthsSummary.length === 0 && <Empty />}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {sixMonthsSummary.map((m, idx) => {
            const isPositive = m.storeProfit >= 0;
            return (
              <div
                key={m.month}
                style={{
                  borderRadius: 14,
                  border: idx === 0 ? "1.5px solid #E8792F55" : "1px solid #EFE9DA",
                  backgroundColor: idx === 0 ? "#FFFBF5" : "#FFFFFF",
                  padding: 12,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 8,
                    paddingBottom: 6,
                    borderBottom: "1px solid #EFE9DA",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 700, color: "#3A2A18" }}>
                      {m.label}
                    </span>
                    {idx === 0 && (
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          color: "#B85A1F",
                          backgroundColor: "#E8792F1F",
                          borderRadius: 9999,
                          padding: "2px 7px",
                        }}
                      >
                        เดือนนี้
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 13.5,
                      fontWeight: 700,
                      color: isPositive ? "#0F6B3D" : "#D62828",
                    }}
                  >
                    กำไร {isPositive ? "+" : ""}
                    {m.storeProfit.toLocaleString()} บ.
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr",
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 10.5, color: "#3A2A18", opacity: 0.55 }}>รายรับ</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#0F6B3D", marginTop: 1 }}>
                      {m.incomeTotal.toLocaleString()}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10.5, color: "#3A2A18", opacity: 0.55 }}>จ่ายร้าน</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#8B3A2B", marginTop: 1 }}>
                      {m.totalStoreExpense.toLocaleString()}
                    </div>
                    {m.feeTotal > 0 && (
                      <div style={{ fontSize: 9.5, color: "#3A2A18", opacity: 0.5 }}>
                        ค่าคอมสุทธิ {m.feeTotal.toLocaleString()}
                      </div>
                    )}
                    {m.thaiChuayThaiTotal > 0 && (
                      <div style={{ fontSize: 9, color: "#2563EB", opacity: 0.8 }}>
                        {m.rawFeeTotal > 0
                          ? `หักไทยช่วยไทย ${m.thaiChuayThaiTotal.toLocaleString()}`
                          : `ไทยช่วยไทย ${m.thaiChuayThaiTotal.toLocaleString()}`}
                      </div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 10.5, color: "#5B3E7A", opacity: 0.8 }}>ส่วนตัว</div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#5B3E7A", marginTop: 1 }}>
                      {m.personalTotal.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Section>

      <Section
        icon="📊"
        title="ดาวน์โหลดตารางส่งบัญชี / ยื่นภาษี (CSV / Excel)"
        subtitle="เปิดใน Excel หรือ Google Sheets ได้เลย ภาษาไทยไม่เพี้ยน (หักไทยช่วยไทยและแยกส่วนตัวให้แล้ว)"
      >
        <div style={{ marginBottom: 10 }}>
          <label
            htmlFor="accounting-export-scope"
            style={{ display: "block", fontSize: 12, color: "#3A2A18", opacity: 0.7, marginBottom: 6 }}
          >
            เลือกเดือนหรือปีที่ต้องการโหลด
          </label>
          <select
            id="accounting-export-scope"
            value={effectiveExportScope}
            onChange={(e) => setExportScope(e.target.value)}
            style={{
              width: "100%",
              maxWidth: "100%",
              boxSizing: "border-box",
              borderRadius: 12,
              border: "1px solid #0F6B3D44",
              backgroundColor: "#FAF7F2",
              padding: "10px 12px",
              fontSize: 14,
              color: "#3A2A18",
            }}
          >
            {selectableMonths.map((m, idx) => (
              <option key={`m-${m.value}`} value={`month:${m.value}`}>
                รายเดือน: {m.label}{idx === 0 ? " (เดือนนี้)" : ""}
              </option>
            ))}
            {selectableYears.map((y) => (
              <option key={`y-${y}`} value={`year:${y}`}>
                ทั้งปี {y} (สรุปรายเดือน ส่งยื่นภาษี)
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button
            type="button"
            onClick={() => handleDownloadAccountingCsv("summary")}
            disabled={csvDownloading !== null}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              borderRadius: 9999,
              backgroundColor: "#0F6B3D",
              border: "none",
              padding: "12px 18px",
              fontSize: 13.5,
              fontWeight: 700,
              color: "#FCEFC0",
              opacity: csvDownloading !== null ? 0.6 : 1,
            }}
          >
            {csvDownloading === "summary"
              ? "กำลังเตรียมไฟล์สรุป..."
              : "📊 โหลดสรุปรายรับ-รายจ่าย (.csv)"}
          </button>

          <button
            type="button"
            onClick={() => handleDownloadAccountingCsv("expenses")}
            disabled={csvDownloading !== null}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              borderRadius: 9999,
              backgroundColor: "#fff",
              border: "1.5px solid #0F6B3D",
              padding: "11px 18px",
              fontSize: 13,
              fontWeight: 700,
              color: "#0F6B3D",
              opacity: csvDownloading !== null ? 0.6 : 1,
            }}
          >
            {csvDownloading === "expenses"
              ? "กำลังเตรียมไฟล์รายจ่าย..."
              : "🧾 โหลดรายการรายจ่ายละเอียด (.csv)"}
          </button>
        </div>

        {csvError && (
          <p style={{ marginTop: 8, fontSize: 12, color: "#D62828" }}>
            ดาวน์โหลดไม่สำเร็จ: {csvError}
          </p>
        )}
      </Section>

      <button
        onClick={downloadData}
        style={{
          width: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          borderRadius: 9999,
          backgroundColor: "#fff",
          border: "1.5px solid #8B3A2B",
          padding: "12px 20px",
          fontSize: 14,
          fontWeight: 700,
          color: "#8B3A2B",
        }}
      >
        ⬇️ ดาวน์โหลดข้อมูล (ไปคุยกับ Claude)
      </button>
      <p style={{ marginTop: 8, fontSize: 11, color: "#3A2A18", opacity: 0.4, textAlign: "center" }}>
        ได้ไฟล์ .json สรุปรายรับ-รายจ่าย-กำไร + ย้อนหลัง 6 เดือน (หักไทยช่วยไทยและแยกส่วนตัวให้แล้ว)
      </p>
    </div>
  );
}

function Section({
  icon,
  title,
  subtitle,
  children,
}: {
  icon?: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div
      className="mb-4 rounded-2xl border border-forest/15 bg-white"
      style={{ padding: 16 }}
    >
      <h3 style={{ fontSize: 15, fontWeight: 700, color: "#3A2A18", margin: 0 }}>
        {icon ? `${icon} ` : ""}
        {title}
      </h3>
      {subtitle && (
        <p style={{ fontSize: 11, color: "#3A2A18", opacity: 0.45, marginTop: 2 }}>{subtitle}</p>
      )}
      <div style={{ marginTop: 12 }}>{children}</div>
    </div>
  );
}

function Card({ label, value, onClick }: { label: string; value: string; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      className="flex-1 rounded-xl bg-forest/10 p-4"
      style={onClick ? { cursor: "pointer" } : undefined}
    >
      <div className="mb-1 text-xs text-ink/60">{label}</div>
      <div className="text-lg font-bold text-ink">{value}</div>
    </div>
  );
}

function orderSourceLabel(o: Summary["orderDetails"][number]): string {
  if (o.channel === "grab") return `Grab${o.platformOrderNo ? " · " + o.platformOrderNo : ""}`;
  if (o.channel === "lineman") return `LINE MAN${o.platformOrderNo ? " · " + o.platformOrderNo : ""}`;
  if (o.channel === "store") return "หน้าร้าน";
  if (o.orderType === "table") return `โต๊ะ ${o.tableNumber ?? "-"}`;
  if (o.orderType === "takeaway") return "กลับบ้าน (เมนูออนไลน์)";
  return "เมนูออนไลน์";
}

function formatTimeBangkok(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

function todayBangkokDateStr(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(new Date());
}

function OrderDetailModal({ data, onClose }: { data: Summary; onClose: () => void }) {
  const orderDetails = data.orderDetails ?? [];
  const sumCheck = orderDetails.reduce((s, o) => s + o.totalAmount, 0);
  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 60,
        background: "rgba(58,42,24,0.45)",
        display: "flex",
        alignItems: "flex-end",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxHeight: "80vh",
          overflowY: "auto",
          background: "#fff",
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          padding: 20,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "#3A2A18", margin: 0 }}>
            บิลวันนี้ทั้งหมด ({orderDetails.length} บิล)
          </h3>
          <button onClick={onClose} style={{ fontSize: 13, color: "#3A2A18", opacity: 0.5, border: "none", background: "none" }}>
            ปิด
          </button>
        </div>
        <p style={{ fontSize: 12, color: "#3A2A18", opacity: 0.45, marginBottom: 14 }}>
          นับเฉพาะบิลที่กด &quot;รับเงินแล้ว&quot; เท่านั้น — เรียงจากล่าสุดไปเก่าสุด
        </p>

        {orderDetails.length === 0 && (
          <p style={{ fontSize: 13, color: "#3A2A18", opacity: 0.4 }}>ยังไม่มีบิลที่รับเงินแล้ววันนี้</p>
        )}

        {orderDetails.map((o) => (
          <div
            key={o.id}
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              padding: "10px 0",
              borderBottom: "1px solid #EFE9DA",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 13, color: "#3A2A18", margin: 0 }}>
                #{o.id} · {orderSourceLabel(o)}
              </p>
              <p style={{ fontSize: 11, color: "#3A2A18", opacity: 0.45, margin: 0 }}>
                {formatTimeBangkok(o.createdAt)} น.
              </p>
            </div>
            <p style={{ fontSize: 14, fontWeight: 700, color: "#8B3A2B", margin: 0, flexShrink: 0 }}>
              {o.totalAmount.toLocaleString()} บาท
            </p>
          </div>
        ))}

        {orderDetails.length > 0 && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              paddingTop: 12,
              marginTop: 4,
            }}
          >
            <p style={{ fontSize: 13, fontWeight: 700, color: "#3A2A18" }}>รวม</p>
            <p style={{ fontSize: 15, fontWeight: 700, color: "#3A2A18" }}>
              {sumCheck.toLocaleString()} บาท
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function ExpenseDetailModal({ entries: entriesProp, onClose }: { entries: ExpenseEntry[]; onClose: () => void }) {
  const entries = entriesProp ?? [];
  const sumCheck = entries.reduce((s, e) => s + Number(e.amount), 0);
  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(58,42,24,0.45)", display: "flex", alignItems: "flex-end" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ width: "100%", maxHeight: "80vh", overflowY: "auto", background: "#fff", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20 }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "#3A2A18", margin: 0 }}>
            รายจ่ายร้านวันนี้ทั้งหมด ({entries.length} รายการ)
          </h3>
          <button onClick={onClose} style={{ fontSize: 13, color: "#3A2A18", opacity: 0.5, border: "none", background: "none" }}>
            ปิด
          </button>
        </div>
        <p style={{ fontSize: 12, color: "#3A2A18", opacity: 0.45, marginBottom: 14 }}>
          ไม่รวมรายการที่ติดหมวด &quot;ส่วนตัว&quot;
        </p>

        {entries.length === 0 && <p style={{ fontSize: 13, color: "#3A2A18", opacity: 0.4 }}>ยังไม่มีรายจ่ายวันนี้</p>}

        {entries.map((e) => (
          <div
            key={e.id}
            style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: "1px solid #EFE9DA" }}
          >
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: 13, color: "#3A2A18", margin: 0 }}>
                {e.category}{e.source === "slip" ? " · 📷" : ""}
              </p>
              {e.note && (
                <p style={{ fontSize: 11, color: "#3A2A18", opacity: 0.45, margin: 0 }}>{e.note}</p>
              )}
            </div>
            <p style={{ fontSize: 14, fontWeight: 700, color: "#8B3A2B", margin: 0, flexShrink: 0 }}>
              {Number(e.amount).toLocaleString()} บาท
            </p>
          </div>
        ))}

        {entries.length > 0 && (
          <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 12, marginTop: 4 }}>
            <p style={{ fontSize: 13, fontWeight: 700, color: "#3A2A18" }}>รวม</p>
            <p style={{ fontSize: 15, fontWeight: 700, color: "#3A2A18" }}>{sumCheck.toLocaleString()} บาท</p>
          </div>
        )}
      </div>
    </div>
  );
}

function DailyBarChart({
  days: daysProp,
  barColor = "#8B3A2B",
  todayColor = "#E8792F",
}: {
  days: DailySale[];
  barColor?: string;
  todayColor?: string;
}) {
  const days = daysProp ?? [];
  const max = Math.max(1, ...days.map((d) => d.total));
  const BAR_AREA_PX = 120;
  const today = days[days.length - 1]?.date;
  return (
    <div>
      <div className="flex items-end gap-2" style={{ paddingTop: 4 }}>
        {days.map((day) => {
          const heightPx = Math.max(6, Math.round((day.total / max) * BAR_AREA_PX));
          const isToday = day.date === today;
          return (
            <div key={day.date} className="flex flex-1 flex-col items-center" style={{ gap: 4, minWidth: 0 }}>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 500,
                  color: "#3A2A18",
                  opacity: 0.65,
                  whiteSpace: "nowrap",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {Math.round(day.total).toLocaleString()}
              </span>
              <div className="flex w-full items-end justify-center" style={{ height: BAR_AREA_PX }}>
                <div
                  className="w-full rounded-t"
                  style={{
                    height: heightPx,
                    backgroundColor: isToday ? todayColor : barColor,
                  }}
                />
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: isToday ? 700 : 400,
                  color: isToday ? todayColor : "#3A2A18",
                  opacity: isToday ? 1 : 0.6,
                  whiteSpace: "nowrap",
                }}
              >
                {day.label}
              </span>
            </div>
          );
        })}
      </div>
      <p style={{ marginTop: 8, paddingLeft: 4, fontSize: 11, color: "#3A2A18", opacity: 0.4 }}>
        <span style={{ color: todayColor }}>■</span> แท่งสีส้ม = วันนี้ (หน่วย: บาท)
      </p>
    </div>
  );
}

function CompareBarChart({ incomeDays: incomeDaysProp, expenseDays: expenseDaysProp }: { incomeDays: DailySale[]; expenseDays: DailySale[] }) {
  const incomeDays = incomeDaysProp ?? [];
  const expenseDays = expenseDaysProp ?? [];
  const expenseByDate = new Map(expenseDays.map((d) => [d.date, d.total]));
  const max = Math.max(1, ...incomeDays.map((d) => d.total), ...expenseDays.map((d) => d.total));
  const BAR_AREA_PX = 100;
  return (
    <div>
      <div style={{ display: "flex", gap: 12, marginBottom: 10 }}>
        <span style={{ fontSize: 11, color: "#3A2A1899" }}>
          <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#0F6B3D", marginRight: 4 }} />
          รายรับ
        </span>
        <span style={{ fontSize: 11, color: "#3A2A1899" }}>
          <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "#8B3A2B", marginRight: 4 }} />
          รายจ่ายร้าน
        </span>
      </div>
      <div className="flex items-end gap-2">
        {incomeDays.map((day) => {
          const expTotal = expenseByDate.get(day.date) ?? 0;
          const incomeH = Math.max(4, Math.round((day.total / max) * BAR_AREA_PX));
          const expenseH = Math.max(4, Math.round((expTotal / max) * BAR_AREA_PX));
          return (
            <div key={day.date} className="flex flex-1 flex-col items-center" style={{ gap: 4 }}>
              <div className="flex items-end justify-center" style={{ height: BAR_AREA_PX, gap: 3 }}>
                <div style={{ width: 9, height: incomeH, borderRadius: "2px 2px 0 0", backgroundColor: "#0F6B3D" }} />
                <div style={{ width: 9, height: expenseH, borderRadius: "2px 2px 0 0", backgroundColor: "#8B3A2B" }} />
              </div>
              <span style={{ fontSize: 10, color: "#3A2A1899", whiteSpace: "nowrap" }}>{day.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DonutChart({
  segments,
  size = 108,
  strokeWidth = 20,
}: {
  segments: { label: string; value: number; color: string }[];
  size?: number;
  strokeWidth?: number;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0) || 1;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  let cumulativeFraction = 0;

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)", flexShrink: 0 }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="#EFE9DA"
          strokeWidth={strokeWidth}
        />
        {segments.map((seg, i) => {
          const fraction = seg.value / total;
          const dash = fraction * circumference;
          const gap = circumference - dash;
          const offset = -cumulativeFraction * circumference;
          cumulativeFraction += fraction;
          if (fraction <= 0) return null;
          return (
            <circle
              key={i}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={strokeWidth}
              strokeDasharray={`${dash} ${gap}`}
              strokeDashoffset={offset}
            />
          );
        })}
      </svg>
      <div style={{ flex: 1, minWidth: 0 }}>
        {segments.map((seg, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 5 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                background: seg.color,
                flexShrink: 0,
                display: "inline-block",
              }}
            />
            <span
              style={{ fontSize: 12, color: "#3A2A18", flex: 1, minWidth: 0 }}
              className="truncate"
            >
              {seg.label}
            </span>
            <span style={{ fontSize: 12, color: "#3A2A18", opacity: 0.6, flexShrink: 0 }}>
              {((seg.value / total) * 100).toFixed(0)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ItemPie({ items: itemsProp, totalQty = 0 }: { items: [string, number][]; totalQty: number }) {
  const items = itemsProp ?? [];
  const top5Qty = items.reduce((sum, [, qty]) => sum + qty, 0);
  const othersQty = Math.max(0, totalQty - top5Qty);
  const segments = items.map(([name, qty], i) => ({
    label: name,
    value: qty,
    color: ITEM_PIE_COLORS[i % ITEM_PIE_COLORS.length],
  }));
  if (othersQty > 0) {
    segments.push({ label: "เมนูอื่นๆ", value: othersQty, color: OTHERS_COLOR });
  }
  const top5Pct = totalQty > 0 ? (top5Qty / totalQty) * 100 : 0;
  return (
    <div>
      <p style={{ fontSize: 12, color: "#3A2A18", opacity: 0.6, marginBottom: 8 }}>
        5 เมนูนี้รวมกันคิดเป็น <strong style={{ opacity: 1 }}>{top5Pct.toFixed(0)}%</strong> ของยอดขายชิ้นทั้งหมด
      </p>
      <DonutChart segments={segments} />
    </div>
  );
}

function CompareCard({
  label,
  current,
  previous,
  pct,
  previousLabel,
  goodDirection = "up",
}: {
  label: string;
  current: number;
  previous: number;
  pct: number | null;
  previousLabel: string;
  goodDirection?: "up" | "down";
}) {
  const isUp = pct != null && pct > 0;
  const isDown = pct != null && pct < 0;
  const isGood = goodDirection === "up" ? isUp : isDown;
  const isBad = goodDirection === "up" ? isDown : isUp;
  return (
    <div className="flex-1 rounded-xl bg-forest/10 p-3">
      <div className="mb-1 text-xs text-ink/60">{label}</div>
      <div className="text-base font-bold text-ink">{current.toLocaleString()} บาท</div>
      <div className="mt-1 text-xs">
        {pct == null ? (
          <span className="text-ink/40">ยังไม่มี{previousLabel}ให้เทียบ</span>
        ) : (
          <span className={isGood ? "text-green-700" : isBad ? "text-red-600" : "text-ink/50"}>
            {isUp ? "▲" : isDown ? "▼" : "–"} {Math.abs(pct).toFixed(0)}% จาก{previousLabel} (
            {previous.toLocaleString()} บาท)
          </span>
        )}
      </div>
    </div>
  );
}

function BarRow({
  label,
  value,
  max,
  display,
}: {
  label: string;
  value: number;
  max: number;
  display: string;
}) {
  const pct = Math.max(4, Math.round((value / max) * 100));
  return (
    <div className="mb-2.5">
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-ink">{label}</span>
        <span className="text-ink/60">{display}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-forest/10">
        <div className="h-full bg-forest" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function TopItemsList({ items: itemsProp, unit }: { items: [string, number][]; unit: string }) {
  const items = itemsProp ?? [];
  if (items.length === 0) return <Empty />;
  const max = Math.max(1, ...items.map(([, qty]) => qty));
  return (
    <div>
      {items.map(([name, qty]) => (
        <BarRow key={name} label={name} value={qty} max={max} display={`${qty} ${unit}`} />
      ))}
    </div>
  );
}

function Empty() {
  return <p className="text-xs text-ink/40">ยังไม่มีข้อมูล</p>;
}
