import { readUserAvatarsMap } from "@/components/avatar";

export const ATTENDANCE_STORAGE_KEY = "dzbuild_staff_attendance_v1";
export const ATTENDANCE_UPDATED_EVENT = "dzbuild:attendance-updated";
export const ATTENDANCE_DATA_CHANGED_EVENT = ATTENDANCE_UPDATED_EVENT;
export const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-updated";
export const PAID_SALARY_STORAGE_KEY = "dzbuild_staff_paid_salary_v1";

export type AttendanceShiftType = "morning" | "evening" | "full" | "custom";
export type EmployeeShiftType = "morning" | "evening" | "between_shifts" | "full" | "custom";

export interface AttendanceRecord {
  id: string;
  userId: string;
  employeeId: string;
  employeeName: string;
  date: string;
  shift?: EmployeeShiftType;
  shiftType: AttendanceShiftType;
  checkInTime: string;
  checkOutTime: string;
  checkIn24?: string;
  checkOut24?: string;
  scheduledHours: number;
  actualHours: number;
  dailySalary: number;
  advanceAmount: number;
  deductionAmount: number;
  notes?: string;
  note?: string;
}

export interface MonthlyAttendanceSheetRow {
  day: number;
  date: string;
  weekdayName: string;
  statusText: string;
  shiftText: string;
  checkInText: string;
  checkOutText: string;
  scheduledHoursText: string;
  actualHoursText: string;
  diffHoursText: string;
  dailySalaryText: string;
  advanceText: string;
  deductionText: string;
  dayNet: number;
  dayNetText: string;
  cumulativeBalanceText: string;
  notesText: string;
  record: {
    id: string;
    date: string;
    advanceAmount: number;
    deductionAmount: number;
  };
  shift: EmployeeShiftType;
  workedMinutes: number;
  diffMinutes: number;
  dayEarned: number;
}

export interface MonthlyAttendanceSheetSummary {
  employeeId: string;
  employeeName: string;
  month: string;
  presentDays: number;
  absentDays: number;
  totalScheduledMinutes: number;
  totalActualMinutes: number;
  totalDiffMinutes: number;
  totalScheduledHoursText: string;
  totalActualHoursText: string;
  totalDiffHoursText: string;
  totalBaseEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  paidSalary: number;
  finalBalance: number;
  rows: MonthlyAttendanceSheetRow[];
}

export interface EmployeeLiveAttendanceMetrics {
  employeeId: string;
  employeeName: string;
  totalAdvances: number;
  totalDeductions: number;
  netAdvances: number;
  totalBaseEarned: number;
  paidSalary: number;
  recordCount: number;
}

const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_employee_shift_map_v1";
const EMPLOYEE_HOURS_STORAGE_KEY = "dzbuild_employee_daily_hours_v1";

export function roundToTwoDecimals(val: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(2));
}

export function formatExactDecimal(val: number): string {
  return roundToTwoDecimals(val).toFixed(2);
}

export function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

export function getEmployeeShiftLabel(shift: EmployeeShiftType): string {
  switch (shift) {
    case "morning":
      return "صباحية";
    case "evening":
      return "مسائية";
    case "between_shifts":
      return "بين الصباح والمساء";
    case "full":
      return "وردية كاملة";
    default:
      return "مخصصة";
  }
}

export function getEmployeeShift(userId: string): EmployeeShiftType | null {
  try {
    const raw = globalThis.localStorage?.getItem(EMPLOYEE_SHIFT_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, EmployeeShiftType>;
    return map[userId] ?? null;
  } catch {
    return null;
  }
}

export function setEmployeeShift(userId: string, shift: EmployeeShiftType): void {
  try {
    const raw = globalThis.localStorage?.getItem(EMPLOYEE_SHIFT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, EmployeeShiftType>) : {};
    map[userId] = shift;
    globalThis.localStorage?.setItem(EMPLOYEE_SHIFT_STORAGE_KEY, JSON.stringify(map));
    if (typeof globalThis.window !== "undefined") {
      globalThis.window.dispatchEvent(
        new CustomEvent(EMPLOYEE_SHIFT_EVENT_NAME, { detail: { userId, shift } }),
      );
      globalThis.window.dispatchEvent(
        new CustomEvent(ATTENDANCE_UPDATED_EVENT, { detail: { userId, shift } }),
      );
    }
  } catch {
    // Ignore storage errors
  }
}

export function getEmployeeDailyHours(userId: string): number {
  try {
    const raw = globalThis.localStorage?.getItem(EMPLOYEE_HOURS_STORAGE_KEY);
    if (!raw) return 8;
    const map = JSON.parse(raw) as Record<string, number>;
    const h = Number(map[userId]);
    return Number.isFinite(h) && h > 0 ? h : 8;
  } catch {
    return 8;
  }
}

export function formatMinutesAsHoursText(totalMinutes: number): string {
  const safeMinutes = Math.round(Number(totalMinutes) || 0);
  const sign = safeMinutes < 0 ? "-" : "";
  const absMinutes = Math.abs(safeMinutes);
  const hours = Math.floor(absMinutes / 60);
  const mins = absMinutes % 60;
  return `\u2067${sign}${hours} س : ${mins} د\u2069`;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((timeStr || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function computeDurationMinutes(checkIn: string, checkOut: string): number {
  const start = parseTimeToMinutes(checkIn);
  const end = parseTimeToMinutes(checkOut);
  if (start === null || end === null) return 0;
  if (end >= start) return end - start;
  return 24 * 60 - start + end;
}

export function readAttendanceRecords(): AttendanceRecord[] {
  try {
    const raw = globalThis.localStorage?.getItem(ATTENDANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return (parsed as AttendanceRecord[]).map((r) => ({
      ...r,
      userId: r.userId || r.employeeId || "",
      employeeId: r.employeeId || r.userId || "",
      checkIn24: r.checkIn24 || r.checkInTime || "",
      checkOut24: r.checkOut24 || r.checkOutTime || "",
      note: r.note ?? r.notes,
    }));
  } catch {
    return [];
  }
}

export const readAllAttendanceRecords = readAttendanceRecords;

export function writeAttendanceRecords(records: AttendanceRecord[]): void {
  try {
    globalThis.localStorage?.setItem(ATTENDANCE_STORAGE_KEY, JSON.stringify(records));
    if (typeof globalThis.window !== "undefined") {
      globalThis.window.dispatchEvent(
        new CustomEvent(ATTENDANCE_UPDATED_EVENT, { detail: { count: records.length } }),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertAttendanceRecord(input: {
  userId: string;
  employeeName?: string;
  date: string;
  shift?: EmployeeShiftType;
  shiftType?: AttendanceShiftType;
  checkInTime?: string;
  checkOutTime?: string;
  scheduledHours?: number;
  actualHours?: number;
  dailySalary?: number;
  advanceAmount?: number;
  deductionAmount?: number;
  note?: string;
}): AttendanceRecord[] {
  const existing = readAttendanceRecords();
  const id = `${input.userId}::${input.date}`;
  const prev = existing.find((r) => r.id === id);
  const checkIn = input.checkInTime ?? prev?.checkInTime ?? "09:00";
  const checkOut = input.checkOutTime ?? prev?.checkOutTime ?? "17:00";
  const sched = input.scheduledHours ?? prev?.scheduledHours ?? getEmployeeDailyHours(input.userId);
  const mins = computeDurationMinutes(checkIn, checkOut);
  const actual = input.actualHours ?? Number((mins / 60).toFixed(2));
  const resolvedShift: EmployeeShiftType =
    input.shift ?? prev?.shift ?? (input.shiftType as EmployeeShiftType) ?? "morning";
  const resolvedShiftType: AttendanceShiftType =
    input.shiftType ??
    (resolvedShift === "morning" || resolvedShift === "evening" || resolvedShift === "full"
      ? resolvedShift
      : "custom");

  const next: AttendanceRecord = {
    id,
    userId: input.userId,
    employeeId: input.userId,
    employeeName: input.employeeName ?? prev?.employeeName ?? input.userId,
    date: input.date,
    shift: resolvedShift,
    shiftType: resolvedShiftType,
    checkInTime: checkIn,
    checkOutTime: checkOut,
    checkIn24: checkIn,
    checkOut24: checkOut,
    scheduledHours: sched,
    actualHours: actual,
    dailySalary: input.dailySalary ?? prev?.dailySalary ?? 0,
    advanceAmount: input.advanceAmount ?? prev?.advanceAmount ?? 0,
    deductionAmount: input.deductionAmount ?? prev?.deductionAmount ?? 0,
    notes: input.note ?? prev?.notes,
    note: input.note ?? prev?.note,
  };

  const idx = existing.findIndex((r) => r.id === id);
  const updated =
    idx >= 0 ? existing.map((item, i) => (i === idx ? next : item)) : [...existing, next];
  writeAttendanceRecords(updated);
  return updated;
}

export function readPaidSalaryMap(): Record<string, number> {
  try {
    const raw = globalThis.localStorage?.getItem(PAID_SALARY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function writePaidSalaryMap(map: Record<string, number>): void {
  try {
    globalThis.localStorage?.setItem(PAID_SALARY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function getPaidSalaryForEmployee(employeeId: string, month?: string): number {
  const map = readPaidSalaryMap();
  if (!employeeId) return 0;
  if (month) {
    return Number(map[`${employeeId}::${month}`] ?? map[employeeId] ?? 0) || 0;
  }
  return Number(map[employeeId] ?? 0) || 0;
}

export function getPaidSalaryForMonth(userId: string, monthKey: string): number {
  return getPaidSalaryForEmployee(userId, monthKey);
}

export function setPaidSalaryForEmployee(employeeId: string, amount: number, month?: string): void {
  if (!employeeId) return;
  const map = readPaidSalaryMap();
  const clean = Math.max(0, Number(amount) || 0);
  const key = month ? `${employeeId}::${month}` : employeeId;
  if (clean <= 0) {
    delete map[key];
    if (month && map[employeeId] !== undefined) {
      delete map[employeeId];
    }
  } else {
    map[key] = clean;
  }
  writePaidSalaryMap(map);
}

export function setPaidSalaryForMonth(userId: string, monthKey: string, amount: number): void {
  setPaidSalaryForEmployee(userId, amount, monthKey);
}

export function resetPaidSalaryForEmployee(employeeId: string, month?: string): void {
  if (!employeeId) return;
  const map = readPaidSalaryMap();
  if (month) {
    delete map[`${employeeId}::${month}`];
  } else {
    for (const key of Object.keys(map)) {
      if (key === employeeId || key.startsWith(`${employeeId}::`)) {
        delete map[key];
      }
    }
  }
  writePaidSalaryMap(map);
}

export function deleteAttendanceRecord(recordId: string): AttendanceRecord[] {
  const current = readAttendanceRecords();
  const target = current.find((r) => r.id === recordId);
  const remaining = current.filter((r) => r.id !== recordId);
  writeAttendanceRecords(remaining);

  if (target) {
    const empId = target.employeeId || target.userId;
    const month = target.date.slice(0, 7);
    const hasLeftForMonth = remaining.some(
      (r) => (r.employeeId || r.userId) === empId && r.date.startsWith(month),
    );
    if (!hasLeftForMonth) {
      resetPaidSalaryForEmployee(empId, month);
    }
  }
  return remaining;
}

export function deleteEmployeeAttendanceRecords(employeeId: string, month?: string): AttendanceRecord[] {
  const current = readAttendanceRecords();
  const remaining = current.filter((r) => {
    const empId = r.employeeId || r.userId;
    if (empId !== employeeId) return true;
    if (month) return !r.date.startsWith(month);
    return false;
  });
  writeAttendanceRecords(remaining);
  resetPaidSalaryForEmployee(employeeId, month);
  return remaining;
}

export function computeLiveAdvancesForEmployee(
  employeeId: string,
  month?: string,
  recordsOverride?: AttendanceRecord[],
): number {
  const cleanId = employeeId.trim();
  if (!cleanId) return 0;
  const all = recordsOverride ?? readAttendanceRecords();
  let netAdvance = 0;
  for (const r of all) {
    const empId = (r.employeeId || r.userId || "").trim();
    if (empId !== cleanId) continue;
    if (month && !r.date.startsWith(month)) continue;
    const adv = Number(r.advanceAmount) || 0;
    const ded = Number(r.deductionAmount) || 0;
    netAdvance += adv - ded;
  }
  return Math.max(0, Number(netAdvance.toFixed(2)));
}

export function computeLiveAttendanceMetrics(options: {
  employeeId?: string;
  employeeName?: string;
  from?: string;
  to?: string;
  recordsOverride?: AttendanceRecord[];
}): EmployeeLiveAttendanceMetrics {
  const targetId = (options.employeeId ?? "").trim();
  const targetName = (options.employeeName ?? "").trim().toLocaleLowerCase();
  const fromDate = options.from && /^\d{4}-\d{2}-\d{2}$/.test(options.from) ? options.from : null;
  const toDate = options.to && /^\d{4}-\d{2}-\d{2}$/.test(options.to) ? options.to : null;

  const all = options.recordsOverride ?? readAttendanceRecords();
  let totalAdvances = 0;
  let totalDeductions = 0;
  let totalBaseEarned = 0;
  let recordCount = 0;
  let resolvedName = options.employeeName ?? "";

  for (const r of all) {
    const empId = (r.employeeId || r.userId || "").trim();
    const idMatch = targetId !== "" && empId === targetId;
    const nameMatch =
      targetName !== "" && (r.employeeName ?? "").trim().toLocaleLowerCase() === targetName;
    if (!idMatch && !nameMatch) continue;
    if (fromDate && r.date < fromDate) continue;
    if (toDate && r.date > toDate) continue;

    recordCount += 1;
    if (!resolvedName && r.employeeName) resolvedName = r.employeeName;

    const schedMins = Math.round((Number(r.scheduledHours) || 0) * 60);
    const actualMins =
      Number(r.actualHours) > 0
        ? Math.round(Number(r.actualHours) * 60)
        : computeDurationMinutes(r.checkInTime, r.checkOutTime);
    const ratio = schedMins > 0 ? actualMins / schedMins : 1;
    const baseSalary = Number(r.dailySalary) || 0;

    totalAdvances += Number(r.advanceAmount) || 0;
    totalDeductions += Number(r.deductionAmount) || 0;
    totalBaseEarned += baseSalary * ratio;
  }

  const cleanAdvances = Number(totalAdvances.toFixed(2));
  const cleanDeductions = Number(totalDeductions.toFixed(2));
  const netAdvances = Math.max(0, Number((cleanAdvances - cleanDeductions).toFixed(2)));
  const cleanEarned = Number(totalBaseEarned.toFixed(2));
  const paidSalary = targetId ? getPaidSalaryForEmployee(targetId) : 0;

  return {
    employeeId: targetId,
    employeeName: resolvedName,
    totalAdvances: cleanAdvances,
    totalDeductions: cleanDeductions,
    netAdvances,
    totalBaseEarned: cleanEarned,
    paidSalary,
    recordCount,
  };
}

export function applyLiveAttendanceToReportView<T extends {
  report: {
    table: {
      columns: Array<{ key: string; kind?: string; tag?: string | null }>;
      rows: Array<Array<unknown>>;
      totals?: Array<unknown>;
    };
  };
  labels?: string[];
}>(view: T, request: { kind?: string; from?: string; to?: string; userId?: string }): T {
  const kind = String(request?.kind ?? "").toLowerCase();
  const isAdvanceReport =
    kind.includes("advance") ||
    view.report.table.columns.some((c) => /advance|owed|remaining|balance/i.test(c.key));
  if (!isAdvanceReport) return view;

  const records = readAttendanceRecords();
  const cols = view.report.table.columns;
  const userColIdx = cols.findIndex((c) => /user|employee|staff|name/i.test(c.key));
  const advanceColIdx = cols.findIndex((c) => /advance|issued|lent|amount/i.test(c.key));
  const remainingColIdx = cols.findIndex((c) => /remaining|owed|balance|due/i.test(c.key));

  if (advanceColIdx < 0 && remainingColIdx < 0) return view;

  const nextRows = view.report.table.rows.map((row) => {
    const rowCopy = [...row];
    const rawUserVal = userColIdx >= 0 ? String(rowCopy[userColIdx] ?? "") : request.userId ?? "";
    const matchedById = records.find(
      (r) => (r.employeeId || r.userId) === rawUserVal || (r.employeeId || r.userId) === request.userId,
    );
    const lookupId = matchedById?.employeeId || matchedById?.userId || (request.userId || rawUserVal);
    const lookupName = matchedById ? undefined : rawUserVal;

    const metrics = computeLiveAttendanceMetrics({
      employeeId: lookupId,
      employeeName: lookupName,
      from: request.from,
      to: request.to,
      recordsOverride: records,
    });

    const hasAttendanceForUser = records.some(
      (r) =>
        (lookupId && (r.employeeId || r.userId) === lookupId) ||
        (lookupName &&
          (r.employeeName ?? "").trim().toLocaleLowerCase() === lookupName.trim().toLocaleLowerCase()),
    );

    if (hasAttendanceForUser) {
      if (advanceColIdx >= 0) {
        rowCopy[advanceColIdx] = metrics.totalAdvances;
      }
      if (remainingColIdx >= 0) {
        rowCopy[remainingColIdx] = metrics.netAdvances;
      }
    }
    return rowCopy;
  });

  const nextTotals = Array.isArray(view.report.table.totals)
    ? view.report.table.totals.map((tot, colIndex) => {
        if (typeof tot !== "number") return tot;
        if (colIndex === advanceColIdx || colIndex === remainingColIdx) {
          const sum = nextRows.reduce((acc, r) => acc + (Number(r[colIndex]) || 0), 0);
          return Number(sum.toFixed(2));
        }
        return tot;
      })
    : view.report.table.totals;

  return {
    ...view,
    report: {
      ...view.report,
      table: {
        ...view.report.table,
        rows: nextRows,
        totals: nextTotals,
      },
    },
  };
}

function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseDataUrlImage(dataUrl: string | null | undefined): { mime: string; base64: string; ext: string } | null {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = (match[1] ?? "").toLowerCase();
  const base64 = (match[2] ?? "").replace(/\s+/g, "");
  let ext = "jpg";
  if (mime.includes("png")) ext = "png";
  else if (mime.includes("webp")) ext = "webp";
  else if (mime.includes("gif")) ext = "gif";
  return { mime, base64, ext };
}

function getEmployeeAvatarDataUrl(employeeId: string): string | null {
  try {
    const avatars = readUserAvatarsMap();
    const val = avatars[employeeId];
    return typeof val === "string" && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function buildMonthlyAttendanceSheet(
  employeeIdOrOpts:
    | string
    | {
        userId: string;
        employeeName?: string;
        monthKey?: string;
        month?: string;
        monthlySalary?: number;
        expectedDailyHours?: number;
      },
  employeeNameArg?: string,
  monthArg?: string,
  recordsOverride?: AttendanceRecord[],
): MonthlyAttendanceSheetSummary {
  const opts =
    typeof employeeIdOrOpts === "string"
      ? {
          userId: employeeIdOrOpts,
          employeeName: employeeNameArg ?? employeeIdOrOpts,
          monthKey: monthArg ?? currentMonthKey(),
          monthlySalary: 0,
          expectedDailyHours: getEmployeeDailyHours(employeeIdOrOpts),
        }
      : {
          userId: employeeIdOrOpts.userId,
          employeeName: employeeIdOrOpts.employeeName ?? employeeIdOrOpts.userId,
          monthKey: employeeIdOrOpts.monthKey ?? employeeIdOrOpts.month ?? currentMonthKey(),
          monthlySalary: employeeIdOrOpts.monthlySalary ?? 0,
          expectedDailyHours:
            employeeIdOrOpts.expectedDailyHours ?? getEmployeeDailyHours(employeeIdOrOpts.userId),
        };

  const employeeId = opts.userId;
  const employeeName = opts.employeeName;
  const month = opts.monthKey;

  const [yearStr, monthStr] = month.split("-");
  const year = Number(yearStr) || new Date().getFullYear();
  const mon = Number(monthStr) || new Date().getMonth() + 1;
  const daysInMonth = new Date(year, mon, 0).getDate();

  const records = (recordsOverride ?? readAttendanceRecords()).filter(
    (r) => (r.employeeId || r.userId) === employeeId && r.date.startsWith(month),
  );
  const byDate = new Map<string, AttendanceRecord>();
  for (const r of records) {
    byDate.set(r.date, r);
  }

  let presentDays = 0;
  let absentDays = 0;
  let totalScheduledMinutes = 0;
  let totalActualMinutes = 0;
  let totalBaseEarned = 0;
  let totalAdvances = 0;
  let totalDeductions = 0;
  let cumulativeBalance = 0;

  const weekdayFormatter = new Intl.DateTimeFormat("ar-EG", { weekday: "short" });
  const rows: MonthlyAttendanceSheetRow[] = [];

  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateStr = `${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const rec = byDate.get(dateStr);
    const weekdayName = weekdayFormatter.format(new Date(year, mon - 1, day));

    if (!rec) {
      absentDays += 1;
      continue;
    }

    presentDays += 1;
    const schedMins = Math.round(
      ((Number(rec.scheduledHours) || opts.expectedDailyHours || 8)) * 60,
    );
    const actualMins =
      Number(rec.actualHours) > 0
        ? Math.round(Number(rec.actualHours) * 60)
        : computeDurationMinutes(rec.checkInTime, rec.checkOutTime);
    const diffMins = actualMins - schedMins;

    const fallbackDailySalary =
      Number(rec.dailySalary) > 0
        ? Number(rec.dailySalary)
        : opts.monthlySalary > 0
          ? opts.monthlySalary / daysInMonth
          : 0;
    const ratio = schedMins > 0 ? actualMins / schedMins : 1;
    const dayEarnedExact = fallbackDailySalary * ratio;
    const advance = Number(rec.advanceAmount) || 0;
    const deduction = Number(rec.deductionAmount) || 0;

    const dayNet = roundToTwoDecimals(dayEarnedExact - advance - deduction);
    cumulativeBalance = roundToTwoDecimals(cumulativeBalance + dayNet);

    totalScheduledMinutes += schedMins;
    totalActualMinutes += actualMins;
    totalBaseEarned += dayEarnedExact;
    totalAdvances += advance;
    totalDeductions += deduction;

    const resolvedShift: EmployeeShiftType =
      rec.shift ?? (rec.shiftType as EmployeeShiftType) ?? "morning";

    rows.push({
      day,
      date: dateStr,
      weekdayName,
      statusText: "حاضر",
      shiftText: rec.shiftType,
      checkInText: rec.checkInTime || "-",
      checkOutText: rec.checkOutTime || "-",
      scheduledHoursText: formatMinutesAsHoursText(schedMins),
      actualHoursText: formatMinutesAsHoursText(actualMins),
      diffHoursText: formatMinutesAsHoursText(diffMins),
      dailySalaryText: formatExactDecimal(dayEarnedExact),
      advanceText: formatExactDecimal(advance),
      deductionText: formatExactDecimal(deduction),
      dayNet,
      dayNetText: formatExactDecimal(dayNet),
      cumulativeBalanceText: formatExactDecimal(cumulativeBalance),
      notesText: rec.notes ?? rec.note ?? "",
      record: {
        id: rec.id,
        date: rec.date,
        advanceAmount: advance,
        deductionAmount: deduction,
      },
      shift: resolvedShift,
      workedMinutes: actualMins,
      diffMinutes: diffMins,
      dayEarned: roundToTwoDecimals(dayEarnedExact),
    });
  }

  const paidSalary = records.length > 0 ? getPaidSalaryForEmployee(employeeId, month) : 0;
  const totalDiffMinutes = totalActualMinutes - totalScheduledMinutes;
  const finalBalance = roundToTwoDecimals(cumulativeBalance - paidSalary);

  return {
    employeeId,
    employeeName,
    month,
    presentDays,
    absentDays,
    totalScheduledMinutes,
    totalActualMinutes,
    totalDiffMinutes,
    totalScheduledHoursText: formatMinutesAsHoursText(totalScheduledMinutes),
    totalActualHoursText: formatMinutesAsHoursText(totalActualMinutes),
    totalDiffHoursText: formatMinutesAsHoursText(totalDiffMinutes),
    totalBaseEarned: roundToTwoDecimals(totalBaseEarned),
    totalAdvances: roundToTwoDecimals(totalAdvances),
    totalDeductions: roundToTwoDecimals(totalDeductions),
    paidSalary,
    finalBalance,
    rows,
  };
}

export function exportMonthlyAttendanceExcelMhtml(summary: MonthlyAttendanceSheetSummary): string {
  const avatarDataUrl = getEmployeeAvatarDataUrl(summary.employeeId);
  const parsedAvatar = parseDataUrlImage(avatarDataUrl);
  const boundary = "----=_NextPart_DZBuild_Attendance_001";
  const imageCid = `avatar-${summary.employeeId}.${parsedAvatar?.ext ?? "jpg"}`;

  const avatarHtml = parsedAvatar
    ? `<img src="cid:${imageCid}" width="64" height="64" alt="${escapeXml(summary.employeeName)}" style="border-radius:8px;object-fit:cover;" />`
    : `<div style="width:64px;height:64px;line-height:64px;text-align:center;background:#e5e7eb;border-radius:8px;font-weight:bold;">${escapeXml(summary.employeeName.slice(0, 1) || "?")}</div>`;

  const tableRowsHtml = summary.rows
    .map(
      (r) => `
      <tr>
        <td>${r.day}</td>
        <td>${escapeXml(r.date)}</td>
        <td>${escapeXml(r.weekdayName)}</td>
        <td>${escapeXml(r.statusText)}</td>
        <td>${escapeXml(r.checkInText)}</td>
        <td>${escapeXml(r.checkOutText)}</td>
        <td>${escapeXml(r.actualHoursText)}</td>
        <td>${escapeXml(r.diffHoursText)}</td>
        <td>${escapeXml(r.dailySalaryText)}</td>
        <td>${escapeXml(r.advanceText)}</td>
        <td>${escapeXml(r.deductionText)}</td>
        <td>${escapeXml(r.dayNetText)}</td>
        <td>${escapeXml(r.notesText)}</td>
      </tr>`,
    )
    .join("");

  const htmlPart = `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
<style>
  body { font-family: Tahoma, Arial, sans-serif; direction: rtl; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: center; white-space: nowrap; }
  th { background: #f1f5f9; font-weight: bold; }
</style>
</head>
<body>
  <table style="margin-bottom:12px;">
    <tr>
      <td style="width:80px;">${avatarHtml}</td>
      <td style="text-align:right;">
        <div><strong>الموظف:</strong> ${escapeXml(summary.employeeName)}</div>
        <div><strong>الشهر:</strong> ${escapeXml(summary.month)}</div>
        <div><strong>إجمالي الساعات الفعلية:</strong> ${escapeXml(summary.totalActualHoursText)} | <strong>الفرق:</strong> ${escapeXml(summary.totalDiffHoursText)}</div>
        <div><strong>السلف:</strong> ${summary.totalAdvances.toFixed(2)} | <strong>الخصومات:</strong> ${summary.totalDeductions.toFixed(2)} | <strong>المقبوض:</strong> ${summary.paidSalary.toFixed(2)} | <strong>الصافي النهائي:</strong> ${summary.finalBalance.toFixed(2)}</div>
      </td>
    </tr>
  </table>
  <table>
    <thead>
      <tr>
        <th>اليوم</th>
        <th>التاريخ</th>
        <th>اليوم الأسبوعي</th>
        <th>الحالة</th>
        <th>حضور</th>
        <th>انصراف</th>
        <th>الساعات الفعلية</th>
        <th>الفرق</th>
        <th>مستحق اليوم</th>
        <th>سلفة</th>
        <th>خصم</th>
        <th>صافي اليوم</th>
        <th>ملاحظات</th>
      </tr>
    </thead>
    <tbody>${tableRowsHtml}</tbody>
  </table>
</body>
</html>`;

  const parts = [
    `MIME-Version: 1.0`,
    `Content-Type: multipart/related; boundary="${boundary}"`,
    ``,
    `--${boundary}`,
    `Content-Type: text/html; charset="utf-8"`,
    `Content-Transfer-Encoding: 8bit`,
    ``,
    htmlPart,
  ];

  if (parsedAvatar) {
    parts.push(
      `--${boundary}`,
      `Content-Type: ${parsedAvatar.mime}`,
      `Content-Transfer-Encoding: base64`,
      `Content-Location: cid:${imageCid}`,
      ``,
      parsedAvatar.base64,
    );
  }

  parts.push(`--${boundary}--`, ``);
  return parts.join("\r\n");
}
