export type Meridiem = "AM" | "PM";

export type EmployeeShiftType = "morning" | "evening" | "between_shifts";

export type ExportPeriodMode = "worked_only" | "full_month" | "up_to_date" | "date_range";

export interface ExportPeriodFilter {
  mode: ExportPeriodMode;
  /** Used when mode === "up_to_date" (YYYY-MM-DD) */
  upToDate?: string;
  /** Used when mode === "date_range" (YYYY-MM-DD) */
  rangeFrom?: string;
  /** Used when mode === "date_range" (YYYY-MM-DD) */
  rangeTo?: string;
}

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
  /** True when the employee is recorded as on leave / absent with 0 earned pay */
  isLeave?: boolean;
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
  isLeave: boolean;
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

export function isLeaveNote(note: string | undefined): boolean {
  if (!note) return false;
  return /\[leave\]/i.test(note) || /(^|\s)(إجازة|اجازة)(\s|$|\[)/i.test(note.trim());
}

export function isRecordLeave(
  record: Pick<DailyAttendanceRecord, "isLeave" | "note"> | undefined | null,
): boolean {
  if (!record) return false;
  return Boolean(record.isLeave) || isLeaveNote(record.note);
}

export function stripShiftTagFromNote(note: string | undefined): string {
  if (!note) return "";
  return note
    .replace(/\s*\[shift:(morning|evening|between_shifts)\]\s*/g, " ")
    .replace(/\s*\[leave\]\s*/gi, " ")
    .trim();
}

export function composeNoteWithShift(
  note: string | undefined,
  shift: EmployeeShiftType,
  isLeave = false,
): string {
  const cleanText = stripShiftTagFromNote(note);
  const tags: string[] = [`[shift:${shift}]`];
  if (isLeave) tags.push("[leave]");
  return cleanText ? `${cleanText} ${tags.join(" ")}` : tags.join(" ");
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
      const leave = isRecordLeave(rec);
      return {
        ...rec,
        shift,
        isLeave: leave,
        checkIn24: leave ? null : (rec.checkIn24 ?? null),
        checkOut24: leave ? null : (rec.checkOut24 ?? null),
        note: composeNoteWithShift(rec.note, shift, leave),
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

    const leaveFlag =
      patch.isLeave !== undefined
        ? Boolean(patch.isLeave)
        : patch.note !== undefined
          ? isLeaveNote(patch.note)
          : isRecordLeave(existing);

    const rawNote = patch.note !== undefined ? patch.note : existing.note;
    const nextCheckIn = leaveFlag
      ? null
      : patch.checkIn24 !== undefined
        ? patch.checkIn24
        : existing.checkIn24;
    const nextCheckOut = leaveFlag
      ? null
      : patch.checkOut24 !== undefined
        ? patch.checkOut24
        : existing.checkOut24;

    const updated: DailyAttendanceRecord = {
      ...existing,
      ...patch,
      shift: resolvedShift,
      isLeave: leaveFlag,
      dateConfirmed: confirmed,
      dateVerifiedAt: confirmed ? (patch.dateVerifiedAt ?? now) : existing.dateVerifiedAt,
      checkIn24: nextCheckIn,
      checkOut24: nextCheckOut,
      advanceAmount:
        patch.advanceAmount !== undefined ? patch.advanceAmount : existing.advanceAmount,
      deductionAmount:
        patch.deductionAmount !== undefined ? patch.deductionAmount : existing.deductionAmount,
      note: composeNoteWithShift(rawNote, resolvedShift, leaveFlag),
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

  const createdLeave = Boolean(patch.isLeave) || isLeaveNote(patch.note);

  const created: DailyAttendanceRecord = {
    id: `${patch.userId}_${patch.date}`,
    userId: patch.userId,
    date: patch.date,
    shift: createdShift,
    isLeave: createdLeave,
    dateConfirmed: confirmed,
    dateVerifiedAt: confirmed ? now : undefined,
    checkIn24: createdLeave ? null : (patch.checkIn24 ?? null),
    checkOut24: createdLeave ? null : (patch.checkOut24 ?? null),
    advanceAmount: patch.advanceAmount ?? 0,
    deductionAmount: patch.deductionAmount ?? 0,
    note: composeNoteWithShift(patch.note ?? "", createdShift, createdLeave),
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
    const leaveDay = isRecordLeave(rec);
    const workedMinutes = leaveDay ? 0 : computeWorkedMinutes(rec.checkIn24, rec.checkOut24);
    const hasAttendance = !leaveDay && workedMinutes > 0;
    const expectedMinutes = hasAttendance ? rates.expectedDailyMinutes : 0;
    const diffMinutes = hasAttendance ? workedMinutes - expectedMinutes : 0;

    const dayEarnedExact = leaveDay ? 0 : workedMinutes * rates.minuteRate;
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
        isLeave: leaveDay,
        checkIn24: leaveDay ? null : rec.checkIn24,
        checkOut24: leaveDay ? null : rec.checkOut24,
        note: composeNoteWithShift(rec.note, recShift, leaveDay),
      },
      shift: recShift,
      isLeave: leaveDay,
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

export function filterMonthDatesByPeriod(
  monthKey: string,
  daysInMonth: number,
  recordedDates: string[],
  filter?: ExportPeriodFilter,
): string[] {
  const mode: ExportPeriodMode = filter?.mode ?? "worked_only";
  const allMonthDates: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    allMonthDates.push(`${monthKey}-${String(d).padStart(2, "0")}`);
  }

  if (mode === "full_month") {
    return allMonthDates;
  }

  if (mode === "up_to_date") {
    const target = filter?.upToDate && /^\d{4}-\d{2}-\d{2}$/.test(filter.upToDate)
      ? filter.upToDate
      : `${monthKey}-${String(daysInMonth).padStart(2, "0")}`;
    return allMonthDates.filter((dt) => dt <= target);
  }

  if (mode === "date_range") {
    const from = filter?.rangeFrom && /^\d{4}-\d{2}-\d{2}$/.test(filter.rangeFrom)
      ? filter.rangeFrom
      : allMonthDates[0] ?? "";
    const to = filter?.rangeTo && /^\d{4}-\d{2}-\d{2}$/.test(filter.rangeTo)
      ? filter.rangeTo
      : allMonthDates[allMonthDates.length - 1] ?? "";
    const start = from <= to ? from : to;
    const end = from <= to ? to : from;
    return allMonthDates.filter((dt) => dt >= start && dt <= end);
  }

  // Default: "worked_only" -> أيام الحضور الفعلي أو السلف/الخصومات/الإجازات المسجلة فعلياً فقط
  const uniqueRecorded = Array.from(new Set(recordedDates.filter((dt) => dt.startsWith(`${monthKey}-`)))).sort();
  return uniqueRecorded;
}

export function getPeriodLabelArabic(
  monthKey: string,
  filter?: ExportPeriodFilter,
): string {
  const mode: ExportPeriodMode = filter?.mode ?? "worked_only";
  if (mode === "full_month") return `الشهر كامل (${monthKey})`;
  if (mode === "up_to_date") return `حتى تاريخ ${filter?.upToDate || monthKey}`;
  if (mode === "date_range") return `من ${filter?.rangeFrom || "..."} إلى ${filter?.rangeTo || "..."}`;
  return "الأيام الفعلية المسجلة فقط";
}

export function escapeHtml(val: string | number): string {
  return toWesternDigits(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

export async function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  avatarDataUrl?: string | null;
  summary: MonthlyAttendanceSummary;
  periodFilter?: ExportPeriodFilter;
  previousMonthBalance?: number;
  actualEmployeeSalary?: number;
  paidSalary?: number;
  remainingOrCarryNextMonth?: number;
  formatMoney?: (amount: number) => string;
}): Promise<void> {
  const {
    employeeName,
    summary,
    periodFilter,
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
      ? `صافي ليه: ${formatExactDecimal(summary.finalBalance)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(summary.finalBalance))}`;

  // Widened columns so Arabic labels and currency values never clip
  const colWidths = [14, 15, 14, 17, 18, 18, 11, 11, 11, 11, 15, 13, 13, 20, 26];

  type CellSpec = {
    col: number;
    row: number;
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

  // Row 1: Title Banner A1:O1
  addCell(
    0,
    1,
    `كشف الحضور والانصراف واليومية الشهرية — الموظف: ${employeeName} (${getPeriodLabelArabic(r.monthKey, periodFilter)})`,
    "s",
    1,
  );
  addMerge(0, 1, 14, 1);

  // Row 2: Employee & Month
  addCell(0, 2, "اسم الموظف", "s", 2);
  addMerge(0, 2, 2, 2);
  addCell(3, 2, employeeName, "s", 3);
  addMerge(3, 2, 7, 2);
  addCell(8, 2, "الشهر وأيامه", "s", 2);
  addMerge(8, 2, 9, 2);
  addCell(10, 2, `${r.monthKey} — ${r.daysInMonth} يوم${deltaNote}`, "s", 3);
  addMerge(10, 2, 14, 2);

  // Row 3: Base salary, month salary, daily hours
  addCell(0, 3, "المرتب الأساسي (30 يوم)", "s", 2);
  addMerge(0, 3, 2, 3);
  addCell(3, 3, roundToTwoDecimals(r.baseMonthlySalary), "n", 4);
  addCell(4, 3, `مرتب الشهر (${r.daysInMonth} يوم)`, "s", 2);
  addMerge(4, 3, 7, 3);
  addCell(8, 3, roundToTwoDecimals(r.effectiveMonthlySalary), "n", 4);
  addMerge(8, 3, 9, 3);
  addCell(10, 3, "الساعات اليومية", "s", 2);
  addMerge(10, 3, 11, 3);
  addCell(12, 3, `${r.expectedDailyHours} ساعة`, "s", 3);
  addMerge(12, 3, 14, 3);

  // Row 4: Daily rate, hourly rate, net result (wider merge for netStatusText so "صافي عليه:" never clips)
  addCell(0, 4, "أجر اليوم (المرتب ÷ 30)", "s", 2);
  addMerge(0, 4, 2, 4);
  addCell(3, 4, roundToTwoDecimals(r.dailyRate), "n", 4);
  addCell(4, 4, "سعر الساعة", "s", 2);
  addMerge(4, 4, 7, 4);
  addCell(8, 4, roundToTwoDecimals(r.hourlyRate), "n", 4);
  addMerge(8, 4, 9, 4);
  addCell(10, 4, "صافي المستحق", "s", 2);
  addMerge(10, 4, 11, 4);
  addCell(12, 4, netStatusText, "s", summary.finalBalance >= 0 ? 10 : 11);
  addMerge(12, 4, 14, 4);

  // Row 5: Blank separator
  addMerge(0, 5, 14, 5);

  // Rows 6 & 7: Dual-row table header
  const singleCols: Array<{ col: number; label: string }> = [
    { col: 0, label: "اليوم" },
    { col: 1, label: "التاريخ" },
    { col: 2, label: "تأكيد التاريخ" },
    { col: 3, label: "الوردية" },
    { col: 4, label: "وقت الحضور" },
    { col: 5, label: "وقت الانصراف" },
    { col: 10, label: "مستحق اليوم" },
    { col: 11, label: "السلف" },
    { col: 12, label: "الخصم" },
    { col: 13, label: "صافي اليوم" },
    { col: 14, label: "ملاحظات" },
  ];
  for (const sc of singleCols) {
    addCell(sc.col, 6, sc.label, "s", 5);
    addCell(sc.col, 7, "", "s", 5);
    addMerge(sc.col, 6, sc.col, 7);
  }

  addCell(6, 6, "ساعات العمل الفعلي", "s", 5);
  addCell(7, 6, "", "s", 5);
  addMerge(6, 6, 7, 6);
  addCell(6, 7, "س", "s", 5);
  addCell(7, 7, "د", "s", 5);

  addCell(8, 6, "فرق ساعات العمل", "s", 5);
  addCell(9, 6, "", "s", 5);
  addMerge(8, 6, 9, 6);
  addCell(8, 7, "س", "s", 5);
  addCell(9, 7, "د", "s", 5);

  const sortedExisting = [...summary.rows].sort((a, b) => a.record.date.localeCompare(b.record.date));
  const recByDate = new Map<string, ComputedDayRow>();
  for (const rRow of sortedExisting) {
    recByDate.set(rRow.record.date, rRow);
  }

  const targetDates = filterMonthDatesByPeriod(
    r.monthKey,
    r.daysInMonth,
    sortedExisting.map((item) => item.record.date),
    periodFilter,
  );

  let currentRow = 8;
  targetDates.forEach((dateStr, idx) => {
    const existingRow = recByDate.get(dateStr);
    const rowStyle = idx % 2 === 1 ? 6 : 0;
    const isLeaveDay = Boolean(existingRow?.isLeave);

    const workedMinutes = existingRow && !isLeaveDay ? existingRow.workedMinutes : 0;
    const diffMinutes = existingRow && !isLeaveDay ? existingRow.diffMinutes : 0;
    const workedSplit = splitMinutesToHoursAndMinutes(workedMinutes);
    const diffSplit = splitMinutesToHoursAndMinutes(diffMinutes);
    const dayEarnedVal = existingRow && !isLeaveDay ? roundToTwoDecimals(existingRow.dayEarned) : 0;
    const advanceVal = existingRow ? roundToTwoDecimals(existingRow.record.advanceAmount || 0) : 0;
    const deductionVal = existingRow ? roundToTwoDecimals(existingRow.record.deductionAmount || 0) : 0;
    const dayNetVal = existingRow
      ? roundToTwoDecimals(existingRow.dayNet ?? existingRow.runningBalance)
      : 0;

    const balanceText =
      dayNetVal >= 0
        ? `ليه ${formatExactDecimal(dayNetVal)}`
        : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
    const weekday = formatWeekdayArabic(dateStr) || "—";
    const dateStatus = existingRow
      ? existingRow.record.dateConfirmed !== false
        ? "مؤكد"
        : "غير مؤكد"
      : "—";
    const rowShiftLabel = existingRow ? getEmployeeShiftLabel(existingRow.shift) : "—";
    const checkInLabel = isLeaveDay
      ? "إجازة"
      : existingRow?.record.checkIn24
        ? formatTime24ToArabic12h(existingRow.record.checkIn24)
        : "—";
    const checkOutLabel = isLeaveDay
      ? "إجازة"
      : existingRow?.record.checkOut24
        ? formatTime24ToArabic12h(existingRow.record.checkOut24)
        : "—";
    const rawCleanNote = existingRow ? stripShiftTagFromNote(existingRow.record.note) : "";
    const noteText = isLeaveDay
      ? rawCleanNote
        ? `إجازة — ${rawCleanNote}`
        : "إجازة (بدون أجر)"
      : rawCleanNote;

    addCell(0, currentRow, weekday, "s", rowStyle);
    addCell(1, currentRow, dateStr, "s", rowStyle);
    addCell(2, currentRow, dateStatus, "s", rowStyle);
    addCell(3, currentRow, rowShiftLabel, "s", rowStyle);
    addCell(4, currentRow, checkInLabel, "s", rowStyle);
    addCell(5, currentRow, checkOutLabel, "s", rowStyle);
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
    addCell(10, currentRow, dayEarnedVal, "n", 7);
    addCell(11, currentRow, advanceVal, "n", 7);
    addCell(12, currentRow, deductionVal, "n", 7);
    addCell(13, currentRow, balanceText, "s", dayNetVal >= 0 ? 10 : 11);
    addCell(14, currentRow, noteText, "s", isLeaveDay ? 12 : rowStyle);
    currentRow++;
  });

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

  const cellMap = new Map<string, CellSpec>();
  for (const c of cells) {
    cellMap.set(`${c.col}:${c.row}`, c);
  }
  for (const mRef of merges) {
    const match = mRef.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
    if (!match) continue;
    const cStart = match[1]!.split("").reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
    const rStart = Number(match[2]);
    const cEnd = match[3]!.split("").reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
    const rEnd = Number(match[4]);
    const anchor = cellMap.get(`${cStart}:${rStart}`);
    const baseStyle = anchor?.style ?? 0;
    for (let rr = rStart; rr <= rEnd; rr++) {
      for (let cc = cStart; cc <= cEnd; cc++) {
        const key = `${cc}:${rr}`;
        if (!cellMap.has(key)) {
          cellMap.set(key, { col: cc, row: rr, val: "", type: "s", style: baseStyle });
        }
      }
    }
  }

  const maxRow = settleRow;
  const sheetRowsXml: string[] = [];
  for (let rIdx = 1; rIdx <= maxRow; rIdx++) {
    const rCells: CellSpec[] = [];
    for (let cIdx = 0; cIdx < 15; cIdx++) {
      const existing = cellMap.get(`${cIdx}:${rIdx}`);
      if (existing) {
        rCells.push(existing);
      } else if (rIdx === 5 || rIdx === sepRow) {
        rCells.push({ col: cIdx, row: rIdx, val: "", type: "s", style: 0 });
      }
    }
    rCells.sort((a, b) => a.col - b.col);

    let htAttr = ' ht="25" customHeight="1"';
    if (rIdx === 1) htAttr = ' ht="36" customHeight="1"';
    else if (rIdx >= 2 && rIdx <= 4) htAttr = ' ht="28" customHeight="1"';
    else if (rIdx === 5 || rIdx === sepRow) htAttr = ' ht="12" customHeight="1"';
    else if (rIdx === 6 || rIdx === 7) htAttr = ' ht="27" customHeight="1"';
    else if (rIdx === currentRow || rIdx === settleRow) htAttr = ' ht="30" customHeight="1"';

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

  const worksheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView rightToLeft="1" showGridLines="1" workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="25"/>
  <cols>${colsXml}</cols>
  <sheetData>${sheetRowsXml.join("")}</sheetData>
  ${mergesXml}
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

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="7">
    <font><sz val="10"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF1E3A5F"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FF047857"/><name val="Tahoma"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Tahoma"/><family val="2"/></font>
  </fonts>
  <fills count="9">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F4C81"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDBEAFE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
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
  <cellXfs count="14">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="3" fillId="4" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="7" borderId="2" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="7" borderId="2" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="5" fillId="4" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="3" borderId="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="8" borderId="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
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
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportAdvancesOnlyReport(params: {
  employeeName: string;
  monthKey: string;
  daysInMonth: number;
  rows: Array<{
    date: string;
    advanceAmount: number;
    note?: string;
    isLeave?: boolean;
  }>;
  periodFilter?: ExportPeriodFilter;
  format?: "excel" | "html";
}): void {
  const { employeeName, monthKey, daysInMonth, rows, periodFilter, format = "html" } = params;
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const dates = filterMonthDatesByPeriod(
    monthKey,
    daysInMonth,
    rows.filter((r) => roundToTwoDecimals(r.advanceAmount) > 0).map((r) => r.date),
    periodFilter,
  );

  // For advance-only report in default mode, show only days that actually have an advance > 0
  const effectiveDates =
    !periodFilter || periodFilter.mode === "worked_only"
      ? dates.filter((dt) => roundToTwoDecimals(byDate.get(dt)?.advanceAmount ?? 0) > 0)
      : dates;

  const entries = effectiveDates.map((dt) => {
    const item = byDate.get(dt);
    const adv = roundToTwoDecimals(item?.advanceAmount ?? 0);
    const cleanNote = stripShiftTagFromNote(item?.note);
    return {
      date: dt,
      weekday: formatWeekdayArabic(dt) || "—",
      advance: adv,
      note: cleanNote || (item?.isLeave ? "إجازة" : "سلفة يومية"),
    };
  });

  const totalAdv = roundToTwoDecimals(entries.reduce((acc, e) => acc + e.advance, 0));

  if (format === "excel") {
    const csvLines = [
      "\uFEFFالتاريخ,اليوم,الموظف,قيمة السلفة,ملاحظات",
      ...entries.map(
        (e) =>
          `"${toWesternDigits(e.date)}","${e.weekday}","${employeeName}","${formatExactDecimal(e.advance)}","${e.note.replace(/"/g, '""')}"`,
      ),
      `"الإجمالي","","${employeeName}","${formatExactDecimal(totalAdv)}","عدد الأيام: ${entries.length}"`,
    ];
    const blob = new Blob([csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = toWesternDigits(`advances-${employeeName.replace(/\s+/g, "_")}-${monthKey}.csv`);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }

  const rowsHtml =
    entries.length === 0
      ? `<tr><td colspan="4" style="padding:14px;color:#64748b;">لا توجد سلف مسجلة في هذه الفترة</td></tr>`
      : entries
          .map(
            (e) => `<tr>
              <td dir="ltr">${escapeHtml(e.date)}</td>
              <td>${escapeHtml(e.weekday)}</td>
              <td dir="ltr" style="font-weight:bold;color:#0f4c81;">${escapeHtml(formatExactDecimal(e.advance))}</td>
              <td>${escapeHtml(e.note)}</td>
            </tr>`,
          )
          .join("");

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>تقرير السلف — ${escapeHtml(employeeName)} (${escapeHtml(monthKey)})</title>
  <style>
    body { font-family: Tahoma, Arial, sans-serif; margin: 20px; background: #f8fafc; color: #0f172a; }
    .card { max-width: 780px; margin: auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 18px; }
    h1 { margin: 0 0 6px; font-size: 18px; color: #1e3a5f; }
    .sub { font-size: 12.5px; color: #475569; margin-bottom: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; }
    th { background: #0f4c81; color: #fff; }
    tfoot td { background: #dbeafe; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <div class="card">
    <h1>تقرير السلف — ${escapeHtml(employeeName)}</h1>
    <div class="sub">الشهر: ${escapeHtml(monthKey)} | الفترة: ${escapeHtml(getPeriodLabelArabic(monthKey, periodFilter))}</div>
    <table>
      <thead>
        <tr>
          <th>التاريخ</th>
          <th>اليوم</th>
          <th>قيمة السلفة</th>
          <th>ملاحظات</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
      <tfoot>
        <tr>
          <td colspan="2">إجمالي السلف (${toWesternDigits(entries.length)} يوم)</td>
          <td dir="ltr">${escapeHtml(formatExactDecimal(totalAdv))}</td>
          <td>سلف فقط</td>
        </tr>
      </tfoot>
    </table>
  </div>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = toWesternDigits(`advances-${employeeName.replace(/\s+/g, "_")}-${monthKey}.html`);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
