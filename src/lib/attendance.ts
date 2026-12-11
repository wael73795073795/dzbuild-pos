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

export interface EmployeeLoanAdvanceSummary {
  userId: string;
  monthKey: string;
  totalAdvances: number;
  dayAdvances: number;
  records: DailyAttendanceRecord[];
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

export function toWesternDigits(value: string | number): string {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianDigits.indexOf(d)));
}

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

export function splitMinutesToHoursAndMinutes(totalMinutes: number): {
  hoursValue: number;
  minutesValue: number;
  hoursLabel: string;
  minutesLabel: string;
} {
  const sign = totalMinutes < 0 ? -1 : 1;
  const abs = Math.abs(Math.round(totalMinutes || 0));
  const h = Math.floor(abs / 60) * sign;
  const m = (abs % 60) * sign;
  return {
    hoursValue: h,
    minutesValue: m,
    hoursLabel: toWesternDigits(`${h} س`),
    minutesLabel: toWesternDigits(`${m} د`),
  };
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

  const baseMonthlySalary = monthlySalary && monthlySalary > 0 ? minorToMajorMoney(monthlySalary) : 0;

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

export function escapeHtml(val: string | number): string {
  return toWesternDigits(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

function crc32Table(): Uint32Array {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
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
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // STORE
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

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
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

function dataUrlToPngBytes(dataUrl: string): Uint8Array | null {
  try {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return null;
    const base64 = dataUrl.slice(commaIdx + 1);
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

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

  const resolvedAvatarSrc = await prepareExcelAvatarPng(avatarDataUrl, employeeName, 140);
  const pngBytes = resolvedAvatarSrc ? dataUrlToPngBytes(resolvedAvatarSrc) : null;

  const deltaNote =
    r.daysDeltaFrom30 > 0
      ? ` (+${r.daysDeltaFrom30} يوم إضافي)`
      : r.daysDeltaFrom30 < 0
        ? ` (${r.daysDeltaFrom30} يوم عن 30)`
        : " (شهر قياسي 30 يوم)";

  const netStatusText =
    summary.finalBalance >= 0
      ? `صافي ليه: ${formatExactDecimal(summary.finalBalance)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(summary.finalBalance))}`;

  // 15 columns (A..O) in RTL order:
  // A(0): اليوم
  // B(1): التاريخ
  // C(2): تأكيد التاريخ
  // D(3): الوردية
  // E(4): وقت الحضور
  // F(5): وقت الانصراف
  // G(6): الفعلي (س) [شمال]
  // H(7): الفعلي (د) [يمين]
  // I(8): الفرق (س) [شمال]
  // J(9): الفرق (د) [يمين]
  // K(10): مستحق اليوم
  // L(11): السلف
  // M(12): الخصم
  // N(13): صافي اليوم
  // O(14): ملاحظات
  const colWidths = [13, 14, 13, 16, 17, 17, 11, 11, 11, 11, 14, 12, 12, 18, 22];

  // Style indices:
  // 0: normal data cell (center)
  // 1: title banner
  // 2: meta label
  // 3: meta value
  // 4: meta number
  // 5: table header
  // 6: zebra data cell
  // 7: number cell (#,##0.00)
  // 8: total row text
  // 9: total row number
  // 10: positive / emerald highlight
  // 11: negative / danger highlight
  // 12: avatar frame cell

  type CellSpec = {
    col: number;
    row: number; // 1-based
    val: string | number;
    type: "s" | "n";
    style: number;
  };

  const cells: CellSpec[] = [];
  const merges: string[] = [];

  const addCell = (
    col: number,
    row: number,
    val: string | number,
    type: "s" | "n",
    style: number,
  ) => {
    cells.push({ col, row, val, type, style });
  };

  const addMerge = (c1: number, r1: number, c2: number, r2: number) => {
    merges.push(`${colLetter(c1)}${r1}:${colLetter(c2)}${r2}`);
  };

  // Row 1: Banner A1:O1
  addCell(
    0,
    1,
    `كشف الحضور والانصراف واليومية الشهرية — الموظف: ${employeeName}`,
    "s",
    1,
  );
  addMerge(0, 1, 14, 1);

  // Rows 2..4: Avatar on A2:B4, metadata on C..O
  addCell(0, 2, "", "s", 12);
  addMerge(0, 2, 1, 4);

  // Row 2
  addCell(2, 2, "اسم الموظف", "s", 2);
  addMerge(2, 2, 3, 2);
  addCell(4, 2, employeeName, "s", 3);
  addMerge(4, 2, 7, 2);
  addCell(8, 2, "الشهر وأيامه", "s", 2);
  addMerge(8, 2, 9, 2);
  addCell(10, 2, `${r.monthKey} — ${r.daysInMonth} يوم${deltaNote}`, "s", 3);
  addMerge(10, 2, 14, 2);

  // Row 3
  addCell(2, 3, "المرتب الأساسي (30 يوم)", "s", 2);
  addMerge(2, 3, 3, 3);
  addCell(4, 3, roundToTwoDecimals(r.baseMonthlySalary), "n", 4);
  addCell(5, 3, `مرتب الشهر (${r.daysInMonth} يوم)`, "s", 2);
  addMerge(5, 3, 7, 3);
  addCell(8, 3, roundToTwoDecimals(r.effectiveMonthlySalary), "n", 4);
  addMerge(8, 3, 9, 3);
  addCell(10, 3, "الساعات اليومية", "s", 2);
  addMerge(10, 3, 11, 3);
  addCell(12, 3, `${r.expectedDailyHours} ساعة`, "s", 3);
  addMerge(12, 3, 14, 3);

  // Row 4
  addCell(2, 4, "أجر اليوم (المرتب ÷ 30)", "s", 2);
  addMerge(2, 4, 3, 4);
  addCell(4, 4, roundToTwoDecimals(r.dailyRate), "n", 4);
  addCell(5, 4, "سعر الساعة", "s", 2);
  addMerge(5, 4, 7, 4);
  addCell(8, 4, roundToTwoDecimals(r.hourlyRate), "n", 4);
  addMerge(8, 4, 9, 4);
  addCell(10, 4, "صافي المستحق", "s", 2);
  addMerge(10, 4, 11, 4);
  addCell(12, 4, netStatusText, "s", summary.finalBalance >= 0 ? 10 : 11);
  addMerge(12, 4, 14, 4);

  // Row 5: Blank separator
  addMerge(0, 5, 14, 5);

  // Row 6: Table headers (15 columns)
  const headers = [
    "اليوم",
    "التاريخ",
    "تأكيد التاريخ",
    "الوردية",
    "وقت الحضور",
    "وقت الانصراف",
    "الفعلي (س)",
    "الفعلي (د)",
    "الفرق (س)",
    "الفرق (د)",
    "مستحق اليوم",
    "السلف",
    "الخصم",
    "صافي اليوم",
    "ملاحظات",
  ];
  headers.forEach((hText, idx) => {
    addCell(idx, 6, hText, "s", 5);
  });

  const sortedRows = [...summary.rows].sort((a, b) => a.record.date.localeCompare(b.record.date));
  let currentRow = 7;

  sortedRows.forEach((row, idx) => {
    const rowStyle = idx % 2 === 1 ? 6 : 0;
    const workedSplit = splitMinutesToHoursAndMinutes(row.workedMinutes);
    const diffSplit = splitMinutesToHoursAndMinutes(row.diffMinutes);
    const dayNetVal = roundToTwoDecimals(row.dayNet ?? row.runningBalance);
    const balanceText =
      dayNetVal >= 0
        ? `ليه ${formatExactDecimal(dayNetVal)}`
        : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
    const weekday = formatWeekdayArabic(row.record.date) || "—";
    const dateStatus = row.record.dateConfirmed !== false ? "مؤكد" : "غير مؤكد";
    const rowShiftLabel = getEmployeeShiftLabel(row.shift);
    const cleanNote = stripShiftTagFromNote(row.record.note);

    addCell(0, currentRow, weekday, "s", rowStyle);
    addCell(1, currentRow, row.record.date, "s", rowStyle);
    addCell(2, currentRow, dateStatus, "s", rowStyle);
    addCell(3, currentRow, rowShiftLabel, "s", rowStyle);
    addCell(4, currentRow, formatTime24ToArabic12h(row.record.checkIn24), "s", rowStyle);
    addCell(5, currentRow, formatTime24ToArabic12h(row.record.checkOut24), "s", rowStyle);
    addCell(6, currentRow, workedSplit.hoursLabel, "s", rowStyle);
    addCell(7, currentRow, workedSplit.minutesLabel, "s", rowStyle);
    addCell(
      8,
      currentRow,
      diffSplit.hoursLabel,
      "s",
      diffSplit.hoursValue > 0 ? 10 : diffSplit.hoursValue < 0 ? 11 : rowStyle,
    );
    addCell(
      9,
      currentRow,
      diffSplit.minutesLabel,
      "s",
      diffSplit.minutesValue > 0 ? 10 : diffSplit.minutesValue < 0 ? 11 : rowStyle,
    );
    addCell(10, currentRow, roundToTwoDecimals(row.dayEarned), "n", 7);
    addCell(11, currentRow, roundToTwoDecimals(row.record.advanceAmount), "n", 7);
    addCell(12, currentRow, roundToTwoDecimals(row.record.deductionAmount), "n", 7);
    addCell(13, currentRow, balanceText, "s", dayNetVal >= 0 ? 10 : 11);
    addCell(14, currentRow, cleanNote, "s", rowStyle);
    currentRow++;
  });

  // Totals row
  const totalWorkedSplit = splitMinutesToHoursAndMinutes(summary.totalWorkedMinutes);
  const totalDiffMinutes = summary.totalWorkedMinutes - summary.totalExpectedMinutes;
  const totalDiffSplit = splitMinutesToHoursAndMinutes(totalDiffMinutes);

  addCell(0, currentRow, "الإجمالي الشهري", "s", 8);
  addMerge(0, currentRow, 5, currentRow);
  addCell(6, currentRow, totalWorkedSplit.hoursLabel, "s", 8);
  addCell(7, currentRow, totalWorkedSplit.minutesLabel, "s", 8);
  addCell(8, currentRow, totalDiffSplit.hoursLabel, "s", 8);
  addCell(9, currentRow, totalDiffSplit.minutesLabel, "s", 8);
  addCell(10, currentRow, roundToTwoDecimals(summary.totalEarned), "n", 9);
  addCell(11, currentRow, roundToTwoDecimals(summary.totalAdvances), "n", 9);
  addCell(12, currentRow, roundToTwoDecimals(summary.totalDeductions), "n", 9);
  addCell(13, currentRow, netStatusText, "s", summary.finalBalance >= 0 ? 10 : 11);
  addMerge(13, currentRow, 14, currentRow);

  // Separator + Settlement summary row
  const sepRow = currentRow + 1;
  addMerge(0, sepRow, 14, sepRow);

  const settleRow = currentRow + 2;
  addCell(0, settleRow, "رصيد من الشهر السابق", "s", 2);
  addMerge(0, settleRow, 1, settleRow);
  addCell(2, settleRow, roundToTwoDecimals(previousMonthBalance), "n", previousMonthBalance >= 0 ? 10 : 11);
  addCell(3, settleRow, "راتب الموظف الفعلي", "s", 2);
  addMerge(3, settleRow, 4, settleRow);
  addCell(5, settleRow, roundToTwoDecimals(actualEmployeeSalary), "n", 4);
  addMerge(5, settleRow, 6, settleRow);
  addCell(7, settleRow, "الراتب الذي تم قبضه", "s", 2);
  addMerge(7, settleRow, 9, settleRow);
  addCell(10, settleRow, roundToTwoDecimals(paidSalary), "n", 4);
  addCell(11, settleRow, "المتبقي / مرحّل للشهر التالي", "s", 2);
  addMerge(11, settleRow, 12, settleRow);
  addCell(
    13,
    settleRow,
    roundToTwoDecimals(remainingOrCarryNextMonth),
    "n",
    remainingOrCarryNextMonth >= 0 ? 10 : 11,
  );
  addMerge(13, settleRow, 14, settleRow);

  // Group cells by row
  const rowMap = new Map<number, CellSpec[]>();
  for (const c of cells) {
    const arr = rowMap.get(c.row) ?? [];
    arr.push(c);
    rowMap.set(c.row, arr);
  }

  const maxRow = settleRow;
  const sheetRowsXml: string[] = [];
  for (let rIdx = 1; rIdx <= maxRow; rIdx++) {
    const rCells = (rowMap.get(rIdx) ?? []).sort((a, b) => a.col - b.col);
    let htAttr = ' ht="24" customHeight="1"';
    if (rIdx === 1) htAttr = ' ht="34" customHeight="1"';
    else if (rIdx >= 2 && rIdx <= 4) htAttr = ' ht="26" customHeight="1"';
    else if (rIdx === 5 || rIdx === sepRow) htAttr = ' ht="12" customHeight="1"';
    else if (rIdx === 6) htAttr = ' ht="30" customHeight="1"';
    else if (rIdx === currentRow || rIdx === settleRow) htAttr = ' ht="28" customHeight="1"';

    const cXml = rCells
      .map((c) => {
        const ref = `${colLetter(c.col)}${c.row}`;
        if (c.type === "n" && typeof c.val === "number") {
          return `<c r="${ref}" s="${c.style}"><v>${c.val}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${c.style}"><is><t>${xmlEscape(c.val)}</t></is></c>`;
      })
      .join("");
    sheetRowsXml.push(`<row r="${rIdx}"${htAttr}>${cXml}</row>`);
  }

  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`,
    )
    .join("");

  const mergesXml =
    merges.length > 0
      ? `<mergeCells count="${merges.length}">${merges
          .map((ref) => `<mergeCell ref="${ref}"/>`)
          .join("")}</mergeCells>`
      : "";

  const hasImage = Boolean(pngBytes && pngBytes.length > 0);

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
           xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews>
    <sheetView rightToLeft="1" showGridLines="1" workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="24"/>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml.join("")}</sheetData>
  ${mergesXml}
  ${hasImage ? `<drawing r:id="rId1"/>` : ""}
</worksheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${hasImage ? `<Default Extension="png" ContentType="image/png"/>` : ""}
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${hasImage ? `<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-vnd.drawing+xml"/>` : ""}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="كشف الحضور والمرتب" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const sheetRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`;

  const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
           xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
           xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor editAs="oneCell">
    <xdr:from>
      <xdr:col>0</xdr:col>
      <xdr:colOff>120000</xdr:colOff>
      <xdr:row>1</xdr:row>
      <xdr:rowOff>80000</xdr:rowOff>
    </xdr:from>
    <xdr:to>
      <xdr:col>2</xdr:col>
      <xdr:colOff>-120000</xdr:colOff>
      <xdr:row>4</xdr:row>
      <xdr:rowOff>-80000</xdr:rowOff>
    </xdr:to>
    <xdr:pic>
      <xdr:nvPicPr>
        <xdr:cNvPr id="2" name="EmployeeAvatar"/>
        <xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr>
      </xdr:nvPicPr>
      <xdr:blipFill>
        <a:blip r:embed="rId1"/>
        <a:stretch><a:fillRect/></a:stretch>
      </xdr:blipFill>
      <xdr:spPr>
        <a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>
        <a:ln w="19050"><a:solidFill><a:srgbClr val="1E3A5F"/></a:solidFill></a:ln>
      </xdr:spPr>
    </xdr:pic>
    <xdr:clientData/>
  </xdr:twoCellAnchor>
</xdr:wsDr>`;

  const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/avatar.png"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="10"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Tahoma"/><family val="2"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="thin"><color rgb="FF94A3B8"/></top>
      <bottom style="thin"><color rgb="FF94A3B8"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="medium"><color rgb="FF1E3A5F"/></top>
      <bottom style="medium"><color rgb="FF1E3A5F"/></bottom>
    </border>
  </borders>
  <cellXfs count="13">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="3" fillId="4" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="2" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="7" borderId="2" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="4" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const enc = new TextEncoder();
  const zipEntries: Array<{ name: string; data: Uint8Array }> = [
    { name: "[Content_Types].xml", data: enc.encode(contentTypesXml) },
    { name: "_rels/.rels", data: enc.encode(rootRelsXml) },
    { name: "xl/workbook.xml", data: enc.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(workbookRelsXml) },
    { name: "xl/styles.xml", data: enc.encode(stylesXml) },
    { name: "xl/worksheets/sheet1.xml", data: enc.encode(worksheetXml) },
  ];

  if (hasImage && pngBytes) {
    zipEntries.push(
      { name: "xl/worksheets/_rels/sheet1.xml.rels", data: enc.encode(sheetRelsXml) },
      { name: "xl/drawings/drawing1.xml", data: enc.encode(drawingXml) },
      { name: "xl/drawings/_rels/drawing1.xml.rels", data: enc.encode(drawingRelsXml) },
      { name: "xl/media/avatar.png", data: pngBytes },
    );
  }

  const zipBytes = buildStoredZip(zipEntries);
  const blob = new Blob([zipBytes as unknown as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = toWesternDigits(`attendance-${employeeName.replace(/\s+/g, "_")}-${r.monthKey}.xlsx`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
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

export function computeLoansAdvancesForEmployee(params: {
  userId: string;
  monthKey?: string;
  date?: string;
  records?: DailyAttendanceRecord[];
}): EmployeeLoanAdvanceSummary {
  return computeLoanAdvancesForEmployee(params);
}

export function computeStaffAdvancesForEmployee(params: {
  userId: string;
  monthKey?: string;
  date?: string;
  records?: DailyAttendanceRecord[];
}): EmployeeLoanAdvanceSummary {
  return computeLoanAdvancesForEmployee(params);
}

export function computeLiveAdvancesForEmployee(
  input:
    | string
    | {
        userId: string;
        monthKey?: string;
        date?: string;
        records?: DailyAttendanceRecord[];
      },
): number {
  const params = typeof input === "string" ? { userId: input } : input;
  const summary = computeLoanAdvancesForEmployee(params);
  return summary.totalAdvances;
}
