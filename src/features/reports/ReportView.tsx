import { ArrowLeft, FileSpreadsheet, FileX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { type BarRow, BarChart } from "@/components/bar-chart";
import { formatCell } from "@/components/data-table/cells";
import { ExportMenu } from "@/components/data-table/export-menu";
import { ReportTable } from "@/components/data-table/report-table";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
import { Avatar, readUserAvatarsMap } from "@/components/Avatar";
import { Button } from "@/components/ui/button";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  formatExactDecimal,
  formatWeekdayArabic,
  getDaysInMonth,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  todayDateString,
  toWesternDigits,
  writeAllAttendanceRecords,
} from "@/lib/attendance";
import { formatNumber } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import { useReport, useReportCatalog } from "@/lib/ipc/reports";
import { useStaff } from "@/lib/ipc/staff";
import type { ReportInfo, ReportRequest, ReportView as View } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { type FilterState, ReportFilters, initialFilters, missingFilter, requestOf } from "./ReportFilters";

/** Ranked names drawn at most (the table keeps every row). */
const CHART_ROWS = 20;
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";
const STAFF_ZEROED_ADVANCES_KEY = "dzbuild_staff_zeroed_advances_v1";

type PeriodFilterType = "today" | "week" | "month" | "year" | "custom";
type DaysDisplayMode = "recorded_only" | "all_days";

interface RepayLedgerEntry {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note?: string;
  createdAt: number;
}

interface ZeroedAdvanceRecord {
  userId: string;
  settledDate: string;
  zeroedAt: string;
  totalAdvance: number;
  totalRepaid: number;
}

function readRepayLedger(): RepayLedgerEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as RepayLedgerEntry[]) : [];
  } catch {
    return [];
  }
}

function writeRepayLedger(entries: RepayLedgerEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAFF_REPAY_LEDGER_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

function readZeroedAdvances(): Record<string, ZeroedAdvanceRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STAFF_ZEROED_ADVANCES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, ZeroedAdvanceRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeZeroedAdvances(map: Record<string, ZeroedAdvanceRecord>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAFF_ZEROED_ADVANCES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore
  }
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function getPeriodBounds(period: PeriodFilterType, customFrom: string, customTo: string) {
  const today = todayDateString();
  if (period === "today") return { from: today, to: today, label: `هذا اليوم (${today})` };
  if (period === "week") {
    const from = addDaysIso(today, -6);
    return { from, to: today, label: `هذا الأسبوع (${from} إلى ${today})` };
  }
  if (period === "month") {
    const ym = today.slice(0, 7);
    const [y, m] = ym.split("-").map(Number);
    const days = getDaysInMonth(y!, m!);
    return { from: `${ym}-01`, to: `${ym}-${String(days).padStart(2, "0")}`, label: `هذا الشهر (${ym})` };
  }
  if (period === "year") {
    const yy = today.slice(0, 4);
    return { from: `${yy}-01-01`, to: `${yy}-12-31`, label: `هذه السنة (${yy})` };
  }
  const f = customFrom || today;
  const t = customTo || f;
  return { from: f <= t ? f : t, to: f <= t ? t : f, label: `فترة مخصصة (${f} إلى ${t})` };
}

/**
 * `/reports/:kind` — Original ReportView preserved completely,
 * with a clean toggle button to open the Updated Advances Report section.
 */
export function ReportView() {
  const { t } = useTranslation();
  const lang = useLang();
  const { kind } = useParams();
  const catalog = useReportCatalog(lang);
  const info = catalog.data?.find((r) => r.kind === kind);
  const [showUpdatedAdvances, setShowUpdatedAdvances] = useState(false);

  if (catalog.isPending) return <Splash inline />;
  if (!info?.allowed) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <EmptyState
          icon={FileX}
          title={t("reports:unavailable.title")}
          body={t("reports:unavailable.body")}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <BackLink />
        <Button
          type="button"
          variant={showUpdatedAdvances ? "outline" : "primary"}
          onClick={() => setShowUpdatedAdvances((prev) => !prev)}
          className="inline-flex items-center gap-2"
        >
          <FileSpreadsheet aria-hidden className="size-4" />
          <span>
            {showUpdatedAdvances
              ? "العودة للتقرير الأصلي"
              : "الدخول إلى تقارير السلف المحدث"}
          </span>
        </Button>
      </div>

      {showUpdatedAdvances ? (
        <UpdatedAdvancesSection title="تقرير السلف المحدث" />
      ) : (
        <ReportScreen key={info.kind} info={info} />
      )}
    </div>
  );
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Link
      to="/reports"
      className="inline-flex min-h-11 items-center gap-2 self-start font-semibold text-ink-2 hover:text-ink"
    >
      <ArrowLeft aria-hidden className="size-5 rtl:-scale-x-100" />
      {t("reports:back")}
    </Link>
  );
}

function ReportScreen({ info }: { info: ReportInfo }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<FilterState>(() => initialFilters(params));
  const request = requestOf(info, filters);
  const report = useReport(request ? { ...request, lang } : null);
  const missing = missingFilter(info, filters);
  const view = request ? report.data : undefined;

  let body = null;
  if (missing) {
    body = (
      <p className="rounded-card border border-dashed border-line p-6 text-ink-2">
        {t(`reports:required.${missing}`)}
      </p>
    );
  } else if (request && report.error) {
    body = (
      <p role="alert" className="text-danger">
        {errorText(report.error)}
      </p>
    );
  } else if (request && view) {
    body = <ReportBody view={view} request={request} />;
  } else if (request) {
    body = <Splash inline />;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">{info.title}</h1>
        {view ? <p className="text-ink-2">{view.subtitle}</p> : null}
      </div>
      <ReportFilters info={info} value={filters} onChange={setFilters} />
      {body}
    </div>
  );
}

function ReportBody({ view, request }: { view: View; request: ReportRequest }) {
  const { t } = useTranslation();
  const lang = useLang();
  const chart = chartOf(view, lang);
  return (
    <div className="flex flex-col gap-4">
      {chart ? (
        <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4">
          <BarChart
            title={t("reports:chart.title", { value: chart.valueLabel })}
            kind={chart.kind}
            rows={chart.rows}
            formatValue={chart.formatValue}
          />
          {chart.cut ? (
            <p className="text-sm text-ink-2">
              {t("reports:chart.first", { rows: formatNumber(chart.rows.length, lang) })}
            </p>
          ) : null}
        </div>
      ) : null}
      {view.report.truncated ? (
        <p role="status" className="rounded-control border border-warn bg-warn-soft p-3 text-warn">
          {t("reports:truncated", { rows: formatNumber(view.report.table.rows.length, lang) })}
        </p>
      ) : null}
      <div className="flex justify-end">
        <ExportMenu target={{ kind: "report", request }} />
      </div>
      <ReportTable view={view} />
    </div>
  );
}

function chartOf(view: View, lang: Lang) {
  const chart = view.report.chart;
  if (!chart) return null;
  const { columns, rows } = view.report.table;
  const labelAt = columns.findIndex((c) => c.key === chart.label);
  const valueAt = columns.findIndex((c) => c.key === chart.value);
  const label = columns[labelAt];
  const value = columns[valueAt];
  if (!label || !value) return null;
  const all: BarRow[] = rows.flatMap((row) => {
    const cell = row[valueAt];
    if (typeof cell !== "number") return [];
    const name = formatCell(label.kind, row[labelAt] ?? null, lang, label.tag ?? null, view.tagLabels);
    return [{ label: name, value: cell }];
  });
  const ranked = chart.kind === "h_bar";
  return {
    kind: ranked ? ("hbar" as const) : ("bar" as const),
    rows: ranked ? all.slice(0, CHART_ROWS) : all,
    cut: ranked && all.length > CHART_ROWS,
    valueLabel: view.labels[valueAt] ?? value.key,
    formatValue: (v: number) => formatCell(value.kind, v, lang),
  };
}

function UpdatedAdvancesSection({ title }: { title: string }) {
  const today = todayDateString();
  const staff = useStaff();
  const [periodFilter, setPeriodFilter] = useState<PeriodFilterType>("month");
  const [customFrom, setCustomFrom] = useState<string>(today);
  const [customTo, setCustomTo] = useState<string>(today);
  const [daysDisplayMode, setDaysDisplayMode] = useState<DaysDisplayMode>("recorded_only");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("all");
  const [syncTick, setSyncTick] = useState(0);
  const [zeroedMap, setZeroedMap] = useState<Record<string, ZeroedAdvanceRecord>>(() =>
    readZeroedAdvances(),
  );

  useEffect(() => {
    const handleSync = () => {
      setSyncTick((prev) => prev + 1);
      setZeroedMap(readZeroedAdvances());
    };
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
    window.addEventListener("storage", handleSync);
    return () => {
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
      window.removeEventListener("storage", handleSync);
    };
  }, []);

  const registeredEmployees = useMemo(() => {
    void syncTick;
    const map = new Map<string, { userId: string; displayName: string }>();
    for (const member of staff.data ?? []) {
      map.set(member.userId, { userId: member.userId, displayName: member.displayName || member.userId });
    }
    for (const rec of readAllAttendanceRecords()) {
      if (rec.userId && !map.has(rec.userId)) map.set(rec.userId, { userId: rec.userId, displayName: rec.userId });
    }
    for (const rep of readRepayLedger()) {
      if (rep.userId && !map.has(rep.userId)) map.set(rep.userId, { userId: rep.userId, displayName: rep.userId });
    }
    return Array.from(map.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, "ar"));
  }, [staff.data, syncTick]);

  const { rows, totals, bounds } = useMemo(() => {
    void syncTick;
    const b = getPeriodBounds(periodFilter, customFrom, customTo);
    const records = readAllAttendanceRecords();
    const repays = readRepayLedger();
    const nameMap = new Map(registeredEmployees.map((e) => [e.userId, e.displayName]));

    const grouped = new Map<string, { userId: string; date: string; taken: number; repaid: number }>();
    for (const r of records) {
      if ((r.advanceAmount || 0) <= 0) continue;
      if (selectedEmployeeId !== "all" && r.userId !== selectedEmployeeId) continue;
      if (r.date < b.from || r.date > b.to) continue;
      if (zeroedMap[r.userId]) continue;
      const key = `${r.userId}__${r.date}`;
      const cur = grouped.get(key) ?? { userId: r.userId, date: r.date, taken: 0, repaid: 0 };
      cur.taken = roundToTwoDecimals(cur.taken + r.advanceAmount);
      grouped.set(key, cur);
    }
    for (const rep of repays) {
      if ((rep.amount || 0) <= 0) continue;
      if (selectedEmployeeId !== "all" && rep.userId !== selectedEmployeeId) continue;
      if (rep.date < b.from || rep.date > b.to) continue;
      if (zeroedMap[rep.userId]) continue;
      const key = `${rep.userId}__${rep.date}`;
      const cur = grouped.get(key) ?? { userId: rep.userId, date: rep.date, taken: 0, repaid: 0 };
      cur.repaid = roundToTwoDecimals(cur.repaid + rep.amount);
      grouped.set(key, cur);
    }

    const sorted = Array.from(grouped.values()).sort(
      (a, b2) => a.date.localeCompare(b2.date) || (nameMap.get(a.userId) ?? a.userId).localeCompare(nameMap.get(b2.userId) ?? b2.userId, "ar"),
    );

    let sumTaken = 0;
    let sumRepaid = 0;
    const out = sorted.map((item) => {
      sumTaken = roundToTwoDecimals(sumTaken + item.taken);
      sumRepaid = roundToTwoDecimals(sumRepaid + item.repaid);
      return {
        key: `${item.userId}__${item.date}`,
        userId: item.userId,
        weekday: formatWeekdayArabic(item.date) || "—",
        date: item.date,
        employeeName: nameMap.get(item.userId) ?? item.userId,
        taken: item.taken,
        repaid: item.repaid,
        remaining: roundToTwoDecimals(item.taken - item.repaid),
      };
    });

    return {
      rows: out,
      totals: { taken: sumTaken, repaid: sumRepaid, remaining: roundToTwoDecimals(sumTaken - sumRepaid) },
      bounds: b,
    };
  }, [customFrom, customTo, periodFilter, registeredEmployees, selectedEmployeeId, syncTick, zeroedMap]);

  const handleResetAll = useCallback(() => {
    const cleaned = readAllAttendanceRecords().map((r) => ({ ...r, advanceAmount: 0 }));
    writeAllAttendanceRecords(cleaned);
    writeRepayLedger([]);
    writeZeroedAdvances({});
    setZeroedMap({});
    setSyncTick((p) => p + 1);
    toast.success("تم تصفير سجل السلف بالكامل");
  }, []);

  return (
    <div className="flex flex-col gap-4" dir="rtl">
      <h1 className="text-2xl font-bold">{title}</h1>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value as PeriodFilterType)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-3 text-sm font-semibold"
          >
            <option value="today">هذا اليوم</option>
            <option value="week">هذا الأسبوع</option>
            <option value="month">هذا الشهر</option>
            <option value="year">هذه السنة</option>
            <option value="custom">فترة مخصصة</option>
          </select>
          {periodFilter === "custom" ? (
            <>
              <input
                type="date"
                dir="ltr"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="min-h-10 rounded-control border border-line bg-surface-2 px-2 text-xs"
              />
              <input
                type="date"
                dir="ltr"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="min-h-10 rounded-control border border-line bg-surface-2 px-2 text-xs"
              />
            </>
          ) : null}
          <select
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            className="min-h-10 min-w-40 rounded-control border border-line bg-surface-2 px-3 text-sm font-semibold"
          >
            <option value="all">كل الموظفين</option>
            {registeredEmployees.map((emp) => (
              <option key={emp.userId} value={emp.userId}>
                {emp.displayName}
              </option>
            ))}
          </select>
          <select
            value={daysDisplayMode}
            onChange={(e) => setDaysDisplayMode(e.target.value as DaysDisplayMode)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-2 text-xs font-semibold"
          >
            <option value="recorded_only">الأيام المسجلة فعلياً</option>
            <option value="all_days">كل الأيام</option>
          </select>
        </div>
        <Button type="button" variant="outline" onClick={handleResetAll} className="text-danger">
          تصفير الكل
        </Button>
      </div>

      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2">
            <tr className="h-11 border-b border-line">
              <th className="border-e border-line px-3">اليوم</th>
              <th className="border-e border-line px-3">التاريخ</th>
              <th className="border-e border-line px-3">اسم الموظف</th>
              <th className="border-e border-line px-3">السلف المصروفة</th>
              <th className="border-e border-line px-3">السلف المسددة</th>
              <th className="px-3">الإجمالي أو الباقي</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-ink-2">
                  لا توجد بيانات سلف مسجلة للفترة المختارة ({bounds.label}).
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.key} className="h-10 border-b border-line even:bg-surface-2/60">
                  <td className="border-e border-line px-3 text-center">{r.weekday}</td>
                  <td className="border-e border-line px-3 text-center">
                    <bdi dir="ltr">{toWesternDigits(r.date)}</bdi>
                  </td>
                  <td className="border-e border-line px-3 text-center font-bold">
                    <div className="inline-flex items-center justify-center gap-2">
                      <Avatar name={r.employeeName} userId={r.userId} />
                      <span>{r.employeeName}</span>
                    </div>
                  </td>
                  <td className="border-e border-line px-3 text-center">{formatExactDecimal(r.taken)}</td>
                  <td className="border-e border-line px-3 text-center text-emerald-700">{formatExactDecimal(r.repaid)}</td>
                  <td className="px-3 text-center font-bold">{formatExactDecimal(r.remaining)}</td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot className="bg-surface-2 font-bold">
            <tr className="h-11">
              <td colSpan={3} className="border-e border-line px-3 text-center">
                الإجمالي
              </td>
              <td className="border-e border-line px-3 text-center">{formatExactDecimal(totals.taken)}</td>
              <td className="border-e border-line px-3 text-center text-emerald-700">{formatExactDecimal(totals.repaid)}</td>
              <td className="px-3 text-center">{formatExactDecimal(totals.remaining)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
