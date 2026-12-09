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
 * Normalizes any Eastern Arabic (٠-٩) or Persian (۰-۹) digits to Western/English digits (0-9)
 * while preserving Arabic letters, names, days, and headers untouched.
 */
export function toWesternDigits(value: string | number): string {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianDigits.indexOf(d)));
}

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
  return toWesternDigits(rounded.toFixed(2));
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
  const normalizedDate = toWesternDigits(dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) return normalizedDate;
  const [y, m, d] = normalizedDate.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (Number.isNaN(dt.getTime())) return normalizedDate;
  try {
    return toWesternDigits(
      dt.toLocaleDateString("ar-EG-u-nu-latn", {
        weekday: "long",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
    );
  } catch {
    return normalizedDate;
  }
}

export function formatWeekdayArabic(dateStr: string): string {
  const normalizedDate = toWesternDigits(dateStr);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) return "";
  const [y, m, d] = normalizedDate.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, d ?? 1);
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return dt.toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long" });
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
  const cleaned = toWesternDigits(raw).trim().replace(/،/g, ".").replace(",", ".");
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
  const normalized = time24 ? toWesternDigits(time24) : "";
  if (!normalized || !/^\d{2}:\d{2}$/.test(normalized)) {
    return { decimalText: "", meridiem: "AM" };
  }
  const [hhStr, mmStr] = normalized.split(":");
  const h24 = Number(hhStr);
  const mm = Number(mmStr);
  const meridiem: Meridiem = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;

  const mmFormatted = mm === 0 ? "" : `.${String(mm).padStart(2, "0")}`;
  return { decimalText: `${h12}${mmFormatted}`, meridiem };
}

export function formatTime24ToArabic12h(time24: string | null | undefined): string {
  const normalized = time24 ? toWesternDigits(time24) : "";
  if (!normalized || !/^\d{2}:\d{2}$/.test(normalized)) return "-";
  const [hhStr, mmStr] = normalized.split(":");
  const h24 = Number(hhStr);
  const suffix = h24 >= 12 ? "م" : "ص";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  return toWesternDigits(`${h12}:${mmStr} ${suffix} (${normalized})`);
}

export function time24hToMinutes(time24: string | null): number | null {
  const normalized = time24 ? toWesternDigits(time24) : "";
  if (!normalized || !/^\d{2}:\d{2}$/.test(normalized)) return null;
  const [hStr, mStr] = normalized.split(":");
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
  return toWesternDigits(`${sign}${h} س ${String(m).padStart(2, "0")} د`);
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
  const [yStr, mStr] = toWesternDigits(monthKey).split("-");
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

function escapeXml(val: string | number): string {
  return toWesternDigits(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generates a native Right-To-Left (RTL) formatted Excel workbook (.xls / SpreadsheetML XML)
 * with zero external package dependencies so `tsc --noEmit` and Vite/Tauri builds never fail,
 * starting from right to left (اليوم -> التاريخ -> ... -> الرصيد التراكمي -> ملاحظات)
 * with exact two-decimal numeric precision and Western/English digits (0-9) for all numbers.
 */
export function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  summary: MonthlyAttendanceSummary;
  previousMonthBalance?: number;
  actualEmployeeSalary?: number;
  paidSalary?: number;
  remainingOrCarryNextMonth?: number;
  formatMoney?: (amount: number) => string;
}): void {
  const {
    employeeName,
    summary,
    previousMonthBalance = 0,
    actualEmployeeSalary = roundToTwoDecimals(previousMonthBalance + summary.finalBalance),
    paidSalary = 0,
    remainingOrCarryNextMonth = roundToTwoDecimals(actualEmployeeSalary - paidSalary),
  } = params;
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

  const dataRowsXml = sortedRows
    .map((row, index) => {
      const styleRow = index % 2 === 1 ? "DataAlt" : "Data";
      const balanceStyle = row.runningBalance >= 0 ? "PosNum" : "NegNum";
      const diffStyle =
        row.diffMinutes > 0 ? "PosText" : row.diffMinutes < 0 ? "NegText" : styleRow;
      const balanceText =
        row.runningBalance >= 0
          ? `ليه ${formatExactDecimal(row.runningBalance)}`
          : `عليه ${formatExactDecimal(Math.abs(row.runningBalance))}`;
      const weekday = formatWeekdayArabic(row.record.date) || "-";
      const dateStatus = row.record.dateConfirmed !== false ? "مؤكد" : "غير مؤكد";

      return `<Row ss:Height="24">
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(weekday)}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(row.record.date)}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(dateStatus)}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(formatTime24ToArabic12h(row.record.checkIn24))}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(formatTime24ToArabic12h(row.record.checkOut24))}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(formatMinutesAsHoursText(row.workedMinutes))}</Data></Cell>
        <Cell ss:StyleID="${diffStyle}"><Data ss:Type="String">${escapeXml(formatMinutesAsHoursText(row.diffMinutes))}</Data></Cell>
        <Cell ss:StyleID="NumCell"><Data ss:Type="Number">${roundToTwoDecimals(row.dayEarned)}</Data></Cell>
        <Cell ss:StyleID="NumCell"><Data ss:Type="Number">${roundToTwoDecimals(row.record.advanceAmount)}</Data></Cell>
        <Cell ss:StyleID="NumCell"><Data ss:Type="Number">${roundToTwoDecimals(row.record.deductionAmount)}</Data></Cell>
        <Cell ss:StyleID="${balanceStyle}"><Data ss:Type="String">${escapeXml(balanceText)}</Data></Cell>
        <Cell ss:StyleID="${styleRow}"><Data ss:Type="String">${escapeXml(row.record.note ?? "")}</Data></Cell>
      </Row>`;
    })
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Color="#1E293B"/>
  </Style>
  <Style ss:ID="TitleBanner">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="14" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1E3A5F" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="MetaLabel">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#1E3A5F"/>
   <Interior ss:Color="#E2E8F0" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
   </Borders>
  </Style>
  <Style ss:ID="MetaValue">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
   <Interior ss:Color="#F8FAFC" ss:Pattern="Solid"/>
   <NumberFormat ss:Format="#,##0.00"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
   </Borders>
  </Style>
  <Style ss:ID="TableHeader">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#0F4C81" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="Data">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Color="#0F172A"/>
   <Interior ss:Color="#FFFFFF" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="DataAlt">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Color="#0F172A"/>
   <Interior ss:Color="#F1F5F9" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="NumCell">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#0F172A"/>
   <NumberFormat ss:Format="#,##0.00"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="PosNum">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#047857"/>
   <Interior ss:Color="#ECFDF5" ss:Pattern="Solid"/>
   <NumberFormat ss:Format="#,##0.00"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="NegNum">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#B91C1C"/>
   <Interior ss:Color="#FEF2F2" ss:Pattern="Solid"/>
   <NumberFormat ss:Format="#,##0.00"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="PosText">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#047857"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="NegText">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="10" ss:Bold="1" ss:Color="#B91C1C"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
   </Borders>
  </Style>
  <Style ss:ID="TotalRow">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="11" ss:Bold="1" ss:Color="#0F172A"/>
   <Interior ss:Color="#DBEAFE" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
   </Borders>
  </Style>
  <Style ss:ID="TotalNum">
   <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:ReadingOrder="RightToLeft"/>
   <Font ss:FontName="Tahoma" ss:Size="11" ss:Bold="1" ss:Color="#0F172A"/>
   <NumberFormat ss:Format="#,##0.00"/>
   <Interior ss:Color="#DBEAFE" ss:Pattern="Solid"/>
   <Borders>
    <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
    <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="2" ss:Color="#1E3A5F"/>
   </Borders>
  </Style>
 </Styles>
 <Worksheet ss:Name="كشف الحضور والمرتب">
  <WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">
   <DisplayRightToLeft/>
  </WorksheetOptions>
  <Table ss:DefaultColumnWidth="95" ss:DefaultRowHeight="22">
   <Column ss:Index="1" ss:Width="95"/>
   <Column ss:Index="2" ss:Width="95"/>
   <Column ss:Index="3" ss:Width="85"/>
   <Column ss:Index="4" ss:Width="115"/>
   <Column ss:Index="5" ss:Width="115"/>
   <Column ss:Index="6" ss:Width="105"/>
   <Column ss:Index="7" ss:Width="105"/>
   <Column ss:Index="8" ss:Width="100"/>
   <Column ss:Index="9" ss:Width="90"/>
   <Column ss:Index="10" ss:Width="90"/>
   <Column ss:Index="11" ss:Width="130"/>
   <Column ss:Index="12" ss:Width="150"/>

   <Row ss:Height="32">
    <Cell ss:MergeAcross="11" ss:StyleID="TitleBanner">
     <Data ss:Type="String">${escapeXml(`كشف الحضور والانصراف واليومية الشهرية — الموظف: ${employeeName}`)}</Data>
    </Cell>
   </Row>

   <Row ss:Height="24">
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">اسم الموظف</Data></Cell>
    <Cell ss:MergeAcross="2" ss:StyleID="MetaValue"><Data ss:Type="String">${escapeXml(employeeName)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">الشهر وأيامه</Data></Cell>
    <Cell ss:MergeAcross="4" ss:StyleID="MetaValue"><Data ss:Type="String">${escapeXml(`${r.monthKey} — ${r.daysInMonth} يوم${deltaNote}`)}</Data></Cell>
   </Row>

   <Row ss:Height="24">
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">المرتب الأساسي (30 يوم)</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(r.baseMonthlySalary)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">${escapeXml(`مرتب الشهر (${r.daysInMonth} يوم)`)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(r.effectiveMonthlySalary)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">الساعات اليومية المتفق عليها</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaValue"><Data ss:Type="String">${escapeXml(`${r.expectedDailyHours} ساعة`)}</Data></Cell>
   </Row>

   <Row ss:Height="24">
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">أجر اليوم (المرتب ÷ 30)</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(r.dailyRate)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">سعر الساعة</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(r.hourlyRate)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">النتيجة النهائية للشهر</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="${summary.finalBalance >= 0 ? "PosNum" : "NegNum"}"><Data ss:Type="String">${escapeXml(netStatusText)}</Data></Cell>
   </Row>

   <Row ss:Height="12"/>

   <Row ss:Height="28">
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">اليوم</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">التاريخ</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">تأكيد التاريخ</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">وقت الحضور</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">وقت الانصراف</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">الساعات الفعلية</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">الفرق (زيادة/نقص)</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">مستحق اليوم</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">السلف</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">الخصم</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">الرصيد التراكمي</Data></Cell>
    <Cell ss:StyleID="TableHeader"><Data ss:Type="String">ملاحظات</Data></Cell>
   </Row>

   ${dataRowsXml}

   <Row ss:Height="28">
    <Cell ss:MergeAcross="4" ss:StyleID="TotalRow"><Data ss:Type="String">الإجمالي الشهري</Data></Cell>
    <Cell ss:StyleID="TotalRow"><Data ss:Type="String">${escapeXml(formatMinutesAsHoursText(summary.totalWorkedMinutes))}</Data></Cell>
    <Cell ss:StyleID="TotalRow"><Data ss:Type="String">${escapeXml(formatMinutesAsHoursText(summary.totalWorkedMinutes - summary.totalExpectedMinutes))}</Data></Cell>
    <Cell ss:StyleID="TotalNum"><Data ss:Type="Number">${roundToTwoDecimals(summary.totalEarned)}</Data></Cell>
    <Cell ss:StyleID="TotalNum"><Data ss:Type="Number">${roundToTwoDecimals(summary.totalAdvances)}</Data></Cell>
    <Cell ss:StyleID="TotalNum"><Data ss:Type="Number">${roundToTwoDecimals(summary.totalDeductions)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="${summary.finalBalance >= 0 ? "PosNum" : "NegNum"}"><Data ss:Type="String">${escapeXml(netStatusText)}</Data></Cell>
   </Row>

   <Row ss:Height="12"/>

   <Row ss:Height="26">
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">رصيد من الشهر السابق</Data></Cell>
    <Cell ss:StyleID="${previousMonthBalance >= 0 ? "PosNum" : "NegNum"}"><Data ss:Type="Number">${roundToTwoDecimals(previousMonthBalance)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">راتب الموظف الفعلي</Data></Cell>
    <Cell ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(actualEmployeeSalary)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">الراتب الذي تم قبضه</Data></Cell>
    <Cell ss:StyleID="MetaValue"><Data ss:Type="Number">${roundToTwoDecimals(paidSalary)}</Data></Cell>
    <Cell ss:MergeAcross="1" ss:StyleID="MetaLabel"><Data ss:Type="String">المتبقي / مرحّل للشهر التالي</Data></Cell>
    <Cell ss:StyleID="${remainingOrCarryNextMonth >= 0 ? "PosNum" : "NegNum"}"><Data ss:Type="Number">${roundToTwoDecimals(remainingOrCarryNextMonth)}</Data></Cell>
   </Row>
  </Table>
 </Worksheet>
</Workbook>`;

  const normalizedXml = toWesternDigits(xml);
  const blob = new Blob([normalizedXml], { type: "application/vnd.ms-excel;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = toWesternDigits(`attendance-${employeeName.replace(/\s+/g, "_")}-${r.monthKey}.xls`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
