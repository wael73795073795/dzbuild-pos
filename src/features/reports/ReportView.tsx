import { ArrowLeft, FileX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { type BarRow, BarChart } from "@/components/bar-chart";
import { formatCell } from "@/components/data-table/cells";
import { ExportMenu } from "@/components/data-table/export-menu";
import { ReportTable } from "@/components/data-table/report-table";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  formatExactDecimal,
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
const STAFF_ZEROED_ADVANCES_KEY = "dzbuild_staff_zeroed_advances_v1";

type ExportScopeMode = "actual_days" | "full_month" | "custom_range";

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

interface AdvanceSettlementSummary {
  userId: string;
  employeeName: string;
  totalAdvance: number;
  totalRepaid: number;
  remaining: number;
  lastPaymentDate: string | null;
  isFullySettled: boolean;
  isSettledOnLastPaymentDay: boolean;
  isZeroed: boolean;
  canZeroAdvance: boolean;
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

function readZeroedAdvances(): Record<string, ZeroedAdvanceRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STAFF_ZEROED_ADVANCES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, ZeroedAdvanceRecord>;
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
    // ignore storage quota errors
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

function computeEmployeeAdvanceSettlements(params: {
  criteria: ParsedFilterCriteria;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
  zeroedMap: Record<string, ZeroedAdvanceRecord>;
}): AdvanceSettlementSummary[] {
  const { criteria, staffList, zeroedMap } = params;

  const nameByUser = new Map<string, string>();
  for (const member of staffList) {
    if (member.userId) {
      nameByUser.set(member.userId, member.displayName?.trim() || member.userId);
    }
  }

  const allRecords = readAllAttendanceRecords();
  const repayEntries = readRepayLedger();

  const statsMap = new Map<
    string,
    {
      userId: string;
      employeeName: string;
      totalAdvance: number;
      totalRepaid: number;
      lastPaymentDate: string | null;
      latestMovementDate: string | null;
    }
  >();

  for (const rec of allRecords) {
    const uid = String(rec.userId ?? "").trim();
    if (!uid) continue;
    const empName = nameByUser.get(uid) || uid;
    if (!matchesUserCriteria(uid, empName, criteria.userFilter)) continue;

    const normDate = normalizeIsoDate(rec.date || "");
    const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
    if (adv <= 0) continue;

    const entry = statsMap.get(uid) ?? {
      userId: uid,
      employeeName: empName,
      totalAdvance: 0,
      totalRepaid: 0,
      lastPaymentDate: null,
      latestMovementDate: null,
    };

    entry.totalAdvance = roundToTwoDecimals(entry.totalAdvance + adv);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normDate)) {
      if (!entry.latestMovementDate || normDate > entry.latestMovementDate) {
        entry.latestMovementDate = normDate;
      }
    }
    statsMap.set(uid, entry);
  }

  for (const rep of repayEntries) {
    const uid = String(rep.userId ?? "").trim();
    if (!uid) continue;
    const empName = nameByUser.get(uid) || uid;
    if (!matchesUserCriteria(uid, empName, criteria.userFilter)) continue;

    const normDate = normalizeIsoDate(rep.date || "");
    const amt = roundToTwoDecimals(Number(rep.amount) || 0);
    if (amt <= 0) continue;

    const entry = statsMap.get(uid) ?? {
      userId: uid,
      employeeName: empName,
      totalAdvance: 0,
      totalRepaid: 0,
      lastPaymentDate: null,
      latestMovementDate: null,
    };

    entry.totalRepaid = roundToTwoDecimals(entry.totalRepaid + amt);
    if (/^\d{4}-\d{2}-\d{2}$/.test(normDate)) {
      if (!entry.lastPaymentDate || normDate > entry.lastPaymentDate) {
        entry.lastPaymentDate = normDate;
      }
      if (!entry.latestMovementDate || normDate > entry.latestMovementDate) {
        entry.latestMovementDate = normDate;
      }
    }
    statsMap.set(uid, entry);
  }

  const today = todayDateString();
  const results: AdvanceSettlementSummary[] = [];

  for (const item of statsMap.values()) {
    const rawRem = roundToTwoDecimals(item.totalAdvance - item.totalRepaid);
    const remaining = rawRem > 0 ? rawRem : 0;
    const isFullySettled = item.totalAdvance > 0 && item.totalRepaid >= item.totalAdvance && remaining === 0;
    const referenceDay = criteria.to || criteria.from || today;
    const isSettledOnLastPaymentDay =
      isFullySettled &&
      item.lastPaymentDate !== null &&
      (item.lastPaymentDate === referenceDay || item.lastPaymentDate === today);

    const zeroedRec = zeroedMap[item.userId];
    const isZeroed = Boolean(zeroedRec);

    if (
      item.latestMovementDate &&
      !matchesDateCriteria(item.latestMovementDate, criteria) &&
      !isSettledOnLastPaymentDay &&
      !isZeroed
    ) {
      continue;
    }

    results.push({
      userId: item.userId,
      employeeName: item.employeeName,
      totalAdvance: item.totalAdvance,
      totalRepaid: item.totalRepaid,
      remaining,
      lastPaymentDate: item.lastPaymentDate,
      isFullySettled,
      isSettledOnLastPaymentDay,
      isZeroed,
      canZeroAdvance: isSettledOnLastPaymentDay && !isZeroed,
    });
  }

  return results.sort((a, b) => a.employeeName.localeCompare(b.employeeName, "ar"));
}

function buildTableRowsFromStaffSheet(params: {
  columns: readonly TableColumn[];
  labels: readonly string[];
  criteria: ParsedFilterCriteria;
  includeZeroMovementDays?: boolean;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
  zeroedMap?: Record<string, ZeroedAdvanceRecord>;
}): { rows: Array<Array<string | number | null>>; summary: number | null } {
  const {
    columns,
    labels,
    criteria,
    includeZeroMovementDays = false,
    staffList,
    zeroedMap = {},
  } = params;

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

  const cumulativeByUser = new Map<
    string,
    { totalAdvance: number; totalRepaid: number; lastPaymentDate: string | null }
  >();
  for (const rec of allRecords) {
    const uid = String(rec.userId ?? "").trim();
    if (!uid) continue;
    const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
    if (adv <= 0) continue;
    const cur = cumulativeByUser.get(uid) ?? {
      totalAdvance: 0,
      totalRepaid: 0,
      lastPaymentDate: null,
    };
    cur.totalAdvance = roundToTwoDecimals(cur.totalAdvance + adv);
    cumulativeByUser.set(uid, cur);
  }
  for (const rep of repayEntries) {
    const uid = String(rep.userId ?? "").trim();
    if (!uid) continue;
    const amt = roundToTwoDecimals(Number(rep.amount) || 0);
    if (amt <= 0) continue;
    const d = normalizeIsoDate(rep.date || "");
    const cur = cumulativeByUser.get(uid) ?? {
      totalAdvance: 0,
      totalRepaid: 0,
      lastPaymentDate: null,
    };
    cur.totalRepaid = roundToTwoDecimals(cur.totalRepaid + amt);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (!cur.lastPaymentDate || d > cur.lastPaymentDate)) {
      cur.lastPaymentDate = d;
    }
    cumulativeByUser.set(uid, cur);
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
        : roundToTwoDecimals(e.advance) > 0 ||
          roundToTwoDecimals(e.repaid) > 0 ||
          roundToTwoDecimals(e.deduction) > 0,
    )
    .sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"));

  let totalSummary = 0;

  const rows = filteredEntries.map((entry) => {
    const cum = cumulativeByUser.get(entry.userId);
    const totalAdv = cum?.totalAdvance ?? entry.advance;
    const totalRep = cum?.totalRepaid ?? entry.repaid;
    const rawRem = roundToTwoDecimals(totalAdv - totalRep);
    const remaining = rawRem > 0 ? rawRem : 0;
    const isZeroed = Boolean(zeroedMap[entry.userId]);
    const isLastPaymentDay =
      totalAdv > 0 &&
      remaining === 0 &&
      cum?.lastPaymentDate !== null &&
      cum?.lastPaymentDate === entry.date;

    const statusLabel = isZeroed
      ? "تم سداد السلفة (تم التصفير)"
      : isLastPaymentDay && entry.repaid > 0
        ? "تم سداد السلفة — جاهز للتصفير"
        : "";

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

      if (key.includes("weekday") || lbl.includes("اليوم")) {
        return formatWeekdayArabic(entry.date) || "";
      }

      if (key.includes("date") || key.includes("day") || lbl.includes("التاريخ")) {
        return entry.date;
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
        return isZeroed ? 0 : remaining;
      }

      if (key.includes("status") || key.includes("state") || lbl.includes("الحالة")) {
        return statusLabel;
      }

      if (key.includes("note") || lbl.includes("ملاحظ")) {
        return statusLabel ? [entry.note, statusLabel].filter(Boolean).join(" | ") : entry.note;
      }

      if (col.kind === "qty" || col.kind === "int" || col.kind === "percent") {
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
  zeroedMap?: Record<string, ZeroedAdvanceRecord>;
}): View {
  const { view, filters, request, staffList, zeroedMap = {} } = params;
  const criteria = parseFilterCriteria(filters, request);
  const built = buildTableRowsFromStaffSheet({
    columns: view.report.table.columns,
    labels: view.labels ?? [],
    criteria,
    includeZeroMovementDays: false,
    staffList,
    zeroedMap,
  });

  return {
    ...view,
    report: {
      ...view.report,
      truncated: false,
      table: {
        ...view.report.table,
        rows: built.rows,
      },
    },
  };
}

function downloadCsvTable(params: {
  title: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): void {
  const { title, headers, rows, summaryRow } = params;
  const escapeCsv = (val: string) =>
    `"${toWesternDigits(String(val ?? "")).replace(/"/g, '""')}"`;

  const lines: string[] = [
    `\ufeff${escapeCsv(title)}`,
    headers.map(escapeCsv).join(","),
    ...rows.map((r) => headers.map((_, idx) => escapeCsv(r[idx] ?? "")).join(",")),
  ];

  if (summaryRow && summaryRow.length > 0) {
    lines.push(headers.map((_, idx) => escapeCsv(summaryRow[idx] ?? "")).join(","));
  }

  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `report-${todayDateString()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function colLetter(index0: number): string {
  let n = index0 + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]!;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? (0xedb88320 ^ (c >>> 1)) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const sum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x21, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0x20, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const out = new Uint8Array(offset + centralSize + eocd.length);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

function xmlEscape(val: string | number): string {
  return toWesternDigits(String(val ?? ""))
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function downloadExcelTable(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): void {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const colCount = Math.max(headers.length, 1);
  const lastCol = colLetter(colCount - 1);

  const allRows: string[][] = [
    [title],
    ...(subtitle ? [[subtitle]] : []),
    headers,
    ...(rows.length > 0 ? rows : [headers.map((_, idx) => (idx === 0 ? "لا توجد بيانات" : ""))]),
    ...(summaryRow && summaryRow.length > 0 ? [summaryRow] : []),
  ];

  const rowsXml = allRows
    .map((rCells, rIdx) => {
      const isTitle = rIdx === 0;
      const isSub = Boolean(subtitle) && rIdx === 1;
      const isHeader = rIdx === (subtitle ? 2 : 1);
      const isSummary = Boolean(summaryRow && summaryRow.length > 0) && rIdx === allRows.length - 1;
      const styleIdx = isTitle ? 1 : isSub ? 2 : isHeader ? 3 : isSummary ? 4 : 0;

      const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
        const ref = `${colLetter(cIdx)}${rIdx + 1}`;
        const raw = toWesternDigits(String(rCells[cIdx] ?? "")).trim();
        const numericCandidate = Number(raw.replace(/,/g, ""));
        const useNumber =
          !isTitle &&
          !isSub &&
          !isHeader &&
          raw !== "" &&
          /^-?\d+(?:\.\d+)?$/.test(raw.replace(/,/g, "")) &&
          Number.isFinite(numericCandidate);

        if (useNumber) {
          return `<c r="${ref}" s="${isSummary ? 5 : 6}"><v>${numericCandidate}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${xmlEscape(raw)}</t></is></c>`;
      }).join("");

      return `<row r="${rIdx + 1}" ht="${isTitle ? 32 : 24}" customHeight="1">${cellsXml}</row>`;
    })
    .join("");

  const colsXml = Array.from(
    { length: colCount },
    (_, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="22" customWidth="1"/>`,
  ).join("");

  const mergeList: string[] = [`A1:${lastCol}1`];
  if (subtitle) mergeList.push(`A2:${lastCol}2`);

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView rightToLeft="1" showGridLines="1" workbookViewId="0"/></sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  <mergeCells count="${mergeList.length}">${mergeList.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
  <fonts count="5">
    <font><sz val="10"/><name val="Tahoma"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Tahoma"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left style="none"/><right style="none"/><top style="none"/><bottom style="none"/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border>
  </borders>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="4" fillId="5" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="التقرير" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const enc = new TextEncoder();
  const zipBytes = buildStoredZip([
    { name: "[Content_Types].xml", data: enc.encode(contentTypesXml) },
    { name: "_rels/.rels", data: enc.encode(rootRelsXml) },
    { name: "xl/workbook.xml", data: enc.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRelsXml) },
    { name: "xl/styles.xml", data: enc.encode(stylesXml) },
    { name: "xl/worksheets/sheet1.xml", data: enc.encode(worksheetXml) },
  ]);

  const blob = new Blob([zipBytes as unknown as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `report-${todayDateString()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportTableSnapshotAsPdf(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): void {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const esc = (v: string) =>
    toWesternDigits(String(v ?? ""))
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const bodyHtml =
    rows.length === 0
      ? `<tr><td colspan="${Math.max(headers.length, 1)}" style="padding:12px;color:#64748b;">لا توجد بيانات</td></tr>`
      : rows
          .map(
            (r) =>
              `<tr>${headers.map((_, idx) => `<td>${esc(r[idx] ?? "")}</td>`).join("")}</tr>`,
          )
          .join("");

  const footHtml =
    summaryRow && summaryRow.length > 0
      ? `<tfoot><tr>${headers
          .map((_, idx) => `<td>${esc(summaryRow[idx] ?? "")}</td>`)
          .join("")}</tr></tfoot>`
      : "";

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 10px; }
    h1 { font-size: 17px; margin: 0 0 4px; color: #1e3a5f; }
    p.sub { font-size: 12px; color: #475569; margin: 0 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: center; }
    thead th { background: #0f4c81; color: #ffffff; font-weight: bold; }
    tfoot td { background: #dcfce7; color: #047857; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <h1>${esc(title)}</h1>
  ${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ""}
  <table>
    <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${bodyHtml}</tbody>
    ${footHtml}
  </table>
</body>
</html>`;

  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.setAttribute("aria-hidden", "true");
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (doc && iframe.contentWindow) {
    doc.open();
    doc.write(html);
    doc.close();
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1500);
      }
    }, 200);
    return;
  }
  if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
}

function exportTableSnapshotAsPng(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): boolean {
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
  if (!ctx) return false;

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

    let label = toWesternDigits(text);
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
  return true;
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
  const [zeroedMap, setZeroedMap] = useState<Record<string, ZeroedAdvanceRecord>>(() =>
    readZeroedAdvances(),
  );
  const staff = useStaff();

  useEffect(() => {
    const handleSync = () => {
      setSheetTick((prev) => prev + 1);
      setZeroedMap(readZeroedAdvances());
    };
    const handleStorage = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key.includes("dzbuild_staff_") ||
        e.key.includes("attendance")
      ) {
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

  const handleZeroAdvance = useCallback((summary: AdvanceSettlementSummary) => {
    setZeroedMap((prev) => {
      const next: Record<string, ZeroedAdvanceRecord> = {
        ...prev,
        [summary.userId]: {
          userId: summary.userId,
          settledDate: summary.lastPaymentDate || todayDateString(),
          zeroedAt: new Date().toISOString(),
          totalAdvance: summary.totalAdvance,
          totalRepaid: summary.totalRepaid,
        },
      };
      writeZeroedAdvances(next);
      return next;
    });
    setSheetTick((prev) => prev + 1);
    toast.success(`تم تصفير سلفة ${summary.employeeName} بعد اكتمال السداد`);
  }, []);

  const request = requestOf(info, filters);
  const report = useReport(request ? { ...request, lang } : null);
  const missing = missingFilter(info, filters);
  const isAdvanceReport = isAdvanceReportKind(info.kind);

  const view = useMemo(() => {
    void sheetTick;
    if (!request || !report.data) return undefined;
    if (!isAdvanceReport) return report.data;
    return syncViewWithStaffSheet({
      view: report.data,
      filters,
      request,
      staffList: staff.data ?? [],
      zeroedMap,
    });
  }, [filters, isAdvanceReport, report.data, request, sheetTick, staff.data, zeroedMap]);

  const settlementSummaries = useMemo(() => {
    void sheetTick;
    if (!isAdvanceReport) return [];
    const criteria = parseFilterCriteria(filters, request ?? undefined);
    return computeEmployeeAdvanceSettlements({
      criteria,
      staffList: staff.data ?? [],
      zeroedMap,
    });
  }, [filters, isAdvanceReport, request, sheetTick, staff.data, zeroedMap]);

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
        isAdvanceReport={isAdvanceReport}
        settlementSummaries={settlementSummaries}
        onZeroAdvance={handleZeroAdvance}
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
  isAdvanceReport,
  settlementSummaries,
  onZeroAdvance,
}: {
  view: View;
  request: ReportRequest;
  filters: FilterState;
  title: string;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null }>;
  isAdvanceReport: boolean;
  settlementSummaries: AdvanceSettlementSummary[];
  onZeroAdvance: (summary: AdvanceSettlementSummary) => void;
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

  const settledTodayItems = useMemo(
    () => settlementSummaries.filter((s) => s.isSettledOnLastPaymentDay || s.isZeroed),
    [settlementSummaries],
  );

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
    const ok = exportTableSnapshotAsPng({
      title,
      subtitle: fullSubtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
    if (ok) {
      toast.success("تم حفظ الصورة بنجاح");
    } else {
      toast.error("تعذر حفظ الصورة");
    }
  };

  const handleExportExcel = () => {
    const snap = resolveScopedSnapshot();
    const fullSubtitle = [view.subtitle, snap.scopeLabel].filter(Boolean).join(" — ");
    downloadExcelTable({
      title,
      subtitle: fullSubtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
    toast.success("تم تصدير ملف Excel بنجاح");
  };

  const handleExportCsv = () => {
    const snap = resolveScopedSnapshot();
    downloadCsvTable({
      title,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
    toast.success("تم تصدير ملف CSV بنجاح");
  };

  const handleExportPdf = () => {
    const snap = resolveScopedSnapshot();
    const fullSubtitle = [view.subtitle, snap.scopeLabel].filter(Boolean).join(" — ");
    exportTableSnapshotAsPdf({
      title,
      subtitle: fullSubtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
    toast.success("تم تجهيز ملف PDF بنجاح");
  };

  const exportMenuProps = {
    target: { kind: "report", request },
    onExcel: handleExportExcel,
    onCsv: handleExportCsv,
    onPdf: handleExportPdf,
  } as Record<string, unknown>;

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

      {isAdvanceReport && settledTodayItems.length > 0 ? (
        <div
          dir="rtl"
          className="flex flex-col gap-2 rounded-card border border-line bg-surface p-3"
        >
          <div className="text-xs font-bold text-ink-2">
            إغلاق وتصفير السلف المكتملة في يوم آخر سداد:
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {settledTodayItems.map((item) => (
              <div
                key={item.userId}
                className="inline-flex items-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-xs"
              >
                <span className="font-bold text-ink">{item.employeeName}</span>
                <span className="font-semibold text-emerald-700">تم سداد السلفة</span>
                {item.lastPaymentDate ? (
                  <span className="text-ink-2" dir="ltr">
                    ({item.lastPaymentDate})
                  </span>
                ) : null}
                {item.isZeroed ? (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                    تم تصفير السلفة
                  </span>
                ) : item.canZeroAdvance ? (
                  <button
                    type="button"
                    onClick={() => onZeroAdvance(item)}
                    className="rounded bg-emerald-700 px-2.5 py-1 font-bold text-white hover:bg-emerald-800"
                  >
                    تصفير السلفة
                  </button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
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
          <ExportMenu {...(exportMenuProps as React.ComponentProps<typeof ExportMenu>)} />
        </div>
      </div>

      <ReportTable view={view} />
      <p className="text-xs text-ink-2">
        إجمالي السلف المعروضة: <bdi dir="ltr">{formatExactDecimal(view.report.table.rows.length)}</bdi> سجل
      </p>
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
