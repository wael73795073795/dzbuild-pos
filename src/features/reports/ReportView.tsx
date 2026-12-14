import { ArrowLeft, FileX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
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
  formatWeekdayArabic,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  todayDateString,
  toWesternDigits,
} from "@/lib/attendance";
import { formatNumber } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import { useReport, useReportCatalog } from "@/lib/ipc/reports";
import { useStaff } from "@/lib/ipc/staff";
import type { ReportInfo, ReportRequest, ReportView as View, TableColumn } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { type FilterState, ReportFilters, initialFilters, missingFilter, requestOf } from "./ReportFilters";

/** Ranked names drawn at most (the table keeps every row). */
const CHART_ROWS = 20;
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";

type ExportScopeMode = "actual_days" | "full_month" | "custom_range";

interface RepayLedgerEntry {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note?: string;
  createdAt: number;
}

function normalizeIsoDate(raw: string): string {
  const s = toWesternDigits(String(raw ?? "")).trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const yyyy = slashMatch[3];
    let mm = p1;
    let dd = p2;
    if (p1 > 12 && p2 <= 12) {
      dd = p1;
      mm = p2;
    } else if (p2 > 12 && p1 <= 12) {
      mm = p1;
      dd = p2;
    }
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  }
  return s;
}

function readRepayLedger(): RepayLedgerEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RepayLedgerEntry => Boolean(item && typeof item === "object"))
      .map((item) => ({
        id: String(item.id ?? `${item.userId ?? ""}_${item.date ?? ""}_${item.createdAt ?? Date.now()}`),
        userId: String(item.userId ?? ""),
        date: normalizeIsoDate(String(item.date ?? "")),
        amount: roundToTwoDecimals(Number(item.amount) || 0),
        note: typeof item.note === "string" ? item.note : undefined,
        createdAt: Number(item.createdAt) || 0,
      }))
      .filter((item) => item.userId && item.amount > 0);
  } catch {
    return [];
  }
}

function isAdvanceReportKind(kind: string | undefined): boolean {
  if (!kind) return false;
  const k = kind.toLowerCase();
  return (
    k.includes("advance") ||
    k.includes("advances") ||
    k.includes("loan") ||
    k.includes("staff_advance") ||
    k.includes("سلف") ||
    k.includes("سلفيات")
  );
}

interface ParsedFilterCriteria {
  from?: string;
  to?: string;
  userFilter?: string;
  periodKind?: string;
}

function parseFilterCriteria(filters: FilterState, request?: ReportRequest): ParsedFilterCriteria {
  const rec = (filters ?? {}) as unknown as Record<string, unknown>;
  const reqRec = (request ?? {}) as unknown as Record<string, unknown>;

  const rawFrom =
    rec.from ?? rec.startDate ?? rec.dateFrom ?? rec.date ?? rec.day ??
    reqRec.from ?? reqRec.startDate ?? reqRec.dateFrom ?? reqRec.date;
  const rawTo =
    rec.to ?? rec.endDate ?? rec.dateTo ?? rec.date ?? rec.day ??
    reqRec.to ?? reqRec.endDate ?? reqRec.dateTo ?? reqRec.date;

  const fromNorm = typeof rawFrom === "string" ? normalizeIsoDate(rawFrom) : "";
  const toNorm = typeof rawTo === "string" ? normalizeIsoDate(rawTo) : "";

  const from = /^\d{4}-\d{2}-\d{2}$/.test(fromNorm) ? fromNorm : undefined;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(toNorm) ? toNorm : undefined;

  const rawUser =
    rec.cashierId ?? rec.cashier ?? rec.userId ?? rec.employeeId ?? rec.staffId ?? rec.user ?? rec.employee ??
    reqRec.cashierId ?? reqRec.cashier ?? reqRec.userId ?? reqRec.employeeId ?? reqRec.staffId;
  const userFilter =
    typeof rawUser === "string" && rawUser.trim() && rawUser.trim().toLowerCase() !== "all"
      ? rawUser.trim().toLowerCase()
      : undefined;

  const rawPeriod = rec.period ?? rec.range ?? rec.preset ?? reqRec.period ?? reqRec.range;
  const periodKind = typeof rawPeriod === "string" ? rawPeriod.trim().toLowerCase() : undefined;

  return { from, to, userFilter, periodKind };
}

function matchesDateCriteria(dateStr: string, criteria: ParsedFilterCriteria): boolean {
  const d = normalizeIsoDate(dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;

  if (criteria.from || criteria.to) {
    if (criteria.from && d < criteria.from) return false;
    if (criteria.to && d > criteria.to) return false;
    return true;
  }

  const today = todayDateString();
  if (criteria.periodKind) {
    if (criteria.periodKind.includes("today") || criteria.periodKind === "day") {
      return d === today;
    }
    if (criteria.periodKind.includes("month")) {
      return d.startsWith(today.slice(0, 7));
    }
  }

  return true;
}

function matchesUserCriteria(
  userId: string,
  displayName: string,
  userFilter: string | undefined,
): boolean {
  if (!userFilter) return true;
  const uidLower = String(userId ?? "").toLowerCase();
  const nameLower = String(displayName ?? "").toLowerCase();
  return uidLower === userFilter || uidLower.includes(userFilter) || nameLower.includes(userFilter);
}

function buildTableRowsFromStaffSheet(params: {
  columns: readonly TableColumn[];
  labels: readonly string[];
  criteria: ParsedFilterCriteria;
  includeZeroMovementDays?: boolean;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
}): { rows: Array<Array<string | number | boolean | null>>; summary: number | null } {
  const { columns, labels, criteria, includeZeroMovementDays = false, staffList } = params;

  const nameByUser = new Map<string, string>();
  for (const member of staffList) {
    if (member.userId) {
      nameByUser.set(member.userId, member.displayName?.trim() || member.userId);
    }
  }

  const allRecords = readAllAttendanceRecords();
  const repayEntries = readRepayLedger();

  for (const rec of allRecords) {
    if (rec.userId && !nameByUser.has(rec.userId)) {
      nameByUser.set(rec.userId, rec.userId);
    }
  }
  for (const rep of repayEntries) {
    if (rep.userId && !nameByUser.has(rep.userId)) {
      nameByUser.set(rep.userId, rep.userId);
    }
  }

  interface GroupedEntry {
    userId: string;
    employeeName: string;
    date: string;
    advance: number;
    repaid: number;
    deduction: number;
    note: string;
  }

  const groupedMap = new Map<string, GroupedEntry>();

  for (const rec of allRecords) {
    const normDate = normalizeIsoDate(rec.date || "");
    if (!matchesDateCriteria(normDate, criteria)) continue;
    const uid = rec.userId;
    if (!uid) continue;
    const empName = nameByUser.get(uid) || uid;
    if (!matchesUserCriteria(uid, empName, criteria.userFilter)) continue;

    const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
    const ded = roundToTwoDecimals(Number(rec.deductionAmount) || 0);
    const key = `${uid}__${normDate}`;
    const existing = groupedMap.get(key) ?? {
      userId: uid,
      employeeName: empName,
      date: normDate,
      advance: 0,
      repaid: 0,
      deduction: 0,
      note: String(rec.note ?? ""),
    };
    existing.advance = roundToTwoDecimals(existing.advance + adv);
    existing.deduction = roundToTwoDecimals(existing.deduction + ded);
    if (!existing.note && rec.note) existing.note = String(rec.note);
    groupedMap.set(key, existing);
  }

  for (const rep of repayEntries) {
    const normDate = normalizeIsoDate(rep.date || "");
    if (!matchesDateCriteria(normDate, criteria)) continue;
    const uid = rep.userId;
    if (!uid) continue;
    const empName = nameByUser.get(uid) || uid;
    if (!matchesUserCriteria(uid, empName, criteria.userFilter)) continue;

    const repAmt = roundToTwoDecimals(Number(rep.amount) || 0);
    const key = `${uid}__${normDate}`;
    const existing = groupedMap.get(key) ?? {
      userId: uid,
      employeeName: empName,
      date: normDate,
      advance: 0,
      repaid: 0,
      deduction: 0,
      note: String(rep.note ?? ""),
    };
    existing.repaid = roundToTwoDecimals(existing.repaid + repAmt);
    if (!existing.note && rep.note) existing.note = String(rep.note);
    groupedMap.set(key, existing);
  }

  const filteredEntries = Array.from(groupedMap.values())
    .filter((e) =>
      includeZeroMovementDays
        ? true
        : roundToTwoDecimals(e.advance) > 0 || roundToTwoDecimals(e.repaid) > 0,
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"));

  let totalSummary = 0;

  const rows = filteredEntries.map((entry) => {
    const cells = columns.map((col, idx) => {
      const key = String(col.key ?? "").toLowerCase();
      const lbl = String(labels?.[idx] ?? "").toLowerCase();

      if (
        key.includes("user") ||
        key.includes("cashier") ||
        key.includes("employee") ||
        key.includes("staff") ||
        key.includes("name") ||
        lbl.includes("المستخدم") ||
        lbl.includes("الكاشير") ||
        lbl.includes("الموظف") ||
        lbl.includes("الاسم")
      ) {
        return entry.employeeName;
      }

      if (key.includes("date") || key.includes("day") || lbl.includes("التاريخ") || lbl.includes("اليوم")) {
        return entry.date;
      }

      if (key.includes("weekday") || lbl.includes("اليوم")) {
        return formatWeekdayArabic(entry.date) || "";
      }

      if (
        key.includes("repay") ||
        key.includes("paid") ||
        key.includes("repaid") ||
        key.includes("settle") ||
        lbl.includes("تسديد") ||
        lbl.includes("سداد") ||
        lbl.includes("المسدد") ||
        lbl.includes("مسدد")
      ) {
        return roundToTwoDecimals(entry.repaid);
      }

      if (
        key.includes("advance") ||
        key.includes("loan") ||
        key.includes("salaf") ||
        key.includes("prepaid") ||
        lbl.includes("سلف") ||
        lbl.includes("سلفيات") ||
        lbl.includes("مقدماً") ||
        lbl.includes("مقدما")
      ) {
        return roundToTwoDecimals(entry.advance);
      }

      if (key.includes("deduct") || lbl.includes("خصم") || lbl.includes("مخصوم")) {
        return roundToTwoDecimals(entry.deduction);
      }

      if (
        key.includes("rem") ||
        key.includes("balance") ||
        key.includes("net") ||
        lbl.includes("الباقي") ||
        lbl.includes("باقي") ||
        lbl.includes("الصافي")
      ) {
        return roundToTwoDecimals(entry.advance - entry.repaid);
      }

      if (key.includes("note") || lbl.includes("ملاحظ")) {
        return entry.note;
      }

      if (col.kind === "money" || col.kind === "number") {
        return 0;
      }
      return "";
    });

    totalSummary = roundToTwoDecimals(totalSummary + entry.advance);
    return cells;
  });

  return {
    rows,
    summary: filteredEntries.length > 0 ? totalSummary : 0,
  };
}

function syncViewWithStaffSheet(params: {
  view: View;
  filters: FilterState;
  request?: ReportRequest;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
}): View {
  const { view, filters, request, staffList } = params;
  const criteria = parseFilterCriteria(filters, request);
  const built = buildTableRowsFromStaffSheet({
    columns: view.report.table.columns,
    labels: view.labels ?? [],
    criteria,
    includeZeroMovementDays: false,
    staffList,
  });

  return {
    ...view,
    report: {
      ...view.report,
      total: built.rows.length,
      truncated: false,
      table: {
        ...view.report.table,
        rows: built.rows,
      },
      totals: view.report.totals
        ? view.report.totals.map((tCell, tIdx) => {
            if (typeof tCell === "number") {
              const colKey = String(view.report.table.columns[tIdx]?.key ?? "").toLowerCase();
              if (colKey.includes("repay") || colKey.includes("paid")) {
                return roundToTwoDecimals(
                  built.rows.reduce((sum, r) => sum + (Number(r[tIdx]) || 0), 0),
                );
              }
              if (colKey.includes("rem") || colKey.includes("balance") || colKey.includes("net")) {
                return roundToTwoDecimals(
                  built.rows.reduce((sum, r) => sum + (Number(r[tIdx]) || 0), 0),
                );
              }
              return built.summary;
            }
            return tCell;
          })
        : view.report.totals,
    },
  };
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function triggerDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

  const { title, subtitle, headers, rows, summaryRow } = params;
  const theadHtml = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const tbodyHtml =
    rows.length === 0
      ? `<tr><td colspan="${Math.max(headers.length, 1)}">لا توجد بيانات</td></tr>`
      : rows
          .map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
          .join("");

  const tfootHtml =
    summaryRow && summaryRow.length > 0
      ? `<tfoot><tr>${summaryRow.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr></tfoot>`
      : "";

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Tahoma, Arial, sans-serif; background: #ffffff; color: #0f172a; margin: 14px; }
    .header { background: #1e3a5f; color: #ffffff; padding: 12px 16px; border-radius: 6px; margin-bottom: 12px; }
    .header h1 { margin: 0 0 4px; font-size: 18px; }
    .header p { margin: 0; font-size: 12.5px; opacity: 0.92; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #94a3b8; padding: 7px 9px; text-align: center; font-size: 12.5px; font-weight: bold; }
    thead th { background: #0f4c81; color: #ffffff; }
    tbody tr:nth-child(even) { background: #f1f5f9; }
    tfoot td { background: #dcfce7; color: #047857; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(title)}</h1>
    ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ""}
  </div>
  <table>
    <thead><tr>${theadHtml}</tr></thead>
    <tbody>${tbodyHtml}</tbody>
    ${tfootHtml}
  </table>
</body>
</html>`;
}


function exportTableSnapshotAsPng(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): void {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const colCount = Math.max(headers.length, 1);
  const colWidth = 175;
  const tableWidth = colCount * colWidth;
  const padX = 24;
  const padY = 24;
  const width = tableWidth + padX * 2;

  const titleH = 48;
  const subH = subtitle ? 32 : 0;
  const gapH = 12;
  const headH = 38;
  const rowH = 34;
  const footH = summaryRow && summaryRow.length > 0 ? 38 : 0;
  const displayRows = Math.max(rows.length, 1);
  const height = padY * 2 + titleH + subH + gapH + headH + displayRows * rowH + footH;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  const drawCell = (
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    opts?: { bg?: string; color?: string; font?: string; border?: string },
  ) => {
    ctx.fillStyle = opts?.bg ?? "#ffffff";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = opts?.border ?? "#cbd5e1";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    ctx.fillStyle = opts?.color ?? "#0f172a";
    ctx.font = opts?.font ?? "600 12.5px Tahoma, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let label = text;
    const maxW = Math.max(12, w - 10);
    if (ctx.measureText(label).width > maxW) {
      while (label.length > 1 && ctx.measureText(`${label}…`).width > maxW) {
        label = label.slice(0, -1);
      }
      label = `${label}…`;
    }
    ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
  };

  const startX = padX;
  let y = padY;

  drawCell(startX, y, tableWidth, titleH, title, {
    bg: "#1e3a5f",
    color: "#ffffff",
    font: "bold 17px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  y += titleH;

  if (subtitle) {
    drawCell(startX, y, tableWidth, subH, subtitle, {
      bg: "#e2e8f0",
      color: "#1e3a5f",
      font: "bold 12px Tahoma, Arial, sans-serif",
      border: "#94a3b8",
    });
    y += subH;
  }
  y += gapH;

  let hx = startX + tableWidth;
  headers.forEach((hText) => {
    hx -= colWidth;
    drawCell(hx, y, colWidth, headH, hText, {
      bg: "#0f4c81",
      color: "#ffffff",
      font: "bold 12.5px Tahoma, Arial, sans-serif",
    });
  });
  y += headH;

  if (rows.length === 0) {
    drawCell(startX, y, tableWidth, rowH, "لا توجد بيانات", {
      bg: "#ffffff",
      color: "#64748b",
      font: "bold 12.5px Tahoma, Arial, sans-serif",
    });
  } else {
    rows.forEach((r, idx) => {
      const zebra = idx % 2 === 1 ? "#f1f5f9" : "#ffffff";
      let rx = startX + tableWidth;
      for (let c = 0; c < colCount; c++) {
        rx -= colWidth;
        drawCell(rx, y, colWidth, rowH, r[c] ?? "", {
          bg: zebra,
          color: "#0f172a",
          font: "bold 12px Tahoma, Arial, sans-serif",
        });
      }
      y += rowH;
    });
  }

  if (summaryRow && summaryRow.length > 0) {
    let fx = startX + tableWidth;
    for (let c = 0; c < colCount; c++) {
      fx -= colWidth;
      drawCell(fx, y, colWidth, footH, summaryRow[c] ?? "", {
        bg: "#dcfce7",
        color: "#047857",
        font: "bold 12.5px Tahoma, Arial, sans-serif",
        border: "#1e3a5f",
      });
    }
  }

  const dataUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `report-${todayDateString()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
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
      if (!e.key || e.key.includes("dzbuild_staff_") || e.key.includes("attendance")) {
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

  const view = useMemo(() => {
    void sheetTick;
    if (!request || !report.data) return undefined;
    if (!isAdvanceReportKind(info.kind)) return report.data;
    return syncViewWithStaffSheet({
      view: report.data,
      filters,
      request,
      staffList: staff.data ?? [],
    });
  }, [filters, info.kind, report.data, request, sheetTick, staff.data]);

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
    body = (
      <ReportBody
        view={view}
        request={request}
        filters={filters}
        title={info.title}
        staffList={staff.data ?? []}
      />
    );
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
      {body}
    </div>
  );
}

function ReportBody({
  view,
  request,
  filters,
  title,
  staffList,
}: {
  view: View;
  request: ReportRequest;
  filters: FilterState;
  title: string;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const chart = chartOf(view, lang);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const baseCriteria = useMemo(() => parseFilterCriteria(filters, request), [filters, request]);
  const defaultMonthPrefix = useMemo(() => {
    const anchor = baseCriteria.from || baseCriteria.to || todayDateString();
    return anchor.slice(0, 7);
  }, [baseCriteria.from, baseCriteria.to]);

  const [exportScope, setExportScope] = useState<ExportScopeMode>("actual_days");
  const [customFrom, setCustomFrom] = useState<string>(() => baseCriteria.from || `${defaultMonthPrefix}-01`);
  const [customTo, setCustomTo] = useState<string>(() => baseCriteria.to || todayDateString());

  useEffect(() => {
    if (baseCriteria.from) setCustomFrom(baseCriteria.from);
    if (baseCriteria.to) setCustomTo(baseCriteria.to);
  }, [baseCriteria.from, baseCriteria.to]);

  const resolveScopedSnapshot = (): {
    scopeLabel: string;
    headers: string[];
    rows: string[][];
    summaryRow?: string[];
  } => {
    const headers = view.report.table.columns.map((c, idx) => view.labels?.[idx] ?? c.key);

    if (exportScope === "full_month") {
      const monthPrefix =
        (customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom.slice(0, 7) : "") ||
        defaultMonthPrefix;
      const monthCriteria: ParsedFilterCriteria = {
        from: `${monthPrefix}-01`,
        to: `${monthPrefix}-31`,
        userFilter: baseCriteria.userFilter,
      };
      const built = buildTableRowsFromStaffSheet({
        columns: view.report.table.columns,
        labels: view.labels ?? [],
        criteria: monthCriteria,
        includeZeroMovementDays: false,
        staffList,
      });
      const formattedRows = built.rows.map((row) =>
        row.map((cell, cIdx) => {
          const col = view.report.table.columns[cIdx];
          if (!col) return String(cell ?? "");
          return formatCell(
            col.kind,
            typeof cell === "boolean" ? (cell ? "true" : "false") : ((cell as string | number | null) ?? null),
            lang,
            col.tag ?? null,
            view.tagLabels,
          );
        }),
      );
      return {
        scopeLabel: `الشهر بالكامل (${monthPrefix})`,
        headers,
        rows: formattedRows,
      };
    }

    if (exportScope === "custom_range") {
      const startD = normalizeIsoDate(customFrom) || todayDateString();
      const endD = normalizeIsoDate(customTo) || startD;
      const fromD = startD <= endD ? startD : endD;
      const toD = startD <= endD ? endD : startD;
      const rangeCriteria: ParsedFilterCriteria = {
        from: fromD,
        to: toD,
        userFilter: baseCriteria.userFilter,
      };
      const built = buildTableRowsFromStaffSheet({
        columns: view.report.table.columns,
        labels: view.labels ?? [],
        criteria: rangeCriteria,
        includeZeroMovementDays: false,
        staffList,
      });
      const formattedRows = built.rows.map((row) =>
        row.map((cell, cIdx) => {
          const col = view.report.table.columns[cIdx];
          if (!col) return String(cell ?? "");
          return formatCell(
            col.kind,
            typeof cell === "boolean" ? (cell ? "true" : "false") : ((cell as string | number | null) ?? null),
            lang,
            col.tag ?? null,
            view.tagLabels,
          );
        }),
      );
      return {
        scopeLabel: `فترة محددة (${fromD} إلى ${toD})`,
        headers,
        rows: formattedRows,
      };
    }

    // "actual_days": السجل الفعلي للأيام التي تم فيها سحب سلفة أو تسديد ضمن الفلاتر الحالية
    const domTable = containerRef.current?.querySelector("table");
    if (domTable) {
      const ths = Array.from(domTable.querySelectorAll("thead th")).map((th) =>
        (th.textContent ?? "").trim(),
      );
      const trs = Array.from(domTable.querySelectorAll("tbody tr")).map((tr) =>
        Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent ?? "").trim()),
      );
      const tfootCells = Array.from(domTable.querySelectorAll("tfoot tr:first-child td")).map((td) =>
        (td.textContent ?? "").trim(),
      );
      if (ths.length > 0) {
        return {
          scopeLabel: "الأيام الفعلية للسلف والتسديد",
          headers: ths,
          rows: trs.filter((r) => r.length > 0),
          summaryRow: tfootCells.length > 0 ? tfootCells : undefined,
        };
      }
    }

    const fallbackRows = view.report.table.rows.map((row) =>
      row.map((cell, cIdx) => {
        const col = view.report.table.columns[cIdx];
        if (!col) return String(cell ?? "");
        return formatCell(
          col.kind,
          typeof cell === "boolean" ? (cell ? "true" : "false") : ((cell as string | number | null) ?? null),
          lang,
          col.tag ?? null,
          view.tagLabels,
        );
      }),
    );

    return {
      scopeLabel: "الأيام الفعلية للسلف والتسديد",
      headers,
      rows: fallbackRows,
    };
  };

  const handleExportPng = () => {
    const snap = resolveScopedSnapshot();
    const fullSubtitle = [view.subtitle, snap.scopeLabel].filter(Boolean).join(" — ");
    exportTableSnapshotAsPng({
      title,
      subtitle: fullSubtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
  };

    const snap = resolveScopedSnapshot();
    const fullSubtitle = [view.subtitle, snap.scopeLabel].filter(Boolean).join(" — ");
    const html = buildPrintableReportHtml({
      title,
      subtitle: fullSubtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
    printWithoutPopup(html);
  };

  return (
    <div ref={containerRef} className="flex flex-col gap-4">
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="text-ink-2">نطاق التصدير:</span>
          <select
            aria-label="نطاق التصدير"
            value={exportScope}
            onChange={(e) => setExportScope(e.target.value as ExportScopeMode)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-sm font-semibold text-ink"
          >
            <option value="actual_days">الأيام الفعلية (السجل الفعلي للسلف/التسديد)</option>
            <option value="full_month">الشهر بالكامل</option>
            <option value="custom_range">فترة محددة (من - إلى)</option>
          </select>

          {exportScope === "custom_range" ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-xs text-ink-2">
                <span>من</span>
                <input
                  type="date"
                  dir="ltr"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="min-h-10 rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-ink"
                />
              </label>
              <label className="flex items-center gap-1 text-xs text-ink-2">
                <span>إلى</span>
                <input
                  type="date"
                  dir="ltr"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="min-h-10 rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-ink"
                />
              </label>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPng}
            className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-2"
          >
            <span>تصدير صورة PNG</span>
          </button>
          <button
            type="button"
            className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-2"
          >
          </button>
          <ExportMenu target={{ kind: "report", request }} />
        </div>
      </div>

      <ReportTable view={view} />
    </div>
  );
}

/** The backend's chart hint read from the table: its label and value columns (formatted like the
 * table cells), ranked names cut to {@link CHART_ROWS}. */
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
