export type Meridiem = "AM" | "PM";

export type EmployeeShiftType = "morning" | "evening" | "between_shifts";

export interface DailyAttendanceRecord {
  id: string;
  userId: string;
  /** YYYY-MM-DD */
  date: string;
  /** Whether the user explicitly confirmed this date is accurate and reliable */
  dateConfirmed?: boolean;
  /** Timestamp (ms) when date was verified/confirmed */
  dateVerifiedAt?: number;
  /** Shift recorded on this specific day */
  shift?: EmployeeShiftType;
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
  shift: EmployeeShiftType;
  workedMinutes: number;
  expectedMinutes: number;
  /** Difference in minutes: positive = overtime, negative = shortage */
  diffMinutes: number;
  /** Exact earned amount for this day based on actual worked minutes (full floating precision) */
  dayEarnedExact: number;
  /** Earned amount rounded to 2 decimal places for clean display */
  dayEarned: number;
  /** Net day amount for this single day: dayEarned - advance - deduction */
  dayNet: number;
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
const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_staff_shift_v1";
export const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-changed";
export const ATTENDANCE_UPDATED_EVENT = "dzbuild:attendance-updated";
export const ATTENDANCE_DATA_CHANGED_EVENT = ATTENDANCE_UPDATED_EVENT;
const DEFAULT_DAILY_HOURS = 8;
const STANDARD_MONTH_DAYS = 30;

export function normalizeEmployeeShift(raw: unknown): EmployeeShiftType {
  if (raw === "morning" || raw === "evening" || raw === "between_shifts") {
    return raw;
  }
  return "morning";
}

export function getEmployeeShiftLabel(shift: EmployeeShiftType): string {
  switch (shift) {
    case "evening":
      return "وردية مسائية";
    case "between_shifts":
      return "بين الصباح والمساء";
    case "morning":
    default:
      return "وردية صباحية";
  }
}

export function getShiftDefaultMeridiems(shift: EmployeeShiftType): {
  checkIn: Meridiem;
  checkOut: Meridiem;
} {
  // الوردية الصباحية: الحضور صباحاً والانصراف مساءً
  // الوردية المسائية وبين الصباح والمساء: الحضور مساءً والانصراف صباحاً
  if (shift === "morning") {
    return { checkIn: "AM", checkOut: "PM" };
  }
  return { checkIn: "PM", checkOut: "AM" };
}

export function readEmployeeShiftsMap(): Record<string, EmployeeShiftType> {
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_SHIFT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, EmployeeShiftType> = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = normalizeEmployeeShift(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function getEmployeeShift(userId: string): EmployeeShiftType {
  const map = readEmployeeShiftsMap();
  return map[userId] ?? "morning";
}

export function setEmployeeShift(userId: string, shift: EmployeeShiftType): void {
  const normalized = normalizeEmployeeShift(shift);
  const map = readEmployeeShiftsMap();
  map[userId] = normalized;
  try {
    window.localStorage.setItem(EMPLOYEE_SHIFT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(
      new CustomEvent(EMPLOYEE_SHIFT_EVENT_NAME, {
        detail: { userId, shift: normalized },
      }),
    );
  } catch {
    // ignore storage errors
  }
}

export function parseRowShiftFromNote(
  note: string | undefined,
  fallback: EmployeeShiftType = "morning",
): EmployeeShiftType {
  if (!note) return fallback;
  const match = note.match(/\[shift:(morning|evening|between_shifts)\]/);
  if (match?.[1]) return normalizeEmployeeShift(match[1]);
  return fallback;
}

export function stripShiftTagFromNote(note: string | undefined): string {
  if (!note) return "";
  return note.replace(/\s*\[shift:(morning|evening|between_shifts)\]\s*/g, " ").trim();
}

export function composeNoteWithShift(note: string | undefined, shift: EmployeeShiftType): string {
  const cleanText = stripShiftTagFromNote(note);
  return cleanText ? `${cleanText} [shift:${shift}]` : `[shift:${shift}]`;
}

export function resolveRecordShift(
  record: Pick<DailyAttendanceRecord, "shift" | "note" | "userId">,
): EmployeeShiftType {
  if (record.shift === "morning" || record.shift === "evening" || record.shift === "between_shifts") {
    return record.shift;
  }
  if (record.note && /\[shift:(morning|evening|between_shifts)\]/.test(record.note)) {
    return parseRowShiftFromNote(record.note, "morning");
  }
  return getEmployeeShift(record.userId);
}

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
    if (!Array.isArray(parsed)) return [];
    return parsed.map((rec) => {
      const shift = resolveRecordShift(rec);
      return {
        ...rec,
        shift,
        note: composeNoteWithShift(rec.note, shift),
      };
    });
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
    const resolvedShift =
      patch.shift !== undefined
        ? normalizeEmployeeShift(patch.shift)
        : patch.note !== undefined && /\[shift:(morning|evening|between_shifts)\]/.test(patch.note)
          ? parseRowShiftFromNote(patch.note, resolveRecordShift(existing))
          : resolveRecordShift(existing);

    const rawNote = patch.note !== undefined ? patch.note : existing.note;

    const updated: DailyAttendanceRecord = {
      ...existing,
      ...patch,
      shift: resolvedShift,
      dateConfirmed: confirmed,
      dateVerifiedAt: confirmed ? (patch.dateVerifiedAt ?? now) : existing.dateVerifiedAt,
      checkIn24: patch.checkIn24 !== undefined ? patch.checkIn24 : existing.checkIn24,
      checkOut24: patch.checkOut24 !== undefined ? patch.checkOut24 : existing.checkOut24,
      advanceAmount:
        patch.advanceAmount !== undefined ? patch.advanceAmount : existing.advanceAmount,
      deductionAmount:
        patch.deductionAmount !== undefined ? patch.deductionAmount : existing.deductionAmount,
      note: composeNoteWithShift(rawNote, resolvedShift),
      updatedAt: now,
    };
    const next = [...all];
    next[idx] = updated;
    writeAllAttendanceRecords(next);
    return next;
  }

  const createdShift =
    patch.shift !== undefined
      ? normalizeEmployeeShift(patch.shift)
      : patch.note && /\[shift:(morning|evening|between_shifts)\]/.test(patch.note)
        ? parseRowShiftFromNote(patch.note, getEmployeeShift(patch.userId))
        : getEmployeeShift(patch.userId);

  const created: DailyAttendanceRecord = {
    id: `${patch.userId}_${patch.date}`,
    userId: patch.userId,
    date: patch.date,
    shift: createdShift,
    dateConfirmed: confirmed,
    dateVerifiedAt: confirmed ? now : undefined,
    checkIn24: patch.checkIn24 ?? null,
    checkOut24: patch.checkOut24 ?? null,
    advanceAmount: patch.advanceAmount ?? 0,
    deductionAmount: patch.deductionAmount ?? 0,
    note: composeNoteWithShift(patch.note ?? "", createdShift),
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
    const recShift = resolveRecordShift(rec);
    const workedMinutes = computeWorkedMinutes(rec.checkIn24, rec.checkOut24);
    const hasAttendance = workedMinutes > 0;
    const expectedMinutes = hasAttendance ? rates.expectedDailyMinutes : 0;
    const diffMinutes = hasAttendance ? workedMinutes - expectedMinutes : 0;

    // Exact calculation in full floating precision, rounded only at output
    const dayEarnedExact = workedMinutes * rates.minuteRate;
    const advanceAmount = roundToTwoDecimals(rec.advanceAmount || 0);
    const deductionAmount = roundToTwoDecimals(rec.deductionAmount || 0);

    const dayNetExact = dayEarnedExact - advanceAmount - deductionAmount;
    const dayNet = roundToTwoDecimals(dayNetExact);
    const dayNetBeforeDeduction = dayNetExact;
    exactRunningBalance += dayNetExact;
    exactRunningBalanceWithDeductions += dayNetExact;

    totalWorkedMinutes += workedMinutes;
    totalExpectedMinutes += expectedMinutes;
    exactTotalEarned += dayEarnedExact;
    totalAdvances += advanceAmount;
    totalDeductions += deductionAmount;

    return {
      record: {
        ...rec,
        shift: recShift,
        note: composeNoteWithShift(rec.note, recShift),
      },
      shift: recShift,
      workedMinutes,
      expectedMinutes,
      diffMinutes,
      dayEarnedExact,
      dayEarned: roundToTwoDecimals(dayEarnedExact),
      dayNet,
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

function escapeHtml(val: string | number): string {
  return toWesternDigits(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Generates an initials avatar PNG Data URL on a canvas if the employee has no custom photo.
 */
function buildFallbackAvatarDataUrl(name: string, size = 140): string {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";

    ctx.fillStyle = "#1E3A5F";
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = "#93C5FD";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, size - 4, size - 4);

    const initials =
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0] ?? "")
        .join("")
        .toUpperCase() || "؟";

    ctx.fillStyle = "#FFFFFF";
    ctx.font = `bold ${Math.round(size * 0.38)}px Tahoma, Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials, size / 2, size / 2 + 2);

    return canvas.toDataURL("image/png");
  } catch {
    return "";
  }
}

/**
 * Normalizes any image URL / Data URL into a clean square PNG Data URL via Canvas
 * so Excel renders it reliably inside the sheet regardless of original format (WEBP/JPEG/SVG/etc.).
 */
async function prepareExcelAvatarPng(
  avatarDataUrl: string | null | undefined,
  employeeName: string,
  size = 136,
): Promise<string> {
  if (!avatarDataUrl || !avatarDataUrl.trim()) {
    return buildFallbackAvatarDataUrl(employeeName, size);
  }

  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(avatarDataUrl);
          return;
        }
        const side = Math.min(w, h);
        const sx = (w - side) / 2;
        const sy = (h - side) / 2;

        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(avatarDataUrl);
          return;
        }

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(avatarDataUrl);
      }
    };
    img.onerror = () => {
      resolve(buildFallbackAvatarDataUrl(employeeName, size));
    };
    img.src = avatarDataUrl;
  });
}

/**
 * Generates a Right-To-Left (RTL) formatted Excel workbook (.xls) with embedded
 * employee profile picture (Data URI PNG), full styling, Western digits (0-9),
 * and two-decimal numeric precision. Uses HTML-based Excel format with MSO XML
 * directives so Excel renders embedded images natively without external zip/image dependencies.
 */
export async function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  avatarDataUrl?: string | null;
  summary: MonthlyAttendanceSummary;
  previousMonthBalance?: number;
  actualEmployeeSalary?: number;
  paidSalary?: number;
  remainingOrCarryNextMonth?: number;
  formatMoney?: (amount: number) => string;
}): Promise<void> {
  const {
    employeeName,
    avatarDataUrl,
    summary,
    previousMonthBalance = 0,
    actualEmployeeSalary = roundToTwoDecimals(previousMonthBalance + summary.finalBalance),
    paidSalary = 0,
    remainingOrCarryNextMonth = roundToTwoDecimals(actualEmployeeSalary - paidSalary),
  } = params;
  const r = summary.rates;

  const resolvedAvatarSrc = await prepareExcelAvatarPng(avatarDataUrl, employeeName, 132);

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

  const dataRowsHtml = sortedRows
    .map((row, index) => {
      const rowBg = index % 2 === 1 ? "#F1F5F9" : "#FFFFFF";
      const dayNetVal = roundToTwoDecimals(row.dayNet ?? row.runningBalance);
      const balanceBg = dayNetVal >= 0 ? "#ECFDF5" : "#FEF2F2";
      const balanceColor = dayNetVal >= 0 ? "#047857" : "#B91C1C";
      const diffColor =
        row.diffMinutes > 0 ? "#047857" : row.diffMinutes < 0 ? "#B91C1C" : "#0F172A";
      const diffWeight = row.diffMinutes !== 0 ? "bold" : "normal";
      const balanceText =
        dayNetVal >= 0
          ? `ليه ${formatExactDecimal(dayNetVal)}`
          : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
      const weekday = formatWeekdayArabic(row.record.date) || "-";
      const dateStatus = row.record.dateConfirmed !== false ? "مؤكد" : "غير مؤكد";
      const rowShiftLabel = getEmployeeShiftLabel(row.shift);
      const cleanNote = stripShiftTagFromNote(row.record.note);

      return `<tr style="height:26pt; background-color:${rowBg};">
        <td class="cell">${escapeHtml(weekday)}</td>
        <td class="cell">${escapeHtml(row.record.date)}</td>
        <td class="cell">${escapeHtml(dateStatus)}</td>
        <td class="cell">${escapeHtml(rowShiftLabel)}</td>
        <td class="cell">${escapeHtml(formatTime24ToArabic12h(row.record.checkIn24))}</td>
        <td class="cell">${escapeHtml(formatTime24ToArabic12h(row.record.checkOut24))}</td>
        <td class="cell">${escapeHtml(formatMinutesAsHoursText(row.workedMinutes))}</td>
        <td class="cell" style="color:${diffColor}; font-weight:${diffWeight};">${escapeHtml(formatMinutesAsHoursText(row.diffMinutes))}</td>
        <td class="num-cell">${formatExactDecimal(row.dayEarned)}</td>
        <td class="num-cell">${formatExactDecimal(row.record.advanceAmount)}</td>
        <td class="num-cell">${formatExactDecimal(row.record.deductionAmount)}</td>
        <td class="cell" style="background-color:${balanceBg}; color:${balanceColor}; font-weight:bold;">${escapeHtml(balanceText)}</td>
        <td class="cell">${escapeHtml(cleanNote)}</td>
      </tr>`;
    })
    .join("\n");

  const netCellBg = summary.finalBalance >= 0 ? "#ECFDF5" : "#FEF2F2";
  const netCellColor = summary.finalBalance >= 0 ? "#047857" : "#B91C1C";
  const prevBalBg = previousMonthBalance >= 0 ? "#ECFDF5" : "#FEF2F2";
  const prevBalColor = previousMonthBalance >= 0 ? "#047857" : "#B91C1C";
  const remBalBg = remainingOrCarryNextMonth >= 0 ? "#ECFDF5" : "#FEF2F2";
  const remBalColor = remainingOrCarryNextMonth >= 0 ? "#047857" : "#B91C1C";

  const avatarImgTag = resolvedAvatarSrc
    ? `<img src="${resolvedAvatarSrc}" width="88" height="88" alt="${escapeHtml(employeeName)}" style="display:block; margin:auto; border:2px solid #1E3A5F;" />`
    : escapeHtml(employeeName);

  const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:x="urn:schemas-microsoft-com:office:excel"
      xmlns="http://www.w3.org/TR/REC-html40"
      dir="rtl" lang="ar">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
<!--[if gte mso 9]>
<xml>
 <x:ExcelWorkbook>
  <x:ExcelWorksheets>
   <x:ExcelWorksheet>
    <x:Name>كشف الحضور والمرتب</x:Name>
    <x:WorksheetOptions>
     <x:DisplayRightToLeft/>
     <x:DisplayGridlines/>
    </x:WorksheetOptions>
   </x:ExcelWorksheet>
  </x:ExcelWorksheets>
 </x:ExcelWorkbook>
</xml>
<![endif]-->
<style>
  body {
    font-family: Tahoma, Arial, sans-serif;
    direction: rtl;
  }
  table {
    border-collapse: collapse;
    table-layout: fixed;
    direction: rtl;
  }
  td, th {
    font-family: Tahoma, Arial, sans-serif;
    font-size: 10pt;
    text-align: center;
    vertical-align: middle;
    mso-number-format:"\@";
  }
  .title-banner {
    background-color: #1E3A5F;
    color: #FFFFFF;
    font-size: 14pt;
    font-weight: bold;
    border: 1pt solid #1E3A5F;
  }
  .avatar-box {
    background-color: #F8FAFC;
    border: 1pt solid #94A3B8;
    text-align: center;
    vertical-align: middle;
    padding: 4pt;
  }
  .meta-label {
    background-color: #E2E8F0;
    color: #1E3A5F;
    font-weight: bold;
    border: 1pt solid #94A3B8;
  }
  .meta-value {
    background-color: #F8FAFC;
    color: #0F172A;
    font-weight: bold;
    border: 1pt solid #94A3B8;
  }
  .meta-num {
    background-color: #F8FAFC;
    color: #0F172A;
    font-weight: bold;
    border: 1pt solid #94A3B8;
    mso-number-format:"#,##0.00";
  }
  .tbl-header {
    background-color: #0F4C81;
    color: #FFFFFF;
    font-weight: bold;
    border: 1pt solid #CBD5E1;
    white-space: normal;
  }
  .cell {
    color: #0F172A;
    border: 1pt solid #CBD5E1;
  }
  .num-cell {
    color: #0F172A;
    font-weight: bold;
    border: 1pt solid #CBD5E1;
    mso-number-format:"#,##0.00";
  }
  .total-row {
    background-color: #DBEAFE;
    color: #0F172A;
    font-size: 11pt;
    font-weight: bold;
    border-top: 2pt solid #1E3A5F;
    border-bottom: 2pt solid #1E3A5F;
    border-left: 1pt solid #94A3B8;
    border-right: 1pt solid #94A3B8;
  }
  .total-num {
    background-color: #DBEAFE;
    color: #0F172A;
    font-size: 11pt;
    font-weight: bold;
    border-top: 2pt solid #1E3A5F;
    border-bottom: 2pt solid #1E3A5F;
    border-left: 1pt solid #94A3B8;
    border-right: 1pt solid #94A3B8;
    mso-number-format:"#,##0.00";
  }
</style>
</head>
<body>
  <table>
    <col width="95" />
    <col width="95" />
    <col width="85" />
    <col width="105" />
    <col width="120" />
    <col width="120" />
    <col width="105" />
    <col width="105" />
    <col width="100" />
    <col width="90" />
    <col width="90" />
    <col width="135" />
    <col width="150" />

    <tr style="height:34pt;">
      <td colspan="13" class="title-banner">
        ${escapeHtml(`كشف الحضور والانصراف واليومية الشهرية — الموظف: ${employeeName}`)}
      </td>
    </tr>

    <tr style="height:26pt;">
      <td colspan="2" rowspan="3" class="avatar-box">${avatarImgTag}</td>
      <td colspan="2" class="meta-label">اسم الموظف</td>
      <td colspan="3" class="meta-value">${escapeHtml(employeeName)}</td>
      <td colspan="2" class="meta-label">الشهر وأيامه</td>
      <td colspan="4" class="meta-value">${escapeHtml(`${r.monthKey} — ${r.daysInMonth} يوم${deltaNote}`)}</td>
    </tr>

    <tr style="height:26pt;">
      <td colspan="2" class="meta-label">المرتب الأساسي (30 يوم)</td>
      <td colspan="1" class="meta-num">${formatExactDecimal(r.baseMonthlySalary)}</td>
      <td colspan="2" class="meta-label">${escapeHtml(`مرتب الشهر (${r.daysInMonth} يوم)`)}</td>
      <td colspan="2" class="meta-num">${formatExactDecimal(r.effectiveMonthlySalary)}</td>
      <td colspan="2" class="meta-label">الساعات اليومية المتفق عليها</td>
      <td colspan="2" class="meta-value">${escapeHtml(`${r.expectedDailyHours} ساعة`)}</td>
    </tr>

    <tr style="height:26pt;">
      <td colspan="2" class="meta-label">أجر اليوم (المرتب ÷ 30)</td>
      <td colspan="1" class="meta-num">${formatExactDecimal(r.dailyRate)}</td>
      <td colspan="2" class="meta-label">سعر الساعة</td>
      <td colspan="2" class="meta-num">${formatExactDecimal(r.hourlyRate)}</td>
      <td colspan="2" class="meta-label">صافي المستحق</td>
      <td colspan="2" class="meta-value" style="background-color:${netCellBg}; color:${netCellColor};">${escapeHtml(netStatusText)}</td>
    </tr>

    <tr style="height:12pt;"><td colspan="13"></td></tr>

    <tr style="height:30pt;">
      <th class="tbl-header">اليوم</th>
      <th class="tbl-header">التاريخ</th>
      <th class="tbl-header">تأكيد التاريخ</th>
      <th class="tbl-header">الوردية</th>
      <th class="tbl-header">وقت الحضور</th>
      <th class="tbl-header">وقت الانصراف</th>
      <th class="tbl-header">الساعات الفعلية</th>
      <th class="tbl-header">الفرق (زيادة/نقص)</th>
      <th class="tbl-header">مستحق اليوم</th>
      <th class="tbl-header">السلف</th>
      <th class="tbl-header">الخصم</th>
      <th class="tbl-header">صافي اليوم</th>
      <th class="tbl-header">ملاحظات</th>
    </tr>

    ${dataRowsHtml}

    <tr style="height:28pt;">
      <td colspan="6" class="total-row">الإجمالي الشهري</td>
      <td class="total-row">${escapeHtml(formatMinutesAsHoursText(summary.totalWorkedMinutes))}</td>
      <td class="total-row">${escapeHtml(formatMinutesAsHoursText(summary.totalWorkedMinutes - summary.totalExpectedMinutes))}</td>
      <td class="total-num">${formatExactDecimal(summary.totalEarned)}</td>
      <td class="total-num">${formatExactDecimal(summary.totalAdvances)}</td>
      <td class="total-num">${formatExactDecimal(summary.totalDeductions)}</td>
      <td colspan="2" class="total-row" style="background-color:${netCellBg}; color:${netCellColor};">${escapeHtml(netStatusText)}</td>
    </tr>

    <tr style="height:12pt;"><td colspan="13"></td></tr>

    <tr style="height:26pt;">
      <td colspan="2" class="meta-label">رصيد من الشهر السابق</td>
      <td class="meta-num" style="background-color:${prevBalBg}; color:${prevBalColor};">${formatExactDecimal(previousMonthBalance)}</td>
      <td colspan="2" class="meta-label">راتب الموظف الفعلي</td>
      <td class="meta-num">${formatExactDecimal(actualEmployeeSalary)}</td>
      <td colspan="2" class="meta-label">الراتب الذي تم قبضه</td>
      <td class="meta-num">${formatExactDecimal(paidSalary)}</td>
      <td colspan="2" class="meta-label">المتبقي / مرحّل للشهر التالي</td>
      <td colspan="2" class="meta-num" style="background-color:${remBalBg}; color:${remBalColor};">${formatExactDecimal(remainingOrCarryNextMonth)}</td>
    </tr>
  </table>
</body>
</html>`;

  const normalizedHtml = toWesternDigits(html);
  const blob = new Blob(["\uFEFF" + normalizedHtml], {
    type: "application/vnd.ms-excel;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = toWesternDigits(`attendance-${employeeName.replace(/\s+/g, "_")}-${r.monthKey}.xls`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}


export interface EmployeeLoanAdvanceSummary {
  userId: string;
  monthKey: string;
  totalAdvances: number;
  dayAdvances: number;
  records: DailyAttendanceRecord[];
}

export function computeLoanAdvancesForEmployee(params: {
  userId: string;
  monthKey?: string;
  date?: string;
  records?: DailyAttendanceRecord[];
}): EmployeeLoanAdvanceSummary {
  const targetMonth = params.monthKey ?? currentMonthKey();
  const source = (params.records ?? readAllAttendanceRecords()).filter(
    (r) => r.userId === params.userId && r.date.startsWith(targetMonth),
  );
  const totalAdvances = roundToTwoDecimals(
    source.reduce((sum, r) => sum + (Number(r.advanceAmount) || 0), 0),
  );
  const dayAdvances = params.date
    ? roundToTwoDecimals(
        source
          .filter((r) => r.date === params.date)
          .reduce((sum, r) => sum + (Number(r.advanceAmount) || 0), 0),
      )
    : 0;

  return {
    userId: params.userId,
    monthKey: targetMonth,
    totalAdvances,
    dayAdvances,
    records: source,
  };
}


export function computeLoansAdvancesForEmployee(
  params: Parameters<typeof computeLoanAdvancesForEmployee>[0],
): EmployeeLoanAdvanceSummary {
  return computeLoanAdvancesForEmployee(params);
}
