export const ATTENDANCE_RECORDS_STORAGE_KEY = "dzbuild_staff_attendance_records_v1";
export const ATTENDANCE_DAILY_HOURS_KEY = "dzbuild_staff_daily_hours_v1";
export const ATTENDANCE_DATA_CHANGED_EVENT = "dzbuild:attendance-data-changed";
export const ATTENDANCE_UPDATED_EVENT = "dzbuild:attendance-updated";

export type Meridiem = "AM" | "PM";
export type EmployeeShiftType = "morning" | "evening" | "between_shifts";
export const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_staff_shift_v1";
export const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-changed";

export interface AttendanceRecord {
  id: string;
  userId: string;
  date: string;
  dateConfirmed?: boolean;
  shift?: EmployeeShiftType;
  isLeave?: boolean;
  checkIn24: string | null;
  checkOut24: string | null;
  advanceAmount: number;
  deductionAmount: number;
  note?: string;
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
  return roundToTwoDecimals(n).toFixed(2);
}

export function todayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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

export function inspectAttendanceDate(dateStr: string, confirmed: boolean) {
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
    return Array.isArray(parsed) ? (parsed as AttendanceRecord[]) : [];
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
    // ignore
  }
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

export function composeNoteWithShift(note: string, shift: EmployeeShiftType, isLeave?: boolean): string {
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

export function time24hToDecimalAndMeridiem(time24: string | null): { decimalText: string; meridiem: Meridiem } {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24)) return { decimalText: "", meridiem: "AM" };
  const [hStr, mStr] = time24.split(":");
  const h24 = Number(hStr);
  const m = Number(mStr);
  const meridiem: Meridiem = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { decimalText: m === 0 ? String(h12) : `${h12}.${String(m).padStart(2, "0")}`, meridiem };
}

export function getEmployeeShiftLabel(shift: EmployeeShiftType): string {
  if (shift === "evening") return "وردية مسائية";
  if (shift === "between_shifts") return "بين الصباح والمساء";
  return "وردية صباحية";
}

export function getShiftDefaultMeridiems(shift: EmployeeShiftType): { checkIn: Meridiem; checkOut: Meridiem } {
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
    window.dispatchEvent(new CustomEvent(EMPLOYEE_SHIFT_EVENT_NAME, { detail: { userId, shift } }));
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


export interface EmployeeAdvancesSummary {
  userId: string;
  totalAdvances: number;
  totalDeductions: number;
  netAdvances: number;
  recordCount: number;
}

export function computeAdvancesForEmployee(userId: string): EmployeeAdvancesSummary {
  const records = readAllAttendanceRecords().filter((r) => r.userId === userId);
  let totalAdvances = 0;
  let totalDeductions = 0;
  for (const r of records) {
    totalAdvances = roundToTwoDecimals(totalAdvances + (Number(r.advanceAmount) || 0));
    totalDeductions = roundToTwoDecimals(totalDeductions + (Number(r.deductionAmount) || 0));
  }
  return {
    userId,
    totalAdvances,
    totalDeductions,
    netAdvances: roundToTwoDecimals(totalAdvances - totalDeductions),
    recordCount: records.length,
  };
}


export function computeLiveAdvancesForEmployee(userId: string): EmployeeAdvancesSummary {
  return computeAdvancesForEmployee(userId);
}
