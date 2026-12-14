import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Printer,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Amount } from "@/components/amount";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  buildMonthlyAttendanceSheet,
  currentMonthKey,
  exportAdvancesOnlyReport,
  type ExportPeriodFilter,
  type ExportPeriodMode,
  filterMonthDatesByPeriod,
  formatExactDecimal,
  formatWeekdayArabic,
  getPeriodLabelArabic,
  isRecordLeave,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  stripShiftTagFromNote,
  todayDateString,
} from "@/lib/attendance";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useStaff } from "@/lib/ipc/staff";
import type { StaffProfile } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { ReportFilters } from "./report-filters";
import type { ReportInfo } from "./types";

const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";

interface RepayLedgerEntry {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note?: string;
  createdAt: number;
}

function readRepayLedger(): RepayLedgerEntry[] {
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RepayLedgerEntry => Boolean(item && typeof item === "object"))
      .map((item) => ({
        id: String(item.id ?? `${item.userId}_${item.date}_${item.createdAt ?? Date.now()}`),
        userId: String(item.userId ?? ""),
        date: String(item.date ?? ""),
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
  const normalized = kind.trim().toLowerCase();
  return (
    normalized.includes("advance") ||
    normalized.includes("advances") ||
    normalized.includes("loan") ||
    normalized.includes("loans") ||
    normalized.includes("debt") ||
    normalized.includes("سلف") ||
    normalized.includes("سلفيات")
  );
}

interface AdvanceReportRow {
  key: string;
  dayName: string;
  date: string;
  employeeId: string;
  employeeName: string;
  advanceAmount: number;
  repaidAmount: number;
  isLeave: boolean;
  noteText: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildAdvancesHtmlDocument(params: {
  title: string;
  periodLabel: string;
  rows: AdvanceReportRow[];
  totalAdvance: number;
  totalRepaid: number;
}): string {
  const { title, periodLabel, rows, totalAdvance, totalRepaid } = params;
  const netRemaining = roundToTwoDecimals(totalAdvance - totalRepaid);

  const bodyRows =
    rows.length === 0
      ? `<tr><td colspan="5" style="padding:14px;color:#475569;font-weight:bold;">لا توجد حركات سلف أو تسديد في هذه الفترة</td></tr>`
      : rows
          .map(
            (r) => `
        <tr>
          <td>${escapeHtml(r.dayName || "—")}</td>
          <td dir="ltr">${escapeHtml(r.date)}</td>
          <td style="font-weight:bold;">${escapeHtml(r.employeeName)}</td>
          <td dir="ltr" style="font-weight:bold;color:#b45309;background:#fffbeb;">${escapeHtml(formatExactDecimal(r.advanceAmount))}</td>
          <td dir="ltr" style="font-weight:bold;color:#047857;background:#ecfdf5;">${escapeHtml(formatExactDecimal(r.repaidAmount))}</td>
        </tr>`,
          )
          .join("");

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} — ${escapeHtml(periodLabel)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: Tahoma, Arial, sans-serif; background: #f8fafc; color: #0f172a; margin: 16px; }
    .banner { background: #1e3a5f; color: #ffffff; padding: 12px 16px; border-radius: 6px; margin-bottom: 12px; }
    .banner h1 { margin: 0 0 4px; font-size: 18px; }
    .banner p { margin: 0; font-size: 12.5px; opacity: 0.92; }
    table { width: 100%; border-collapse: collapse; background: #ffffff; }
    th, td { border: 1px solid #94a3b8; padding: 8px 10px; text-align: center; font-size: 13px; }
    thead th { background: #0f4c81; color: #ffffff; font-weight: bold; }
    tfoot td { background: #dbeafe; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <div class="banner">
    <h1>${escapeHtml(title)}</h1>
    <p>الفترة: ${escapeHtml(periodLabel)} — عدد الحركات: ${rows.length}</p>
  </div>
  <table>
    <thead>
      <tr>
        <th>اليوم</th>
        <th>التاريخ</th>
        <th>اسم الموظف</th>
        <th>السلفة</th>
        <th>تسديد السلفة</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRows}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="3">الإجمالي</td>
        <td dir="ltr" style="color:#b45309;">${escapeHtml(formatExactDecimal(totalAdvance))}</td>
        <td dir="ltr" style="color:#047857;">${escapeHtml(formatExactDecimal(totalRepaid))}</td>
      </tr>
      <tr>
        <td colspan="3">صافي السلف المتبقية</td>
        <td colspan="2" dir="ltr" style="color:#1e3a5f;">${escapeHtml(formatExactDecimal(netRemaining))}</td>
      </tr>
    </tfoot>
  </table>
</body>
</html>`;
}

async function exportAdvancesAsPngImage(params: {
  title: string;
  periodLabel: string;
  rows: AdvanceReportRow[];
  totalAdvance: number;
  totalRepaid: number;
}): Promise<void> {
  const { title, periodLabel, rows, totalAdvance, totalRepaid } = params;
  const colWidths = [130, 150, 260, 160, 170];
  const tableWidth = colWidths.reduce((sum, w) => sum + w, 0);
  const padX = 28;
  const padY = 28;
  const width = tableWidth + padX * 2;

  const titleH = 54;
  const subH = 36;
  const gapH = 14;
  const headH = 42;
  const rowH = 38;
  const footH = 44;
  const displayRows = Math.max(rows.length, 1);
  const height = padY * 2 + titleH + subH + gapH + headH + displayRows * rowH + footH * 2;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(0, 0, width, height);

  const drawBox = (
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

    let label = text;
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

  drawBox(startX, y, tableWidth, titleH, title, {
    bg: "#1e3a5f",
    color: "#ffffff",
    font: "bold 19px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  y += titleH;

  drawBox(startX, y, tableWidth, subH, `الفترة: ${periodLabel}  |  عدد السجلات: ${rows.length}`, {
    bg: "#e2e8f0",
    color: "#1e3a5f",
    font: "bold 13px Tahoma, Arial, sans-serif",
    border: "#94a3b8",
  });
  y += subH + gapH;

  const headers = ["اليوم", "التاريخ", "اسم الموظف", "السلفة", "تسديد السلفة"];
  let rx = startX + tableWidth;
  headers.forEach((hText, idx) => {
    const cw = colWidths[idx]!;
    rx -= cw;
    drawBox(rx, y, cw, headH, hText, {
      bg: "#0f4c81",
      color: "#ffffff",
      font: "bold 13.5px Tahoma, Arial, sans-serif",
      border: "#cbd5e1",
    });
  });
  y += headH;

  if (rows.length === 0) {
    drawBox(startX, y, tableWidth, rowH, "لا توجد حركات سلف أو تسديد في هذه الفترة", {
      bg: "#ffffff",
      color: "#64748b",
      font: "bold 13px Tahoma, Arial, sans-serif",
    });
    y += rowH;
  } else {
    rows.forEach((r, idx) => {
      const zebra = idx % 2 === 1 ? "#f1f5f9" : "#ffffff";
      const cells = [
        { text: r.dayName || "—", bg: zebra, color: "#0f172a", bold: true },
        { text: r.date, bg: zebra, color: "#0f172a", bold: true },
        { text: r.employeeName, bg: zebra, color: "#0f172a", bold: true },
        { text: formatExactDecimal(r.advanceAmount), bg: "#fffbeb", color: "#b45309", bold: true },
        { text: formatExactDecimal(r.repaidAmount), bg: "#ecfdf5", color: "#047857", bold: true },
      ];
      let cx = startX + tableWidth;
      cells.forEach((c, cIdx) => {
        const cw = colWidths[cIdx]!;
        cx -= cw;
        drawBox(cx, y, cw, rowH, c.text, {
          bg: c.bg,
          color: c.color,
          font: `${c.bold ? "bold" : "600"} 13px Tahoma, Arial, sans-serif`,
        });
      });
      y += rowH;
    });
  }

  const firstThreeW = colWidths[0]! + colWidths[1]! + colWidths[2]!;
  let tx = startX + tableWidth;
  tx -= firstThreeW;
  drawBox(tx, y, firstThreeW, footH, "الإجمالي", {
    bg: "#dbeafe",
    color: "#0f172a",
    font: "bold 14px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  tx -= colWidths[3]!;
  drawBox(tx, y, colWidths[3]!, footH, formatExactDecimal(totalAdvance), {
    bg: "#fffbeb",
    color: "#b45309",
    font: "bold 14px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  tx -= colWidths[4]!;
  drawBox(tx, y, colWidths[4]!, footH, formatExactDecimal(totalRepaid), {
    bg: "#ecfdf5",
    color: "#047857",
    font: "bold 14px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  y += footH;

  const netRemaining = roundToTwoDecimals(totalAdvance - totalRepaid);
  const lastTwoW = colWidths[3]! + colWidths[4]!;
  drawBox(startX + firstThreeW, y, firstThreeW, footH, "صافي السلف المتبقية", {
    bg: "#e2e8f0",
    color: "#1e3a5f",
    font: "bold 13.5px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });
  drawBox(startX, y, lastTwoW, footH, formatExactDecimal(netRemaining), {
    bg: netRemaining >= 0 ? "#ecfdf5" : "#fef2f2",
    color: netRemaining >= 0 ? "#047857" : "#b91c1c",
    font: "bold 14.5px Tahoma, Arial, sans-serif",
    border: "#1e3a5f",
  });

  const dataUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = `advances-report-${todayDateString()}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function exportAdvancesAsExcelCsv(params: {
  title: string;
  periodLabel: string;
  rows: AdvanceReportRow[];
  totalAdvance: number;
  totalRepaid: number;
}): void {
  const { title, periodLabel, rows, totalAdvance, totalRepaid } = params;
  const csvCell = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
  const lines: string[] = [
    csvCell(title),
    csvCell(`الفترة: ${periodLabel}`),
    "",
    ["اليوم", "التاريخ", "اسم الموظف", "السلفة", "تسديد السلفة"].map(csvCell).join(","),
  ];

  for (const r of rows) {
    lines.push(
      [
        r.dayName || "—",
        r.date,
        r.employeeName,
        formatExactDecimal(r.advanceAmount),
        formatExactDecimal(r.repaidAmount),
      ]
        .map(csvCell)
        .join(","),
    );
  }

  lines.push(
    [
      "الإجمالي",
      "",
      "",
      formatExactDecimal(totalAdvance),
      formatExactDecimal(totalRepaid),
    ]
      .map(csvCell)
      .join(","),
  );
  lines.push(
    [
      "صافي السلف المتبقية",
      "",
      "",
      formatExactDecimal(roundToTwoDecimals(totalAdvance - totalRepaid)),
      "",
    ]
      .map(csvCell)
      .join(","),
  );

  triggerFileDownload(
    `advances-report-${todayDateString()}.csv`,
    "\uFEFF" + lines.join("\r\n"),
")}`,
    "text/csv;charset=utf-8",
  );
}

function printAdvancesAsPdf(params: {
  title: string;
  periodLabel: string;
  rows: AdvanceReportRow[];
  totalAdvance: number;
  totalRepaid: number;
}): void {
  const html = buildAdvancesHtmlDocument(params);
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
    // Fallback below if frame printing is blocked
  }

  triggerFileDownload(
    `advances-report-${todayDateString()}.html`,
    html,
    "text/html;charset=utf-8",
  );
  toast.success("تم تجهيز ملف التقرير للطباعة / الحفظ كـ PDF");
}

function AdvancesReportView({ info }: { info: ReportInfo }) {
  const staff = useStaff();
  const [records, setRecords] = useState(() => readAllAttendanceRecords());
  const [repayLedger, setRepayLedger] = useState<RepayLedgerEntry[]>(() => readRepayLedger());

  // الافتراضي: اليوم الفعلي الحالي فقط (حتى لو لم تُسجل حركة بعد، يظل النطاق اليوم الفعلي فقط)
  const [periodMode, setPeriodMode] = useState<ExportPeriodMode>("up_to_date");
  const [upToDate, setUpToDate] = useState<string>(() => todayDateString());
  const [rangeFrom, setRangeFrom] = useState<string>(() => todayDateString());
  const [rangeTo, setRangeTo] = useState<string>(() => todayDateString());
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("ALL");

  const [exportModalOpen, setExportModalOpen] = useState<boolean>(false);
  const [exportScope, setExportScope] = useState<"actual_days" | "full_month" | "custom_range">(
    "actual_days",
  );
  const [customFrom, setCustomFrom] = useState<string>(() => todayDateString());
  const [customTo, setCustomTo] = useState<string>(() => todayDateString());

  useEffect(() => {
    const syncData = () => {
      setRecords(readAllAttendanceRecords());
      setRepayLedger(readRepayLedger());
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === STAFF_REPAY_LEDGER_KEY || e.key.includes("attendance")) {
        syncData();
      }
    };
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, syncData);
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, syncData);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, syncData);
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, syncData);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const targetMonth = useMemo(() => {
    if (periodMode === "up_to_date" && /^\d{4}-\d{2}-\d{2}$/.test(upToDate)) {
      return upToDate.slice(0, 7);
    }
    if (periodMode === "date_range" && /^\d{4}-\d{2}-\d{2}$/.test(rangeFrom)) {
      return rangeFrom.slice(0, 7);
    }
    return currentMonthKey();
  }, [periodMode, rangeFrom, upToDate]);

  const activeFilter: ExportPeriodFilter = useMemo(() => {
    if (periodMode === "up_to_date") {
      return {
        mode: "date_range",
        rangeFrom: upToDate || todayDateString(),
        rangeTo: upToDate || todayDateString(),
      };
    }
    return {
      mode: periodMode,
      upToDate,
      rangeFrom,
      rangeTo,
    };
  }, [periodMode, rangeFrom, rangeTo, upToDate]);

  const employeesMap = useMemo(() => {
    const map = new Map<string, StaffProfile>();
    for (const member of staff.data ?? []) {
      map.set(member.userId, member);
    }
    return map;
  }, [staff.data]);

  const employeeOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const member of staff.data ?? []) ids.add(member.userId);
    for (const r of records) ids.add(r.userId);
    for (const entry of repayLedger) ids.add(entry.userId);

    return Array.from(ids)
      .map((id) => ({
        userId: id,
        name: employeesMap.get(id)?.displayName || id,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "ar"));
  }, [employeesMap, records, repayLedger, staff.data]);

  const periodLabelText = useMemo(() => {
    if (
      periodMode === "up_to_date" &&
      upToDate === todayDateString() &&
      (!rangeFrom || rangeFrom === todayDateString())
    ) {
      return `اليوم الفعلي فقط (${todayDateString()})`;
    }
    return getPeriodLabelArabic(targetMonth, activeFilter);
  }, [activeFilter, periodMode, rangeFrom, targetMonth, upToDate]);

  const reportRows = useMemo<AdvanceReportRow[]>(() => {
    const [yearStr, monthStr] = targetMonth.split("-");
    const yearNum = Number(yearStr);
    const monthNum = Number(monthStr);
    const daysInMonth =
      Number.isFinite(yearNum) && Number.isFinite(monthNum) && monthNum >= 1 && monthNum <= 12
        ? new Date(yearNum, monthNum, 0).getDate()
        : 30;

    const candidateUserIds =
      selectedEmployeeId !== "ALL"
        ? [selectedEmployeeId]
        : Array.from(
            new Set([
              ...(staff.data ?? []).map((m) => m.userId),
              ...records.map((r) => r.userId),
              ...repayLedger.map((e) => e.userId),
            ]),
          );

    const monthDates = filterMonthDatesByPeriod(
      targetMonth,
      daysInMonth,
      records.filter((r) => r.date.startsWith(targetMonth)).map((r) => r.date),
      activeFilter,
    );
    const allowedDatesSet = new Set(monthDates);

    const rows: AdvanceReportRow[] = [];

    for (const uid of candidateUserIds) {
      const member = employeesMap.get(uid);
      const empName = member?.displayName || uid;
      const sheet = buildMonthlyAttendanceSheet({
        userId: uid,
        monthKey: targetMonth,
        monthlySalary: member?.monthlySalary ?? null,
        expectedDailyHours: 8,
        records,
      });

      const repayByDate = new Map<string, number>();
      for (const entry of repayLedger) {
        if (entry.userId === uid && allowedDatesSet.has(entry.date)) {
          repayByDate.set(
            entry.date,
            roundToTwoDecimals((repayByDate.get(entry.date) ?? 0) + entry.amount),
          );
        }
      }

      const advanceByDate = new Map<string, { adv: number; leave: boolean; note: string }>();
      for (const sRow of sheet.rows) {
        if (allowedDatesSet.has(sRow.record.date)) {
          advanceByDate.set(sRow.record.date, {
            adv: roundToTwoDecimals(sRow.record.advanceAmount ?? 0),
            leave: Boolean(sRow.isLeave || isRecordLeave(sRow.record)),
            note: stripShiftTagFromNote(sRow.record.note),
          });
        }
      }

      const allDatesForEmp = Array.from(
        new Set([...advanceByDate.keys(), ...repayByDate.keys()]),
      ).sort();

      for (const d of allDatesForEmp) {
        const advInfo = advanceByDate.get(d);
        const advVal = roundToTwoDecimals(advInfo?.adv ?? 0);
        const repVal = roundToTwoDecimals(repayByDate.get(d) ?? 0);

        // عرض السجلات التي بها حركة سلفة أو تسديد فقط
        if (advVal <= 0 && repVal <= 0) continue;

        rows.push({
          key: `${uid}__${d}`,
          dayName: formatWeekdayArabic(d) || "—",
          date: d,
          employeeId: uid,
          employeeName: empName,
          advanceAmount: advVal,
          repaidAmount: repVal,
          isLeave: Boolean(advInfo?.leave),
          noteText: advInfo?.note ?? "",
        });
      }
    }

    rows.sort((a, b) => {
      const byDate = a.date.localeCompare(b.date);
      if (byDate !== 0) return byDate;
      return a.employeeName.localeCompare(b.employeeName, "ar");
    });

    return rows;
  }, [
    activeFilter,
    employeesMap,
    records,
    repayLedger,
    selectedEmployeeId,
    staff.data,
    targetMonth,
  ]);

  const totalAdvance = useMemo(
    () => roundToTwoDecimals(reportRows.reduce((sum, r) => sum + r.advanceAmount, 0)),
    [reportRows],
  );

  const totalRepaid = useMemo(
    () => roundToTwoDecimals(reportRows.reduce((sum, r) => sum + r.repaidAmount, 0)),
    [reportRows],
  );

  const buildRowsForExportScope = (
    scope: "actual_days" | "full_month" | "custom_range",
    fromStr: string,
    toStr: string,
  ): { rows: AdvanceReportRow[]; label: string; advSum: number; repSum: number } => {
    let scoped = reportRows;
    let label = periodLabelText;

    if (scope === "full_month") {
      const [yStr, mStr] = targetMonth.split("-");
      const yNum = Number(yStr);
      const mNum = Number(mStr);
      const daysCount =
        Number.isFinite(yNum) && Number.isFinite(mNum) && mNum >= 1 && mNum <= 12
          ? new Date(yNum, mNum, 0).getDate()
          : 30;
      const fullFilter: ExportPeriodFilter = { mode: "full_month" };
      const allMonthDates = new Set(
        filterMonthDatesByPeriod(
          targetMonth,
          daysCount,
          records.filter((r) => r.date.startsWith(targetMonth)).map((r) => r.date),
          fullFilter,
        ),
      );

      const candidateUserIds =
        selectedEmployeeId !== "ALL"
          ? [selectedEmployeeId]
          : Array.from(
              new Set([
                ...(staff.data ?? []).map((m) => m.userId),
                ...records.map((r) => r.userId),
                ...repayLedger.map((e) => e.userId),
              ]),
            );

      const fullRows: AdvanceReportRow[] = [];
      for (const uid of candidateUserIds) {
        const member = employeesMap.get(uid);
        const empName = member?.displayName || uid;
        const sheet = buildMonthlyAttendanceSheet({
          userId: uid,
          monthKey: targetMonth,
          monthlySalary: member?.monthlySalary ?? null,
          expectedDailyHours: 8,
          records,
        });
        const advByDate = new Map<string, number>();
        for (const sRow of sheet.rows) {
          advByDate.set(sRow.record.date, roundToTwoDecimals(sRow.record.advanceAmount ?? 0));
        }
        const repByDate = new Map<string, number>();
        for (const entry of repayLedger) {
          if (entry.userId === uid) {
            repByDate.set(
              entry.date,
              roundToTwoDecimals((repByDate.get(entry.date) ?? 0) + entry.amount),
            );
          }
        }
        for (const d of Array.from(allMonthDates).sort()) {
          const advVal = advByDate.get(d) ?? 0;
          const repVal = repByDate.get(d) ?? 0;
          if (advVal <= 0 && repVal <= 0) continue;
          fullRows.push({
            key: `full_${uid}_${d}`,
            dayName: formatWeekdayArabic(d) || "—",
            date: d,
            employeeId: uid,
            employeeName: empName,
            advanceAmount: advVal,
            repaidAmount: repVal,
            isLeave: false,
            noteText: "",
          });
        }
      }
      fullRows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"));
      scoped = fullRows;
      label = `الشهر بالكامل (${targetMonth})`;
    } else if (scope === "custom_range") {
      const startD = fromStr || todayDateString();
      const endD = toStr || startD;
      const minD = startD <= endD ? startD : endD;
      const maxD = startD <= endD ? endD : startD;

      const monthForRange = minD.slice(0, 7) || targetMonth;
      const candidateUserIds =
        selectedEmployeeId !== "ALL"
          ? [selectedEmployeeId]
          : Array.from(
              new Set([
                ...(staff.data ?? []).map((m) => m.userId),
                ...records.map((r) => r.userId),
                ...repayLedger.map((e) => e.userId),
              ]),
            );

      const rangeRows: AdvanceReportRow[] = [];
      for (const uid of candidateUserIds) {
        const member = employeesMap.get(uid);
        const empName = member?.displayName || uid;
        const sheet = buildMonthlyAttendanceSheet({
          userId: uid,
          monthKey: monthForRange,
          monthlySalary: member?.monthlySalary ?? null,
          expectedDailyHours: 8,
          records,
        });
        const advByDate = new Map<string, number>();
        for (const sRow of sheet.rows) {
          if (sRow.record.date >= minD && sRow.record.date <= maxD) {
            advByDate.set(sRow.record.date, roundToTwoDecimals(sRow.record.advanceAmount ?? 0));
          }
        }
        const repByDate = new Map<string, number>();
        for (const entry of repayLedger) {
          if (entry.userId === uid && entry.date >= minD && entry.date <= maxD) {
            repByDate.set(
              entry.date,
              roundToTwoDecimals((repByDate.get(entry.date) ?? 0) + entry.amount),
            );
          }
        }
        for (const d of Array.from(new Set([...advByDate.keys(), ...repByDate.keys()])).sort()) {
          const advVal = advByDate.get(d) ?? 0;
          const repVal = repByDate.get(d) ?? 0;
          if (advVal <= 0 && repVal <= 0) continue;
          rangeRows.push({
            key: `rng_${uid}_${d}`,
            dayName: formatWeekdayArabic(d) || "—",
            date: d,
            employeeId: uid,
            employeeName: empName,
            advanceAmount: advVal,
            repaidAmount: repVal,
            isLeave: false,
            noteText: "",
          });
        }
      }
      rangeRows.sort((a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"));
      scoped = rangeRows;
      label = `من ${minD} إلى ${maxD}`;
    }

    return {
      rows: scoped,
      label,
      advSum: roundToTwoDecimals(scoped.reduce((s, r) => s + r.advanceAmount, 0)),
      repSum: roundToTwoDecimals(scoped.reduce((s, r) => s + r.repaidAmount, 0)),
    };
  };

  const runExportFormat = async (fmt: "image" | "excel" | "pdf" | "html") => {
    const built = buildRowsForExportScope(exportScope, customFrom, customTo);
    const payload = {
      title: info.title || "تقرير السلف",
      periodLabel: built.label,
      rows: built.rows,
      totalAdvance: built.advSum,
      totalRepaid: built.repSum,
    };

    if (fmt === "image") {
      await exportAdvancesAsPngImage(payload);
      toast.success(`تم حفظ التقرير كصورة PNG (${built.label})`);
    } else if (fmt === "excel") {
      exportAdvancesAsExcelCsv(payload);
      toast.success(`تم تصدير تقرير السلف إلى Excel (${built.label})`);
    } else if (fmt === "pdf") {
      printAdvancesAsPdf(payload);
    } else {
      triggerFileDownload(
        `advances-report-${todayDateString()}.html`,
        buildAdvancesHtmlDocument(payload),
        "text/html;charset=utf-8",
      );
      toast.success(`تم تصدير تقرير السلف بصيغة HTML (${built.label})`);
    }
    setExportModalOpen(false);
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{info.title || "تقرير السلف"}</h2>
            <p className="mt-0.5 text-xs text-ink-2">
              الفترة المعروضة افتراضياً: <strong className="text-ink">{periodLabelText}</strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCustomFrom(periodMode === "date_range" ? rangeFrom : upToDate || todayDateString());
                setCustomTo(periodMode === "date_range" ? rangeTo : upToDate || todayDateString());
                setExportModalOpen(true);
              }}
            >
              <Download aria-hidden className="size-4" />
              <span>تصدير التقرير</span>
            </Button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 rounded-control border border-line bg-surface-2/70 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs font-bold">
            <span>الموظف</span>
            <NativeSelect
              aria-label="تصفية حسب الموظف"
              value={selectedEmployeeId}
              onChange={(e) => setSelectedEmployeeId(e.target.value)}
              className="h-9 text-xs"
            >
              <option value="ALL">جميع الموظفين</option>
              {employeeOptions.map((opt) => (
                <option key={opt.userId} value={opt.userId}>
                  {opt.name}
                </option>
              ))}
            </NativeSelect>
          </label>

          <label className="flex flex-col gap-1 text-xs font-bold">
            <span>نطاق العرض</span>
            <NativeSelect
              aria-label="نطاق عرض السلف"
              value={periodMode}
              onChange={(e) => setPeriodMode(e.target.value as ExportPeriodMode)}
              className="h-9 text-xs"
            >
              <option value="up_to_date">اليوم الفعلي الحالي (افتراضي)</option>
              <option value="worked_only">الأيام الفعلية المشتغلة في الشهر</option>
              <option value="full_month">كل أيام الشهر</option>
              <option value="date_range">من تاريخ إلى تاريخ</option>
            </NativeSelect>
          </label>

          {periodMode === "up_to_date" ? (
            <label className="flex flex-col gap-1 text-xs font-bold">
              <span>تاريخ اليوم الفعلي</span>
              <Input
                type="date"
                dir="ltr"
                value={upToDate}
                onChange={(e) => setUpToDate(e.target.value || todayDateString())}
                className="h-9 text-xs"
              />
            </label>
          ) : null}

          {periodMode === "date_range" ? (
            <>
              <label className="flex flex-col gap-1 text-xs font-bold">
                <span>من تاريخ</span>
                <Input
                  type="date"
                  dir="ltr"
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  className="h-9 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold">
                <span>إلى تاريخ</span>
                <Input
                  type="date"
                  dir="ltr"
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  className="h-9 text-xs"
                />
              </label>
            </>
          ) : null}

          <div className="flex items-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                const nowStr = todayDateString();
                setPeriodMode("up_to_date");
                setUpToDate(nowStr);
                setRangeFrom(nowStr);
                setRangeTo(nowStr);
                setSelectedEmployeeId("ALL");
              }}
              className="h-9 w-full text-xs"
            >
              العودة لليوم الفعلي ({todayDateString()})
            </Button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-surface-2 text-sm text-ink-2">
              <tr className="h-10">
                <th scope="col" className="border border-line px-3 text-start font-semibold">
                  اليوم
                </th>
                <th scope="col" className="border border-line px-3 text-start font-semibold">
                  التاريخ
                </th>
                <th scope="col" className="border border-line px-3 text-start font-semibold">
                  اسم الموظف
                </th>
                <th scope="col" className="border border-line px-3 text-end font-semibold">
                  السلفة
                </th>
                <th scope="col" className="border border-line px-3 text-end font-semibold">
                  تسديد السلفة
                </th>
              </tr>
            </thead>
            <tbody>
              {reportRows.length === 0 ? (
                <tr className="h-12 border-t border-line">
                  <td colSpan={5} className="px-3 text-center text-sm text-ink-2">
                    لا توجد حركات سلف أو تسديد في {periodLabelText}.
                  </td>
                </tr>
              ) : (
                reportRows.map((row) => (
                  <tr
                    key={row.key}
                    className="h-10 border-t border-line even:bg-surface-2 hover:bg-brand-soft/30"
                  >
                    <td className="px-3 font-semibold whitespace-nowrap">{row.dayName}</td>
                    <td className="px-3 tabular-nums" dir="ltr">
                      {row.date}
                    </td>
                    <td className="px-3 font-bold">{row.employeeName}</td>
                    <td className="px-3 text-end font-bold tabular-nums text-amber-600" dir="ltr">
                      {formatExactDecimal(row.advanceAmount)}
                    </td>
                    <td className="px-3 text-end font-bold tabular-nums text-emerald-600" dir="ltr">
                      {formatExactDecimal(row.repaidAmount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="border-t-2 border-line bg-surface-2 font-bold">
              <tr className="h-11">
                <td colSpan={3} className="px-3">
                  الإجمالي ({periodLabelText})
                </td>
                <td className="px-3 text-end tabular-nums text-amber-600" dir="ltr">
                  {formatExactDecimal(totalAdvance)}
                </td>
                <td className="px-3 text-end tabular-nums text-emerald-600" dir="ltr">
                  {formatExactDecimal(totalRepaid)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      {exportModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="خيارات تصدير تقرير السلف"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setExportModalOpen(false)}
        >
          <Card className="w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
              <div>
                <h3 className="text-lg font-bold">تصدير تقرير السلف</h3>
                <p className="mt-0.5 text-xs text-ink-2">
                  اختر نطاق الأيام ثم اختر صيغة التصدير المناسبة
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="إغلاق"
                onClick={() => setExportModalOpen(false)}
              >
                <X aria-hidden className="size-4" />
              </Button>
            </div>

            <div className="mt-4 flex flex-col gap-3">
              <div className="text-xs font-bold text-ink">1. اختر نطاق الأيام للتصدير:</div>

              <label className="flex cursor-pointer items-center gap-2 rounded-control border border-line bg-surface-2/60 p-2.5 text-xs font-bold">
                <input
                  type="radio"
                  name="adv_export_scope"
                  checked={exportScope === "actual_days"}
                  onChange={() => setExportScope("actual_days")}
                />
                <span>الأيام الفعلية المحددة حالياً ({periodLabelText})</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-control border border-line bg-surface-2/60 p-2.5 text-xs font-bold">
                <input
                  type="radio"
                  name="adv_export_scope"
                  checked={exportScope === "full_month"}
                  onChange={() => setExportScope("full_month")}
                />
                <span>الشهر بالكامل ({targetMonth})</span>
              </label>

              <label className="flex cursor-pointer flex-col gap-2 rounded-control border border-line bg-surface-2/60 p-2.5 text-xs font-bold">
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="adv_export_scope"
                    checked={exportScope === "custom_range"}
                    onChange={() => setExportScope("custom_range")}
                  />
                  <span>فترة زمنية محددة (من تاريخ إلى تاريخ)</span>
                </span>
                {exportScope === "custom_range" ? (
                  <div className="mt-1 grid grid-cols-2 gap-2 ps-5">
                    <label className="flex flex-col gap-1 text-[11px]">
                      <span>من:</span>
                      <Input
                        type="date"
                        dir="ltr"
                        value={customFrom}
                        onChange={(e) => setCustomFrom(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-[11px]">
                      <span>إلى:</span>
                      <Input
                        type="date"
                        dir="ltr"
                        value={customTo}
                        onChange={(e) => setCustomTo(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </label>
                  </div>
                ) : null}
              </label>
            </div>

            <div className="mt-5">
              <div className="mb-2 text-xs font-bold text-ink">2. اختر صيغة التصدير:</div>
              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runExportFormat("image")}
                  className="justify-start gap-2"
                >
                  <ImageIcon aria-hidden className="size-4 text-brand" />
                  <span>صورة PNG</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runExportFormat("excel")}
                  className="justify-start gap-2"
                >
                  <FileSpreadsheet aria-hidden className="size-4 text-emerald-600" />
                  <span>Excel (CSV)</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runExportFormat("pdf")}
                  className="justify-start gap-2"
                >
                  <Printer aria-hidden className="size-4 text-rose-600" />
                  <span>PDF (طباعة / حفظ)</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void runExportFormat("html")}
                  className="justify-start gap-2"
                >
                  <FileText aria-hidden className="size-4 text-amber-600" />
                  <span>HTML</span>
                </Button>
              </div>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

export function ReportView({
  info,
  onReset,
}: {
  info: ReportInfo;
  onReset?: () => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const tableRef = useRef<HTMLTableElement | null>(null);

  if (isAdvanceReportKind(info.kind)) {
    return <AdvancesReportView info={info} />;
  }

  return (
    <div className="flex flex-col gap-4">
      <ReportFilters info={info} onReset={onReset} />

      <Card className="overflow-x-auto">
        <table ref={tableRef} className="w-full border-collapse">
          <thead className="bg-surface-2 text-sm text-ink-2">
            <tr className="h-10">
              {info.columns.map((column, index) => (
                <th
                  key={`${column}_${index}`}
                  scope="col"
                  className="border border-line px-3 text-start font-semibold"
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {info.rows.length === 0 ? (
              <tr className="h-12 border-t border-line">
                <td colSpan={Math.max(info.columns.length, 1)} className="px-3 text-center text-ink-2">
                  {t("reports:empty")}
                </td>
              </tr>
            ) : (
              info.rows.map((row, rIdx) => (
                <tr key={rIdx} className="h-10 border-t border-line even:bg-surface-2">
                  {row.map((cell, cIdx) => {
                    const isNumeric = typeof cell === "number";
                    return (
                      <td
                        key={`${rIdx}_${cIdx}`}
                        className={`px-3 tabular-nums ${isNumeric ? "text-end font-semibold" : ""}`}
                      >
                        {isNumeric ? <Amount value={cell} lang={lang} /> : String(cell ?? "")}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
          {info.summary ? (
            <tfoot className="border-t-2 border-line bg-surface-2 font-bold">
              <tr className="h-11">
                {info.columns.map((_, idx) => (
                  <td key={idx} className="px-3">
                    {idx === 0 ? t("reports:summary") : idx === info.columns.length - 1 ? <Amount value={info.summary ?? 0} lang={lang} /> : ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          ) : null}
        </table>
        {info.error ? (
          <p role="alert" className="mt-3 text-danger">
            {errorText(info.error)}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
