export type Meridiem = "AM" | "PM";
export type EmployeeShiftType = "morning" | "evening" | "between_shifts";

export const ATTENDANCE_STORAGE_KEY = "dzbuild_staff_attendance_v1";
export const ATTENDANCE_DATA_CHANGED_EVENT = "dzbuild:attendance-data-changed";
export const ATTENDANCE_UPDATED_EVENT = "dzbuild:attendance-updated";
export const EMPLOYEE_DAILY_HOURS_STORAGE_KEY = "dzbuild_staff_daily_hours_v1";

export const LEAVE_MARKER_TAG = "[leave:true]";

export interface AttendanceRecord {
  id: string;
  userId: string;
  date: string; // YYYY-MM-DD
  dateConfirmed?: boolean;
  shift?: EmployeeShiftType;
  isLeave?: boolean;
  checkIn24: string | null; // HH:mm
  checkOut24: string | null; // HH:mm
  advanceAmount: number;
  deductionAmount: number;
  note?: string;
}

export interface UpsertAttendanceInput {
  userId: string;
  date: string;
  dateConfirmed?: boolean;
  shift?: EmployeeShiftType;
  isLeave?: boolean;
  checkIn24?: string | null;
  checkOut24?: string | null;
  advanceAmount?: number;
  deductionAmount?: number;
  note?: string;
}

export interface AttendanceDayRow {
  record: AttendanceRecord;
  isLeave: boolean;
  workedMinutes: number;
  expectedMinutes: number;
  diffMinutes: number;
  dayEarned: number;
  dayNet: number;
  runningBalance: number;
}

export interface MonthlyAttendanceSummary {
  userId: string;
  monthKey: string;
  monthlySalary: number;
  expectedDailyHours: number;
  dailyRate: number;
  hourlyRate: number;
  totalWorkedMinutes: number;
  totalExpectedMinutes: number;
  totalEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  finalBalance: number;
  rows: AttendanceDayRow[];
}

export function roundToTwoDecimals(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatExactDecimal(value: number): string {
  const rounded = roundToTwoDecimals(value);
  return rounded.toFixed(2);
}

export function isLeaveNote(note: string | undefined): boolean {
  if (!note) return false;
  return (
    note.includes(LEAVE_MARKER_TAG) ||
    /(?:^|\s)(?:إجازة|اجازه|leave)(?:\s|$)/i.test(note.trim())
  );
}

export function stripLeaveTagFromNote(note: string | undefined): string {
  if (!note) return "";
  return note
    .replace(/\[leave:(?:true|false)\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function composeLeaveNote(note: string | undefined, isLeave: boolean): string {
  const clean = stripLeaveTagFromNote(note);
  if (!isLeave) return clean;
  if (!clean) return `إجازة ${LEAVE_MARKER_TAG}`;
  if (clean.includes("إجازة") || clean.includes("اجازه")) {
    return `${clean} ${LEAVE_MARKER_TAG}`.trim();
  }
  return `إجازة — ${clean} ${LEAVE_MARKER_TAG}`.trim();
}

export function isLeaveRecord(record: Pick<AttendanceRecord, "isLeave" | "note">): boolean {
  return record.isLeave === true || isLeaveNote(record.note);
}

export function resolveRecordShift(
  record: Pick<AttendanceRecord, "shift" | "note">,
  fallback: EmployeeShiftType = "morning",
): EmployeeShiftType {
  if (record.shift === "morning" || record.shift === "evening" || record.shift === "between_shifts") {
    return record.shift;
  }
  if (record.note) {
    const m = record.note.match(/\[shift:(morning|evening|between_shifts)\]/);
    if (m?.[1]) {
      return m[1] as EmployeeShiftType;
    }
  }
  return fallback;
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

export function getDaysInMonth(monthKey: string): number {
  const parts = monthKey.split("-");
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 30;
  return new Date(y, m, 0).getDate();
}

export function inspectAttendanceDate(
  dateStr: string,
  dateConfirmed = true,
): {
  validFormat: boolean;
  isToday: boolean;
  isFuture: boolean;
  isTrusted: boolean;
  warningMessage: string | null;
} {
  const trimmed = (dateStr ?? "").trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) {
    return {
      validFormat: false,
      isToday: false,
      isFuture: false,
      isTrusted: false,
      warningMessage: "صيغة التاريخ يجب أن تكون YYYY-MM-DD",
    };
  }
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const checkDate = new Date(y, m - 1, d);
  if (
    checkDate.getFullYear() !== y ||
    checkDate.getMonth() !== m - 1 ||
    checkDate.getDate() !== d
  ) {
    return {
      validFormat: false,
      isToday: false,
      isFuture: false,
      isTrusted: false,
      warningMessage: "التاريخ المدخل غير موجود في التقويم",
    };
  }

  const todayStr = todayDateString();
  const isToday = trimmed === todayStr;
  const isFuture = trimmed > todayStr;

  let warningMessage: string | null = null;
  if (isFuture) {
    warningMessage = `التاريخ (${trimmed}) بعد تاريخ اليوم (${todayStr}).`;
  } else if (!isToday) {
    warningMessage = `التاريخ المختار (${trimmed}) يختلف عن تاريخ اليوم (${todayStr}).`;
  }

  const isTrusted = isToday || Boolean(dateConfirmed);
  return {
    validFormat: true,
    isToday,
    isFuture,
    isTrusted,
    warningMessage,
  };
}

export function formatReadableDateArabic(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr ?? "").trim());
  if (!match) return dateStr || "";
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(dt.getTime())) return dateStr;
  try {
    return new Intl.DateTimeFormat("ar-EG", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(dt);
  } catch {
    return dateStr;
  }
}

export function formatWeekdayArabic(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr ?? "").trim());
  if (!match) return "";
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(dt.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("ar-EG", { weekday: "long" }).format(dt);
  } catch {
    return "";
  }
}

export function decimalAndMeridiemTo24h(
  decimalText: string,
  meridiem: Meridiem,
): string | null {
  const cleaned = decimalText
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/،/g, ".")
    .replace(/,/g, ".");
  if (!cleaned) return null;

  let hours = 0;
  let minutes = 0;

  if (cleaned.includes(":")) {
    const [hStr, mStr] = cleaned.split(":");
    hours = Number(hStr);
    minutes = Number(mStr);
  } else if (cleaned.includes(".")) {
    const [hStr, fracStr = "0"] = cleaned.split(".");
    hours = Number(hStr);
    // يدعم 8.30 (30 دقيقة) و 8.2 (20 دقيقة) و 8.5 (30 دقيقة إذا كانت خانة واحدة، أو 50 إذا أُدخلت كعشرية)
    if (fracStr.length === 1) {
      const oneDigit = Number(fracStr);
      if (!Number.isFinite(oneDigit)) return null;
      minutes = oneDigit * 10;
    } else {
      minutes = Number(fracStr.slice(0, 2).padEnd(2, "0"));
    }
  } else {
    hours = Number(cleaned);
    minutes = 0;
  }

  if (
    !Number.isFinite(hours) ||
    !Number.isFinite(minutes) ||
    hours < 0 ||
    hours > 24 ||
    minutes < 0 ||
    minutes >= 60
  ) {
    return null;
  }

  let h24 = hours;
  if (meridiem === "PM" && h24 < 12) {
    h24 += 12;
  } else if (meridiem === "AM" && h24 === 12) {
    h24 = 0;
  }

  if (h24 === 24 && minutes > 0) return null;
  if (h24 > 24) return null;

  return `${String(Math.floor(h24)).padStart(2, "0")}:${String(Math.floor(minutes)).padStart(2, "0")}`;
}

export function time24hToDecimalAndMeridiem(time24: string | null | undefined): {
  decimalText: string;
  meridiem: Meridiem;
} {
  if (!time24 || !/^\d{2}:\d{2}$/.test(time24.trim())) {
    return { decimalText: "", meridiem: "AM" };
  }
  const [hRaw, mRaw] = time24.trim().split(":");
  const h24 = Number(hRaw);
  const mins = Number(mRaw);
  if (!Number.isFinite(h24) || !Number.isFinite(mins)) {
    return { decimalText: "", meridiem: "AM" };
  }
  const meridiem: Meridiem = h24 >= 12 ? "PM" : "AM";
  let h12 = h24 % 12;
  if (h12 === 0) h12 = 12;
  const decimalText =
    mins === 0 ? String(h12) : `${h12}.${String(mins).padStart(2, "0")}`;
  return { decimalText, meridiem };
}

export function parseTime24ToMinutes(time24: string | null | undefined): number | null {
  if (!time24) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time24.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 24 || m < 0 || m >= 60) {
    return null;
  }
  return h * 60 + m;
}

export function calculateWorkedMinutes(
  checkIn24: string | null | undefined,
  checkOut24: string | null | undefined,
): number {
  const inMin = parseTime24ToMinutes(checkIn24);
  const outMin = parseTime24ToMinutes(checkOut24);
  if (inMin === null || outMin === null) return 0;
  if (outMin >= inMin) {
    return outMin - inMin;
  }
  // عبور منتصف الليل (مثال: حضور 22:00 وانصراف 06:00)
  return 24 * 60 - inMin + outMin;
}

export function splitMinutesToHoursAndMinutes(totalMinutes: number): {
  hoursValue: number;
  minutesValue: number;
  hoursLabel: string;
  minutesLabel: string;
} {
  const sign = totalMinutes < 0 ? -1 : 1;
  const absMins = Math.round(Math.abs(totalMinutes));
  const hrs = Math.floor(absMins / 60);
  const remMins = absMins % 60;
  const signedHours = hrs === 0 ? 0 : sign * hrs;
  const signedMins = remMins === 0 ? 0 : sign * remMins;

  const hoursLabel =
    sign < 0 && hrs > 0 ? `-${hrs}` : String(hrs);
  const minutesLabel =
    sign < 0 && hrs === 0 && remMins > 0
      ? `-${String(remMins).padStart(2, "0")}`
      : String(remMins).padStart(2, "0");

  return {
    hoursValue: signedHours,
    minutesValue: signedMins,
    hoursLabel,
    minutesLabel,
  };
}

export function readEmployeeDailyHoursMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(EMPLOYEE_DAILY_HOURS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0 && n <= 24) {
        out[k] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getEmployeeDailyHours(userId: string, fallback = 8): number {
  const map = readEmployeeDailyHoursMap();
  return map[userId] ?? fallback;
}

export function setEmployeeDailyHours(userId: string, hours: number): void {
  const safeHours =
    Number.isFinite(hours) && hours > 0 && hours <= 24 ? roundToTwoDecimals(hours) : 8;
  const map = readEmployeeDailyHoursMap();
  map[userId] = safeHours;
  try {
    window.localStorage.setItem(EMPLOYEE_DAILY_HOURS_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function readAllAttendanceRecords(): AttendanceRecord[] {
  try {
    const raw = window.localStorage.getItem(ATTENDANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is AttendanceRecord => Boolean(item && typeof item === "object"))
      .map((item) => {
        const leave = isLeaveRecord(item as AttendanceRecord);
        return {
          id: String(item.id ?? `${item.userId}_${item.date}`),
          userId: String(item.userId ?? ""),
          date: String(item.date ?? ""),
          dateConfirmed: item.dateConfirmed !== false,
          shift: item.shift,
          isLeave: leave,
          checkIn24: leave ? null : item.checkIn24 ? String(item.checkIn24) : null,
          checkOut24: leave ? null : item.checkOut24 ? String(item.checkOut24) : null,
          advanceAmount: leave ? 0 : roundToTwoDecimals(Number(item.advanceAmount) || 0),
          deductionAmount: leave ? 0 : roundToTwoDecimals(Number(item.deductionAmount) || 0),
          note: typeof item.note === "string" ? item.note : undefined,
        };
      })
      .filter((r) => Boolean(r.userId && r.date));
  } catch {
    return [];
  }
}

function writeAllAttendanceRecords(records: AttendanceRecord[]): void {
  try {
    window.localStorage.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage errors
  }
}

export function upsertAttendanceRecord(input: UpsertAttendanceInput): AttendanceRecord[] {
  const existingAll = readAllAttendanceRecords();
  const idx = existingAll.findIndex(
    (r) => r.userId === input.userId && r.date === input.date,
  );
  const prev = idx >= 0 ? existingAll[idx]! : undefined;

  const leaveFlag =
    typeof input.isLeave === "boolean"
      ? input.isLeave
      : input.note !== undefined
        ? isLeaveNote(input.note)
        : prev
          ? isLeaveRecord(prev)
          : false;

  const resolvedShift =
    input.shift ??
    (prev ? resolveRecordShift(prev) : "morning");

  let nextNote = input.note !== undefined ? input.note : prev?.note ?? "";
  if (leaveFlag) {
    nextNote = composeLeaveNote(nextNote, true);
  } else {
    nextNote = stripLeaveTagFromNote(nextNote);
  }

  const record: AttendanceRecord = {
    id: prev?.id ?? `${input.userId}_${input.date}`,
    userId: input.userId,
    date: input.date,
    dateConfirmed:
      input.dateConfirmed !== undefined ? input.dateConfirmed : prev?.dateConfirmed ?? true,
    shift: resolvedShift,
    isLeave: leaveFlag,
    checkIn24: leaveFlag
      ? null
      : input.checkIn24 !== undefined
        ? input.checkIn24
        : prev?.checkIn24 ?? null,
    checkOut24: leaveFlag
      ? null
      : input.checkOut24 !== undefined
        ? input.checkOut24
        : prev?.checkOut24 ?? null,
    advanceAmount: leaveFlag
      ? 0
      : input.advanceAmount !== undefined
        ? roundToTwoDecimals(input.advanceAmount)
        : prev?.advanceAmount ?? 0,
    deductionAmount: leaveFlag
      ? 0
      : input.deductionAmount !== undefined
        ? roundToTwoDecimals(input.deductionAmount)
        : prev?.deductionAmount ?? 0,
    note: nextNote,
  };

  const nextAll = [...existingAll];
  if (idx >= 0) {
    nextAll[idx] = record;
  } else {
    nextAll.push(record);
  }
  nextAll.sort((a, b) => a.date.localeCompare(b.date));
  writeAllAttendanceRecords(nextAll);
  return nextAll;
}

export function deleteAttendanceRecord(recordId: string): AttendanceRecord[] {
  const existingAll = readAllAttendanceRecords();
  const nextAll = existingAll.filter((r) => r.id !== recordId);
  writeAllAttendanceRecords(nextAll);
  return nextAll;
}

export function calculateMonthRates(
  monthlySalary: number | null | undefined,
  expectedDailyHours: number,
  monthKey: string,
): {
  monthKey: string;
  daysInMonth: number;
  daysDeltaFrom30: number;
  expectedDailyHours: number;
  baseMonthlySalary: number;
  effectiveMonthlySalary: number;
  dailyRate: number;
  hourlyRate: number;
} {
  const daysInMonth = getDaysInMonth(monthKey);
  const daysDeltaFrom30 = daysInMonth - 30;
  const baseMonthlySalary = roundToTwoDecimals(Number(monthlySalary) || 0);
  const safeHours =
    Number.isFinite(expectedDailyHours) && expectedDailyHours > 0 ? expectedDailyHours : 8;
  const dailyRate = baseMonthlySalary / 30;
  const hourlyRate = dailyRate / safeHours;
  const effectiveMonthlySalary = roundToTwoDecimals(dailyRate * daysInMonth);

  return {
    monthKey,
    daysInMonth,
    daysDeltaFrom30,
    expectedDailyHours: safeHours,
    baseMonthlySalary,
    effectiveMonthlySalary,
    dailyRate: roundToTwoDecimals(dailyRate),
    hourlyRate: roundToTwoDecimals(hourlyRate),
  };
}

export function buildMonthlyAttendanceSheet(params: {
  userId: string;
  monthKey: string;
  monthlySalary: number | null | undefined;
  expectedDailyHours: number;
  records?: AttendanceRecord[];
}): MonthlyAttendanceSummary {
  const { userId, monthKey, monthlySalary, expectedDailyHours } = params;
  const all = params.records ?? readAllAttendanceRecords();
  const daysInMonth = getDaysInMonth(monthKey);
  const baseSalary = Number(monthlySalary) || 0;
  const safeHours =
    Number.isFinite(expectedDailyHours) && expectedDailyHours > 0 ? expectedDailyHours : 8;

  const exactDailyRate = baseSalary / 30;
  const exactHourlyRate = exactDailyRate / safeHours;
  const expectedDayMinutes = Math.round(safeHours * 60);

  const monthRecords = all
    .filter((r) => r.userId === userId && r.date.startsWith(`${monthKey}-`))
    .sort((a, b) => a.date.localeCompare(b.date));

  let totalWorkedMinutes = 0;
  let totalExpectedMinutes = 0;
  let totalEarned = 0;
  let totalAdvances = 0;
  let totalDeductions = 0;
  let runningBalance = 0;

  const rows: AttendanceDayRow[] = monthRecords.map((rec) => {
    const leaveDay = isLeaveRecord(rec);

    if (leaveDay) {
      // يوم إجازة: كل القيم أصفار ولا يُحتسب له أي أجر أو خصم أو سلفة
      const normalizedRec: AttendanceRecord = {
        ...rec,
        isLeave: true,
        checkIn24: null,
        checkOut24: null,
        advanceAmount: 0,
        deductionAmount: 0,
      };
      return {
        record: normalizedRec,
        isLeave: true,
        workedMinutes: 0,
        expectedMinutes: 0,
        diffMinutes: 0,
        dayEarned: 0,
        dayNet: 0,
        runningBalance: roundToTwoDecimals(runningBalance),
      };
    }

    const hasCheckIn = Boolean(rec.checkIn24);
    const hasCheckOut = Boolean(rec.checkOut24);
    const workedMinutes =
      hasCheckIn && hasCheckOut ? calculateWorkedMinutes(rec.checkIn24, rec.checkOut24) : 0;
    const expectedMinutes = hasCheckIn && hasCheckOut ? expectedDayMinutes : 0;
    const diffMinutes = workedMinutes - expectedMinutes;

    const dayEarnedExact =
      hasCheckIn && hasCheckOut ? (workedMinutes / 60) * exactHourlyRate : 0;
    const dayEarned = roundToTwoDecimals(dayEarnedExact);
    const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
    const ded = roundToTwoDecimals(Number(rec.deductionAmount) || 0);
    const dayNet = roundToTwoDecimals(dayEarnedExact - adv - ded);

    totalWorkedMinutes += workedMinutes;
    totalExpectedMinutes += expectedMinutes;
    totalEarned += dayEarnedExact;
    totalAdvances += adv;
    totalDeductions += ded;
    runningBalance = roundToTwoDecimals(runningBalance + dayNet);

    return {
      record: rec,
      isLeave: false,
      workedMinutes,
      expectedMinutes,
      diffMinutes,
      dayEarned,
      dayNet,
      runningBalance,
    };
  });

  const finalBalance = roundToTwoDecimals(
    totalEarned - roundToTwoDecimals(totalAdvances) - roundToTwoDecimals(totalDeductions),
  );

  return {
    userId,
    monthKey,
    monthlySalary: roundToTwoDecimals(baseSalary),
    expectedDailyHours: safeHours,
    dailyRate: roundToTwoDecimals(exactDailyRate),
    hourlyRate: roundToTwoDecimals(exactHourlyRate),
    totalWorkedMinutes,
    totalExpectedMinutes,
    totalEarned: roundToTwoDecimals(totalEarned),
    totalAdvances: roundToTwoDecimals(totalAdvances),
    totalDeductions: roundToTwoDecimals(totalDeductions),
    finalBalance,
    rows,
  };
}

export async function exportAttendanceToExcelCsv(params: {
  employeeName: string;
  avatarDataUrl?: string | null;
  summary: MonthlyAttendanceSummary;
  previousMonthBalance: number;
  actualEmployeeSalary: number;
  paidSalary: number;
  remainingOrCarryNextMonth: number;
}): Promise<void> {
  const {
    employeeName,
    summary,
    previousMonthBalance,
    actualEmployeeSalary,
    paidSalary,
    remainingOrCarryNextMonth,
  } = params;

  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

  const lines: string[] = [
    ["الموظف", employeeName, "الشهر", summary.monthKey].map(esc).join(","),
    [
      "اليوم",
      "التاريخ",
      "الحالة",
      "الحضور",
      "الانصراف",
      "ساعات العمل",
      "فرق الساعات",
      "مستحق اليوم",
      "السلف",
      "الخصم",
      "صافي اليوم",
    ]
      .map(esc)
      .join(","),
  ];

  for (const row of summary.rows) {
    const w = splitMinutesToHoursAndMinutes(row.workedMinutes);
    const d = splitMinutesToHoursAndMinutes(row.diffMinutes);
    const statusLabel = row.isLeave ? "إجازة" : "حضور";
    lines.push(
      [
        formatWeekdayArabic(row.record.date) || "—",
        row.record.date,
        statusLabel,
        row.isLeave ? "—" : row.record.checkIn24 ?? "—",
        row.isLeave ? "—" : row.record.checkOut24 ?? "—",
        row.isLeave ? "0:00" : `${w.hoursLabel}:${w.minutesLabel}`,
        row.isLeave ? "0:00" : `${d.hoursLabel}:${d.minutesLabel}`,
        formatExactDecimal(row.dayEarned),
        formatExactDecimal(row.record.advanceAmount),
        formatExactDecimal(row.record.deductionAmount),
        formatExactDecimal(row.dayNet),
      ]
        .map(esc)
        .join(","),
    );
  }

  lines.push(
    [
      "الإجمالي",
      summary.monthKey,
      "",
      "",
      "",
      formatExactDecimal(summary.totalWorkedMinutes / 60),
      "",
      formatExactDecimal(summary.totalEarned),
      formatExactDecimal(summary.totalAdvances),
      formatExactDecimal(summary.totalDeductions),
      formatExactDecimal(summary.finalBalance),
    ]
      .map(esc)
      .join(","),
  );

  lines.push(
    [
      "رصيد سابق",
      formatExactDecimal(previousMonthBalance),
      "الراتب الفعلي",
      formatExactDecimal(actualEmployeeSalary),
      "ما تم قبضه",
      formatExactDecimal(paidSalary),
      "المتبقي / مرحّل",
      formatExactDecimal(remainingOrCarryNextMonth),
    ]
      .map(esc)
      .join(","),
  );

  const bom = "\uFEFF";
  const blob = new Blob([bom + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `attendance-${employeeName.replace(/\s+/g, "_")}-${summary.monthKey}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
