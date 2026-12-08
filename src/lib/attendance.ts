import * as XLSX from "xlsx";

export type Meridiem = "AM" | "PM";

export interface DailyAttendanceRecord {
  id: string;
  userId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Whether the user explicitly confirmed this date is accurate and reliable */
  dateConfirmed?: boolean;
  /** Timestamp (ms) when date was verified/confirmed */
  dateVerifiedAt?: number;
  /** 24h format HH:mm, or null if not entered */
  checkIn24: string | null;
  /** 24h format HH:mm, or null if not entered */
  checkOut24: string | null;
  /** Advance amount in major units (normalized from minor units if needed) */
  advanceAmount: number;
  /** Deduction amount in major units (normalized from minor units if needed) */
  deductionAmount: number;
  note?: string;
  updatedAt: number;
}

export interface DateCheckResult {
  validFormat: boolean;
  isToday: boolean;
  isFuture: boolean;
  isStaleOrFarPast: boolean;
  /** True if the date has no warning or has been explicitly confirmed by the user */
  isTrusted: boolean;
  warningMessage: string | null;
}

export interface ComputedDayRow {
  record: DailyAttendanceRecord;
  workedMinutes: number;
  expectedMinutes: number;
  /** Difference in minutes: positive = overtime, negative = shortage */
  diffMinutes: number;
  /** Exact earned amount for this day based on actual worked minutes (full floating precision) */
  dayEarnedExact: number;
  /** Earned amount rounded to 2 decimal places for clean display */
  dayEarned: number;
  /** Net day effect before end-of-month deduction settlement (exact) */
  dayNetBeforeDeduction: number;
  /** Running balance: positive = owed to employee, negative = employee owes */
  runningBalance: number;
  /** Running balance after deducting deductions as well */
  runningBalanceWithDeductions: number;
}

export interface MonthRateSummary {
  year: number;
  month: number; // 1..12
  monthKey: string; // YYYY-MM
  daysInMonth: number;
  /** Base monthly salary entered in profile (normalized major units, 30-day standard month) */
  baseMonthlySalary: number;
  /** Effective monthly salary = (baseMonthlySalary / 30) * daysInMonth */
  effectiveMonthlySalary: number;
  /** Signed difference in days compared to the 30-day standard month */
  daysDeltaFrom30: number;
  /** Exact daily rate = baseMonthlySalary / 30 */
  dailyRate: number;
  /** Exact hourly rate = dailyRate / expectedDailyHours */
  hourlyRate: number;
  /** Exact per-minute rate = hourlyRate / 60 */
  minuteRate: number;
  expectedDailyHours: number;
  expectedDailyMinutes: number;
}

export interface MonthlyAttendanceSummary {
  rates: MonthRateSummary;
  rows: ComputedDayRow[];
  totalWorkedMinutes: number;
  totalExpectedMinutes: number;
  totalEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  /** Final balance (positive = ليه, negative = عليه) */
  finalBalance: number;
  /** Final balance after subtracting deductions */
  finalBalanceAfterDeductions: number;
}

const HOURS_STORAGE_KEY = "dzbuild_staff_daily_hours_v1";
const ATTENDANCE_STORAGE_KEY = "dzbuild_staff_attendance_records_v1";
const DEFAULT_DAILY_HOURS = 8;
const STANDARD_MONTH_DAYS = 30;

/**
 * Converts minor-unit stored amounts (cents/piastres, i.e., integer * 100) to major currency units
 * with exact precision. Note: pos-core stores monetary fields (monthlySalary, parseAmount) in
 * minor units (x100). Dividing by 100 restores the exact major currency figure.
 */
export function minorToMajorMoney(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return 0;
  return Math.round(value) / 100;
}

export function roundToTwoDecimals(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatExactDecimal(value: number): string {
  if (!Number.isFinite(value)) return "0.00";
  const rounded = roundToTwoDecimals(value);
  return rounded.toFixed(2);
}

export function readAllDailyHours(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(HOURS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const num = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(num) && num > 0 && num <= 24) {
        out[k] = num;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getEmployeeDailyHours(userId: string): number {
  const map = readAllDailyHours();
  return map[userId] ?? DEFAULT_DAILY_HOURS;
}

export function setEmployeeDailyHours(userId: string, hours: number): void {
  const safe = Number.isFinite(hours) && hours > 0 && hours <= 24 ? hours : DEFAULT_DAILY_HOURS;
  const map = readAllDailyHours();
  map[userId] = safe;
  try {
    window.localStorage.setItem(HOURS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function readAllAttendanceRecords(): DailyAttendanceRecord[] {
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DailyAttendanceRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeAllAttendanceRecords(records: DailyAttendanceRecord[]): void {
  try {
    window.localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage errors
  }
}

export function todayDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatReadableDateArabic(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (Number.isNaN(dt.getTime())) return dateStr;
  try {
    return dt.toLocaleDateString("ar-EG", {
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return dateStr;
  }
}

export function formatWeekdayArabic(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleDateString("ar-EG", { weekday: "long" });
  } catch {
    return "";
  }
}

export function inspectAttendanceDate(
  dateStr: string,
  explicitlyConfirmed = false,
  now = new Date(),
): DateCheckResult {
  const todayStr = todayDateString(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return {
      validFormat: false,
      isToday: false,
      isFuture: false,
      isStaleOrFarPast: false,
      isTrusted: false,
      warningMessage: "صيغة التاريخ غير صحيحة؛ تأكد من ضبط تاريخ الجهاز.",
    };
  }

  const [y, m, d] = dateStr.split("-").map(Number);
  const parsedDate = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.getFullYear() !== y ||
    parsedDate.getMonth() !== (m ?? 1) - 1 ||
    parsedDate.getDate() !== d
  ) {
    return {
      validFormat: false,
      isToday: false,
      isFuture: false,
      isStaleOrFarPast: false,
      isTrusted: false,
      warningMessage: "التاريخ المدخل غير موجود في التقويم.",
    };
  }

  const isToday = dateStr === todayStr;
  const isFuture = dateStr > todayStr;

  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const diffDays = Math.round((todayMidnight - parsedDate.getTime()) / (1000 * 60 * 60 * 24));
  const isStaleOrFarPast = diffDays > 7 || (y !== undefined && y < 2024);

  let warningMessage: string | null = null;
  if (isFuture) {
    warningMessage = `تنبيه: التاريخ (${dateStr}) تاريخ مستقبلي أكبر من تاريخ اليوم (${todayStr})؛ راجع تاريخ الجهاز أو أكّد صحته.`;
  } else if (isStaleOrFarPast) {
    warningMessage = `تنبيه: التاريخ (${dateStr}) قديم أو بعيد عن تاريخ اليوم (${todayStr})؛ قد يكون تاريخ الجهاز غير مضبوط.`;
  } else if (!isToday) {
    warningMessage = `التاريخ المختار (${dateStr}) يختلف عن تاريخ اليوم (${todayStr})؛ يُنصح بتأكيده قبل الاعتماد.`;
  }

  const needsExplicitConfirmation = isFuture || isStaleOrFarPast || !isToday;
  const isTrusted = !needsExplicitConfirmation || explicitlyConfirmed;

  return {
    validFormat: true,
    isToday,
    isFuture,
    isStaleOrFarPast,
    isTrusted,
    warningMessage,
  };
}

export function parseDecimalClockInput(raw: string): { hours: number; minutes: number } | null {
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return null;
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(cleaned)) return null;

  const [hPart, mPart] = cleaned.split(".");
  const hours = Number(hPart);
  if (!Number.isInteger(hours) || hours < 0 || hours > 23) return null;

  let minutes = 0;
  if (mPart !== undefined && mPart.length > 0) {
    minutes = Number(mPart);
  }

  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

export function decimalAndMeridiemTo24h(raw: string, meridiem: Meridiem): string | null {
  const parsed = parseDecimalClockInput(raw);
  if (!parsed) return null;

  let h24 = parsed.hours;
  if (h24 <= 12) {
    if (meridiem === "AM") {
      h24 = h24 === 12 ? 0 : h24;
    } else {
      h24 = h24 === 12 ? 12 : h24 + 12;
    }
  }

  return `${String(h24).padStart(2, "0")}:${String(parsed.minutes).padStart(2, "0")}`;
}

export function time24hToDecimalAndMeridiem(
  time24: string | null | undefined,
): { decimalText: string; meridiem: Meridiem } {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) {
    return { decimalText: "", meridiem: "AM" };
  }
  const [hhStr, mmStr] = time24.split(":");
  const h24 = Number(hhStr);
  const mm = Number(mmStr);
  const meridiem: Meridiem = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;

  const mmFormatted = mm === 0 ? "" : `.${String(mm).padStart(2, "0")}`;
  return { decimalText: `${h12}${mmFormatted}`, meridiem };
}

export function formatTime24ToArabic12h(time24: string | null | undefined): string {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return "-";
  const [hhStr, mmStr] = time24.split(":");
  const h24 = Number(hhStr);
  const suffix = h24 >= 12 ? "م" : "ص";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return `${h12}:${mmStr} ${suffix} (${time24})`;
}

export function time24hToMinutes(time24: string | null): number | null {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return null;
  const [hStr, mStr] = time24.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

export function computeWorkedMinutes(checkIn24: string | null, checkOut24: string | null): number {
  const inMin = time24hToMinutes(checkIn24);
  const outMin = time24hToMinutes(checkOut24);
  if (inMin === null || outMin === null) return 0;
  let diff = outMin - inMin;
  if (diff <= 0) {
    diff += 24 * 60;
  }
  return diff;
}

export function formatMinutesAsHoursText(totalMinutes: number): string {
  const sign = totalMinutes < 0 ? "-" : "";
  const abs = Math.abs(Math.round(totalMinutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `${sign}${h} س ${String(m).padStart(2, "0")} د`;
}

export function getDaysInMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

export function currentMonthKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function calculateMonthRates(
  monthlySalary: number | null | undefined,
  expectedDailyHours: number,
  monthKey: string,
): MonthRateSummary {
  const [yStr, mStr] = monthKey.split("-");
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || new Date().getMonth() + 1;
  const daysInMonth = getDaysInMonth(year, month);
  const safeHours = expectedDailyHours > 0 ? expectedDailyHours : DEFAULT_DAILY_HOURS;
  const expectedDailyMinutes = Math.round(safeHours * 60);

  // Convert minor units (stored x100 in pos-core) to exact major currency units
  const baseMonthlySalary = monthlySalary && monthlySalary > 0 ? minorToMajorMoney(monthlySalary) : 0;

  // Keep full floating precision for rates so minute-by-minute multiplication has zero rounding drift
  const dailyRate = baseMonthlySalary / STANDARD_MONTH_DAYS;
  const daysDeltaFrom30 = daysInMonth - STANDARD_MONTH_DAYS;
  const effectiveMonthlySalary =
    daysInMonth === STANDARD_MONTH_DAYS ? baseMonthlySalary : dailyRate * daysInMonth;

  const hourlyRate = safeHours > 0 ? dailyRate / safeHours : 0;
  const minuteRate = hourlyRate / 60;

  return {
    year,
    month,
    monthKey: `${year}-${String(month).padStart(2, "0")}`,
    daysInMonth,
    baseMonthlySalary,
    effectiveMonthlySalary,
    daysDeltaFrom30,
    dailyRate,
    hourlyRate,
    minuteRate,
    expectedDailyHours: safeHours,
    expectedDailyMinutes,
  };
}

export function upsertAttendanceRecord(
  patch: Partial<DailyAttendanceRecord> & { userId: string; date: string },
): DailyAttendanceRecord[] {
  const all = readAllAttendanceRecords();
  const idx = all.findIndex((r) => r.userId === patch.userId && r.date === patch.date);
  const now = Date.now();
  const confirmed = patch.dateConfirmed ?? true;

  if (idx >= 0) {
    const existing = all[idx]!;
    const updated: DailyAttendanceRecord = {
      ...existing,
      ...patch,
      dateConfirmed: confirmed,
      dateVerifiedAt: confirmed ? (patch.dateVerifiedAt ?? now) : existing.dateVerifiedAt,
      checkIn24: patch.checkIn24 !== undefined ? patch.checkIn24 : existing.checkIn24,
      checkOut24: patch.checkOut24 !== undefined ? patch.checkOut24 : existing.checkOut24,
      advanceAmount:
        patch.advanceAmount !== undefined ? patch.advanceAmount : existing.advanceAmount,
      deductionAmount:
        patch.deductionAmount !== undefined ? patch.deductionAmount : existing.deductionAmount,
      note: patch.note !== undefined ? patch.note : existing.note,
      updatedAt: now,
    };
    const next = [...all];
    next[idx] = updated;
    writeAllAttendanceRecords(next);
    return next;
  }

  const created: DailyAttendanceRecord = {
    id: `${patch.userId}_${patch.date}`,
    userId: patch.userId,
    date: patch.date,
    dateConfirmed: confirmed,
    dateVerifiedAt: confirmed ? now : undefined,
    checkIn24: patch.checkIn24 ?? null,
    checkOut24: patch.checkOut24 ?? null,
    advanceAmount: patch.advanceAmount ?? 0,
    deductionAmount: patch.deductionAmount ?? 0,
    note: patch.note ?? "",
    updatedAt: now,
  };
  const next = [...all, created];
  writeAllAttendanceRecords(next);
  return next;
}

export function deleteAttendanceRecord(recordId: string): DailyAttendanceRecord[] {
  const next = readAllAttendanceRecords().filter((r) => r.id !== recordId);
  writeAllAttendanceRecords(next);
  return next;
}

export function buildMonthlyAttendanceSheet(params: {
  userId: string;
  monthKey: string;
  monthlySalary: number | null | undefined;
  expectedDailyHours: number;
  records?: DailyAttendanceRecord[];
}): MonthlyAttendanceSummary {
  const rates = calculateMonthRates(params.monthlySalary, params.expectedDailyHours, params.monthKey);
  const source = params.records ?? readAllAttendanceRecords();

  const monthRecords = source
    .filter((r) => r.userId === params.userId && r.date.startsWith(rates.monthKey))
    .sort((a, b) => a.date.localeCompare(b.date));

  let exactRunningBalance = 0;
  let exactRunningBalanceWithDeductions = 0;
  let totalWorkedMinutes = 0;
  let totalExpectedMinutes = 0;
  let exactTotalEarned = 0;
  let totalAdvances = 0;
  let totalDeductions = 0;

  const rows: ComputedDayRow[] = monthRecords.map((rec) => {
    const workedMinutes = computeWorkedMinutes(rec.checkIn24, rec.checkOut24);
    const hasAttendance = workedMinutes > 0;
    const expectedMinutes = hasAttendance ? rates.expectedDailyMinutes : 0;
    const diffMinutes = hasAttendance ? workedMinutes - expectedMinutes : 0;

    // Exact calculation in full floating precision, rounded only at output
    const dayEarnedExact = workedMinutes * rates.minuteRate;
    const advanceAmount = rec.advanceAmount || 0;
    const deductionAmount = rec.deductionAmount || 0;

    const dayNetBeforeDeduction = dayEarnedExact - advanceAmount - deductionAmount;
    exactRunningBalance += dayNetBeforeDeduction;
    exactRunningBalanceWithDeductions += dayNetBeforeDeduction;

    totalWorkedMinutes += workedMinutes;
    totalExpectedMinutes += expectedMinutes;
    exactTotalEarned += dayEarnedExact;
    totalAdvances += advanceAmount;
    totalDeductions += deductionAmount;

    return {
      record: rec,
      workedMinutes,
      expectedMinutes,
      diffMinutes,
      dayEarnedExact,
      dayEarned: roundToTwoDecimals(dayEarnedExact),
      dayNetBeforeDeduction: roundToTwoDecimals(dayNetBeforeDeduction),
      runningBalance: roundToTwoDecimals(exactRunningBalance),
      runningBalanceWithDeductions: roundToTwoDecimals(exactRunningBalanceWithDeductions),
    };
  });

  return {
    rates,
    rows,
    totalWorkedMinutes,
    totalExpectedMinutes,
    totalEarned: roundToTwoDecimals(exactTotalEarned),
    totalAdvances: roundToTwoDecimals(totalAdvances),
    totalDeductions: roundToTwoDecimals(totalDeductions),
    finalBalance: roundToTwoDecimals(exactRunningBalance),
    finalBalanceAfterDeductions: roundToTwoDecimals(exactRunningBalanceWithDeductions),
  };
}

/**
 * Exports a genuine Right-To-Left (RTL) .xlsx workbook using SheetJS (xlsx)
 * so Microsoft Excel opens it cleanly without any file-format mismatch warning,
 * starting from right to left (اليوم -> التاريخ -> ... -> الرصيد التراكمي -> ملاحظات)
 * with exact two-decimal numeric precision.
 */
export function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  summary: MonthlyAttendanceSummary;
  formatMoney?: (amount: number) => string;
}): void {
  const { employeeName, summary } = params;
  const r = summary.rates;

  const deltaNote =
    r.daysDeltaFrom30 > 0
      ? ` (+${r.daysDeltaFrom30} يوم إضافي)`
      : r.daysDeltaFrom30 < 0
        ? ` (${r.daysDeltaFrom30} يوم عن 30)`
        : " (شهر قياسي 30 يوم)";

  const netStatusText =
    summary.finalBalance >= 0
      ? `صافي مستحق للموظف (ليه): ${formatExactDecimal(summary.finalBalance)}`
      : `صافي مستحق على الموظف (عليه): ${formatExactDecimal(Math.abs(summary.finalBalance))}`;

  const sortedRows = [...summary.rows].sort((a, b) => a.record.date.localeCompare(b.record.date));

  const aoa: (string | number)[][] = [
    [`كشف الحضور والانصراف واليومية الشهرية — الموظف: ${employeeName}`],
    [
      "اسم الموظف",
      employeeName,
      "الشهر وأيامه",
      `${r.monthKey} — ${r.daysInMonth} يوم${deltaNote}`,
      "المرتب الأساسي (30 يوم)",
      roundToTwoDecimals(r.baseMonthlySalary),
      `مرتب الشهر (${r.daysInMonth} يوم)`,
      roundToTwoDecimals(r.effectiveMonthlySalary),
    ],
    [
      "الساعات اليومية",
      r.expectedDailyHours,
      "أجر اليوم (المرتب ÷ 30)",
      roundToTwoDecimals(r.dailyRate),
      "سعر الساعة",
      roundToTwoDecimals(r.hourlyRate),
      "النتيجة النهائية",
      netStatusText,
    ],
    [],
    [
      "اليوم",
      "التاريخ",
      "تأكيد التاريخ",
      "وقت الحضور",
      "وقت الانصراف",
      "الساعات الفعلية",
      "الفرق (زيادة/نقص)",
      "مستحق اليوم",
      "السلف",
      "الخصم",
      "الرصيد التراكمي",
      "ملاحظات",
    ],
  ];

  for (const row of sortedRows) {
    const weekday = formatWeekdayArabic(row.record.date) || "-";
    const dateStatus = row.record.dateConfirmed !== false ? "مؤكد" : "غير مؤكد";
    const balanceText =
      row.runningBalance >= 0
        ? `ليه ${formatExactDecimal(row.runningBalance)}`
        : `عليه ${formatExactDecimal(Math.abs(row.runningBalance))}`;

    aoa.push([
      weekday,
      row.record.date,
      dateStatus,
      formatTime24ToArabic12h(row.record.checkIn24),
      formatTime24ToArabic12h(row.record.checkOut24),
      formatMinutesAsHoursText(row.workedMinutes),
      formatMinutesAsHoursText(row.diffMinutes),
      roundToTwoDecimals(row.dayEarned),
      roundToTwoDecimals(row.record.advanceAmount),
      roundToTwoDecimals(row.record.deductionAmount),
      balanceText,
      row.record.note ?? "",
    ]);
  }

  aoa.push([
    "الإجمالي الشهري",
    "",
    "",
    "",
    "",
    formatMinutesAsHoursText(summary.totalWorkedMinutes),
    formatMinutesAsHoursText(summary.totalWorkedMinutes - summary.totalExpectedMinutes),
    roundToTwoDecimals(summary.totalEarned),
    roundToTwoDecimals(summary.totalAdvances),
    roundToTwoDecimals(summary.totalDeductions),
    netStatusText,
    "",
  ]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Force sheet direction from Right to Left in Excel
  ws["!views"] = [{ rightToLeft: true }];

  // Column widths
  ws["!cols"] = [
    { wch: 14 }, // اليوم
    { wch: 14 }, // التاريخ
    { wch: 14 }, // تأكيد التاريخ
    { wch: 22 }, // وقت الحضور
    { wch: 22 }, // وقت الانصراف
    { wch: 16 }, // الساعات الفعلية
    { wch: 18 }, // الفرق
    { wch: 15 }, // مستحق اليوم
    { wch: 13 }, // السلف
    { wch: 13 }, // الخصم
    { wch: 20 }, // الرصيد التراكمي
    { wch: 24 }, // ملاحظات
  ];

  // Apply exact two-decimal currency format to numeric cells
  const moneyCols = [7, 8, 9];
  for (let rIdx = 5; rIdx < aoa.length; rIdx++) {
    for (const cIdx of moneyCols) {
      const ref = XLSX.utils.encode_cell({ r: rIdx, c: cIdx });
      const cell = ws[ref];
      if (cell && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = "#,##0.00";
      }
    }
  }

  // Also format summary numeric cells in rows 1 and 2
  const summaryNumRefs = ["F2", "H2", "D3", "F3"];
  for (const ref of summaryNumRefs) {
    const cell = ws[ref];
    if (cell && typeof cell.v === "number") {
      cell.t = "n";
      cell.z = "#,##0.00";
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "كشف الحضور والمرتب");
  XLSX.writeFile(wb, `attendance-${employeeName.replace(/\s+/g, "_")}-${r.monthKey}.xlsx`, {
    bookType: "xlsx",
  });
}
