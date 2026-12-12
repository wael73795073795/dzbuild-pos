import { ArrowLeft, Download, FileSpreadsheet, FileText, FileX, Image as ImageIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  buildMonthlyAttendanceSheet,
  currentMonthKey,
  escapeHtml,
  formatExactDecimal,
  formatTime24ToArabic12h,
  formatWeekdayArabic,
  getEmployeeShiftLabel,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  splitMinutesToHoursAndMinutes,
  stripShiftTagFromNote,
  todayDateString,
  toWesternDigits,
} from "@/lib/attendance";
import { useReport, useReportCatalog } from "@/lib/ipc/reports";
import { useStaff } from "@/lib/ipc/staff";
import type { ReportInfo, ReportRequest, ReportView as View } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { type FilterState, ReportFilters, initialFilters, missingFilter, requestOf } from "./ReportFilters";

const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";

interface UnifiedReportRow {
  key: string;
  date: string;
  weekday: string;
  employeeId: string;
  employeeName: string;
  shiftLabel: string;
  checkInLabel: string;
  checkOutLabel: string;
  workedHoursLabel: string;
  workedMinutesLabel: string;
  diffHoursLabel: string;
  diffMinutesLabel: string;
  diffMinutes: number;
  dayEarned: number;
  advanceAmount: number;
  deductionAmount: number;
  repaidAmount: number;
  dayNet: number;
  note: string;
}

function enumerateDatesInclusive(fromDate: string, toDate: string): string[] {
  const cleanFrom = toWesternDigits(fromDate || "").trim();
  const cleanTo = toWesternDigits(toDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanTo)) {
    return [];
  }
  const [fy, fm, fd] = cleanFrom.split("-").map(Number);
  const [ty, tm, td] = cleanTo.split("-").map(Number);
  const start = new Date(fy!, (fm ?? 1) - 1, fd ?? 1);
  const end = new Date(ty!, (tm ?? 1) - 1, td ?? 1);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];

  const s = start.getTime() <= end.getTime() ? start : end;
  const e = start.getTime() <= end.getTime() ? end : start;

  // Guard against overly huge ranges (max 366 days)
  const out: string[] = [];
  const cur = new Date(s.getFullYear(), s.getMonth(), s.getDate());
  const limit = 366;
  let guard = 0;
  while (cur.getTime() <= e.getTime() && guard < limit) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, "0");
    const d = String(cur.getDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cur.setDate(cur.getDate() + 1);
    guard++;
  }
  return out;
}

function readRepaidMapForRange(fromDate: string, toDate: string): Map<string, number> {
  const map = new Map<string, number>();
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return map;
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const uid = typeof obj.userId === "string" ? obj.userId.trim() : "";
      const dt = typeof obj.date === "string" ? toWesternDigits(obj.date).trim() : "";
      const amt = Number(obj.amount) || 0;
      if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(dt) || amt <= 0) continue;
      if (fromDate && dt < fromDate) continue;
      if (toDate && dt > toDate) continue;
      const k = `${uid}::${dt}`;
      map.set(k, roundToTwoDecimals((map.get(k) ?? 0) + amt));
    }
  } catch {
    // ignore storage errors
  }
  return map;
}

function crc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = crc32Table();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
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

  const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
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
  return toWesternDigits(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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

async function exportReportAsExcel(params: {
  title: string;
  fromDate: string;
  toDate: string;
  employeeFilterLabel: string;
  rows: UnifiedReportRow[];
  totals: {
    earned: number;
    advance: number;
    deduction: number;
    repaid: number;
    net: number;
  };
}): Promise<void> {
  const { title, fromDate, toDate, employeeFilterLabel, rows, totals } = params;
  // 15 columns (A..O) with dual headers:
  // G..H: ساعات العمل الفعلي -> س, د
  // I..J: فرق ساعات العمل -> س, د
  const colWidths = [13, 14, 18, 16, 16, 16, 11, 11, 11, 11, 14, 12, 12, 16, 22];

  type CellSpec = { col: number; row: number; val: string | number; type: "s" | "n"; style: number };
  const cells: CellSpec[] = [];
  const merges: string[] = [];

  const addCell = (col: number, row: number, val: string | number, type: "s" | "n", style: number) => {
    cells.push({ col, row, val, type, style });
  };
  const addMerge = (c1: number, r1: number, c2: number, r2: number) => {
    merges.push(`${colLetter(c1)}${r1}:${colLetter(c2)}${r2}`);
  };

  addCell(0, 1, `${title} (${fromDate} إلى ${toDate})`, "s", 1);
  addMerge(0, 1, 14, 1);

  addCell(0, 2, "الفترة", "s", 2);
  addMerge(0, 2, 1, 2);
  addCell(2, 2, `${fromDate} → ${toDate}`, "s", 3);
  addMerge(2, 2, 6, 2);
  addCell(7, 2, "الموظف / الكاشير", "s", 2);
  addMerge(7, 2, 9, 2);
  addCell(10, 2, employeeFilterLabel, "s", 3);
  addMerge(10, 2, 14, 2);

  addMerge(0, 3, 14, 3);

  const singleHeaders: Array<{ col: number; label: string }> = [
    { col: 0, label: "اليوم" },
    { col: 1, label: "التاريخ" },
    { col: 2, label: "الموظف" },
    { col: 3, label: "الوردية" },
    { col: 4, label: "وقت الحضور" },
    { col: 5, label: "وقت الانصراف" },
    { col: 10, label: "مستحق اليوم" },
    { col: 11, label: "السلف" },
    { col: 12, label: "الخصم" },
    { col: 13, label: "صافي اليوم" },
    { col: 14, label: "ملاحظات / سداد" },
  ];
  for (const sh of singleHeaders) {
    addCell(sh.col, 4, sh.label, "s", 4);
    addCell(sh.col, 5, "", "s", 4);
    addMerge(sh.col, 4, sh.col, 5);
  }

  addCell(6, 4, "ساعات العمل الفعلي", "s", 4);
  addCell(7, 4, "", "s", 4);
  addMerge(6, 4, 7, 4);
  addCell(6, 5, "س", "s", 4);
  addCell(7, 5, "د", "s", 4);

  addCell(8, 4, "فرق ساعات العمل", "s", 4);
  addCell(9, 4, "", "s", 4);
  addMerge(8, 4, 9, 4);
  addCell(8, 5, "س", "s", 4);
  addCell(9, 5, "د", "s", 4);

  let rIdx = 6;
  rows.forEach((row, idx) => {
    const baseStyle = idx % 2 === 1 ? 5 : 0;
    const netText =
      row.dayNet >= 0
        ? `ليه ${formatExactDecimal(row.dayNet)}`
        : `عليه ${formatExactDecimal(Math.abs(row.dayNet))}`;
    const noteCombined =
      row.repaidAmount > 0
        ? `${row.note ? `${row.note} — ` : ""}سداد: ${formatExactDecimal(row.repaidAmount)}`
        : row.note;

    addCell(0, rIdx, row.weekday, "s", baseStyle);
    addCell(1, rIdx, row.date, "s", baseStyle);
    addCell(2, rIdx, row.employeeName, "s", baseStyle);
    addCell(3, rIdx, row.shiftLabel, "s", baseStyle);
    addCell(4, rIdx, row.checkInLabel, "s", baseStyle);
    addCell(5, rIdx, row.checkOutLabel, "s", baseStyle);
    addCell(6, rIdx, row.workedHoursLabel, "s", baseStyle);
    addCell(7, rIdx, row.workedMinutesLabel, "s", baseStyle);
    addCell(8, rIdx, row.diffHoursLabel, "s", row.diffMinutes > 0 ? 8 : row.diffMinutes < 0 ? 9 : baseStyle);
    addCell(9, rIdx, row.diffMinutesLabel, "s", row.diffMinutes > 0 ? 8 : row.diffMinutes < 0 ? 9 : baseStyle);
    addCell(10, rIdx, roundToTwoDecimals(row.dayEarned), "n", 6);
    addCell(11, rIdx, roundToTwoDecimals(row.advanceAmount), "n", 6);
    addCell(12, rIdx, roundToTwoDecimals(row.deductionAmount), "n", 6);
    addCell(13, rIdx, netText, "s", row.dayNet >= 0 ? 8 : 9);
    addCell(14, rIdx, noteCombined, "s", baseStyle);
    rIdx++;
  });

  const totNetText =
    totals.net >= 0
      ? `صافي ليه: ${formatExactDecimal(totals.net)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(totals.net))}`;

  addCell(0, rIdx, "الإجمالي الكلي للفترة", "s", 7);
  addMerge(0, rIdx, 9, rIdx);
  addCell(10, rIdx, roundToTwoDecimals(totals.earned), "n", 7);
  addCell(11, rIdx, roundToTwoDecimals(totals.advance), "n", 7);
  addCell(12, rIdx, roundToTwoDecimals(totals.deduction), "n", 7);
  addCell(13, rIdx, totNetText, "s", totals.net >= 0 ? 8 : 9);
  addCell(14, rIdx, totals.repaid > 0 ? `إجمالي السداد: ${formatExactDecimal(totals.repaid)}` : "", "s", 7);

  const cellMap = new Map<string, CellSpec>();
  for (const c of cells) cellMap.set(`${c.col}:${c.row}`, c);
  for (const mRef of merges) {
    const match = mRef.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if (!match) continue;
    const cStart = match[1]!.split("").reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
    const rStart = Number(match[2]);
    const cEnd = match[3]!.split("").reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
    const rEnd = Number(match[4]);
    const baseStyle = cellMap.get(`${cStart}:${rStart}`)?.style ?? 0;
    for (let rr = rStart; rr <= rEnd; rr++) {
      for (let cc = cStart; cc <= cEnd; cc++) {
        if (!cellMap.has(`${cc}:${rr}`)) {
          cellMap.set(`${cc}:${rr}`, { col: cc, row: rr, val: "", type: "s", style: baseStyle });
        }
      }
    }
  }

  const rowsXml: string[] = [];
  for (let rr = 1; rr <= rIdx; rr++) {
    const rCells: CellSpec[] = [];
    for (let cc = 0; cc < 15; cc++) {
      const ex = cellMap.get(`${cc}:${rr}`);
      if (ex) rCells.push(ex);
      else if (rr === 3) rCells.push({ col: cc, row: rr, val: "", type: "s", style: 0 });
    }
    rCells.sort((a, b) => a.col - b.col);
    const ht = rr === 1 ? ' ht="34" customHeight="1"' : rr === 3 ? ' ht="12" customHeight="1"' : ' ht="24" customHeight="1"';
    const cXml = rCells
      .map((c) => {
        const ref = `${colLetter(c.col)}${c.row}`;
        if (c.type === "n" && typeof c.val === "number") {
          return `<c r="${ref}" s="${c.style}"><v>${c.val}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${c.style}"><is><t>${xmlEscape(c.val)}</t></is></c>`;
      })
      .join("");
    rowsXml.push(`<row r="${rr}"${ht}>${cXml}</row>`);
  }

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView rightToLeft="1" showGridLines="1" workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="24"/>
  <cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>
  <sheetData>${rowsXml.join("")}</sheetData>
  ${merges.length ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>` : ""}
</worksheet>`;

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

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="تقرير الحضور واليومية" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
  <fonts count="5">
    <font><sz val="10"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="medium"><color rgb="FF1E3A5F"/></top>
      <bottom style="medium"><color rgb="FF1E3A5F"/></bottom>
    </border>
  </borders>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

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
  link.download = toWesternDigits(`report-${fromDate}-to-${toDate}.xlsx`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

async function exportReportAsPng(params: {
  title: string;
  fromDate: string;
  toDate: string;
  employeeFilterLabel: string;
  rows: UnifiedReportRow[];
  totals: {
    earned: number;
    advance: number;
    deduction: number;
    repaid: number;
    net: number;
  };
}): Promise<void> {
  const { title, fromDate, toDate, employeeFilterLabel, rows, totals } = params;
  // 15 columns matching the dual-header structure
  const colWidths = [88, 98, 135, 108, 118, 118, 56, 56, 56, 56, 98, 84, 84, 128, 150];
  const tableWidth = colWidths.reduce((a, b) => a + b, 0);
  const padX = 24;
  const padY = 24;
  const width = tableWidth + padX * 2;

  const titleH = 50;
  const metaH = 38;
  const gapH = 12;
  const headTopH = 26;
  const headSubH = 24;
  const rowH = 34;
  const totH = 40;

  const height =
    padY * 2 +
    titleH +
    metaH +
    gapH +
    headTopH +
    headSubH +
    Math.max(rows.length, 1) * rowH +
    totH;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = "#F8FAFC";
  ctx.fillRect(0, 0, width, height);

  const drawBox = (
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
    opts?: { bg?: string; color?: string; font?: string; border?: string },
  ) => {
    ctx.fillStyle = opts?.bg ?? "#FFFFFF";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = opts?.border ?? "#CBD5E1";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

    ctx.fillStyle = opts?.color ?? "#0F172A";
    ctx.font = opts?.font ?? "600 12px Tahoma, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const maxW = Math.max(10, w - 8);
    let disp = text;
    if (ctx.measureText(disp).width > maxW) {
      while (disp.length > 1 && ctx.measureText(`${disp}…`).width > maxW) {
        disp = disp.slice(0, -1);
      }
      disp = `${disp}…`;
    }
    ctx.fillText(disp, x + w / 2, y + h / 2 + 0.5);
  };

  let y = padY;
  drawBox(padX, y, tableWidth, titleH, `${title} (${fromDate} إلى ${toDate})`, {
    bg: "#1E3A5F",
    color: "#FFFFFF",
    font: "bold 18px Tahoma, Arial, sans-serif",
    border: "#1E3A5F",
  });
  y += titleH;

  const halfW = tableWidth / 2;
  drawBox(padX, y, halfW, metaH, `الموظف / الكاشير: ${employeeFilterLabel}`, {
    bg: "#E2E8F0",
    color: "#1E3A5F",
    font: "bold 12.5px Tahoma, Arial, sans-serif",
  });
  drawBox(padX + halfW, y, halfW, metaH, `الفترة: من ${fromDate} إلى ${toDate}`, {
    bg: "#E2E8F0",
    color: "#1E3A5F",
    font: "bold 12.5px Tahoma, Arial, sans-serif",
  });
  y += metaH + gapH;

  // Draw dual header in RTL
  let rx = padX + tableWidth;
  const drawSingleHead = (colIdx: number, label: string) => {
    const w = colWidths[colIdx]!;
    rx -= w;
    drawBox(rx, y, w, headTopH + headSubH, label, {
      bg: "#0F4C81",
      color: "#FFFFFF",
      font: "bold 12px Tahoma, Arial, sans-serif",
    });
  };
  const drawGroupHead = (c1: number, c2: number, groupTitle: string) => {
    const w1 = colWidths[c1]!;
    const w2 = colWidths[c2]!;
    const totalGroupW = w1 + w2;
    rx -= totalGroupW;
    drawBox(rx, y, totalGroupW, headTopH, groupTitle, {
      bg: "#0F4C81",
      color: "#FFFFFF",
      font: "bold 11.5px Tahoma, Arial, sans-serif",
    });
    drawBox(rx + w2, y + headTopH, w1, headSubH, "س", {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 11.5px Tahoma, Arial, sans-serif",
    });
    drawBox(rx, y + headTopH, w2, headSubH, "د", {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 11.5px Tahoma, Arial, sans-serif",
    });
  };

  drawSingleHead(0, "اليوم");
  drawSingleHead(1, "التاريخ");
  drawSingleHead(2, "الموظف");
  drawSingleHead(3, "الوردية");
  drawSingleHead(4, "الحضور");
  drawSingleHead(5, "الانصراف");
  drawGroupHead(6, 7, "الفعلي");
  drawGroupHead(8, 9, "الفرق");
  drawSingleHead(10, "مستحق اليوم");
  drawSingleHead(11, "السلف");
  drawSingleHead(12, "الخصم");
  drawSingleHead(13, "صافي اليوم");
  drawSingleHead(14, "ملاحظات");
  y += headTopH + headSubH;

  if (rows.length === 0) {
    drawBox(padX, y, tableWidth, rowH, "لا توجد سجلات مطابقة للفلاتر المحددة", {
      bg: "#FFFFFF",
      color: "#475569",
      font: "bold 12.5px Tahoma, Arial, sans-serif",
    });
    y += rowH;
  } else {
    rows.forEach((row, idx) => {
      const bg = idx % 2 === 1 ? "#F1F5F9" : "#FFFFFF";
      const netStr =
        row.dayNet >= 0
          ? `ليه ${formatExactDecimal(row.dayNet)}`
          : `عليه ${formatExactDecimal(Math.abs(row.dayNet))}`;
      const vals = [
        row.weekday,
        row.date,
        row.employeeName,
        row.shiftLabel,
        row.checkInLabel,
        row.checkOutLabel,
        row.workedHoursLabel,
        row.workedMinutesLabel,
        row.diffHoursLabel,
        row.diffMinutesLabel,
        formatExactDecimal(row.dayEarned),
        formatExactDecimal(row.advanceAmount),
        formatExactDecimal(row.deductionAmount),
        netStr,
        row.note,
      ];
      let cx = padX + tableWidth;
      vals.forEach((v, cIdx) => {
        const w = colWidths[cIdx]!;
        cx -= w;
        drawBox(cx, y, w, rowH, v, {
          bg: cIdx === 13 ? (row.dayNet >= 0 ? "#ECFDF5" : "#FEF2F2") : bg,
          color: cIdx === 13 ? (row.dayNet >= 0 ? "#047857" : "#B91C1C") : "#0F172A",
          font: "600 11.5px Tahoma, Arial, sans-serif",
        });
      });
      y += rowH;
    });
  }

  const totNetStr =
    totals.net >= 0
      ? `صافي ليه: ${formatExactDecimal(totals.net)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(totals.net))}`;

  let tx = padX + tableWidth;
  const span10W = colWidths.slice(0, 10).reduce((a, b) => a + b, 0);
  tx -= span10W;
  drawBox(tx, y, span10W, totH, "الإجمالي الكلي للفترة", {
    bg: "#DBEAFE",
    color: "#0F172A",
    font: "bold 13px Tahoma, Arial, sans-serif",
    border: "#1E3A5F",
  });
  for (const [idx, val] of [
    [10, formatExactDecimal(totals.earned)],
    [11, formatExactDecimal(totals.advance)],
    [12, formatExactDecimal(totals.deduction)],
    [13, totNetStr],
    [14, totals.repaid > 0 ? `سداد: ${formatExactDecimal(totals.repaid)}` : "—"],
  ] as const) {
    const w = colWidths[idx]!;
    tx -= w;
    drawBox(tx, y, w, totH, val, {
      bg: "#DBEAFE",
      color: "#0F172A",
      font: "bold 12px Tahoma, Arial, sans-serif",
      border: "#1E3A5F",
    });
  }

  const pngUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = pngUrl;
  link.download = toWesternDigits(`report-${fromDate}-to-${toDate}.png`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function exportReportAsPdf(params: {
  title: string;
  fromDate: string;
  toDate: string;
  employeeFilterLabel: string;
  rows: UnifiedReportRow[];
  totals: {
    earned: number;
    advance: number;
    deduction: number;
    repaid: number;
    net: number;
  };
}): void {
  const { title, fromDate, toDate, employeeFilterLabel, rows, totals } = params;
  const totNetStr =
    totals.net >= 0
      ? `صافي ليه: ${formatExactDecimal(totals.net)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(totals.net))}`;

  const bodyRowsHtml = rows
    .map((row) => {
      const netStr =
        row.dayNet >= 0
          ? `ليه ${formatExactDecimal(row.dayNet)}`
          : `عليه ${formatExactDecimal(Math.abs(row.dayNet))}`;
      return `<tr>
        <td>${escapeHtml(row.weekday)}</td>
        <td>${escapeHtml(row.date)}</td>
        <td>${escapeHtml(row.employeeName)}</td>
        <td>${escapeHtml(row.shiftLabel)}</td>
        <td>${escapeHtml(row.checkInLabel)}</td>
        <td>${escapeHtml(row.checkOutLabel)}</td>
        <td>${escapeHtml(row.workedHoursLabel)}</td>
        <td>${escapeHtml(row.workedMinutesLabel)}</td>
        <td>${escapeHtml(row.diffHoursLabel)}</td>
        <td>${escapeHtml(row.diffMinutesLabel)}</td>
        <td>${escapeHtml(formatExactDecimal(row.dayEarned))}</td>
        <td>${escapeHtml(formatExactDecimal(row.advanceAmount))}</td>
        <td>${escapeHtml(formatExactDecimal(row.deductionAmount))}</td>
        <td>${escapeHtml(netStr)}</td>
        <td>${escapeHtml(row.note || "—")}</td>
      </tr>`;
    })
    .join("");

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 12px; }
    h1 { font-size: 18px; margin: 0 0 6px; color: #1e3a5f; }
    .meta { display: flex; gap: 18px; font-size: 12px; margin-bottom: 10px; color: #334155; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: center; }
    thead th { background: #0f4c81; color: #ffffff; font-weight: bold; }
    tbody tr:nth-child(even) { background: #f8fafc; }
    tfoot td { background: #dbeafe; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <div class="meta">
    <span><strong>الفترة:</strong> ${escapeHtml(fromDate)} إلى ${escapeHtml(toDate)}</span>
    <span><strong>الموظف / الكاشير:</strong> ${escapeHtml(employeeFilterLabel)}</span>
    <span><strong>عدد السطور:</strong> ${escapeHtml(rows.length)}</span>
  </div>
  <table>
    <thead>
      <tr>
        <th rowspan="2">اليوم</th>
        <th rowspan="2">التاريخ</th>
        <th rowspan="2">الموظف</th>
        <th rowspan="2">الوردية</th>
        <th rowspan="2">الحضور</th>
        <th rowspan="2">الانصراف</th>
        <th colspan="2">ساعات العمل الفعلي</th>
        <th colspan="2">فرق ساعات العمل</th>
        <th rowspan="2">مستحق اليوم</th>
        <th rowspan="2">السلف</th>
        <th rowspan="2">الخصم</th>
        <th rowspan="2">صافي اليوم</th>
        <th rowspan="2">ملاحظات</th>
      </tr>
      <tr>
        <th>س</th>
        <th>د</th>
        <th>س</th>
        <th>د</th>
      </tr>
    </thead>
    <tbody>${bodyRowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="10">الإجمالي الكلي للفترة</td>
        <td>${escapeHtml(formatExactDecimal(totals.earned))}</td>
        <td>${escapeHtml(formatExactDecimal(totals.advance))}</td>
        <td>${escapeHtml(formatExactDecimal(totals.deduction))}</td>
        <td>${escapeHtml(totNetStr)}</td>
        <td>${totals.repaid > 0 ? escapeHtml(`سداد: ${formatExactDecimal(totals.repaid)}`) : "—"}</td>
      </tr>
    </tfoot>
  </table>
  <script>window.onload = function() { setTimeout(function() { window.print(); }, 180); };</script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=1200,height=800");
  if (!win) {
    toast.error("يرجى السماح بالنوافذ المنبثقة لتصدير PDF");
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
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

  const todayStr = todayDateString();
  const monthPrefix = todayStr.slice(0, 7) || currentMonthKey();

  const [fromDate, setFromDate] = useState<string>(() => {
    const fRec = filters as unknown as Record<string, unknown>;
    const rawFrom = fRec.from ?? fRec.startDate ?? fRec.date ?? `${monthPrefix}-01`;
    return typeof rawFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(toWesternDigits(rawFrom))
      ? toWesternDigits(rawFrom)
      : `${monthPrefix}-01`;
  });

  const [toDate, setToDate] = useState<string>(() => {
    const fRec = filters as unknown as Record<string, unknown>;
    const rawTo = fRec.to ?? fRec.endDate ?? fRec.date ?? todayStr;
    return typeof rawTo === "string" && /^\d{4}-\d{2}-\d{2}$/.test(toWesternDigits(rawTo))
      ? toWesternDigits(rawTo)
      : todayStr;
  });

  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("ALL");

  useEffect(() => {
    const handleSync = () => setSheetTick((prev) => prev + 1);
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes("dzbuild_staff_")) handleSync();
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

  const employees = useMemo(() => {
    const list = staff.data ?? [];
    if (list.length > 0) return list;
    const allRecs = readAllAttendanceRecords();
    const seen = new Map<string, { userId: string; displayName: string; monthlySalary: number | null }>();
    for (const rec of allRecs) {
      if (!seen.has(rec.userId)) {
        seen.set(rec.userId, { userId: rec.userId, displayName: rec.userId, monthlySalary: null });
      }
    }
    return Array.from(seen.values());
  }, [staff.data]);

  const targetEmployees = useMemo(() => {
    if (selectedEmployeeId === "ALL") return employees;
    return employees.filter((e) => e.userId === selectedEmployeeId);
  }, [employees, selectedEmployeeId]);

  const employeeFilterLabel = useMemo(() => {
    if (selectedEmployeeId === "ALL") return "كل الموظفين / الكاشير";
    return employees.find((e) => e.userId === selectedEmployeeId)?.displayName ?? selectedEmployeeId;
  }, [employees, selectedEmployeeId]);

  const unifiedRows = useMemo<UnifiedReportRow[]>(() => {
    void sheetTick;
    const dates = enumerateDatesInclusive(fromDate, toDate);
    if (dates.length === 0 || targetEmployees.length === 0) return [];

    const allRecords = readAllAttendanceRecords();
    const minD = dates[0]!;
    const maxD = dates[dates.length - 1]!;
    const repaidMap = readRepaidMapForRange(minD, maxD);

    // Cache monthly summaries per employee+month
    const monthSummaryCache = new Map<string, ReturnType<typeof buildMonthlyAttendanceSheet>>();
    const getSummary = (uid: string, monthKey: string, monthlySalary: number | null | undefined) => {
      const ck = `${uid}::${monthKey}`;
      if (!monthSummaryCache.has(ck)) {
        monthSummaryCache.set(
          ck,
          buildMonthlyAttendanceSheet({
            userId: uid,
            monthKey,
            monthlySalary: monthlySalary ?? null,
            expectedDailyHours: 8,
            records: allRecords,
          }),
        );
      }
      return monthSummaryCache.get(ck)!;
    };

    const result: UnifiedReportRow[] = [];

    for (const dateStr of dates) {
      const mKey = dateStr.slice(0, 7);
      const weekday = formatWeekdayArabic(dateStr) || "—";

      for (const emp of targetEmployees) {
        const mSheet = getSummary(emp.userId, mKey, emp.monthlySalary);
        const dayComputed = mSheet.rows.find((r) => r.record.date === dateStr);
        const repaidAmount = repaidMap.get(`${emp.userId}::${dateStr}`) ?? 0;

        if (dayComputed) {
          const workedSplit = splitMinutesToHoursAndMinutes(dayComputed.workedMinutes);
          const diffSplit = splitMinutesToHoursAndMinutes(dayComputed.diffMinutes);
          const cleanNote = stripShiftTagFromNote(dayComputed.record.note);
          result.push({
            key: `${dateStr}__${emp.userId}`,
            date: dateStr,
            weekday,
            employeeId: emp.userId,
            employeeName: emp.displayName,
            shiftLabel: getEmployeeShiftLabel(dayComputed.shift),
            checkInLabel: dayComputed.record.checkIn24
              ? formatTime24ToArabic12h(dayComputed.record.checkIn24)
              : "—",
            checkOutLabel: dayComputed.record.checkOut24
              ? formatTime24ToArabic12h(dayComputed.record.checkOut24)
              : "—",
            workedHoursLabel: workedSplit.hoursLabel,
            workedMinutesLabel: workedSplit.minutesLabel,
            diffHoursLabel: diffSplit.hoursLabel,
            diffMinutesLabel: diffSplit.minutesLabel,
            diffMinutes: dayComputed.diffMinutes,
            dayEarned: roundToTwoDecimals(dayComputed.dayEarned),
            advanceAmount: roundToTwoDecimals(dayComputed.record.advanceAmount || 0),
            deductionAmount: roundToTwoDecimals(dayComputed.record.deductionAmount || 0),
            repaidAmount,
            dayNet: roundToTwoDecimals(dayComputed.dayNet ?? dayComputed.runningBalance),
            note: cleanNote,
          });
        } else {
          const zeroWorked = splitMinutesToHoursAndMinutes(0);
          const zeroDiff = splitMinutesToHoursAndMinutes(0);
          result.push({
            key: `${dateStr}__${emp.userId}`,
            date: dateStr,
            weekday,
            employeeId: emp.userId,
            employeeName: emp.displayName,
            shiftLabel: "—",
            checkInLabel: "—",
            checkOutLabel: "—",
            workedHoursLabel: zeroWorked.hoursLabel,
            workedMinutesLabel: zeroWorked.minutesLabel,
            diffHoursLabel: zeroDiff.hoursLabel,
            diffMinutesLabel: zeroDiff.minutesLabel,
            diffMinutes: 0,
            dayEarned: 0,
            advanceAmount: 0,
            deductionAmount: 0,
            repaidAmount,
            dayNet: 0,
            note: "",
          });
        }
      }
    }

    if (selectedEmployeeId !== "ALL") {
      return result.filter((row) => row.advanceAmount > 0);
    }

    return result;
  }, [fromDate, toDate, selectedEmployeeId, targetEmployees, sheetTick]);

  const totals = useMemo(() => {
    return {
      earned: roundToTwoDecimals(unifiedRows.reduce((s, r) => s + r.dayEarned, 0)),
      advance: roundToTwoDecimals(unifiedRows.reduce((s, r) => s + r.advanceAmount, 0)),
      deduction: roundToTwoDecimals(unifiedRows.reduce((s, r) => s + r.deductionAmount, 0)),
      repaid: roundToTwoDecimals(unifiedRows.reduce((s, r) => s + r.repaidAmount, 0)),
      net: roundToTwoDecimals(unifiedRows.reduce((s, r) => s + r.dayNet, 0)),
    };
  }, [unifiedRows]);

  const handleExportExcel = async () => {
    await exportReportAsExcel({
      title: info.title,
      fromDate,
      toDate,
      employeeFilterLabel,
      rows: unifiedRows,
      totals,
    });
    toast.success("تم تصدير التقرير إلى ملف Excel بنجاح");
  };

  const handleExportPng = async () => {
    await exportReportAsPng({
      title: info.title,
      fromDate,
      toDate,
      employeeFilterLabel,
      rows: unifiedRows,
      totals,
    });
    toast.success("تم حفظ التقرير كصورة PNG بنجاح");
  };

  const handleExportPdf = () => {
    exportReportAsPdf({
      title: info.title,
      fromDate,
      toDate,
      employeeFilterLabel,
      rows: unifiedRows,
      totals,
    });
  };

  const view: View | undefined = report.data;

  return (
    <div className="flex flex-col gap-4">
      <BackLink />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-3xl font-bold">{info.title}</h1>
          {view ? <p className="text-ink-2">{view.subtitle}</p> : null}
        </div>

        {/* أزرار التصدير الثلاثة: Excel، صورة PNG، PDF */}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => void handleExportExcel()}>
            <FileSpreadsheet aria-hidden className="size-4 text-emerald-600" />
            <span>تصدير Excel</span>
          </Button>
          <Button type="button" variant="outline" onClick={() => void handleExportPng()}>
            <ImageIcon aria-hidden className="size-4 text-brand" />
            <span>حفظ صورة PNG</span>
          </Button>
          <Button type="button" variant="outline" onClick={handleExportPdf}>
            <FileText aria-hidden className="size-4 text-rose-600" />
            <span>تصدير PDF</span>
          </Button>
          <Download aria-hidden className="sr-only" />
        </div>
      </div>

      {/* فلاتر التقرير الأساسية وفلاتر الفترة والموظف/الكاشير */}
      <ReportFilters info={info} value={filters} onChange={setFilters} />

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            <span>من تاريخ</span>
            <Input
              type="date"
              dir="ltr"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value || `${monthPrefix}-01`)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            <span>إلى تاريخ</span>
            <Input
              type="date"
              dir="ltr"
              value={toDate}
              onChange={(e) => setToDate(e.target.value || todayStr)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm font-semibold">
            <span>الموظف / الكاشير</span>
            <NativeSelect
              aria-label="فلتر الموظف أو الكاشير"
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
            >
              <option value="ALL">كل الموظفين / الكاشير</option>
              {employees.map((emp) => (
                <option key={emp.userId} value={emp.userId}>
                  {emp.displayName}
                </option>
              ))}
            </NativeSelect>
          </label>
        </div>
      </Card>

      {missing ? (
        <p className="rounded-card border border-dashed border-line p-6 text-ink-2">
          {t(`reports:required.${missing}`)}
        </p>
      ) : request && report.error ? (
        <p role="alert" className="text-danger">
          {errorText(report.error)}
        </p>
      ) : request && report.isPending && !view ? (
        <Splash inline />
      ) : null}

      {/* جدول موحد يعرض كل الأيام وكل الموظفين سطر بسطر حسب الفلاتر */}
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-[#0F4C81] text-white">
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">اليوم</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">التاريخ</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">الموظف</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">الوردية</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">الحضور</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">الانصراف</th>
                <th colSpan={2} className="border border-slate-300 px-2 py-1.5 font-bold">ساعات العمل الفعلي</th>
                <th colSpan={2} className="border border-slate-300 px-2 py-1.5 font-bold">فرق ساعات العمل</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">مستحق اليوم</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">السلف</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">الخصم</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">صافي اليوم</th>
                <th rowSpan={2} className="border border-slate-300 px-2 py-2 font-bold">ملاحظات</th>
              </tr>
              <tr className="bg-[#1E3A5F] text-white">
                <th className="border border-slate-300 px-2 py-1 font-bold">س</th>
                <th className="border border-slate-300 px-2 py-1 font-bold">د</th>
                <th className="border border-slate-300 px-2 py-1 font-bold">س</th>
                <th className="border border-slate-300 px-2 py-1 font-bold">د</th>
              </tr>
            </thead>
            <tbody>
              {unifiedRows.length === 0 ? (
                <tr>
                  <td colSpan={15} className="border border-line px-4 py-6 text-center text-sm text-ink-2">
                    لا توجد أيام أو موظفون مطابقون للفلاتر المحددة.
                  </td>
                </tr>
              ) : (
                unifiedRows.map((row, idx) => {
                  const isPos = row.dayNet >= 0;
                  const netLabel = isPos
                    ? `ليه ${formatExactDecimal(row.dayNet)}`
                    : `عليه ${formatExactDecimal(Math.abs(row.dayNet))}`;
                  return (
                    <tr
                      key={row.key}
                      className={idx % 2 === 1 ? "bg-surface-2/60" : "bg-surface"}
                    >
                      <td className="border border-line px-2 py-1.5 text-center font-semibold">{row.weekday}</td>
                      <td className="border border-line px-2 py-1.5 text-center">
                        <bdi dir="ltr">{row.date}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-start font-bold">{row.employeeName}</td>
                      <td className="border border-line px-2 py-1.5 text-center">{row.shiftLabel}</td>
                      <td className="border border-line px-2 py-1.5 text-center">
                        <bdi dir="ltr">{row.checkInLabel}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-center">
                        <bdi dir="ltr">{row.checkOutLabel}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-center font-semibold">{row.workedHoursLabel}</td>
                      <td className="border border-line px-2 py-1.5 text-center font-semibold">{row.workedMinutesLabel}</td>
                      <td
                        className={`border border-line px-2 py-1.5 text-center font-semibold ${
                          row.diffMinutes > 0
                            ? "text-emerald-700"
                            : row.diffMinutes < 0
                              ? "text-rose-700"
                              : ""
                        }`}
                      >
                        {row.diffHoursLabel}
                      </td>
                      <td
                        className={`border border-line px-2 py-1.5 text-center font-semibold ${
                          row.diffMinutes > 0
                            ? "text-emerald-700"
                            : row.diffMinutes < 0
                              ? "text-rose-700"
                              : ""
                        }`}
                      >
                        {row.diffMinutesLabel}
                      </td>
                      <td className="border border-line px-2 py-1.5 text-end font-bold">
                        <bdi dir="ltr">{formatExactDecimal(row.dayEarned)}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-end">
                        <bdi dir="ltr">{formatExactDecimal(row.advanceAmount)}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-end">
                        <bdi dir="ltr">{formatExactDecimal(row.deductionAmount)}</bdi>
                      </td>
                      <td
                        className={`border border-line px-2 py-1.5 text-end font-bold ${
                          isPos ? "bg-emerald-500/10 text-emerald-700" : "bg-rose-500/10 text-rose-700"
                        }`}
                      >
                        <bdi dir="ltr">{netLabel}</bdi>
                      </td>
                      <td className="border border-line px-2 py-1.5 text-start text-ink-2">
                        {row.repaidAmount > 0
                          ? `${row.note ? `${row.note} — ` : ""}سداد: ${formatExactDecimal(row.repaidAmount)}`
                          : row.note || "—"}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {unifiedRows.length > 0 ? (
              <tfoot>
                <tr className="bg-[#DBEAFE] font-bold text-ink">
                  <td colSpan={10} className="border border-slate-400 px-3 py-2 text-center">
                    الإجمالي الكلي للفترة ({unifiedRows.length} سطر)
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-end">
                    <bdi dir="ltr">{formatExactDecimal(totals.earned)}</bdi>
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-end">
                    <bdi dir="ltr">{formatExactDecimal(totals.advance)}</bdi>
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-end">
                    <bdi dir="ltr">{formatExactDecimal(totals.deduction)}</bdi>
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-end">
                    <bdi dir="ltr">
                      {totals.net >= 0
                        ? `صافي ليه: ${formatExactDecimal(totals.net)}`
                        : `صافي عليه: ${formatExactDecimal(Math.abs(totals.net))}`}
                    </bdi>
                  </td>
                  <td className="border border-slate-400 px-2 py-2 text-start">
                    {totals.repaid > 0 ? `سداد: ${formatExactDecimal(totals.repaid)}` : "—"}
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      </Card>
    </div>
  );
}
