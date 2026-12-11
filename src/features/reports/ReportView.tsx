import { ArrowLeft, FileX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { type BarRow, BarChart } from "@/components/bar-chart";
import { formatCell } from "@/components/data-table/cells";
import { ExportMenu } from "@/components/data-table/export-menu";
import { ReportTable } from "@/components/data-table/report-table";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  buildMonthlyAttendanceSheet,
  currentMonthKey,
  formatExactDecimal,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  todayDateString,
  toWesternDigits,
} from "@/lib/attendance";
import { formatNumber } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import { useReport, useReportCatalog } from "@/lib/ipc/reports";
import { useStaff } from "@/lib/ipc/staff";
import type { ReportInfo, ReportRequest, ReportView as View } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { type FilterState, ReportFilters, initialFilters, missingFilter, requestOf } from "./ReportFilters";

const CHART_ROWS = 20;
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";

function readRepaidByUserForMonth(monthKey: string): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return out;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const uid = typeof obj.userId === "string" ? obj.userId : "";
      const dt = typeof obj.date === "string" ? obj.date : "";
      const amt = Number(obj.amount) || 0;
      if (uid && dt.startsWith(monthKey) && amt > 0) {
        out.set(uid, roundToTwoDecimals((out.get(uid) ?? 0) + amt));
      }
    }
  } catch {
    // ignore storage parse errors
  }
  return out;
}

interface SheetAdvanceSummaryRow {
  userId: string;
  employeeName: string;
  date: string;
  monthKey: string;
  dayAdvance: number;
  monthAdvanceTotal: number;
  updatedAt: number;
}

function readSheetAdvancesSummary(selectedDate?: string): {
  rows: SheetAdvanceSummaryRow[];
  totalForDate: number;
  totalForMonth: number;
  activeDay: string;
  activeMonth: string;
} {
  const targetDay =
    selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(toWesternDigits(selectedDate))
      ? toWesternDigits(selectedDate)
      : todayDateString();
  const targetMonth = targetDay.slice(0, 7) || currentMonthKey();

  const allRecords = readAllAttendanceRecords();
  const monthByUser = new Map<string, number>();

  for (const rec of allRecords) {
    if (rec.date.startsWith(targetMonth)) {
      const prev = monthByUser.get(rec.userId) ?? 0;
      monthByUser.set(rec.userId, roundToTwoDecimals(prev + (Number(rec.advanceAmount) || 0)));
    }
  }

  const dayRecords = allRecords.filter((rec) => rec.date === targetDay);
  const rows: SheetAdvanceSummaryRow[] = dayRecords.map((rec) => ({
    userId: rec.userId,
    employeeName: rec.userId,
    date: rec.date,
    monthKey: targetMonth,
    dayAdvance: roundToTwoDecimals(Number(rec.advanceAmount) || 0),
    monthAdvanceTotal: monthByUser.get(rec.userId) ?? 0,
    updatedAt: rec.updatedAt || 0,
  }));

  const totalForDate = roundToTwoDecimals(
    rows.reduce((acc, r) => acc + r.dayAdvance, 0),
  );
  const totalForMonth = roundToTwoDecimals(
    Array.from(monthByUser.values()).reduce((acc, v) => acc + v, 0),
  );

  return {
    rows,
    totalForDate,
    totalForMonth,
    activeDay: targetDay,
    activeMonth: targetMonth,
  };
}

function isAdvanceReportKind(kind: string | undefined): boolean {
  if (!kind) return false;
  const k = kind.toLowerCase();
  return k.includes("advance") || k.includes("advances") || k.includes("loan") || k.includes("staff_advance");
}

function syncViewWithSheetAdvances(
  view: View,
  selectedDate: string | undefined,
  employeeNames: Map<string, string>,
  employeeSalaries?: Map<string, number | null | undefined>,
): View {
  type TableCell = View["report"]["table"]["rows"][number][number];
  const sheetSummary = readSheetAdvancesSummary(selectedDate);
  const dayAdvByUser = new Map<string, number>();
  const monthAdvByUser = new Map<string, number>();
  const monthDedByUser = new Map<string, number>();
  const monthNetByUser = new Map<string, number>();
  const monthRepaidByUser = readRepaidByUserForMonth(sheetSummary.activeMonth);

  for (const r of sheetSummary.rows) {
    dayAdvByUser.set(r.userId, r.dayAdvance);
  }
  const allRecs = readAllAttendanceRecords();
  const userIdsInMonth = new Set<string>();
  for (const rec of allRecs) {
    if (rec.date.startsWith(sheetSummary.activeMonth)) {
      userIdsInMonth.add(rec.userId);
      monthAdvByUser.set(
        rec.userId,
        roundToTwoDecimals((monthAdvByUser.get(rec.userId) ?? 0) + (Number(rec.advanceAmount) || 0)),
      );
      monthDedByUser.set(
        rec.userId,
        roundToTwoDecimals((monthDedByUser.get(rec.userId) ?? 0) + (Number(rec.deductionAmount) || 0)),
      );
    }
  }
  for (const uid of monthRepaidByUser.keys()) {
    userIdsInMonth.add(uid);
  }

  for (const uid of userIdsInMonth) {
    const mSheet = buildMonthlyAttendanceSheet({
      userId: uid,
      monthKey: sheetSummary.activeMonth,
      monthlySalary: employeeSalaries?.get(uid) ?? null,
      expectedDailyHours: 8,
      records: allRecs,
    });
    monthNetByUser.set(uid, roundToTwoDecimals(mSheet.finalBalance));
  }

  const columns = view.report.table.columns;
  const matchedUsers = new Set<string>();

  const rows: TableCell[][] = view.report.table.rows.map((row) => {
    const nextRow: TableCell[] = [...row];
    const rowStr = row.map((c) => String(c ?? "")).join(" ");

    let matchedUserId: string | null = null;
    for (const [uid, name] of employeeNames.entries()) {
      if (uid && (rowStr.includes(uid) || (name && rowStr.includes(name)))) {
        matchedUserId = uid;
        matchedUsers.add(uid);
        break;
      }
    }

    columns.forEach((col, idx) => {
      const keyLower = col.key.toLowerCase();
      if (!matchedUserId) return;
      const advVal = roundToTwoDecimals(monthAdvByUser.get(matchedUserId) ?? 0);
      const repVal = roundToTwoDecimals(monthRepaidByUser.get(matchedUserId) ?? 0);
      const dedVal = roundToTwoDecimals(monthDedByUser.get(matchedUserId) ?? 0);
      const remVal = roundToTwoDecimals(Math.max(0, advVal - repVal));

      if (keyLower.includes("repay") || keyLower.includes("paid") || keyLower.includes("returned")) {
        nextRow[idx] = repVal;
      } else if (keyLower.includes("deduct")) {
        nextRow[idx] = dedVal;
      } else if (keyLower.includes("remain") || keyLower.includes("balance") || keyLower.includes("net") || keyLower.includes("owed")) {
        nextRow[idx] = keyLower.includes("balance") || keyLower.includes("net")
          ? roundToTwoDecimals(monthNetByUser.get(matchedUserId) ?? remVal)
          : remVal;
      } else if (
        keyLower.includes("advance") ||
        keyLower.includes("loan") ||
        keyLower.includes("salaf")
      ) {
        nextRow[idx] =
          keyLower.includes("day") || keyLower.includes("today")
            ? (dayAdvByUser.get(matchedUserId) ?? 0)
            : advVal;
      }
    });

    return nextRow;
  });

  // إذا كان الجدول فارغاً أو لم يظهر فيه موظفون لهم سلف/خصومات في الشهر، نضيف صفوفهم من جدول الموظفين
  const extraRows: TableCell[][] = [];
  for (const uid of userIdsInMonth) {
    if (matchedUsers.has(uid)) continue;
    const advVal = roundToTwoDecimals(monthAdvByUser.get(uid) ?? 0);
    const repVal = roundToTwoDecimals(monthRepaidByUser.get(uid) ?? 0);
    const dedVal = roundToTwoDecimals(monthDedByUser.get(uid) ?? 0);
    if (advVal === 0 && repVal === 0 && dedVal === 0) continue;

    const empName = employeeNames.get(uid) ?? uid;
    const remVal = roundToTwoDecimals(Math.max(0, advVal - repVal));
    const builtRow = columns.map((col, idx) => {
      const keyLower = col.key.toLowerCase();
      if (idx === 0 || keyLower.includes("user") || keyLower.includes("staff") || keyLower.includes("employee") || keyLower.includes("name")) {
        return empName;
      }
      if (keyLower.includes("repay") || keyLower.includes("paid") || keyLower.includes("returned")) {
        return repVal;
      }
      if (keyLower.includes("deduct")) {
        return dedVal;
      }
      if (keyLower.includes("remain") || keyLower.includes("owed")) {
        return remVal;
      }
      if (keyLower.includes("balance") || keyLower.includes("net")) {
        return roundToTwoDecimals(monthNetByUser.get(uid) ?? remVal);
      }
      if (keyLower.includes("advance") || keyLower.includes("loan") || keyLower.includes("salaf")) {
        return advVal;
      }
      return 0;
    });
    extraRows.push(builtRow);
  }

  const combinedRows: TableCell[][] = [...rows, ...extraRows];

  const baseTotals = Array.isArray(view.report.table.totals)
    ? [...view.report.table.totals]
    : columns.map((_, idx) => (idx === 0 ? null : 0));

  const totals: TableCell[] = columns.map((col, idx) => {
    const keyLower = col.key.toLowerCase();
    const numericSum = combinedRows.reduce(
      (acc, r) => acc + (typeof r[idx] === "number" && Number.isFinite(r[idx]) ? Number(r[idx]) : 0),
      0,
    );
    if (
      keyLower.includes("advance") ||
      keyLower.includes("loan") ||
      keyLower.includes("salaf") ||
      keyLower.includes("repay") ||
      keyLower.includes("paid") ||
      keyLower.includes("returned") ||
      keyLower.includes("deduct") ||
      keyLower.includes("remain") ||
      keyLower.includes("balance") ||
      keyLower.includes("net") ||
      keyLower.includes("owed")
    ) {
      return roundToTwoDecimals(numericSum);
    }
    const fallback = baseTotals[idx];
    if (
      typeof fallback === "string" ||
      typeof fallback === "number" ||
      typeof fallback === "boolean"
    ) {
      return fallback;
    }
    return null;
  });

  return {
    ...view,
    report: {
      ...view.report,
      table: {
        ...view.report.table,
        rows: combinedRows,
        totals,
      },
    },
  };
}

export function ReportView() {
  const { t } = useTranslation();
  const lang = useLang();
  const { kind } = useParams();
  const catalog = useReportCatalog(lang);
  const info = catalog.data?.find((r) => r.kind === kind);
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
  return <ReportScreen key={info.kind} info={info} />;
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
  const [sheetTick, setSheetTick] = useState<number>(0);
  const staff = useStaff();

  useEffect(() => {
    const handleSync = () => {
      setSheetTick((prev) => prev + 1);
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes("dzbuild_staff_")) {
        handleSync();
      }
    };
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const request = requestOf(info, filters);
  const report = useReport(request ? { ...request, lang } : null);
  const missing = missingFilter(info, filters);

  const selectedDateFilter = useMemo(() => {
    const fRecord = filters as unknown as Record<string, unknown>;
    const candidate =
      fRecord.date ?? fRecord.from ?? fRecord.startDate ?? fRecord.day ?? todayDateString();
    return typeof candidate === "string" && candidate.trim() ? candidate : todayDateString();
  }, [filters]);

  const employeeNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const emp of staff.data ?? []) {
      map.set(emp.userId, emp.displayName);
    }
    return map;
  }, [staff.data]);

  const employeeSalaryMap = useMemo(() => {
    const map = new Map<string, number | null | undefined>();
    for (const emp of staff.data ?? []) {
      map.set(emp.userId, emp.monthlySalary);
    }
    return map;
  }, [staff.data]);

  const sheetAdvanceInfo = useMemo(() => {
    void sheetTick;
    const base = readSheetAdvancesSummary(selectedDateFilter);
    const enrichedRows = base.rows.map((r) => {
      const emp = (staff.data ?? []).find((p) => p.userId === r.userId);
      const monthSheet = buildMonthlyAttendanceSheet({
        userId: r.userId,
        monthKey: base.activeMonth,
        monthlySalary: emp?.monthlySalary ?? null,
        expectedDailyHours: 8,
      });
      return {
        ...r,
        employeeName: emp?.displayName ?? r.userId,
        monthAdvanceTotal: monthSheet.totalAdvances,
      };
    });
    const totalForMonth = roundToTwoDecimals(
      enrichedRows.reduce((sum, item) => sum + item.monthAdvanceTotal, 0),
    );
    return {
      ...base,
      rows: enrichedRows,
      totalForMonth,
    };
  }, [selectedDateFilter, sheetTick, staff.data]);

  const view = useMemo(() => {
    void sheetTick;
    if (!request || !report.data) return undefined;
    if (!isAdvanceReportKind(info.kind)) return report.data;
    return syncViewWithSheetAdvances(
      report.data,
      selectedDateFilter,
      employeeNameMap,
      employeeSalaryMap,
    );
  }, [employeeNameMap, employeeSalaryMap, info.kind, report.data, request, selectedDateFilter, sheetTick]);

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
      <BackLink />
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">{info.title}</h1>
        {view ? <p className="text-ink-2">{view.subtitle}</p> : null}
      </div>
      <ReportFilters info={info} value={filters} onChange={setFilters} />

      {isAdvanceReportKind(info.kind) ? (
        <section
          aria-label="سلف الجدول اليومية"
          className="rounded-card border border-line bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-base font-bold text-ink">
                سلف الجدول المرتبطة بالتقرير ({sheetAdvanceInfo.activeDay})
              </h2>
              <p className="text-xs text-ink-2">
                تُقرأ مباشرة من سلف جدول الموظف وتتحدث لحظياً في نفس اليوم دون ثبات على رقم قديم (الخصومات مستقلة بالجدول)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm font-bold tabular-nums">
              <span className="rounded-control bg-brand/10 px-3 py-1 text-brand">
                سلف اليوم ({sheetAdvanceInfo.activeDay}):{" "}
                <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalForDate)}</bdi>
              </span>
              <span className="rounded-control bg-emerald-500/15 px-3 py-1 text-emerald-700">
                إجمالي سلف الشهر ({sheetAdvanceInfo.activeMonth}):{" "}
                <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalForMonth)}</bdi>
              </span>
            </div>
          </div>

          {sheetAdvanceInfo.rows.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2">
              لا توجد سلف مسجلة في جدول اليوم ({sheetAdvanceInfo.activeDay}) حتى الآن؛ أي سلفة جديدة في نفس اليوم تظهر فوراً.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-surface-2 text-ink-2">
                  <tr className="h-9">
                    <th className="px-2 text-start font-semibold">الموظف</th>
                    <th className="px-2 text-start font-semibold">التاريخ</th>
                    <th className="px-2 text-end font-semibold">سلفة اليوم</th>
                    <th className="px-2 text-end font-semibold">إجمالي سلف الشهر</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetAdvanceInfo.rows.map((r) => (
                    <tr key={`${r.userId}_${r.date}`} className="h-9 border-t border-line">
                      <td className="px-2 font-semibold">{r.employeeName}</td>
                      <td className="px-2 tabular-nums">
                        <bdi dir="ltr">{r.date}</bdi>
                      </td>
                      <td className="px-2 text-end font-bold text-brand tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(r.dayAdvance)}</bdi>
                      </td>
                      <td className="px-2 text-end font-bold text-emerald-700 tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(r.monthAdvanceTotal)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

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
    if (typeof cell !== "number" || !Number.isFinite(cell)) return [];
    const numericVal: number = cell;
    const name = formatCell(label.kind, row[labelAt] ?? null, lang, label.tag ?? null, view.tagLabels);
    return [{ label: name, value: numericVal }];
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
