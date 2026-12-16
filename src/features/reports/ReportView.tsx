import { ArrowLeft, FileX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { type BarRow, BarChart } from "@/components/bar-chart";
import { formatCell } from "@/components/data-table/cells";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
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
const STAFF_ZEROED_ADVANCES_KEY = "dzbuild_staff_zeroed_advances_v1";

type PeriodFilterType = "today" | "week" | "month" | "year" | "custom";
type DaysDisplayMode = "recorded_only" | "all_days";
type ExportFormatKind = "image" | "excel" | "pdf";
type ResetModeKind = "none" | "global" | "custom_select_employee" | "custom_select_period";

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

interface AdvanceRowItem {
  key: string;
  userId: string;
  employeeName: string;
  date: string;
  weekday: string;
  advancesTaken: number;
  advancesRepaid: number;
  remainingBalance: number;
  note: string;
  isEmptyDay?: boolean;
}

interface EmployeeAdvanceProfile {
  userId: string;
  employeeName: string;
  totalAdvances: number;
  totalRepaid: number;
  remaining: number;
  lastPaymentDate: string | null;
  isFullySettled: boolean;
  isSettledOnLastPaymentDay: boolean;
  isZeroed: boolean;
  canZeroAdvance: boolean;
  dayRows: AdvanceRowItem[];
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

function addDaysIso(isoDate: string, deltaDays: number): string {
  const norm = normalizeIsoDate(isoDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(norm)) return isoDate;
  const [y, m, d] = norm.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, (d ?? 1) + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function enumerateDatesInRange(fromDate: string, toDate: string): string[] {
  const a = normalizeIsoDate(fromDate);
  const b = normalizeIsoDate(toDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return [];
  const start = a <= b ? a : b;
  const end = a <= b ? b : a;
  const out: string[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 370) {
    out.push(cursor);
    cursor = addDaysIso(cursor, 1);
    guard++;
  }
  return out;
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

function writeRepayLedger(entries: RepayLedgerEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAFF_REPAY_LEDGER_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore storage errors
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
    // ignore storage errors
  }
}

function isAdvanceReportKind(kind: string | undefined): boolean {
  if (!kind) return true;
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

function getPeriodBounds(
  period: PeriodFilterType,
  customFrom: string,
  customTo: string,
): { from: string; to: string; label: string } {
  const today = todayDateString();
  if (period === "today") {
    return { from: today, to: today, label: `هذا اليوم (${today})` };
  }
  if (period === "week") {
    const from = addDaysIso(today, -6);
    return { from, to: today, label: `هذا الأسبوع (${from} إلى ${today})` };
  }
  if (period === "month") {
    const ym = today.slice(0, 7);
    const [yStr, mStr] = ym.split("-");
    const days = getDaysInMonth(Number(yStr) || new Date().getFullYear(), Number(mStr) || 1);
    return { from: `${ym}-01`, to: `${ym}-${String(days).padStart(2, "0")}`, label: `هذا الشهر (${ym})` };
  }
  if (period === "year") {
    const yy = today.slice(0, 4);
    return { from: `${yy}-01-01`, to: `${yy}-12-31`, label: `هذه السنة (${yy})` };
  }
  const f = normalizeIsoDate(customFrom) || today;
  const t = normalizeIsoDate(customTo) || f;
  const start = f <= t ? f : t;
  const end = f <= t ? t : f;
  return { from: start, to: end, label: `فترة مخصصة (${start} إلى ${end})` };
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

function downloadExcelAdvanceReport(params: {
  title: string;
  subtitle: string;
  headers: string[];
  rows: string[][];
  summaryRow: string[];
}): void {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const colCount = Math.max(headers.length, 1);
  const lastCol = colLetter(colCount - 1);

  const allRows: string[][] = [
    [title],
    [subtitle],
    headers,
    ...(rows.length > 0 ? rows : [headers.map((_, i) => (i === 0 ? "لا توجد سجلات" : ""))]),
    summaryRow,
  ];

  const rowsXml = allRows
    .map((rCells, rIdx) => {
      const isTitle = rIdx === 0;
      const isSub = rIdx === 1;
      const isHeader = rIdx === 2;
      const isSummary = rIdx === allRows.length - 1;
      const styleIdx = isTitle ? 1 : isSub ? 2 : isHeader ? 3 : isSummary ? 4 : 0;

      const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
        const ref = `${colLetter(cIdx)}${rIdx + 1}`;
        const raw = toWesternDigits(String(rCells[cIdx] ?? "")).trim();
        const cleanedNum = raw.replace(/,/g, "");
        const isNumCol = cIdx === 3 || cIdx === 4 || cIdx === 5;
        const numVal = Number(cleanedNum);
        const useNumber =
          !isTitle &&
          !isSub &&
          !isHeader &&
          !isSummary &&
          isNumCol &&
          cleanedNum !== "" &&
          /^-?\d+(?:\.\d+)?$/.test(cleanedNum) &&
          Number.isFinite(numVal);

        if (useNumber) {
          return `<c r="${ref}" s="6"><v>${numVal}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t>${xmlEscape(raw)}</t></is></c>`;
      }).join("");

      return `<row r="${rIdx + 1}" ht="${isTitle ? 32 : 25}" customHeight="1">${cellsXml}</row>`;
    })
    .join("");

  const colsXml = [
    `<col min="1" max="1" width="16" customWidth="1"/>`,
    `<col min="2" max="2" width="18" customWidth="1"/>`,
    `<col min="3" max="3" width="26" customWidth="1"/>`,
    `<col min="4" max="4" width="20" customWidth="1"/>`,
    `<col min="5" max="5" width="20" customWidth="1"/>`,
    `<col min="6" max="6" width="24" customWidth="1"/>`,
  ].join("");

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView rightToLeft="1" showGridLines="1" workbookViewId="0"/></sheetViews>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  <mergeCells count="2">
    <mergeCell ref="A1:${lastCol}1"/>
    <mergeCell ref="A2:${lastCol}2"/>
  </mergeCells>
</worksheet>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
  <fonts count="5">
    <font><sz val="11"/><name val="Tahoma"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Tahoma"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Tahoma"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Tahoma"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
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
  <sheets><sheet name="تقرير السلف" sheetId="1" r:id="rId1"/></sheets>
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
  link.download = `advances-report-${todayDateString()}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportAdvancePdfDirect(params: {
  title: string;
  subtitle: string;
  headers: string[];
  rows: string[][];
  summaryRow: string[];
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
      ? `<tr><td colspan="${headers.length}" style="padding:14px;color:#64748b;">لا توجد سجلات سلف مطابقة للفترة المختارة</td></tr>`
      : rows
          .map(
            (r) =>
              `<tr>${headers.map((_, idx) => `<td>${esc(r[idx] ?? "")}</td>`).join("")}</tr>`,
          )
          .join("");

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 10px; }
    h1 { font-size: 18px; margin: 0 0 4px; color: #1e3a5f; }
    p.sub { font-size: 12px; color: #475569; margin: 0 0 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: center; }
    thead th { background: #0f4c81; color: #ffffff; font-weight: bold; }
    tfoot td { background: #dbeafe; color: #0f172a; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(subtitle)}</p>
  <table>
    <thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${bodyHtml}</tbody>
    <tfoot><tr>${headers.map((_, idx) => `<td>${esc(summaryRow[idx] ?? "")}</td>`).join("")}</tr></tfoot>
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

function exportAdvanceHighResImage(params: {
  title: string;
  subtitle: string;
  headers: string[];
  rows: string[][];
  summaryRow: string[];
}): boolean {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const colWidths = [130, 150, 240, 170, 170, 220];
  const tableWidth = colWidths.reduce((a, b) => a + b, 0);
  const padX = 28;
  const padY = 28;
  const width = tableWidth + padX * 2;

  const titleH = 52;
  const subH = 34;
  const gapH = 14;
  const headH = 42;
  const rowH = 36;
  const footH = 44;
  const displayRows = Math.max(rows.length, 1);
  const height = padY * 2 + titleH + subH + gapH + headH + displayRows * rowH + footH;

  const scale = 3;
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
    ctx.font = opts?.font ?? "600 13px Tahoma, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let label = toWesternDigits(text);
    const maxW = Math.max(12, w - 12);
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
    font: "bold 18px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  y += titleH;

  drawCell(startX, y, tableWidth, subH, subtitle, {
    bg: "#e2e8f0",
    color: "#1e3a5f",
    font: "bold 12.5px Tahoma, Arial, sans-serif",
    border: "#94a3b8",
  });
  y += subH + gapH;

  let hx = startX + tableWidth;
  headers.forEach((hText, idx) => {
    const cw = colWidths[idx] ?? 170;
    hx -= cw;
    drawCell(hx, y, cw, headH, hText, {
      bg: "#0f4c81",
      color: "#ffffff",
      font: "bold 13px Tahoma, Arial, sans-serif",
    });
  });
  y += headH;

  if (rows.length === 0) {
    drawCell(startX, y, tableWidth, rowH, "لا توجد سجلات مطابقة للفترة المختارة", {
      bg: "#ffffff",
      color: "#64748b",
      font: "bold 13px Tahoma, Arial, sans-serif",
    });
    y += rowH;
  } else {
    rows.forEach((r, idx) => {
      const zebra = idx % 2 === 1 ? "#f1f5f9" : "#ffffff";
      let rx = startX + tableWidth;
      for (let c = 0; c < colWidths.length; c++) {
        const cw = colWidths[c] ?? 170;
        rx -= cw;
        drawCell(rx, y, cw, rowH, r[c] ?? "", {
          bg: zebra,
          color: "#0f172a",
          font: "bold 12.5px Tahoma, Arial, sans-serif",
        });
      }
      y += rowH;
    });
  }

  let fx = startX + tableWidth;
  for (let c = 0; c < colWidths.length; c++) {
    const cw = colWidths[c] ?? 170;
    fx -= cw;
    drawCell(fx, y, cw, footH, summaryRow[c] ?? "", {
      bg: "#dbeafe",
      color: "#0f172a",
      font: "bold 13px Tahoma, Arial, sans-serif",
      border: "#1e3a5f",
    });
  }

  const dataUrl = canvas.toDataURL("image/png", 1.0);
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `advances-table-${todayDateString()}.png`;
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
  const [syncTick, setSyncTick] = useState<number>(0);
  const [zeroedMap, setZeroedMap] = useState<Record<string, ZeroedAdvanceRecord>>(() =>
    readZeroedAdvances(),
  );
  const [dismissedSettlementIds, setDismissedSettlementIds] = useState<Record<string, boolean>>({});
  const staff = useStaff();

  useEffect(() => {
    const handleSync = () => {
      setSyncTick((prev) => prev + 1);
      setZeroedMap(readZeroedAdvances());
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

  const isAdvanceReport = isAdvanceReportKind(info.kind);
  const request = requestOf(info, filters);
  const report = useReport(!isAdvanceReport && request ? { ...request, lang } : null);
  const missing = isAdvanceReport ? null : missingFilter(info, filters);

  const handleZeroEmployeeAdvance = useCallback((userId: string, employeeName: string, settledDate: string, totalAdvance: number, totalRepaid: number) => {
    setZeroedMap((prev) => {
      const next: Record<string, ZeroedAdvanceRecord> = {
        ...prev,
        [userId]: {
          userId,
          settledDate,
          zeroedAt: new Date().toISOString(),
          totalAdvance,
          totalRepaid,
        },
      };
      writeZeroedAdvances(next);
      return next;
    });
    setSyncTick((prev) => prev + 1);
    toast.success(`تم تصفير سجل سلف الموظف (${employeeName}) بعد التسوية`);
  }, []);

  const handleResetAllAdvances = useCallback(() => {
    const allRecords = readAllAttendanceRecords().map((r) => ({
      ...r,
      advanceAmount: 0,
    }));
    try {
      window.localStorage.setItem("dzbuild_staff_attendance_records_v1", JSON.stringify(allRecords));
    } catch {
      // ignore storage errors
    }
    writeRepayLedger([]);
    writeZeroedAdvances({});
    setZeroedMap({});
    setDismissedSettlementIds({});
    setSyncTick((prev) => prev + 1);
    window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
    toast.success("تم التصفير العام لسجل السلف بالكامل لجميع الموظفين");
  }, []);

  const handleResetCustomPeriodForEmployee = useCallback(
    (targetUserId: string, fromDate: string, toDate: string, labelText: string) => {
      const start = fromDate <= toDate ? fromDate : toDate;
      const end = fromDate <= toDate ? toDate : fromDate;
      const inRange = (d: string) => {
        const nd = normalizeIsoDate(d);
        return /^\d{4}-\d{2}-\d{2}$/.test(nd) && nd >= start && nd <= end;
      };

      const updatedRecords = readAllAttendanceRecords().map((rec) => {
        if (targetUserId === "all" || rec.userId === targetUserId) {
          if (inRange(rec.date)) {
            return { ...rec, advanceAmount: 0 };
          }
        }
        return rec;
      });
      try {
        window.localStorage.setItem(
          "dzbuild_staff_attendance_records_v1",
          JSON.stringify(updatedRecords),
        );
      } catch {
        // ignore storage errors
      }

      const remainingRepay = readRepayLedger().filter((entry) => {
        const matchUser = targetUserId === "all" || entry.userId === targetUserId;
        return !(matchUser && inRange(entry.date));
      });
      writeRepayLedger(remainingRepay);

      if (targetUserId !== "all") {
        setZeroedMap((prev) => {
          const copy = { ...prev };
          delete copy[targetUserId];
          writeZeroedAdvances(copy);
          return copy;
        });
      }

      setSyncTick((prev) => prev + 1);
      window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
      toast.success(`تم التصفير المخصص بنجاح (${labelText})`);
    },
    [],
  );

  return (
    <div className="flex flex-col gap-4" dir="rtl">
      <BackLink />
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">{info.title}</h1>
      </div>

      {isAdvanceReport ? (
        <AdvancesRebuildScreen
          title={info.title}
          staffList={staff.data ?? []}
          syncTick={syncTick}
          zeroedMap={zeroedMap}
          dismissedSettlementIds={dismissedSettlementIds}
          onDismissSettlement={(uid) =>
            setDismissedSettlementIds((prev) => ({ ...prev, [uid]: true }))
          }
          onZeroEmployeeAdvance={handleZeroEmployeeAdvance}
          onResetAllAdvances={handleResetAllAdvances}
          onResetCustomPeriod={handleResetCustomPeriodForEmployee}
        />
      ) : (
        <>
          <ReportFilters info={info} value={filters} onChange={setFilters} />
          {missing ? (
            <p className="rounded-card border border-dashed border-line p-6 text-ink-2">
              {t(`reports:required.${missing}`)}
            </p>
          ) : request && report.error ? (
            <p role="alert" className="text-danger">
              {errorText(report.error)}
            </p>
          ) : request && report.data ? (
            <LegacyGenericReportBody view={report.data} request={request} title={info.title} />
          ) : (
            <Splash inline />
          )}
        </>
      )}
    </div>
  );
}

function AdvancesRebuildScreen({
  title,
  staffList,
  syncTick,
  zeroedMap,
  dismissedSettlementIds,
  onDismissSettlement,
  onZeroEmployeeAdvance,
  onResetAllAdvances,
  onResetCustomPeriod,
}: {
  title: string;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null; active?: boolean | null }>;
  syncTick: number;
  zeroedMap: Record<string, ZeroedAdvanceRecord>;
  dismissedSettlementIds: Record<string, boolean>;
  onDismissSettlement: (userId: string) => void;
  onZeroEmployeeAdvance: (
    userId: string,
    employeeName: string,
    settledDate: string,
    totalAdvance: number,
    totalRepaid: number,
  ) => void;
  onResetAllAdvances: () => void;
  onResetCustomPeriod: (
    targetUserId: string,
    fromDate: string,
    toDate: string,
    labelText: string,
  ) => void;
}) {
  const today = todayDateString();
  const [periodFilter, setPeriodFilter] = useState<PeriodFilterType>("today");
  const [customFrom, setCustomFrom] = useState<string>(today);
  const [customTo, setCustomTo] = useState<string>(today);
  const [daysDisplayMode, setDaysDisplayMode] = useState<DaysDisplayMode>("recorded_only");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("all");

  // Reset modal / panel state
  const [resetMode, setResetMode] = useState<ResetModeKind>("none");
  const [resetTargetEmployeeId, setResetTargetEmployeeId] = useState<string>("all");
  const [resetPeriodChoice, setResetPeriodChoice] = useState<PeriodFilterType>("today");
  const [resetCustomFrom, setResetCustomFrom] = useState<string>(today);
  const [resetCustomTo, setResetCustomTo] = useState<string>(today);

  // Export dropdown state
  const [exportDropdownOpen, setExportDropdownOpen] = useState<boolean>(false);
  const [exportPeriodChoice, setExportPeriodChoice] = useState<PeriodFilterType>("today");
  const [exportCustomFrom, setExportCustomFrom] = useState<string>(today);
  const [exportCustomTo, setExportCustomTo] = useState<string>(today);
  const [exportDaysMode, setExportDaysMode] = useState<DaysDisplayMode>("recorded_only");

  // Keep export period synced with main filter when user changes main period
  useEffect(() => {
    setExportPeriodChoice(periodFilter);
    setExportCustomFrom(customFrom);
    setExportCustomTo(customTo);
    setExportDaysMode(daysDisplayMode);
  }, [periodFilter, customFrom, customTo, daysDisplayMode]);

  // Registered employees list (dynamic with staffList + any userId present in attendance/repay records)
  const registeredEmployees = useMemo(() => {
    void syncTick;
    const map = new Map<string, { userId: string; displayName: string }>();
    for (const member of staffList) {
      const uid = String(member.userId ?? "").trim();
      if (!uid) continue;
      const name = String(member.displayName ?? "").trim() || uid;
      map.set(uid, { userId: uid, displayName: name });
    }
    for (const rec of readAllAttendanceRecords()) {
      const uid = String(rec.userId ?? "").trim();
      if (uid && !map.has(uid)) {
        map.set(uid, { userId: uid, displayName: uid });
      }
    }
    for (const rep of readRepayLedger()) {
      const uid = String(rep.userId ?? "").trim();
      if (uid && !map.has(uid)) {
        map.set(uid, { userId: uid, displayName: uid });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, "ar"));
  }, [staffList, syncTick]);

  // Build profiles and daily rows
  const { profiles, activeTableRows, activeTotals, periodBounds } = useMemo(() => {
    void syncTick;
    const bounds = getPeriodBounds(periodFilter, customFrom, customTo);
    const allRecords = readAllAttendanceRecords();
    const allRepays = readRepayLedger();

    const nameById = new Map<string, string>();
    for (const emp of registeredEmployees) {
      nameById.set(emp.userId, emp.displayName);
    }

    // Track per-employee overall advances, repays, and per-day movements
    const empDayMap = new Map<
      string,
      Map<
        string,
        {
          advancesTaken: number;
          advancesRepaid: number;
          note: string;
        }
      >
    >();

    for (const emp of registeredEmployees) {
      empDayMap.set(emp.userId, new Map());
    }

    for (const rec of allRecords) {
      const uid = String(rec.userId ?? "").trim();
      if (!uid) continue;
      if (!nameById.has(uid)) nameById.set(uid, uid);
      if (!empDayMap.has(uid)) empDayMap.set(uid, new Map());

      const d = normalizeIsoDate(rec.date || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
      if (adv <= 0) continue;

      const dayMap = empDayMap.get(uid)!;
      const cur = dayMap.get(d) ?? { advancesTaken: 0, advancesRepaid: 0, note: "" };
      cur.advancesTaken = roundToTwoDecimals(cur.advancesTaken + adv);
      if (rec.note && !cur.note) cur.note = String(rec.note);
      dayMap.set(d, cur);
    }

    for (const rep of allRepays) {
      const uid = String(rep.userId ?? "").trim();
      if (!uid) continue;
      if (!nameById.has(uid)) nameById.set(uid, uid);
      if (!empDayMap.has(uid)) empDayMap.set(uid, new Map());

      const d = normalizeIsoDate(rep.date || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      const amt = roundToTwoDecimals(Number(rep.amount) || 0);
      if (amt <= 0) continue;

      const dayMap = empDayMap.get(uid)!;
      const cur = dayMap.get(d) ?? { advancesTaken: 0, advancesRepaid: 0, note: "" };
      cur.advancesRepaid = roundToTwoDecimals(cur.advancesRepaid + amt);
      if (rep.note && !cur.note) cur.note = String(rep.note);
      dayMap.set(d, cur);
    }

    const builtProfiles: EmployeeAdvanceProfile[] = [];
    const targetEmployees =
      selectedEmployeeId === "all"
        ? registeredEmployees
        : registeredEmployees.filter((e) => e.userId === selectedEmployeeId);

    const rangeDates = enumerateDatesInRange(bounds.from, bounds.to);

    for (const emp of targetEmployees) {
      const empName = nameById.get(emp.userId) || emp.userId;
      const dayMap = empDayMap.get(emp.userId) ?? new Map();
      const isZeroed = Boolean(zeroedMap[emp.userId]);

      // All-time totals for settlement status
      let overallTaken = 0;
      let overallRepaid = 0;
      let lastRepayDate = null as string | null;
      dayMap.forEach((mv, dStr) => {
        overallTaken = roundToTwoDecimals(overallTaken + mv.advancesTaken);
        overallRepaid = roundToTwoDecimals(overallRepaid + mv.advancesRepaid);
        if (mv.advancesRepaid > 0 && (!lastRepayDate || dStr > lastRepayDate)) {
          lastRepayDate = dStr;
        }
      });

      const rawRemAll = roundToTwoDecimals(overallTaken - overallRepaid);
      const remAll = isZeroed ? 0 : rawRemAll > 0 ? rawRemAll : 0;
      const isFullySettled = overallTaken > 0 && overallRepaid >= overallTaken && rawRemAll <= 0;
      const isSettledOnLastPaymentDay =
        isFullySettled &&
        lastRepayDate !== null &&
        (lastRepayDate === today || (lastRepayDate >= bounds.from && lastRepayDate <= bounds.to));

      // Build rows according to period & daysDisplayMode
      // Note: Advances taken and advances repaid are NEVER subtracted from each other inside their own cells;
      // only the remaining balance cell shows the balance due.
      const datesToRender =
        periodFilter === "today" || daysDisplayMode === "recorded_only"
          ? Array.from(dayMap.keys())
              .filter((dStr) => dStr >= bounds.from && dStr <= bounds.to)
              .sort()
          : rangeDates;

      const dayRows: AdvanceRowItem[] = [];
      let cumulativeTakenInScope = 0;
      let cumulativeRepaidInScope = 0;

      for (const dStr of datesToRender) {
        const mv = dayMap.get(dStr);
        const dayTaken = isZeroed ? 0 : roundToTwoDecimals(mv?.advancesTaken ?? 0);
        const dayRepaid = isZeroed ? 0 : roundToTwoDecimals(mv?.advancesRepaid ?? 0);
        const hasMovement = dayTaken > 0 || dayRepaid > 0;

        if (periodFilter !== "today" && daysDisplayMode === "recorded_only" && !hasMovement) {
          continue;
        }

        cumulativeTakenInScope = roundToTwoDecimals(cumulativeTakenInScope + dayTaken);
        cumulativeRepaidInScope = roundToTwoDecimals(cumulativeRepaidInScope + dayRepaid);
        const dayRemaining = roundToTwoDecimals(cumulativeTakenInScope - cumulativeRepaidInScope);

        dayRows.push({
          key: `${emp.userId}__${dStr}`,
          userId: emp.userId,
          employeeName: empName,
          date: dStr,
          weekday: formatWeekdayArabic(dStr) || "—",
          advancesTaken: dayTaken,
          advancesRepaid: dayRepaid,
          remainingBalance: dayRemaining,
          note: mv?.note ?? "",
          isEmptyDay: !hasMovement,
        });
      }

      builtProfiles.push({
        userId: emp.userId,
        employeeName: empName,
        totalAdvances: isZeroed ? 0 : overallTaken,
        totalRepaid: isZeroed ? 0 : overallRepaid,
        remaining: remAll,
        lastPaymentDate: lastRepayDate,
        isFullySettled,
        isSettledOnLastPaymentDay,
        isZeroed,
        canZeroAdvance: isSettledOnLastPaymentDay && !isZeroed,
        dayRows,
      });
    }

    const flatRows: AdvanceRowItem[] = [];
    for (const prof of builtProfiles) {
      for (const dr of prof.dayRows) {
        flatRows.push(dr);
      }
    }
    flatRows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"));

    const totTaken = roundToTwoDecimals(flatRows.reduce((s, r) => s + r.advancesTaken, 0));
    const totRepaid = roundToTwoDecimals(flatRows.reduce((s, r) => s + r.advancesRepaid, 0));
    const totRemaining = roundToTwoDecimals(totTaken - totRepaid);

    return {
      profiles: builtProfiles,
      activeTableRows: flatRows,
      activeTotals: {
        totalAdvances: totTaken,
        totalRepaid: totRepaid,
        remaining: totRemaining,
      },
      periodBounds: bounds,
    };
  }, [
    customFrom,
    customTo,
    daysDisplayMode,
    periodFilter,
    registeredEmployees,
    selectedEmployeeId,
    syncTick,
    today,
    zeroedMap,
  ]);

  // Notifications for employees whose advances are completely settled (last payment day)
  const pendingSettlementAlerts = useMemo(
    () =>
      profiles.filter(
        (p) => p.canZeroAdvance && !dismissedSettlementIds[p.userId],
      ),
    [dismissedSettlementIds, profiles],
  );

  // Selected individual employee profile when a specific employee is chosen
  const selectedSingleProfile = useMemo(() => {
    if (selectedEmployeeId === "all") return null;
    return profiles.find((p) => p.userId === selectedEmployeeId) ?? null;
  }, [profiles, selectedEmployeeId]);

  const buildSnapshotForExport = (
    expPeriod: PeriodFilterType,
    expFrom: string,
    expTo: string,
    expDaysMode: DaysDisplayMode,
  ) => {
    const expBounds = getPeriodBounds(expPeriod, expFrom, expTo);
    const allRecords = readAllAttendanceRecords();
    const allRepays = readRepayLedger();
    const nameById = new Map<string, string>();
    for (const emp of registeredEmployees) {
      nameById.set(emp.userId, emp.displayName);
    }

    const targetEmps =
      selectedEmployeeId === "all"
        ? registeredEmployees
        : registeredEmployees.filter((e) => e.userId === selectedEmployeeId);

    const rangeDates = enumerateDatesInRange(expBounds.from, expBounds.to);
    const headers = [
      "اليوم",
      "التاريخ",
      "اسم الموظف",
      "السلف المصروفة",
      "السلف المسددة",
      "الإجمالي أو الباقي",
    ];

    const outRows: string[][] = [];
    let sumTaken = 0;
    let sumRepaid = 0;

    for (const emp of targetEmps) {
      const isZeroed = Boolean(zeroedMap[emp.userId]);
      const dayMap = new Map<string, { taken: number; repaid: number }>();

      for (const rec of allRecords) {
        if (rec.userId !== emp.userId) continue;
        const d = normalizeIsoDate(rec.date || "");
        const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || adv <= 0) continue;
        const cur = dayMap.get(d) ?? { taken: 0, repaid: 0 };
        cur.taken = roundToTwoDecimals(cur.taken + adv);
        dayMap.set(d, cur);
      }

      for (const rep of allRepays) {
        if (rep.userId !== emp.userId) continue;
        const d = normalizeIsoDate(rep.date || "");
        const amt = roundToTwoDecimals(Number(rep.amount) || 0);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || amt <= 0) continue;
        const cur = dayMap.get(d) ?? { taken: 0, repaid: 0 };
        cur.repaid = roundToTwoDecimals(cur.repaid + amt);
        dayMap.set(d, cur);
      }

      const datesList =
        expPeriod === "today" || expDaysMode === "recorded_only"
          ? Array.from(dayMap.keys())
              .filter((d) => d >= expBounds.from && d <= expBounds.to)
              .sort()
          : rangeDates;

      let runTaken = 0;
      let runRepaid = 0;

      for (const dStr of datesList) {
        const mv = dayMap.get(dStr);
        const taken = isZeroed ? 0 : roundToTwoDecimals(mv?.taken ?? 0);
        const repaid = isZeroed ? 0 : roundToTwoDecimals(mv?.repaid ?? 0);
        if (expPeriod !== "today" && expDaysMode === "recorded_only" && taken === 0 && repaid === 0) {
          continue;
        }
        runTaken = roundToTwoDecimals(runTaken + taken);
        runRepaid = roundToTwoDecimals(runRepaid + repaid);
        const bal = roundToTwoDecimals(runTaken - runRepaid);

        sumTaken = roundToTwoDecimals(sumTaken + taken);
        sumRepaid = roundToTwoDecimals(sumRepaid + repaid);

        outRows.push([
          formatWeekdayArabic(dStr) || "—",
          dStr,
          nameById.get(emp.userId) || emp.userId,
          formatExactDecimal(taken),
          formatExactDecimal(repaid),
          formatExactDecimal(bal),
        ]);
      }
    }

    const totalBal = roundToTwoDecimals(sumTaken - sumRepaid);
    const empLabel =
      selectedEmployeeId === "all"
        ? "كل الموظفين"
        : nameById.get(selectedEmployeeId) || selectedEmployeeId;
    const daysModeLabel =
      expPeriod === "today"
        ? ""
        : expDaysMode === "all_days"
          ? " — كل الأيام"
          : " — الأيام المسجلة فعلياً";

    const subtitle = `الموظف: ${empLabel} | الفترة: ${expBounds.label}${daysModeLabel}`;
    const summaryRow = [
      "الإجمالي",
      "",
      empLabel,
      formatExactDecimal(sumTaken),
      formatExactDecimal(sumRepaid),
      `الباقي: ${formatExactDecimal(totalBal)}`,
    ];

    return {
      title,
      subtitle,
      headers,
      rows: outRows,
      summaryRow,
    };
  };

  const triggerExport = (format: ExportFormatKind) => {
    setExportDropdownOpen(false);
    const snap = buildSnapshotForExport(
      exportPeriodChoice,
      exportCustomFrom,
      exportCustomTo,
      exportDaysMode,
    );
    if (format === "image") {
      const ok = exportAdvanceHighResImage(snap);
      if (ok) toast.success("تم تصدير صورة الجدول عالية الجودة بنجاح");
      else toast.error("تعذر تصدير الصورة");
      return;
    }
    if (format === "excel") {
      downloadExcelAdvanceReport(snap);
      toast.success("تم تصدير ملف Excel بنجاح");
      return;
    }
    exportAdvancePdfDirect(snap);
    toast.success("تم تجهيز ملف PDF للتصدير المباشر");
  };

  const executeCustomReset = () => {
    const rb = getPeriodBounds(resetPeriodChoice, resetCustomFrom, resetCustomTo);
    const empName =
      resetTargetEmployeeId === "all"
        ? "كل الموظفين"
        : registeredEmployees.find((e) => e.userId === resetTargetEmployeeId)?.displayName ||
          resetTargetEmployeeId;
    onResetCustomPeriod(resetTargetEmployeeId, rb.from, rb.to, `${empName} — ${rb.label}`);
    setResetMode("none");
  };

  return (
    <div className="flex flex-col gap-4" dir="rtl">
      {/* Settlement completion notification prompts */}
      {pendingSettlementAlerts.length > 0 ? (
        <div className="flex flex-col gap-2">
          {pendingSettlementAlerts.map((item) => (
            <div
              key={item.userId}
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-emerald-600/40 bg-emerald-500/10 p-3.5 text-sm"
            >
              <div className="font-bold text-emerald-900 dark:text-emerald-200">
                تم تسوية السلف للموظف: <span className="underline">{item.employeeName}</span>
                {item.lastPaymentDate ? (
                  <span className="mr-2 text-xs font-semibold">
                    (آخر سداد بتاريخ <bdi dir="ltr">{item.lastPaymentDate}</bdi>)
                  </span>
                ) : null}{" "}
                — هل تريد تصفير السجل أم لا؟
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onZeroEmployeeAdvance(
                      item.userId,
                      item.employeeName,
                      item.lastPaymentDate || today,
                      item.totalAdvances,
                      item.totalRepaid,
                    )
                  }
                  className="rounded-control bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  نعم، تصفير السجل
                </button>
                <button
                  type="button"
                  onClick={() => onDismissSettlement(item.userId)}
                  className="rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink hover:bg-surface-2"
                >
                  لا، إبقاء السجل
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Top filter bar: Period, From/To Dates, Days mode, Employee selector, Reset button, Export dropdown */}
      <div className="rounded-card border border-line bg-surface p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Period dropdown */}
            <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <span>الفترة:</span>
              <select
                aria-label="اختيار الفترة الزمنية"
                value={periodFilter}
                onChange={(e) => setPeriodFilter(e.target.value as PeriodFilterType)}
                className="min-h-10 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-sm font-semibold text-ink"
              >
                <option value="today">هذا اليوم</option>
                <option value="week">هذا الأسبوع</option>
                <option value="month">هذا الشهر</option>
                <option value="year">هذه السنة</option>
                <option value="custom">فترة مخصصة</option>
              </select>
            </label>

            {/* From / To date inputs */}
            <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <span>من:</span>
              <input
                type="date"
                dir="ltr"
                value={periodFilter === "today" ? today : customFrom}
                disabled={periodFilter !== "custom"}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="min-h-10 rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-ink disabled:opacity-60"
              />
            </label>

            <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <span>إلى:</span>
              <input
                type="date"
                dir="ltr"
                value={periodFilter === "today" ? today : customTo}
                disabled={periodFilter !== "custom"}
                onChange={(e) => setCustomTo(e.target.value)}
                className="min-h-10 rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-ink disabled:opacity-60"
              />
            </label>

            {/* Two options for periods other than today: recorded days only vs all days */}
            {periodFilter !== "today" ? (
              <div className="flex items-center gap-1 rounded-control border border-line bg-surface-2 p-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDaysDisplayMode("recorded_only")}
                  className={`rounded px-2.5 py-1.5 transition ${
                    daysDisplayMode === "recorded_only"
                      ? "bg-brand text-white"
                      : "text-ink hover:bg-surface"
                  }`}
                >
                  الأيام المسجلة فعلياً
                </button>
                <button
                  type="button"
                  onClick={() => setDaysDisplayMode("all_days")}
                  className={`rounded px-2.5 py-1.5 transition ${
                    daysDisplayMode === "all_days"
                      ? "bg-brand text-white"
                      : "text-ink hover:bg-surface"
                  }`}
                >
                  كل الأيام
                </button>
              </div>
            ) : null}

            {/* Employees selector */}
            <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <span>الموظف:</span>
              <select
                aria-label="اختيار الموظف"
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="min-h-10 min-w-44 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-sm font-semibold text-ink"
              >
                <option value="all">كل الموظفين</option>
                {registeredEmployees.map((emp) => (
                  <option key={emp.userId} value={emp.userId}>
                    {emp.displayName}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Right actions: Reset button & Export dropdown */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setResetMode(resetMode === "none" ? "global" : "none");
                setResetTargetEmployeeId(
                  selectedEmployeeId === "all" ? registeredEmployees[0]?.userId ?? "all" : selectedEmployeeId,
                );
              }}
              className="inline-flex min-h-10 items-center gap-2 rounded-control border border-danger/50 bg-danger/10 px-3.5 py-1.5 text-sm font-bold text-danger hover:bg-danger/20"
            >
              <span>تصفير</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setExportDropdownOpen((prev) => !prev)}
                className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line bg-surface-2 px-3.5 py-1.5 text-sm font-bold text-ink hover:bg-surface"
              >
                <span>تصدير</span>
                <span>▾</span>
              </button>

              {exportDropdownOpen ? (
                <div
                  role="menu"
                  className="absolute start-0 top-full z-40 mt-1.5 w-80 rounded-card border border-line bg-surface p-3 shadow-xl"
                >
                  <div className="mb-2.5 flex flex-col gap-2 border-b border-line pb-2.5 text-xs">
                    <label className="flex flex-col gap-1 font-bold text-ink">
                      <span>فترة التصدير:</span>
                      <select
                        value={exportPeriodChoice}
                        onChange={(e) => setExportPeriodChoice(e.target.value as PeriodFilterType)}
                        className="rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-ink"
                      >
                        <option value="today">هذا اليوم</option>
                        <option value="week">هذا الأسبوع</option>
                        <option value="month">هذا الشهر</option>
                        <option value="year">هذه السنة</option>
                        <option value="custom">فترة مخصصة</option>
                      </select>
                    </label>

                    {exportPeriodChoice === "custom" ? (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1 font-semibold text-ink-2">
                          <span>من</span>
                          <input
                            type="date"
                            dir="ltr"
                            value={exportCustomFrom}
                            onChange={(e) => setExportCustomFrom(e.target.value)}
                            className="rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-ink"
                          />
                        </label>
                        <label className="flex flex-col gap-1 font-semibold text-ink-2">
                          <span>إلى</span>
                          <input
                            type="date"
                            dir="ltr"
                            value={exportCustomTo}
                            onChange={(e) => setExportCustomTo(e.target.value)}
                            className="rounded-control border border-line bg-surface-2 px-2 py-1 text-xs text-ink"
                          />
                        </label>
                      </div>
                    ) : null}

                    {exportPeriodChoice !== "today" ? (
                      <label className="flex flex-col gap-1 font-bold text-ink">
                        <span>نمط الأيام في الفترة:</span>
                        <select
                          value={exportDaysMode}
                          onChange={(e) => setExportDaysMode(e.target.value as DaysDisplayMode)}
                          className="rounded-control border border-line bg-surface-2 px-2.5 py-1.5 text-xs font-semibold text-ink"
                        >
                          <option value="recorded_only">الأيام الفعلية المسجلة فقط</option>
                          <option value="all_days">كل الأيام (حتى الفارغة)</option>
                        </select>
                      </label>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => triggerExport("image")}
                      className="flex w-full items-center justify-between rounded-control px-3 py-2 text-start text-xs font-bold text-ink hover:bg-surface-2"
                    >
                      <span>تصدير صورة (عالية الجودة)</span>
                      <span className="text-[11px] text-ink-2">PNG</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerExport("excel")}
                      className="flex w-full items-center justify-between rounded-control px-3 py-2 text-start text-xs font-bold text-ink hover:bg-surface-2"
                    >
                      <span>تصدير Excel</span>
                      <span className="text-[11px] text-ink-2">XLSX</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerExport("pdf")}
                      className="flex w-full items-center justify-between rounded-control px-3 py-2 text-start text-xs font-bold text-ink hover:bg-surface-2"
                    >
                      <span>تصدير PDF</span>
                      <span className="text-[11px] text-ink-2">مباشر</span>
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Reset options panel (Global reset vs Custom reset) */}
        {resetMode !== "none" ? (
          <div className="mt-3.5 rounded-control border border-danger/30 bg-surface-2 p-3.5 text-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-ink">خيارات التصفير:</span>
                <button
                  type="button"
                  onClick={() => setResetMode("global")}
                  className={`rounded-control px-3 py-1.5 font-bold ${
                    resetMode === "global"
                      ? "bg-danger text-white"
                      : "border border-line bg-surface text-ink"
                  }`}
                >
                  تصفير عام (كل الموظفين والفترات)
                </button>
                <button
                  type="button"
                  onClick={() => setResetMode("custom_select_employee")}
                  className={`rounded-control px-3 py-1.5 font-bold ${
                    resetMode === "custom_select_employee" || resetMode === "custom_select_period"
                      ? "bg-brand text-white"
                      : "border border-line bg-surface text-ink"
                  }`}
                >
                  تصفير مخصص (اختيار موظف وفترة)
                </button>
              </div>
              <button
                type="button"
                onClick={() => setResetMode("none")}
                className="rounded px-2 py-1 font-bold text-ink-2 hover:bg-surface"
              >
                إغلاق ✕
              </button>
            </div>

            {resetMode === "global" ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="font-semibold text-ink-2">
                  سيتم تصفير سجل السلف بالكامل لكل الموظفين عبر كل الأيام والشهور والسنين.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onResetAllAdvances();
                    setResetMode("none");
                  }}
                  className="rounded-control bg-danger px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                >
                  تأكيد التصفير العام
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 font-bold text-ink">
                    <span>اختر الموظف:</span>
                    <select
                      value={resetTargetEmployeeId}
                      onChange={(e) => {
                        setResetTargetEmployeeId(e.target.value);
                        setResetMode("custom_select_period");
                      }}
                      className="min-h-9 rounded-control border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink"
                    >
                      <option value="all">كل الموظفين</option>
                      {registeredEmployees.map((emp) => (
                        <option key={emp.userId} value={emp.userId}>
                          {emp.displayName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-1.5 font-bold text-ink">
                    <span>اختر فترة التصفير:</span>
                    <select
                      value={resetPeriodChoice}
                      onChange={(e) => setResetPeriodChoice(e.target.value as PeriodFilterType)}
                      className="min-h-9 rounded-control border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-ink"
                    >
                      <option value="today">تصفير هذا اليوم</option>
                      <option value="week">تصفير هذا الأسبوع</option>
                      <option value="month">تصفير هذا الشهر</option>
                      <option value="year">تصفير هذه السنة</option>
                      <option value="custom">فترة مخصصة</option>
                    </select>
                  </label>

                  {resetPeriodChoice === "custom" ? (
                    <>
                      <label className="flex items-center gap-1 font-semibold text-ink">
                        <span>من</span>
                        <input
                          type="date"
                          dir="ltr"
                          value={resetCustomFrom}
                          onChange={(e) => setResetCustomFrom(e.target.value)}
                          className="min-h-9 rounded-control border border-line bg-surface px-2 py-1 text-xs"
                        />
                      </label>
                      <label className="flex items-center gap-1 font-semibold text-ink">
                        <span>إلى</span>
                        <input
                          type="date"
                          dir="ltr"
                          value={resetCustomTo}
                          onChange={(e) => setResetCustomTo(e.target.value)}
                          className="min-h-9 rounded-control border border-line bg-surface px-2 py-1 text-xs"
                        />
                      </label>
                    </>
                  ) : null}

                  <button
                    type="button"
                    onClick={executeCustomReset}
                    className="rounded-control bg-danger px-4 py-2 text-xs font-bold text-white hover:opacity-90"
                  >
                    تنفيذ التصفير المخصص
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Main advances table with required columns:
          اليوم | التاريخ | اسم الموظف | السلف المصروفة | السلف المسددة | الإجمالي أو الباقي */}
      <div className="overflow-x-auto rounded-card border border-line bg-surface shadow-sm">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2 text-ink">
            <tr className="h-11 border-b border-line">
              <th scope="col" className="border-e border-line px-3 text-center font-bold">
                اليوم
              </th>
              <th scope="col" className="border-e border-line px-3 text-center font-bold">
                التاريخ
              </th>
              <th scope="col" className="border-e border-line px-3 text-center font-bold">
                اسم الموظف
              </th>
              <th scope="col" className="border-e border-line px-3 text-center font-bold">
                السلف المصروفة
              </th>
              <th scope="col" className="border-e border-line px-3 text-center font-bold">
                السلف المسددة
              </th>
              <th scope="col" className="px-3 text-center font-bold">
                الإجمالي أو الباقي
              </th>
            </tr>
          </thead>
          <tbody>
            {activeTableRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-ink-2">
                  لا توجد بيانات سلف مسجلة للفترة المختارة ({periodBounds.label}).
                </td>
              </tr>
            ) : (
              activeTableRows.map((row) => (
                <tr
                  key={row.key}
                  onClick={() => setSelectedEmployeeId(row.userId)}
                  className="h-11 cursor-pointer border-b border-line even:bg-surface-2/60 hover:bg-brand-soft/40"
                >
                  <td className="border-e border-line px-3 text-center font-semibold">
                    {row.weekday}
                  </td>
                  <td className="border-e border-line px-3 text-center tabular-nums">
                    <bdi dir="ltr">{row.date}</bdi>
                  </td>
                  <td className="border-e border-line px-3 text-center font-bold text-ink">
                    {row.employeeName}
                  </td>
                  <td className="border-e border-line px-3 text-center font-semibold tabular-nums">
                    <bdi dir="ltr">{formatExactDecimal(row.advancesTaken)}</bdi>
                  </td>
                  <td className="border-e border-line px-3 text-center font-semibold tabular-nums text-emerald-700">
                    <bdi dir="ltr">{formatExactDecimal(row.advancesRepaid)}</bdi>
                  </td>
                  <td className="px-3 text-center font-bold tabular-nums">
                    <bdi dir="ltr">{formatExactDecimal(row.remainingBalance)}</bdi>
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot className="bg-surface-2 font-bold text-ink">
            <tr className="h-11">
              <td colSpan={3} className="border-e border-line px-3 text-center">
                الإجمالي
              </td>
              <td className="border-e border-line px-3 text-center tabular-nums">
                <bdi dir="ltr">{formatExactDecimal(activeTotals.totalAdvances)}</bdi>
              </td>
              <td className="border-e border-line px-3 text-center tabular-nums text-emerald-700">
                <bdi dir="ltr">{formatExactDecimal(activeTotals.totalRepaid)}</bdi>
              </td>
              <td className="px-3 text-center tabular-nums">
                <bdi dir="ltr">{formatExactDecimal(activeTotals.remaining)}</bdi>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Individual employee detailed view when a specific employee is selected */}
      {selectedSingleProfile ? (
        <div className="rounded-card border border-line bg-surface p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <div className="text-base font-bold text-ink">
              تفاصيل سلف الموظف: {selectedSingleProfile.employeeName}
            </div>
            <button
              type="button"
              onClick={() => setSelectedEmployeeId("all")}
              className="rounded-control border border-line bg-surface-2 px-3 py-1 text-xs font-bold text-ink hover:bg-surface"
            >
              عرض كل الموظفين
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-surface-2 text-ink-2">
                <tr className="h-10 border-b border-line">
                  <th className="border-e border-line px-3 text-center">اليوم</th>
                  <th className="border-e border-line px-3 text-center">التاريخ</th>
                  <th className="border-e border-line px-3 text-center">السلف المصروفة</th>
                  <th className="px-3 text-center">السلف المسددة</th>
                </tr>
              </thead>
              <tbody>
                {selectedSingleProfile.dayRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-4 text-center text-ink-2">
                      لا توجد حركات مسجلة لهذا الموظف في النطاق الحالي.
                    </td>
                  </tr>
                ) : (
                  selectedSingleProfile.dayRows.map((dr) => (
                    <tr key={dr.key} className="h-10 border-b border-line even:bg-surface-2/50">
                      <td className="border-e border-line px-3 text-center">{dr.weekday}</td>
                      <td className="border-e border-line px-3 text-center tabular-nums">
                        <bdi dir="ltr">{dr.date}</bdi>
                      </td>
                      <td className="border-e border-line px-3 text-center font-semibold tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(dr.advancesTaken)}</bdi>
                      </td>
                      <td className="px-3 text-center font-semibold tabular-nums text-emerald-700">
                        <bdi dir="ltr">{formatExactDecimal(dr.advancesRepaid)}</bdi>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-control border border-line bg-surface-2 p-3">
              <div className="text-xs text-ink-2">إجمالي السلف</div>
              <div className="mt-1 text-lg font-bold tabular-nums text-ink">
                <bdi dir="ltr">{formatExactDecimal(selectedSingleProfile.totalAdvances)}</bdi>
              </div>
            </div>
            <div className="rounded-control border border-line bg-surface-2 p-3">
              <div className="text-xs text-ink-2">إجمالي المسدد</div>
              <div className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
                <bdi dir="ltr">{formatExactDecimal(selectedSingleProfile.totalRepaid)}</bdi>
              </div>
            </div>
            <div className="rounded-control border border-line bg-surface-2 p-3">
              <div className="text-xs text-ink-2">المبلغ المستحق عليه</div>
              <div className="mt-1 text-lg font-bold tabular-nums text-ink">
                {selectedSingleProfile.remaining <= 0 && selectedSingleProfile.totalAdvances > 0 ? (
                  <span className="text-emerald-700">تم تسوية السلف</span>
                ) : (
                  <bdi dir="ltr">{formatExactDecimal(selectedSingleProfile.remaining)}</bdi>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Auxiliary list of actually registered employees below the table */}
      <div className="rounded-card border border-line bg-surface p-3.5 shadow-sm">
        <div className="mb-2 text-xs font-bold text-ink-2">
          الموظفون المضافون الفعليون ({registeredEmployees.length}):
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedEmployeeId("all")}
            className={`rounded-control px-3 py-1.5 text-xs font-bold transition ${
              selectedEmployeeId === "all"
                ? "bg-brand text-white"
                : "border border-line bg-surface-2 text-ink hover:bg-surface"
            }`}
          >
            كل الموظفين
          </button>
          {registeredEmployees.map((emp) => {
            const active = selectedEmployeeId === emp.userId;
            return (
              <button
                key={emp.userId}
                type="button"
                onClick={() => setSelectedEmployeeId(emp.userId)}
                className={`rounded-control px-3 py-1.5 text-xs font-bold transition ${
                  active
                    ? "bg-brand text-white"
                    : "border border-line bg-surface-2 text-ink hover:bg-surface"
                }`}
              >
                {emp.displayName}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function LegacyGenericReportBody({
  view,
  request,
  title,
}: {
  view: View;
  request: ReportRequest;
  title: string;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const chart = chartOf(view, lang);
  void request;
  void title;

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
