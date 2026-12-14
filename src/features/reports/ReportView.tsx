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

/** Ranked names drawn at most (the table keeps every row). */
const CHART_ROWS = 20;
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";

interface RepayLedgerEntry {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note?: string;
  createdAt: number;
}

interface SheetAdvanceSummaryRow {
  userId: string;
  employeeName: string;
  date: string;
  monthKey: string;
  dayAdvance: number;
  dayRepaid: number;
  monthAdvanceTotal: number;
  monthRepaidTotal: number;
  updatedAt: number;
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
        date: toWesternDigits(String(item.date ?? "")),
        amount: roundToTwoDecimals(Number(item.amount) || 0),
        note: typeof item.note === "string" ? item.note : undefined,
        createdAt: Number(item.createdAt) || 0,
      }))
      .filter((item) => item.userId && item.amount > 0);
  } catch {
    return [];
  }
}

function readSheetAdvancesSummary(selectedDate?: string): {
  rows: SheetAdvanceSummaryRow[];
  totalForDate: number;
  totalRepaidForDate: number;
  totalForMonth: number;
  totalRepaidForMonth: number;
  activeDay: string;
  activeMonth: string;
} {
  const targetDay =
    selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(toWesternDigits(selectedDate))
      ? toWesternDigits(selectedDate)
      : todayDateString();
  const targetMonth = targetDay.slice(0, 7) || currentMonthKey();

  const allRecords = readAllAttendanceRecords();
  const repayEntries = readRepayLedger();

  const monthAdvByUser = new Map<string, number>();
  const monthRepByUser = new Map<string, number>();
  const dayAdvByUser = new Map<string, number>();
  const dayRepByUser = new Map<string, number>();
  const updatedByUser = new Map<string, number>();

  for (const rec of allRecords) {
    const recDate = toWesternDigits(rec.date || "");
    const advVal = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
    if (recDate.startsWith(targetMonth)) {
      monthAdvByUser.set(rec.userId, roundToTwoDecimals((monthAdvByUser.get(rec.userId) ?? 0) + advVal));
    }
    if (recDate === targetDay) {
      dayAdvByUser.set(rec.userId, roundToTwoDecimals((dayAdvByUser.get(rec.userId) ?? 0) + advVal));
      updatedByUser.set(rec.userId, Math.max(updatedByUser.get(rec.userId) ?? 0, Number(rec.updatedAt) || 0));
    }
  }

  for (const rep of repayEntries) {
    const repDate = toWesternDigits(rep.date || "");
    const repVal = roundToTwoDecimals(Number(rep.amount) || 0);
    if (repDate.startsWith(targetMonth)) {
      monthRepByUser.set(rep.userId, roundToTwoDecimals((monthRepByUser.get(rep.userId) ?? 0) + repVal));
    }
    if (repDate === targetDay) {
      dayRepByUser.set(rep.userId, roundToTwoDecimals((dayRepByUser.get(rep.userId) ?? 0) + repVal));
      updatedByUser.set(rep.userId, Math.max(updatedByUser.get(rep.userId) ?? 0, Number(rep.createdAt) || 0));
    }
  }

  const candidateUserIds = Array.from(
    new Set([
      ...allRecords.filter((r) => toWesternDigits(r.date || "") === targetDay).map((r) => r.userId),
      ...repayEntries.filter((e) => toWesternDigits(e.date || "") === targetDay).map((e) => e.userId),
    ]),
  );

  const rows: SheetAdvanceSummaryRow[] = candidateUserIds.map((userId) => ({
    userId,
    employeeName: userId,
    date: targetDay,
    monthKey: targetMonth,
    dayAdvance: roundToTwoDecimals(dayAdvByUser.get(userId) ?? 0),
    dayRepaid: roundToTwoDecimals(dayRepByUser.get(userId) ?? 0),
    monthAdvanceTotal: roundToTwoDecimals(monthAdvByUser.get(userId) ?? 0),
    monthRepaidTotal: roundToTwoDecimals(monthRepByUser.get(userId) ?? 0),
    updatedAt: updatedByUser.get(userId) ?? 0,
  }));

  const totalForDate = roundToTwoDecimals(rows.reduce((acc, r) => acc + r.dayAdvance, 0));
  const totalRepaidForDate = roundToTwoDecimals(rows.reduce((acc, r) => acc + r.dayRepaid, 0));
  const totalForMonth = roundToTwoDecimals(
    Array.from(monthAdvByUser.values()).reduce((acc, v) => acc + v, 0),
  );
  const totalRepaidForMonth = roundToTwoDecimals(
    Array.from(monthRepByUser.values()).reduce((acc, v) => acc + v, 0),
  );

  return {
    rows,
    totalForDate,
    totalRepaidForDate,
    totalForMonth,
    totalRepaidForMonth,
    activeDay: targetDay,
    activeMonth: targetMonth,
  };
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

function syncViewWithSheetAdvances(
  view: View,
  selectedDate: string | undefined,
  employeeNames: Map<string, string>,
): View {
  const sheetSummary = readSheetAdvancesSummary(selectedDate);
  const dayAdvByUser = new Map<string, number>();
  const monthAdvByUser = new Map<string, number>();
  const dayRepByUser = new Map<string, number>();
  const monthRepByUser = new Map<string, number>();

  for (const r of sheetSummary.rows) {
    dayAdvByUser.set(r.userId, r.dayAdvance);
    dayRepByUser.set(r.userId, r.dayRepaid);
  }

  const allRecs = readAllAttendanceRecords();
  for (const rec of allRecs) {
    const recDate = toWesternDigits(rec.date || "");
    if (recDate.startsWith(sheetSummary.activeMonth)) {
      monthAdvByUser.set(
        rec.userId,
        roundToTwoDecimals((monthAdvByUser.get(rec.userId) ?? 0) + (Number(rec.advanceAmount) || 0)),
      );
    }
  }

  const repayEntries = readRepayLedger();
  for (const rep of repayEntries) {
    const repDate = toWesternDigits(rep.date || "");
    if (repDate.startsWith(sheetSummary.activeMonth)) {
      monthRepByUser.set(
        rep.userId,
        roundToTwoDecimals((monthRepByUser.get(rep.userId) ?? 0) + (Number(rep.amount) || 0)),
      );
    }
  }

  const columns = view.report.table.columns;
  const rows = view.report.table.rows.map((row) => {
    const nextRow = [...row];
    const rowStr = row.map((c) => String(c ?? "")).join(" ");

    let matchedUserId: string | null = null;
    for (const [uid, name] of employeeNames.entries()) {
      if (uid && (rowStr.includes(uid) || (name && rowStr.includes(name)))) {
        matchedUserId = uid;
        break;
      }
    }

    columns.forEach((col, idx) => {
      const keyLower = col.key.toLowerCase();
      const labelLower = String(view.labels?.[idx] ?? "").toLowerCase();
      const isRepayCol =
        keyLower.includes("repay") ||
        keyLower.includes("paid") ||
        keyLower.includes("settle") ||
        labelLower.includes("تسديد") ||
        labelLower.includes("سداد");

      if (isRepayCol) {
        if (matchedUserId) {
          const val =
            keyLower.includes("month") || keyLower.includes("total")
              ? (monthRepByUser.get(matchedUserId) ?? 0)
              : (dayRepByUser.get(matchedUserId) ?? 0);
          nextRow[idx] = val;
        }
        return;
      }

      if (
        keyLower.includes("advance") ||
        keyLower.includes("loan") ||
        keyLower.includes("salaf")
      ) {
        if (matchedUserId) {
          const val =
            keyLower.includes("month") || keyLower.includes("total")
              ? (monthAdvByUser.get(matchedUserId) ?? 0)
              : (dayAdvByUser.get(matchedUserId) ?? 0);
          nextRow[idx] = val;
        }
      }
    });

    return nextRow;
  });

  return {
    ...view,
    report: {
      ...view.report,
      table: {
        ...view.report.table,
        rows,
      },
    },
  };
}

function escapeXml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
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

/**
 * تصدير إكسل حقيقي بصيغة SpreadsheetML (.xls) بنفس روح تصميم جدول كشف الموظف في Staff Page:
 * بانر علوي أزرق داكن، ترويسة أعمدة واضحة، حدود رفيعة متصلة، صفوف متناوبة، وصف إجمالي واضح.
 */
function exportStyledExcelWorkbook(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): void {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const colCount = Math.max(headers.length, 1);
  const safeSheetName = (title || "Report").replace(/[\/?*[\]:]/g, " ").trim().slice(0, 28) || "تقرير";

  const headerCellsXml = headers
    .map((h) => {
      return `<Cell ss:StyleID="HeaderCell"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`;
    })
    .join("");

  const bodyRowsXml =
    rows.length === 0
      ? `<Row ss:Height="26"><Cell ss:MergeAcross="${Math.max(colCount - 1, 0)}" ss:StyleID="EmptyCell"><Data ss:Type="String">لا توجد بيانات مطابقة في الجدول</Data></Cell></Row>`
      : rows
          .map((row, rIdx) => {
            const styleId = rIdx % 2 === 1 ? "ZebraCell" : "DataCell";
            const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
              const rawVal = String(row[cIdx] ?? "");
              const numericCandidate = toWesternDigits(rawVal).replace(/,/g, "").trim();
              const isPureNumber =
                numericCandidate !== "" &&
                /^-?\d+(\.\d+)?$/.test(numericCandidate) &&
                !rawVal.includes("-") &&
                !rawVal.includes(":");
              if (isPureNumber) {
                return `<Cell ss:StyleID="${styleId}Num"><Data ss:Type="Number">${Number(numericCandidate)}</Data></Cell>`;
              }
              return `<Cell ss:StyleID="${styleId}"><Data ss:Type="String">${escapeXml(rawVal)}</Data></Cell>`;
            }).join("");
            return `<Row ss:Height="24">${cellsXml}</Row>`;
          })
          .join("");

  const summaryRowXml =
    summaryRow && summaryRow.length > 0
      ? (() => {
          const cellsXml = Array.from({ length: colCount }, (_, cIdx) => {
            const rawVal = String(summaryRow[cIdx] ?? "");
            const numericCandidate = toWesternDigits(rawVal).replace(/,/g, "").trim();
            const isPureNumber =
              numericCandidate !== "" &&
              /^-?\d+(\.\d+)?$/.test(numericCandidate) &&
              !rawVal.includes("-") &&
              !rawVal.includes(":");
            if (isPureNumber) {
              return `<Cell ss:StyleID="SummaryNum"><Data ss:Type="Number">${Number(numericCandidate)}</Data></Cell>`;
            }
            return `<Cell ss:StyleID="SummaryCell"><Data ss:Type="String">${escapeXml(rawVal)}</Data></Cell>`;
          }).join("");
          return `<Row ss:Height="26">${cellsXml}</Row>`;
        })()
      : "";

  const colsXml = Array.from({ length: colCount }, () => `<Column ss:AutoFitWidth="0" ss:Width="135"/>`).join("");

  const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:html="http://www.w3.org/TR/REC-html40">
  <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
    <Title>${escapeXml(title)}</Title>
  </DocumentProperties>
  <ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel">
    <WindowHeight>9000</WindowHeight>
    <WindowWidth>14000</WindowWidth>
    <ProtectStructure>False</ProtectStructure>
    <ProtectWindows>False</ProtectWindows>
  </ExcelWorkbook>
  <Styles>
    <Style ss:ID="Default" ss:Name="Normal">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Color="#0F172A"/>
    </Style>
    <Style ss:ID="BannerTitle">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#172A45"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#172A45"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#172A45"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#172A45"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="13" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#1E3A5F" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="BannerSub">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#1E3A5F"/>
      <Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="HeaderCell">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B355B"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#93C5FD"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#93C5FD"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B355B"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#0F4C81" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="DataCell">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="DataCellNum">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="#,##0.00"/>
    </Style>
    <Style ss:ID="ZebraCell">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="ZebraCellNum">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="#,##0.00"/>
    </Style>
    <Style ss:ID="SummaryCell">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Double" ss:Weight="2" ss:Color="#1E3A5F"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10.5" ss:Bold="1" ss:Color="#0F172A"/>
      <Interior ss:Color="#DCFCE7" ss:Pattern="Solid"/>
    </Style>
    <Style ss:ID="SummaryNum">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Double" ss:Weight="2" ss:Color="#1E3A5F"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10.5" ss:Bold="1" ss:Color="#047857"/>
      <Interior ss:Color="#DCFCE7" ss:Pattern="Solid"/>
      <NumberFormat ss:Format="#,##0.00"/>
    </Style>
    <Style ss:ID="EmptyCell">
      <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
      <Borders>
        <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
        <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      </Borders>
      <Font ss:FontName="Tahoma" x:Family="Swiss" ss:Size="10" ss:Bold="1" ss:Color="#64748B"/>
      <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="${escapeXml(safeSheetName)}" ss:RightToLeft="1">
    <Table ss:ExpandedColumnCount="${colCount}" ss:FullColumns="1" ss:FullRows="1">
      ${colsXml}
      <Row ss:Height="30">
        <Cell ss:MergeAcross="${Math.max(colCount - 1, 0)}" ss:StyleID="BannerTitle"><Data ss:Type="String">${escapeXml(title)}</Data></Cell>
      </Row>
      ${
        subtitle
          ? `<Row ss:Height="22"><Cell ss:MergeAcross="${Math.max(colCount - 1, 0)}" ss:StyleID="BannerSub"><Data ss:Type="String">${escapeXml(subtitle)}</Data></Cell></Row>`
          : ""
      }
      <Row ss:Height="26">${headerCellsXml}</Row>
      ${bodyRowsXml}
      ${summaryRowXml}
    </Table>
  </Worksheet>
</Workbook>`;

  triggerDownload(
    `report-${todayDateString()}.xls`,
    "\uFEFF" + xmlContent,
    "application/vnd.ms-excel;charset=utf-8",
  );
}

function buildPrintableReportHtml(params: {
  title: string;
  subtitle?: string;
  headers: string[];
  rows: string[][];
  summaryRow?: string[];
}): string {
  const { title, subtitle, headers, rows, summaryRow } = params;
  const theadHtml = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const tbodyHtml =
    rows.length === 0
      ? `<tr><td colspan="${Math.max(headers.length, 1)}">لا توجد بيانات مطابقة</td></tr>`
      : rows
          .map(
            (r) =>
              `<tr>${r
                .map((cell) => `<td>${escapeHtml(cell)}</td>`)
                .join("")}</tr>`,
          )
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

function printWithoutPopup(html: string): void {
  try {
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
  } catch {
    // Fallback below if iframe printing is blocked
  }
  triggerDownload(`report-${todayDateString()}.html`, html, "text/html;charset=utf-8");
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
    drawCell(startX, y, tableWidth, rowH, "لا توجد بيانات مطابقة", {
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

/**
 * `/reports/:kind` (RPT-001…054): the kind's filters, then its chart when the backend draws one,
 * the table with its totals, a notice when the rows were cut at the limit, and the exports of
 * exactly what is shown. A kind the role may not run shows why.
 */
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
    const totalRepaidForMonth = roundToTwoDecimals(
      enrichedRows.reduce((sum, item) => sum + item.monthRepaidTotal, 0),
    );
    return {
      ...base,
      rows: enrichedRows,
      totalForMonth,
      totalRepaidForMonth,
    };
  }, [selectedDateFilter, sheetTick, staff.data]);

  const view = useMemo(() => {
    void sheetTick;
    if (!request || !report.data) return undefined;
    if (!isAdvanceReportKind(info.kind)) return report.data;
    return syncViewWithSheetAdvances(report.data, selectedDateFilter, employeeNameMap);
  }, [employeeNameMap, info.kind, report.data, request, selectedDateFilter, sheetTick]);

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
    body = <ReportBody view={view} request={request} title={info.title} />;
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
          aria-label="سلف وتسديد الجدول"
          className="rounded-card border border-line bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-base font-bold text-ink">
                سلف وتسديد الجدول المرتبطة بالتقرير ({sheetAdvanceInfo.activeDay})
              </h2>
              <p className="text-xs text-ink-2">
                تُقرأ مباشرة من سلف وتسديد جدول الموظف وتتحدث لحظياً حسب الفلاتر النشطة (الخصومات مستقلة بالجدول)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold tabular-nums">
              <span className="rounded-control bg-brand/10 px-3 py-1 text-brand">
                سلف اليوم: <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalForDate)}</bdi>
              </span>
              <span className="rounded-control bg-amber-500/15 px-3 py-1 text-amber-700">
                تسديد اليوم: <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalRepaidForDate)}</bdi>
              </span>
              <span className="rounded-control bg-emerald-500/15 px-3 py-1 text-emerald-700">
                إجمالي سلف الشهر: <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalForMonth)}</bdi>
              </span>
              <span className="rounded-control bg-sky-500/15 px-3 py-1 text-sky-700">
                إجمالي تسديد الشهر: <bdi dir="ltr">{formatExactDecimal(sheetAdvanceInfo.totalRepaidForMonth)}</bdi>
              </span>
            </div>
          </div>

          {sheetAdvanceInfo.rows.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2">
              لا توجد سلف أو تسديد مسجل في جدول اليوم ({sheetAdvanceInfo.activeDay}) حتى الآن؛ أي حركة جديدة في نفس اليوم تظهر فوراً.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead className="bg-surface-2 text-ink-2">
                  <tr className="h-9">
                    <th className="px-2 text-start font-semibold">الموظف</th>
                    <th className="px-2 text-start font-semibold">التاريخ</th>
                    <th className="px-2 text-end font-semibold">سلفة اليوم</th>
                    <th className="px-2 text-end font-semibold">تسديد اليوم</th>
                    <th className="px-2 text-end font-semibold">إجمالي سلف الشهر</th>
                    <th className="px-2 text-end font-semibold">إجمالي تسديد الشهر</th>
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
                      <td className="px-2 text-end font-bold text-amber-700 tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(r.dayRepaid)}</bdi>
                      </td>
                      <td className="px-2 text-end font-bold text-emerald-700 tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(r.monthAdvanceTotal)}</bdi>
                      </td>
                      <td className="px-2 text-end font-bold text-sky-700 tabular-nums">
                        <bdi dir="ltr">{formatExactDecimal(r.monthRepaidTotal)}</bdi>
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

function ReportBody({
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
  const containerRef = useRef<HTMLDivElement | null>(null);

  const extractTableSnapshot = () => {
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
          headers: ths,
          rows: trs.filter((r) => r.length > 0),
          summaryRow: tfootCells.length > 0 ? tfootCells : undefined,
        };
      }
    }

    const headers = view.report.table.columns.map((c, idx) => view.labels?.[idx] ?? c.key);
    const rows = view.report.table.rows.map((row) =>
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
    return { headers, rows, summaryRow: undefined };
  };

  const handleExportStyledExcel = () => {
    const snap = extractTableSnapshot();
    exportStyledExcelWorkbook({
      title,
      subtitle: view.subtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
  };

  const handleExportPng = () => {
    const snap = extractTableSnapshot();
    exportTableSnapshotAsPng({
      title,
      subtitle: view.subtitle,
      headers: snap.headers,
      rows: snap.rows,
      summaryRow: snap.summaryRow,
    });
  };

  const handleExportComprehensivePdf = () => {
    const snap = extractTableSnapshot();
    const html = buildPrintableReportHtml({
      title,
      subtitle: view.subtitle,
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
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={handleExportStyledExcel}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-emerald-600/40 bg-emerald-600/10 px-3 py-1.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-600/20"
        >
          <span>تصدير Excel منسّق</span>
        </button>
        <button
          type="button"
          onClick={handleExportPng}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-2"
        >
          <span>تصدير صورة PNG</span>
        </button>
        <button
          type="button"
          onClick={handleExportComprehensivePdf}
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-ink hover:bg-surface-2"
        >
          <span>تصدير PDF شامل</span>
        </button>
        <ExportMenu target={{ kind: "report", request }} />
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
