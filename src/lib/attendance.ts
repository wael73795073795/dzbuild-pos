// Unified Attendance & Advances Helper Module (src/lib/attendance.ts)
// Shared bridge connecting StaffPage (Attendance & Payroll section) and ReportView (Advances Report section)

export const ATTENDANCE_RECORDS_STORAGE_KEY = "dzbuild_staff_attendance_records_v1";
export const ATTENDANCE_DAILY_HOURS_KEY = "dzbuild_staff_daily_hours_v1";
export const ATTENDANCE_DATA_CHANGED_EVENT = "dzbuild:attendance-data-changed";
export const ATTENDANCE_UPDATED_EVENT = "dzbuild:attendance-updated";

export type Meridiem = "AM" | "PM";
export type ExportPeriodMode = "worked_only" | "full_month" | "up_to_date" | "date_range";

export interface ExportPeriodFilter {
  mode: ExportPeriodMode;
  upToDate?: string;
  rangeFrom?: string;
  rangeTo?: string;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  date: string;
  dateConfirmed?: boolean;
  shift?: "morning" | "evening" | "between_shifts";
  isLeave?: boolean;
  checkIn24: string | null;
  checkOut24: string | null;
  advanceAmount: number;
  deductionAmount: number;
  note?: string;
}

export interface AttendanceRowComputed {
  record: AttendanceRecord;
  isLeave: boolean;
  workedMinutes: number;
  expectedMinutes: number;
  diffMinutes: number;
  dayEarned: number;
  dayNet: number;
  runningBalance: number;
}

export interface MonthRates {
  monthKey: string;
  daysInMonth: number;
  daysDeltaFrom30: number;
  expectedDailyHours: number;
  baseMonthlySalary: number;
  effectiveMonthlySalary: number;
  dailyRate: number;
  hourlyRate: number;
}

export interface MonthlyAttendanceSheet {
  userId: string;
  monthKey: string;
  rates: MonthRates;
  rows: AttendanceRowComputed[];
  totalWorkedMinutes: number;
  totalExpectedMinutes: number;
  totalEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  finalBalance: number;
}

export function toWesternDigits(value: string): string {
  const arabicIndic = "٠١٢٣٤٥٦٧٨٩";
  const easternArabic = "۰۱۲۳۴۵۶۷۸۹";
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String(arabicIndic.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(easternArabic.indexOf(d)));
}

export function roundToTwoDecimals(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function formatExactDecimal(n: number): string {
  const rounded = roundToTwoDecimals(n);
  return rounded.toFixed(2);
}

export function todayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function currentMonthKey(): string {
  return todayDateString().slice(0, 7);
}

export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

export function formatWeekdayArabic(isoDate: string): string {
  const m = String(isoDate ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const names = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
  return names[dt.getDay()] ?? "";
}

export function formatReadableDateArabic(isoDate: string): string {
  const wd = formatWeekdayArabic(isoDate);
  return wd ? `${wd} ${isoDate}` : isoDate;
}

export function inspectAttendanceDate(dateStr: string, confirmed: boolean): {
  validFormat: boolean;
  isToday: boolean;
  isTrusted: boolean;
  warningMessage: string | null;
} {
  const validFormat = /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
  const isToday = dateStr === todayDateString();
  if (!validFormat) {
    return { validFormat: false, isToday: false, isTrusted: false, warningMessage: "صيغة التاريخ غير صحيحة" };
  }
  const isTrusted = isToday || confirmed;
  return {
    validFormat: true,
    isToday,
    isTrusted,
    warningMessage: isTrusted ? null : "التاريخ يختلف عن تاريخ اليوم ويحتاج تأكيداً",
  };
}

export function readAllAttendanceRecords(): AttendanceRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_RECORDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed as AttendanceRecord[];
  } catch {
    return [];
  }
}

export function writeAllAttendanceRecords(records: AttendanceRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ATTENDANCE_RECORDS_STORAGE_KEY, JSON.stringify(records));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
    window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function computeLiveAdvancesForEmployee(userId: string): number {
  const records = readAllAttendanceRecords();
  let total = 0;
  for (const r of records) {
    if (r.userId === userId) {
      total = roundToTwoDecimals(total + (Number(r.advanceAmount) || 0));
    }
  }
  return total;
}

export function computeUsedAdvancesForEmployee(userId: string): number {
  return computeLiveAdvancesForEmployee(userId);
}

export function upsertAttendanceRecord(
  input: Omit<AttendanceRecord, "id"> & { id?: string },
): AttendanceRecord[] {
  const all = readAllAttendanceRecords();
  const id = input.id ?? `${input.userId}__${input.date}`;
  const idx = all.findIndex((r) => r.userId === input.userId && r.date === input.date);
  const record: AttendanceRecord = {
    id,
    userId: input.userId,
    date: input.date,
    dateConfirmed: input.dateConfirmed !== false,
    shift: input.shift,
    isLeave: Boolean(input.isLeave),
    checkIn24: input.checkIn24 ?? null,
    checkOut24: input.checkOut24 ?? null,
    advanceAmount: roundToTwoDecimals(Number(input.advanceAmount) || 0),
    deductionAmount: roundToTwoDecimals(Number(input.deductionAmount) || 0),
    note: input.note ?? "",
  };
  const next = idx >= 0 ? all.map((r, i) => (i === idx ? record : r)) : [...all, record];
  writeAllAttendanceRecords(next);
  return next;
}

export function deleteAttendanceRecord(recordId: string): AttendanceRecord[] {
  const next = readAllAttendanceRecords().filter((r) => r.id !== recordId);
  writeAllAttendanceRecords(next);
  return next;
}

export function getEmployeeDailyHours(userId: string): number {
  if (typeof window === "undefined") return 8;
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_DAILY_HOURS_KEY);
    if (!raw) return 8;
    const map = JSON.parse(raw) as Record<string, number>;
    const v = Number(map[userId]);
    return Number.isFinite(v) && v > 0 && v <= 24 ? v : 8;
  } catch {
    return 8;
  }
}

export function setEmployeeDailyHours(userId: string, hours: number): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_DAILY_HOURS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    map[userId] = hours;
    window.localStorage.setItem(ATTENDANCE_DAILY_HOURS_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function isRecordLeave(rec?: AttendanceRecord | null): boolean {
  if (!rec) return false;
  return Boolean(rec.isLeave || (rec.note && rec.note.includes("[leave:true]")));
}

export function stripShiftTagFromNote(note?: string): string {
  return String(note ?? "")
    .replace(/\[shift:(morning|evening|between_shifts)\]/g, "")
    .replace(/\[leave:true\]/g, "")
    .trim();
}

export function composeNoteWithShift(
  note: string,
  shift: "morning" | "evening" | "between_shifts",
  isLeave?: boolean,
): string {
  const clean = stripShiftTagFromNote(note);
  const tags = `[shift:${shift}]${isLeave ? "[leave:true]" : ""}`;
  return clean ? `${clean} ${tags}` : tags;
}

export function decimalAndMeridiemTo24h(raw: string, meridiem: Meridiem): string | null {
  const s = toWesternDigits(raw).trim().replace(":", ".").replace(",", ".");
  if (!s) return null;
  const parts = s.split(".");
  const h = Number(parts[0]);
  if (!Number.isFinite(h) || h < 1 || h > 12) return null;
  const minRaw = parts[1] ?? "0";
  const m = minRaw.length === 1 ? Number(minRaw) * 10 : Number(minRaw.slice(0, 2));
  if (!Number.isFinite(m) || m < 0 || m > 59) return null;
  let hour24 = h % 12;
  if (meridiem === "PM") hour24 += 12;
  return `${String(hour24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function time24hToDecimalAndMeridiem(time24: string | null): {
  decimalText: string;
  meridiem: Meridiem;
} {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) {
    return { decimalText: "", meridiem: "AM" };
  }
  const [hStr, mStr] = time24.split(":");
  const h24 = Number(hStr);
  const m = Number(mStr);
  const meridiem: Meridiem = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const decimalText = m === 0 ? String(h12) : `${h12}.${String(m).padStart(2, "0")}`;
  return { decimalText, meridiem };
}

export function parseTime24ToMinutes(time24: string | null): number | null {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return null;
  const [h, m] = time24.split(":").map(Number);
  return h! * 60 + m!;
}

export function splitMinutesToHoursAndMinutes(totalMinutes: number): {
  hoursValue: number;
  minutesValue: number;
  hoursLabel: string;
  minutesLabel: string;
} {
  const sign = totalMinutes < 0 ? -1 : 1;
  const abs = Math.abs(Math.round(totalMinutes));
  const h = Math.floor(abs / 60) * sign;
  const m = (abs % 60) * sign;
  return {
    hoursValue: h,
    minutesValue: m,
    hoursLabel: `${h}`,
    minutesLabel: `${m}`,
  };
}

export function calculateMonthRates(
  monthlySalary: number | null,
  expectedDailyHours: number,
  monthKey: string,
): MonthRates {
  const [yStr, mStr] = monthKey.split("-");
  const year = Number(yStr) || new Date().getFullYear();
  const month = Number(mStr) || 1;
  const daysInMonth = getDaysInMonth(year, month);
  const baseMonthlySalary = roundToTwoDecimals(Number(monthlySalary) || 0);
  const dailyRate = roundToTwoDecimals(baseMonthlySalary / 30);
  const effectiveMonthlySalary = roundToTwoDecimals(dailyRate * daysInMonth);
  const hourlyRate = roundToTwoDecimals(dailyRate / Math.max(expectedDailyHours, 0.5));
  return {
    monthKey,
    daysInMonth,
    daysDeltaFrom30: daysInMonth - 30,
    expectedDailyHours,
    baseMonthlySalary,
    effectiveMonthlySalary,
    dailyRate,
    hourlyRate,
  };
}

export function buildMonthlyAttendanceSheet(params: {
  userId: string;
  monthKey: string;
  monthlySalary: number | null;
  expectedDailyHours: number;
  records: AttendanceRecord[];
}): MonthlyAttendanceSheet {
  const rates = calculateMonthRates(params.monthlySalary, params.expectedDailyHours, params.monthKey);
  const monthRecords = params.records
    .filter((r) => r.userId === params.userId && r.date.startsWith(params.monthKey))
    .sort((a, b) => a.date.localeCompare(b.date));

  const expectedMinutes = Math.round(rates.expectedDailyHours * 60);
  let totalWorkedMinutes = 0;
  let totalExpectedMinutes = 0;
  let totalEarned = 0;
  let totalAdvances = 0;
  let totalDeductions = 0;
  let runningBalance = 0;

  const rows: AttendanceRowComputed[] = monthRecords.map((rec) => {
    const leaveDay = isRecordLeave(rec);
    const inMin = leaveDay ? null : parseTime24ToMinutes(rec.checkIn24);
    const outMin = leaveDay ? null : parseTime24ToMinutes(rec.checkOut24);
    let workedMinutes = 0;
    if (inMin !== null && outMin !== null) {
      workedMinutes = outMin >= inMin ? outMin - inMin : outMin + 24 * 60 - inMin;
    }
    const hasShiftTimes = !leaveDay && inMin !== null && outMin !== null;
    const diffMinutes = hasShiftTimes ? workedMinutes - expectedMinutes : 0;
    const dayEarned = hasShiftTimes ? roundToTwoDecimals((workedMinutes / 60) * rates.hourlyRate) : 0;
    const adv = roundToTwoDecimals(rec.advanceAmount || 0);
    const ded = roundToTwoDecimals(rec.deductionAmount || 0);
    const dayNet = roundToTwoDecimals(dayEarned - adv - ded);
    runningBalance = roundToTwoDecimals(runningBalance + dayNet);

    totalWorkedMinutes += workedMinutes;
    if (hasShiftTimes) totalExpectedMinutes += expectedMinutes;
    totalEarned = roundToTwoDecimals(totalEarned + dayEarned);
    totalAdvances = roundToTwoDecimals(totalAdvances + adv);
    totalDeductions = roundToTwoDecimals(totalDeductions + ded);

    return {
      record: rec,
      isLeave: leaveDay,
      workedMinutes,
      expectedMinutes: hasShiftTimes ? expectedMinutes : 0,
      diffMinutes,
      dayEarned,
      dayNet,
      runningBalance,
    };
  });

  return {
    userId: params.userId,
    monthKey: params.monthKey,
    rates,
    rows,
    totalWorkedMinutes,
    totalExpectedMinutes,
    totalEarned,
    totalAdvances,
    totalDeductions,
    finalBalance: roundToTwoDecimals(totalEarned - totalAdvances - totalDeductions),
  };
}

export function filterMonthDatesByPeriod(
  monthKey: string,
  daysInMonth: number,
  recordedDates: string[],
  filter?: ExportPeriodFilter,
): string[] {
  const mode = filter?.mode ?? "worked_only";
  const allMonthDates = Array.from({ length: daysInMonth }, (_, i) =>
    `${monthKey}-${String(i + 1).padStart(2, "0")}`,
  );
  if (mode === "full_month") return allMonthDates;
  if (mode === "up_to_date" && filter?.upToDate) {
    return allMonthDates.filter((d) => d <= filter.upToDate!);
  }
  if (mode === "date_range" && filter?.rangeFrom && filter?.rangeTo) {
    const start = filter.rangeFrom <= filter.rangeTo ? filter.rangeFrom : filter.rangeTo;
    const end = filter.rangeFrom <= filter.rangeTo ? filter.rangeTo : filter.rangeFrom;
    return allMonthDates.filter((d) => d >= start && d <= end);
  }
  return Array.from(new Set(recordedDates)).sort();
}

export function getPeriodLabelArabic(monthKey: string, filter?: ExportPeriodFilter): string {
  const mode = filter?.mode ?? "worked_only";
  if (mode === "full_month") return `كامل شهر ${monthKey}`;
  if (mode === "up_to_date" && filter?.upToDate) return `حتى ${filter.upToDate}`;
  if (mode === "date_range" && filter?.rangeFrom && filter?.rangeTo) {
    return `من ${filter.rangeFrom} إلى ${filter.rangeTo}`;
  }
  return `الأيام المسجلة (${monthKey})`;
}

export async function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  avatarDataUrl: string | null;
  summary: MonthlyAttendanceSheet;
  periodFilter?: ExportPeriodFilter;
  previousMonthBalance: number;
  actualEmployeeSalary: number;
  paidSalary: number;
  remainingOrCarryNextMonth: number;
}): Promise<void> {
  const { summary, employeeName, periodFilter } = params;
  const rowsByDate = new Map(summary.rows.map((r) => [r.record.date, r]));
  const dates = filterMonthDatesByPeriod(
    summary.monthKey,
    summary.rates.daysInMonth,
    summary.rows.map((r) => r.record.date),
    periodFilter,
  );
  const lines: string[] = [
    ["اليوم", "التاريخ", "الحضور", "الانصراف", "ساعات العمل (س:د)", "مستحق اليوم", "السلف", "الخصم", "صافي اليوم"].join(","),
  ];
  for (const d of dates) {
    const r = rowsByDate.get(d);
    const w = splitMinutesToHoursAndMinutes(r?.workedMinutes ?? 0);
    lines.push(
      [
        formatWeekdayArabic(d),
        d,
        r?.isLeave ? "إجازة" : (r?.record.checkIn24 ?? ""),
        r?.isLeave ? "إجازة" : (r?.record.checkOut24 ?? ""),
        `${w.hoursLabel}:${w.minutesLabel}`,
        formatExactDecimal(r?.dayEarned ?? 0),
        formatExactDecimal(r?.record.advanceAmount ?? 0),
        formatExactDecimal(r?.record.deductionAmount ?? 0),
        formatExactDecimal(r?.dayNet ?? 0),
      ].join(","),
    );
  }
  const csv = "\uFEFF" + lines.join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `attendance-${employeeName.replace(/\s+/g, "_")}-${summary.monthKey}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportAdvancesOnlyReport(params: {
  employeeName: string;
  monthKey: string;
  daysInMonth: number;
  rows: Array<{ date: string; advanceAmount: number; note?: string; isLeave?: boolean }>;
  periodFilter?: ExportPeriodFilter;
  format: "html" | "excel";
}): void {
  const { employeeName, monthKey, rows, format } = params;
  const advRows = rows.filter((r) => (r.advanceAmount || 0) > 0);
  if (format === "excel") {
    const lines = [
      "اليوم,التاريخ,السلفة,ملاحظات",
      ...advRows.map(
        (r) =>
          `${formatWeekdayArabic(r.date)},${r.date},${formatExactDecimal(r.advanceAmount)},${stripShiftTagFromNote(r.note)}`,
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `advances-${employeeName.replace(/\s+/g, "_")}-${monthKey}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>سلف ${employeeName}</title></head><body><h2>تقرير السلف — ${employeeName} (${monthKey})</h2><table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>اليوم</th><th>التاريخ</th><th>السلفة</th><th>ملاحظات</th></tr></thead><tbody>${advRows
    .map(
      (r) =>
        `<tr><td>${formatWeekdayArabic(r.date)}</td><td>${r.date}</td><td>${formatExactDecimal(r.advanceAmount)}</td><td>${stripShiftTagFromNote(r.note)}</td></tr>`,
    )
    .join("")}</tbody></table></body></html>`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `advances-${employeeName.replace(/\s+/g, "_")}-${monthKey}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type EmployeeShiftType = "morning" | "evening" | "between_shifts";
export const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_employee_shifts_v1";
export const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-changed";

export function getEmployeeShiftLabel(shift: EmployeeShiftType): string {
  if (shift === "evening") return "وردية مسائية";
  if (shift === "between_shifts") return "بين الصباح والمساء";
  return "وردية صباحية";
}

export function getShiftDefaultMeridiems(shift: EmployeeShiftType): {
  checkIn: Meridiem;
  checkOut: Meridiem;
} {
  if (shift === "evening") return { checkIn: "PM", checkOut: "AM" };
  if (shift === "between_shifts") return { checkIn: "PM", checkOut: "PM" };
  return { checkIn: "AM", checkOut: "PM" };
}

export function getEmployeeShift(userId: string): EmployeeShiftType {
  if (typeof window === "undefined") return "morning";
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_SHIFT_STORAGE_KEY);
    if (!raw) return "morning";
    const map = JSON.parse(raw) as Record<string, EmployeeShiftType>;
    const v = map[userId];
    return v === "evening" || v === "between_shifts" || v === "morning" ? v : "morning";
  } catch {
    return "morning";
  }
}

export function setEmployeeShift(userId: string, shift: EmployeeShiftType): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_SHIFT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, EmployeeShiftType>) : {};
    map[userId] = shift;
    window.localStorage.setItem(EMPLOYEE_SHIFT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(
      new CustomEvent(EMPLOYEE_SHIFT_EVENT_NAME, { detail: { userId, shift } }),
    );
  } catch {
    // ignore
  }
}

export function resolveRecordShift(rec: AttendanceRecord): EmployeeShiftType {
  if (rec.shift === "evening" || rec.shift === "between_shifts" || rec.shift === "morning") {
    return rec.shift;
  }
  const match = String(rec.note ?? "").match(/\[shift:(morning|evening|between_shifts)\]/);
  if (match && (match[1] === "evening" || match[1] === "between_shifts" || match[1] === "morning")) {
    return match[1];
  }
  return getEmployeeShift(rec.userId);
}
