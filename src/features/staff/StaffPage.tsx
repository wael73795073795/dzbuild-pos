import { ArrowLeft, Calendar, CalendarCheck, Check, CheckCircle2, ChevronDown, Download, FileSpreadsheet, FileText, Image as ImageIcon, Lock, Palmtree, Pencil, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { toast } from "sonner";
import { Amount } from "@/components/amount";
import { Avatar, readUserAvatarsMap, writeUserAvatar } from "@/components/avatar";
import { DateRangePicker } from "@/components/date-range";
import { NumericInput } from "@/components/numeric-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_UPDATED_EVENT,
  buildMonthlyAttendanceSheet,
  type Meridiem,
  calculateMonthRates,
  currentMonthKey,
  decimalAndMeridiemTo24h,
  deleteAttendanceRecord,
  exportAttendanceToExcelCsv,
  formatExactDecimal,
  splitMinutesToHoursAndMinutes,
  roundToTwoDecimals,
  formatReadableDateArabic,
  formatWeekdayArabic,
  getEmployeeDailyHours,
  inspectAttendanceDate,
  isLeaveRecord,
  readAllAttendanceRecords,
  resolveRecordShift,
  setEmployeeDailyHours,
  stripLeaveTagFromNote,
  time24hToDecimalAndMeridiem,
  todayDateString,
  upsertAttendanceRecord,
} from "@/lib/attendance";
import { type DateRange, rangeOf, today } from "@/lib/dates";
import { formatAmountInput, formatDZD, formatDate, formatPercentInput, parsePercentBp } from "@/lib/format";
import { useSession } from "@/lib/ipc/auth";
import { useSetProfile, useShifts, useStaff } from "@/lib/ipc/staff";
import type { Permission, ShiftRow, StaffProfile } from "@/lib/ipc/types";
import { parseAmount } from "@/lib/numeric";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";

type Open = "advance" | "repay" | "deduct" | null;

export type EmployeeShiftType = "morning" | "evening" | "between_shifts";

const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_staff_shift_v1";
const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-changed";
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

function appendRepayLedgerEntry(entry: RepayLedgerEntry): RepayLedgerEntry[] {
  const existing = readRepayLedger();
  const next = [...existing, entry];
  try {
    window.localStorage.setItem(STAFF_REPAY_LEDGER_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
  return next;
}

function notifyAttendanceChanged(): void {
  try {
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
    window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
  } catch {
    // ignore event dispatch errors
  }
}

export function normalizeEmployeeShift(raw: unknown): EmployeeShiftType {
  if (raw === "morning" || raw === "evening" || raw === "between_shifts") return raw;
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

const COMMISSION_MAX_BP = 5_000;

const PAID_SALARY_STORAGE_KEY = "dzbuild_staff_paid_salary_v1";
const PREV_BALANCE_OVERRIDE_KEY = "dzbuild_staff_prev_balance_override_v1";

function readSignedMoneyMap(storageKey: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(n)) out[k] = roundToTwoDecimals(n);
    }
    return out;
  } catch {
    return {};
  }
}

function writeSignedMoneyMap(storageKey: string, map: Record<string, number>): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function parseSignedMoneyInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "").replace(/٬/g, "").replace(/٫/g, ".");
  if (cleaned === "" || cleaned === "-" || cleaned === "+") return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return roundToTwoDecimals(num);
}

function previousMonthKeyFrom(monthKey: string): string {
  const parts = monthKey.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return "";
  }
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  return `${String(prevYear).padStart(4, "0")}-${String(prevMonth).padStart(2, "0")}`;
}

function nextMonthKeyFrom(monthKey: string): string {
  const parts = monthKey.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return "";
  }
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Invalid data URL"));
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function fileToAvatarDataUrl(file: File, maxSize = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode not supported"));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      return await readFileAsDataUrl(file);
    }

    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;

    const canvas = document.createElement("canvas");
    canvas.width = maxSize;
    canvas.height = maxSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return await readFileAsDataUrl(file);
    }

    ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
    try {
      return canvas.toDataURL("image/jpeg", 0.85);
    } catch {
      return await readFileAsDataUrl(file);
    }
  } catch {
    return await readFileAsDataUrl(file);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function StaffPage({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const session = useSession();
  const staff = useStaff();
  const back = (
    <Link
      to="/staff"
      className="inline-flex min-h-11 items-center gap-2 font-semibold text-ink-2 hover:text-ink"
    >
      <ArrowLeft aria-hidden className="size-5 rtl:-scale-x-100" />
      {t("staff:back")}
    </Link>
  );
  if (staff.error) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p role="alert" className="text-danger">
          {errorText(staff.error)}
        </p>
      </div>
    );
  }
  if (!staff.data || !session.data) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p className="text-ink-2">{t("common:status.loading")}</p>
      </div>
    );
  }

  const isManager = session.data.permissions.includes("settings.users");
  if (!isManager) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card className="border-danger/40 bg-danger-soft/20">
          <div className="flex items-center gap-3 text-danger">
            <Lock aria-hidden className="size-6 shrink-0" />
            <div>
              <h1 className="text-xl font-bold">غير مسموح — صلاحية المدير مطلوبة</h1>
              <p className="text-sm text-ink-2">
                ملفات الموظفين والرواتب والجداول الشهرية التفصيلية مقصورة على المدير أو من يملك صلاحية إدارة المستخدمين.
              </p>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const employee = staff.data.find((p) => p.userId === userId);
  if (!employee) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p role="status" className="text-ink-2">
          {t("staff:notFound")}
        </p>
      </div>
    );
  }
  return (
    <EmployeeFile
      key={employee.userId}
      employee={employee}
      permissions={session.data.permissions}
      back={back}
    />
  );
}

interface QuickActionDialogProps {
  title: string;
  description: string;
  label: string;
  hint?: string;
  submitLabel: string;
  onClose: () => void;
  onConfirm: (amount: number, note: string) => void;
}

function QuickStaffAmountDialog({
  title,
  description,
  label,
  hint,
  submitLabel,
  onClose,
  onConfirm,
}: QuickActionDialogProps) {
  const [amountText, setAmountText] = useState<string>("");
  const [noteText, setNoteText] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const submitForm = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = amountText.trim().replace(/,/g, "").replace(/٬/g, "").replace(/٫/g, ".");
    const parsed = Number(cleaned);
    if (!cleaned || !Number.isFinite(parsed) || parsed <= 0) {
      setErrorMsg("أدخل مبلغاً صحيحاً أكبر من صفر ثم اضغط Enter");
      return;
    }
    onConfirm(roundToTwoDecimals(parsed), noteText.trim());
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
    >
      <Card className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <h3 className="text-lg font-bold">{title}</h3>
            <p className="mt-0.5 text-xs text-ink-2">{description}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="إغلاق" onClick={onClose}>
            <X aria-hidden className="size-4" />
          </Button>
        </div>

        <form onSubmit={submitForm} className="mt-4 flex flex-col gap-4">
          <Field id="quick-staff-amount" label={label} hint={hint} error={errorMsg ?? undefined}>
            <Input
              ref={inputRef}
              id="quick-staff-amount"
              dir="ltr"
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              value={amountText}
              onChange={(e) => {
                setAmountText(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submitForm(e as unknown as FormEvent);
                }
              }}
              className="text-lg font-bold tabular-nums"
            />
          </Field>

          <Field id="quick-staff-note" label="ملاحظة (اختياري)">
            <Input
              id="quick-staff-note"
              dir="auto"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
          </Field>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              إلغاء
            </Button>
            <Button type="submit" variant="primary">
              {submitLabel}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

function EmployeeFile({
  employee,
  permissions,
  back,
}: {
  employee: StaffProfile;
  permissions: readonly Permission[];
  back: ReactNode;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const can = (p: Permission) => permissions.includes(p);
  const isManager = can("settings.users");
  const [open, setOpen] = useState<Open>(null);
  const [dailyHours, setDailyHours] = useState<number>(() => getEmployeeDailyHours(employee.userId));
  const [employeeShift, setEmployeeShiftState] = useState<EmployeeShiftType>(() =>
    getEmployeeShift(employee.userId),
  );
  const [records, setRecords] = useState(() => readAllAttendanceRecords());
  const [repayLedger, setRepayLedger] = useState<RepayLedgerEntry[]>(() => readRepayLedger());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => currentMonthKey());
  const [sheetDateInput, setSheetDateInput] = useState<string>(() => todayDateString());
  const [paidMap, setPaidMap] = useState<Record<string, number>>(() =>
    readSignedMoneyMap(PAID_SALARY_STORAGE_KEY),
  );

  const currentMonthSummaryForHeader = useMemo(
    () =>
      buildMonthlyAttendanceSheet({
        userId: employee.userId,
        monthKey: selectedMonth,
        monthlySalary: employee.monthlySalary,
        expectedDailyHours: dailyHours,
        records,
      }),
    [dailyHours, employee.monthlySalary, employee.userId, records, selectedMonth],
  );

  const monthRepaidAmount = useMemo(() => {
    const sum = repayLedger
      .filter((entry) => entry.userId === employee.userId && entry.date.startsWith(selectedMonth))
      .reduce((acc, entry) => acc + entry.amount, 0);
    return roundToTwoDecimals(sum);
  }, [employee.userId, repayLedger, selectedMonth]);

  const monthAdvancesRecorded = roundToTwoDecimals(currentMonthSummaryForHeader.totalAdvances);
  const totalAdvancesGross = roundToTwoDecimals(monthAdvancesRecorded + monthRepaidAmount);
  const monthDeductionsAmount = roundToTwoDecimals(currentMonthSummaryForHeader.totalDeductions);
  const monthEarnedAmount = roundToTwoDecimals(currentMonthSummaryForHeader.totalEarned);

  const settledFromEarnings = useMemo(() => {
    const grossOut = roundToTwoDecimals(monthAdvancesRecorded + monthDeductionsAmount);
    return roundToTwoDecimals(Math.min(monthEarnedAmount, grossOut));
  }, [monthAdvancesRecorded, monthDeductionsAmount, monthEarnedAmount]);

  const remainingAdvancesAmount = roundToTwoDecimals(
    Math.max(0, currentMonthSummaryForHeader.totalAdvances - settledFromEarnings),
  );
  const netBalanceAfterSettlement = roundToTwoDecimals(currentMonthSummaryForHeader.finalBalance);

  useEffect(() => {
    const syncAllFromStorage = () => {
      setRecords(readAllAttendanceRecords());
      setRepayLedger(readRepayLedger());
      setDailyHours(getEmployeeDailyHours(employee.userId));
      setEmployeeShiftState(getEmployeeShift(employee.userId));
    };

    const syncShift = (event: Event) => {
      const custom = event as CustomEvent<{ userId?: string; shift?: EmployeeShiftType }>;
      if (!custom.detail?.userId || custom.detail.userId === employee.userId) {
        setEmployeeShiftState(getEmployeeShift(employee.userId));
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === EMPLOYEE_SHIFT_STORAGE_KEY) {
        setEmployeeShiftState(getEmployeeShift(employee.userId));
      }
      if (!e.key || e.key === STAFF_REPAY_LEDGER_KEY) {
        setRepayLedger(readRepayLedger());
      }
      if (!e.key || e.key === "dzbuild_staff_attendance_v1") {
        setRecords(readAllAttendanceRecords());
      }
    };
    window.addEventListener(EMPLOYEE_SHIFT_EVENT_NAME, syncShift);
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, syncAllFromStorage);
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, syncAllFromStorage);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EMPLOYEE_SHIFT_EVENT_NAME, syncShift);
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, syncAllFromStorage);
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, syncAllFromStorage);
      window.removeEventListener("storage", onStorage);
    };
  }, [employee.userId]);

  if (!isManager) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card className="border-danger/40 bg-danger-soft/20">
          <p className="font-bold text-danger">غير مسموح: هذه الصفحة مخصصة للمدير فقط.</p>
        </Card>
      </div>
    );
  }

  const handleDailyHoursChange = (nextHours: number) => {
    setEmployeeDailyHours(employee.userId, nextHours);
    setDailyHours(nextHours);
  };

  const handleShiftChange = (nextShift: EmployeeShiftType) => {
    setEmployeeShift(employee.userId, nextShift);
    setEmployeeShiftState(normalizeEmployeeShift(nextShift));
  };

  const applyQuickActionToSheet = (
    kind: "advance" | "repay" | "deduct",
    amount: number,
    note: string,
  ) => {
    const cleanAmount = roundToTwoDecimals(amount);
    const targetDate =
      sheetDateInput && /^\d{4}-\d{2}-\d{2}$/.test(sheetDateInput)
        ? sheetDateInput
        : todayDateString();
    const latestRecords = readAllAttendanceRecords();
    const existing = latestRecords.find(
      (r) => r.userId === employee.userId && r.date === targetDate,
    );
    const currentAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const currentDeduction = roundToTwoDecimals(existing?.deductionAmount ?? 0);

    if (kind === "advance") {
      const nextAdvance = roundToTwoDecimals(currentAdvance + cleanAmount);
      const updated = upsertAttendanceRecord({
        userId: employee.userId,
        date: targetDate,
        dateConfirmed: true,
        isLeave: false,
        checkIn24: existing?.checkIn24,
        checkOut24: existing?.checkOut24,
        advanceAmount: nextAdvance,
        deductionAmount: currentDeduction,
        note: note || existing?.note || "",
      });
      setRecords(updated);
      if (targetDate.slice(0, 7) !== selectedMonth) {
        setSelectedMonth(targetDate.slice(0, 7));
      }
      notifyAttendanceChanged();
      toast.success(`تم إضافة سلفة ${formatExactDecimal(cleanAmount)} إلى سلفة اليوم في الجدول`);
      return;
    }

    if (kind === "deduct") {
      const nextDeduction = roundToTwoDecimals(currentDeduction + cleanAmount);
      const updated = upsertAttendanceRecord({
        userId: employee.userId,
        date: targetDate,
        dateConfirmed: true,
        isLeave: false,
        checkIn24: existing?.checkIn24,
        checkOut24: existing?.checkOut24,
        advanceAmount: currentAdvance,
        deductionAmount: nextDeduction,
        note: note || existing?.note || "",
      });
      setRecords(updated);
      if (targetDate.slice(0, 7) !== selectedMonth) {
        setSelectedMonth(targetDate.slice(0, 7));
      }
      notifyAttendanceChanged();
      toast.success(`تم إضافة خصم ${formatExactDecimal(cleanAmount)} إلى خصم اليوم في الجدول`);
      return;
    }

    const targetMonthKey = targetDate.slice(0, 7);
    let remainingRepay = cleanAmount;
    let nextDayAdvance = currentAdvance;

    if (nextDayAdvance > 0) {
      const deductToday = Math.min(nextDayAdvance, remainingRepay);
      nextDayAdvance = roundToTwoDecimals(nextDayAdvance - deductToday);
      remainingRepay = roundToTwoDecimals(remainingRepay - deductToday);
    }

    let updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: targetDate,
      dateConfirmed: true,
      isLeave: existing ? isLeaveRecord(existing) : false,
      checkIn24: existing?.checkIn24,
      checkOut24: existing?.checkOut24,
      advanceAmount: nextDayAdvance,
      deductionAmount: currentDeduction,
      note: note || existing?.note || "",
    });

    if (remainingRepay > 0) {
      const otherMonthAdvanceRows = updated
        .filter(
          (r) =>
            r.userId === employee.userId &&
            r.date !== targetDate &&
            r.date.slice(0, 7) === targetMonthKey &&
            roundToTwoDecimals(r.advanceAmount) > 0,
        )
        .sort((a, b) => b.date.localeCompare(a.date));

      for (const row of otherMonthAdvanceRows) {
        if (remainingRepay <= 0) break;
        const rowAdv = roundToTwoDecimals(row.advanceAmount);
        const deductRow = Math.min(rowAdv, remainingRepay);
        const nextRowAdv = roundToTwoDecimals(rowAdv - deductRow);
        remainingRepay = roundToTwoDecimals(remainingRepay - deductRow);
        updated = upsertAttendanceRecord({
          userId: employee.userId,
          date: row.date,
          dateConfirmed: row.dateConfirmed !== false,
          isLeave: isLeaveRecord(row),
          checkIn24: row.checkIn24,
          checkOut24: row.checkOut24,
          advanceAmount: nextRowAdv,
          deductionAmount: roundToTwoDecimals(row.deductionAmount),
          note: row.note ?? "",
        });
      }
    }

    const actualDeducted = roundToTwoDecimals(cleanAmount - remainingRepay);
    if (actualDeducted > 0) {
      const nextLedger = appendRepayLedgerEntry({
        id: `${employee.userId}_${targetDate}_${Date.now()}`,
        userId: employee.userId,
        date: targetDate,
        amount: actualDeducted,
        note: note || undefined,
        createdAt: Date.now(),
      });
      setRepayLedger(nextLedger);
    }

    setRecords(updated);
    if (targetMonthKey !== selectedMonth) {
      setSelectedMonth(targetMonthKey);
    }
    notifyAttendanceChanged();
    toast.success(`تم خصم ${formatExactDecimal(actualDeducted)} من السلف المسجلة`);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  return (
    <div className="flex flex-col gap-6">
      {back}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={employee.displayName} userId={employee.userId} size="lg" />
          <div className="flex flex-col gap-2">
            <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold">
              {employee.displayName}
              {employee.active ? null : <Badge>{t("staff:inactive")}</Badge>}
              <Badge tone={employeeShift === "morning" ? "ok" : "warn"}>
                {getEmployeeShiftLabel(employeeShift)}
              </Badge>
            </h1>
            <p className="text-ink-2">{employee.roleName}</p>

            <div
              role="status"
              aria-label="تفاصيل السلف والتسوية والمتبقي على الموظف"
              className="mt-1 flex flex-wrap items-center gap-2 rounded-control border border-line bg-surface-2 px-3 py-2 text-xs font-bold"
            >
              <span className="rounded bg-surface px-2.5 py-1 text-ink">
                استلف: <bdi dir="ltr">{formatExactDecimal(totalAdvancesGross)}</bdi>
              </span>
              <span className="rounded bg-emerald-500/15 px-2.5 py-1 text-emerald-700">
                سدّد: <bdi dir="ltr">{formatExactDecimal(monthRepaidAmount)}</bdi>
              </span>
              <span className="rounded bg-amber-500/15 px-2.5 py-1 text-amber-700">
                خصومات: <bdi dir="ltr">{formatExactDecimal(monthDeductionsAmount)}</bdi>
              </span>
              <span className="rounded bg-brand/15 px-2.5 py-1 text-brand">
                تسوية من المستحقات: <bdi dir="ltr">{formatExactDecimal(settledFromEarnings)}</bdi>
              </span>
              <span
                className={`rounded px-2.5 py-1 ${
                  remainingAdvancesAmount > 0
                    ? "bg-danger/15 text-danger"
                    : "bg-emerald-500/15 text-emerald-700"
                }`}
              >
                متبقي سلف: <bdi dir="ltr">{formatExactDecimal(remainingAdvancesAmount)}</bdi>
              </span>
              <span
                className={`rounded px-2.5 py-1 ${
                  netBalanceAfterSettlement >= 0
                    ? "bg-emerald-500/15 text-emerald-700"
                    : "bg-danger/15 text-danger"
                }`}
              >
                {netBalanceAfterSettlement >= 0 ? "صافي ليه بعد التسوية: " : "صافي عليه بعد التسوية: "}
                <bdi dir="ltr">{formatExactDecimal(Math.abs(netBalanceAfterSettlement))}</bdi>
              </span>
              <span className="text-ink-2">
                ({t("staff:ledger.owed", { amount: formatDZD(employee.owed, lang) })})
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("cash.paid_in_out") ? (
            <>
              <Button variant="primary" onClick={() => setOpen("advance")}>
                {t("staff:advance.give")}
              </Button>
              <Button variant="outline" onClick={() => setOpen("repay")}>
                {t("staff:advance.repay")}
              </Button>
            </>
          ) : null}
          <Button variant="outline" onClick={() => setOpen("deduct")}>
            {t("staff:advance.deduct")}
          </Button>
        </div>
      </header>

      <ProfileCard
        employee={employee}
        dailyHours={dailyHours}
        onDailyHoursChange={handleDailyHoursChange}
        shift={employeeShift}
        onShiftChange={handleShiftChange}
      />
      <AttendanceSheetCard
        employee={employee}
        dailyHours={dailyHours}
        shift={employeeShift}
        onShiftChange={handleShiftChange}
        records={records}
        onRecordsChange={setRecords}
        repaidAmountForMonth={monthRepaidAmount}
        selectedMonth={selectedMonth}
        onSelectedMonthChange={setSelectedMonth}
        activeDate={sheetDateInput}
        onActiveDateChange={setSheetDateInput}
        paidMap={paidMap}
        onPaidMapChange={setPaidMap}
      />
      {can("reports.cash") ? <Shifts userId={employee.userId} /> : null}
      {open === "advance" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.give")}
          description="أدخل قيمة السلفة واضغط Enter لإضافتها على سلفة اليوم في الجدول"
          label="قيمة السلفة"
          hint="تُضاف إلى سلفة اليوم في الجدول وتُخصم من صافي المستحق"
          submitLabel="حفظ السلفة"
          onClose={() => setOpen(null)}
          onConfirm={(amount, note) => applyQuickActionToSheet("advance", amount, note)}
        />
      ) : null}
      {open === "repay" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.repay")}
          description="أدخل المبلغ المسدد واضغط Enter ليُخصم مباشرة من السلف المسجلة"
          label="قيمة السداد"
          hint="يُخصم من رصيد السلف المسجلة ولا يُضاف إلى الراتب الذي تم قبضه"
          submitLabel="تأكيد السداد"
          onClose={() => setOpen(null)}
          onConfirm={(amount, note) => applyQuickActionToSheet("repay", amount, note)}
        />
      ) : null}
      {open === "deduct" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.deduct")}
          description="أدخل قيمة الخصم واضغط Enter لإضافتها على خصم اليوم في الجدول"
          label="قيمة الخصم"
          hint="تُضاف إلى خصم اليوم في الجدول وتُخصم من صافي المستحق"
          submitLabel="حفظ الخصم"
          onClose={() => setOpen(null)}
          onConfirm={(amount, note) => applyQuickActionToSheet("deduct", amount, note)}
        />
      ) : null}
    </div>
  );
}

const text = (value: string) => (value.trim() === "" ? null : value.trim());

function ProfileCard({
  employee,
  dailyHours,
  onDailyHoursChange,
  shift,
  onShiftChange,
}: {
  employee: StaffProfile;
  dailyHours: number;
  onDailyHoursChange: (hours: number) => void;
  shift: EmployeeShiftType;
  onShiftChange: (nextShift: EmployeeShiftType) => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const save = useSetProfile();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [phone, setPhone] = useState(employee.phone ?? "");
  const [hireDate, setHireDate] = useState(employee.hireDate ?? "");
  const [salary, setSalary] = useState(
    employee.monthlySalary === null ? "" : formatAmountInput(employee.monthlySalary, lang),
  );
  const [hoursInput, setHoursInput] = useState(String(dailyHours));
  const [shiftInput, setShiftInput] = useState<EmployeeShiftType>(shift);
  const [commission, setCommission] = useState(formatPercentInput(employee.commissionBp, lang));
  const [note, setNote] = useState(employee.note ?? "");
  const [tried, setTried] = useState(false);

  useEffect(() => {
    setShiftInput(shift);
  }, [shift]);

  useEffect(() => {
    setHoursInput(String(dailyHours));
  }, [dailyHours]);

  const salaryValue = salary.trim() === "" ? null : parseAmount(salary);
  const salaryOk = salary.trim() === "" || (salaryValue !== null && salaryValue >= 0);
  const parsedHours = Number(hoursInput.replace(",", "."));
  const hoursOk = Number.isFinite(parsedHours) && parsedHours > 0 && parsedHours <= 24;
  const commissionBp = parsePercentBp(commission.trim() === "" ? "0" : commission);
  const commissionOk = commissionBp !== null && commissionBp <= COMMISSION_MAX_BP;

  const handleAvatarPick = async (file?: File) => {
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      writeUserAvatar(employee.userId, dataUrl);
      toast.success("تم حفظ صورة المستخدم");
    } catch {
      toast.error("تعذر تحميل الصورة");
    }
  };

  const handleAvatarRemove = () => {
    writeUserAvatar(employee.userId, null);
    toast.success("تمت إزالة صورة المستخدم");
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!salaryOk || !hoursOk || commissionBp === null || !commissionOk) return;
    onDailyHoursChange(parsedHours);
    onShiftChange(shiftInput);
    save.mutate(
      {
        userId: employee.userId,
        input: {
          phone: text(phone),
          hireDate: text(hireDate),
          monthlySalary: salaryValue,
          commissionBp,
          note: text(note),
        },
      },
      { onSuccess: () => toast.success(t("staff:profile.saved")) },
    );
  };

  return (
    <Card>
      <h2 className="text-xl font-bold">{t("staff:profile.title")}</h2>
      <div className="mb-4 flex flex-wrap items-center gap-4 border-b border-line pb-4">
        <Avatar name={employee.displayName} userId={employee.userId} size="lg" />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif,.avif,.webp,.bmp,.ico,.tif,.tiff,.svg"
            className="hidden"
            onChange={(event) => {
              void handleAvatarPick(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            اختيار صورة للمستخدم
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={handleAvatarRemove}
          >
            إزالة الصورة
          </Button>
        </div>
      </div>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Field id="staff-phone" label={t("staff:profile.phone")}>
            <Input
              id="staff-phone"
              dir="ltr"
              inputMode="tel"
              maxLength={20}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </Field>
          <Field id="staff-hire-date" label={t("staff:profile.hireDate")}>
            <Input
              id="staff-hire-date"
              type="date"
              dir="ltr"
              value={hireDate}
              onChange={(event) => setHireDate(event.target.value)}
            />
          </Field>
          <Field
            id="staff-salary"
            label={t("staff:profile.salary")}
            error={tried && !salaryOk ? t("validation:amountFormat") : undefined}
          >
            <NumericInput id="staff-salary" value={salary} onValueChange={setSalary} />
          </Field>
          <Field
            id="staff-daily-hours"
            label="ساعات العمل اليومية"
            hint="عدد الساعات المتفق عليها يومياً"
            error={tried && !hoursOk ? "أدخل عدد ساعات صحيح (1 إلى 24)" : undefined}
          >
            <Input
              id="staff-daily-hours"
              dir="ltr"
              type="number"
              step="0.5"
              min="0.5"
              max="24"
              value={hoursInput}
              onChange={(event) => setHoursInput(event.target.value)}
            />
          </Field>
          <Field
            id="staff-shift"
            label="الوردية / الشفت"
            hint="تتحول تلقائياً مع جدول الحضور والانصراف"
          >
            <NativeSelect
              id="staff-shift"
              value={shiftInput}
              onChange={(event) => {
                const next = normalizeEmployeeShift(event.target.value);
                setShiftInput(next);
                onShiftChange(next);
              }}
            >
              <option value="morning">وردية صباحية</option>
              <option value="evening">وردية مسائية</option>
              <option value="between_shifts">بين الصباح والمساء</option>
            </NativeSelect>
          </Field>
          <Field
            id="staff-commission"
            label={t("staff:profile.commission")}
            hint={t("staff:profile.commissionHint")}
            error={tried && !commissionOk ? t("errors:staff_amount_invalid") : undefined}
          >
            <Input
              id="staff-commission"
              dir="ltr"
              inputMode="decimal"
              value={commission}
              onChange={(event) => setCommission(event.target.value)}
            />
          </Field>
        </div>
        <Field id="staff-note" label={t("staff:profile.note")} optional={t("customers:form.optional")}>
          <Input
            id="staff-note"
            dir="auto"
            maxLength={200}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        {save.error ? (
          <p role="alert" className="text-danger">
            {errorText(save.error)}
          </p>
        ) : null}
        <Button type="submit" variant="secondary" className="self-start" disabled={save.isPending}>
          {t("staff:profile.save")}
        </Button>
      </form>
    </Card>
  );
}

interface RowEditDraft {
  date: string;
  dateConfirmed: boolean;
  shift: EmployeeShiftType;
  isLeave: boolean;
  checkInDec: string;
  checkInMeridiem: Meridiem;
  checkOutDec: string;
  checkOutMeridiem: Meridiem;
  advance: string;
  deduction: string;
}

interface ExportScheduleRow {
  id: string;
  date: string;
  dateConfirmed: boolean;
  isLeave: boolean;
  shiftLabel: string;
  checkIn24: string | null;
  checkOut24: string | null;
  workedMinutes: number;
  diffMinutes: number;
  dayEarned: number;
  advanceAmount: number;
  deductionAmount: number;
  dayNet: number;
  runningBalance: number;
}

function downloadFileContent(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function exportScheduleWithAvatarHtml(params: {
  employeeName: string;
  roleName?: string;
  monthKey: string;
  daysInMonth: number;
  daysDeltaFrom30: number;
  expectedDailyHours: number;
  baseMonthlySalary: number;
  effectiveMonthlySalary: number;
  dailyRate: number;
  hourlyRate: number;
  avatarDataUrl: string | null;
  rows: ExportScheduleRow[];
  totalWorkedMinutes: number;
  totalDiffMinutes: number;
  totalEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  finalBalance: number;
  previousMonthBalance: number;
  actualEmployeeSalary: number;
  paidSalary: number;
  remainingOrCarryNextMonth: number;
}): void {
  const {
    employeeName,
    roleName,
    monthKey,
    daysInMonth,
    daysDeltaFrom30,
    expectedDailyHours,
    baseMonthlySalary,
    effectiveMonthlySalary,
    dailyRate,
    hourlyRate,
    avatarDataUrl,
    rows,
    totalWorkedMinutes,
    totalDiffMinutes,
    totalEarned,
    totalAdvances,
    totalDeductions,
    finalBalance,
    previousMonthBalance,
    actualEmployeeSalary,
    paidSalary,
    remainingOrCarryNextMonth,
  } = params;

  const workedTot = splitMinutesToHoursAndMinutes(totalWorkedMinutes);
  const diffTot = splitMinutesToHoursAndMinutes(totalDiffMinutes);
  const netStatusText =
    finalBalance >= 0
      ? `صافي ليه: ${formatExactDecimal(finalBalance)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(finalBalance))}`;
  const deltaText =
    daysDeltaFrom30 > 0
      ? ` (+${daysDeltaFrom30} يوم)`
      : daysDeltaFrom30 < 0
        ? ` (${daysDeltaFrom30} يوم)`
        : " (30 يوم)";

  const avatarHtml = avatarDataUrl
    ? `<img src="${escapeHtmlText(avatarDataUrl)}" alt="${escapeHtmlText(employeeName)}" style="width:92px;height:92px;object-fit:cover;border-radius:10px;border:2px solid #1E3A5F;" />`
    : `<div style="width:92px;height:92px;border-radius:10px;background:#1E3A5F;color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px;font-weight:bold;margin:auto;">${escapeHtmlText(employeeName.slice(0, 1) || "؟")}</div>`;

  const bodyRowsHtml =
    rows.length === 0
      ? `<tr><td colspan="15" style="padding:12px;color:#475569;font-weight:bold;">لا توجد سجلات حضور أو إجازات أو سلف أو خصومات في شهر ${escapeHtmlText(monthKey)}</td></tr>`
      : rows
          .map((r) => {
            if (r.isLeave) {
              return `
                <tr style="background:#F0F9FF;">
                  <td>${escapeHtmlText(formatWeekdayArabic(r.date) || "—")}</td>
                  <td dir="ltr">${escapeHtmlText(r.date)}</td>
                  <td>${r.dateConfirmed ? "مؤكد" : "غير مؤكد"}</td>
                  <td style="font-weight:bold;color:#0369A1;">إجازة</td>
                  <td dir="ltr">00:00</td>
                  <td dir="ltr">00:00</td>
                  <td dir="ltr">0</td>
                  <td dir="ltr">00</td>
                  <td dir="ltr">0</td>
                  <td dir="ltr">00</td>
                  <td dir="ltr">0.00</td>
                  <td dir="ltr">0.00</td>
                  <td dir="ltr">0.00</td>
                  <td dir="ltr" style="font-weight:bold;color:#0369A1;">0.00</td>
                  <td>إجازة</td>
                </tr>
              `;
            }
            const wSplit = splitMinutesToHoursAndMinutes(r.workedMinutes);
            const dSplit = splitMinutesToHoursAndMinutes(r.diffMinutes);
            const dayNetVal = roundToTwoDecimals(r.dayNet ?? r.runningBalance);
            const isPos = dayNetVal >= 0;
            const netCell = `${isPos ? "ليه " : "عليه "}${formatExactDecimal(Math.abs(dayNetVal))}`;
            return `
              <tr>
                <td>${escapeHtmlText(formatWeekdayArabic(r.date) || "—")}</td>
                <td dir="ltr">${escapeHtmlText(r.date)}</td>
                <td>${r.dateConfirmed ? "مؤكد" : "غير مؤكد"}</td>
                <td>${escapeHtmlText(r.shiftLabel)}</td>
                <td dir="ltr">${escapeHtmlText(r.checkIn24 ?? "—")}</td>
                <td dir="ltr">${escapeHtmlText(r.checkOut24 ?? "—")}</td>
                <td dir="ltr">${escapeHtmlText(wSplit.hoursLabel)}</td>
                <td dir="ltr">${escapeHtmlText(wSplit.minutesLabel)}</td>
                <td dir="ltr">${escapeHtmlText(dSplit.hoursLabel)}</td>
                <td dir="ltr">${escapeHtmlText(dSplit.minutesLabel)}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r.dayEarned))}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r.advanceAmount))}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r.deductionAmount))}</td>
                <td dir="ltr" style="font-weight:bold;color:${isPos ? "#047857" : "#B91C1C"};background:${isPos ? "#ECFDF5" : "#FEF2F2"};">${escapeHtmlText(netCell)}</td>
                <td>${r.dateConfirmed && !r.checkIn24 && !r.checkOut24 && (r.advanceAmount > 0 || r.deductionAmount > 0) ? "مالية" : ""}</td>
              </tr>
            `;
          })
          .join("");

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>كشف الحضور والانصراف واليومية الشهرية - ${escapeHtmlText(employeeName)}</title>
  <style>
    body { font-family: Tahoma, Arial, sans-serif; background: #F8FAFC; color: #0F172A; margin: 20px; }
    table { width: 100%; border-collapse: collapse; background: #FFFFFF; margin-bottom: 12px; }
    th, td { border: 1px solid #94A3B8; padding: 7px 8px; text-align: center; font-size: 12.5px; }
    .title-banner { background: #1E3A5F; color: #FFFFFF; font-size: 18px; font-weight: bold; padding: 12px; }
    .meta-lbl { background: #E2E8F0; color: #1E3A5F; font-weight: bold; }
    .tbl-head { background: #0F4C81; color: #FFFFFF; font-weight: bold; }
    .tot-row td { background: #DBEAFE; font-weight: bold; border-color: #1E3A5F; }
    .settle-lbl { background: #E2E8F0; color: #1E3A5F; font-weight: bold; }
    .settle-val { font-weight: bold; }
  </style>
</head>
<body>
  <table>
    <tr>
      <td colspan="15" class="title-banner">كشف الحضور والانصراف واليومية الشهرية — الموظف: ${escapeHtmlText(employeeName)}${roleName ? ` (${escapeHtmlText(roleName)})` : ""}</td>
    </tr>
    <tr>
      <td class="meta-lbl" colspan="2">اسم الموظف</td>
      <td colspan="4" style="font-weight:bold;">${escapeHtmlText(employeeName)}</td>
      <td class="meta-lbl" colspan="2">الشهر وأيامه</td>
      <td colspan="5" style="font-weight:bold;">${escapeHtmlText(`${monthKey} (${daysInMonth} يوم${deltaText})`)}</td>
      <td rowspan="3" colspan="2" style="background:#F1F5F9;vertical-align:middle;">${avatarHtml}</td>
    </tr>
    <tr>
      <td class="meta-lbl" colspan="2">المرتب الأساسي</td>
      <td colspan="2" dir="ltr" style="font-weight:bold;">${escapeHtmlText(formatExactDecimal(baseMonthlySalary))}</td>
      <td class="meta-lbl" colspan="2">مرتب (${daysInMonth} يوم)</td>
      <td colspan="2" dir="ltr" style="font-weight:bold;">${escapeHtmlText(formatExactDecimal(effectiveMonthlySalary))}</td>
      <td class="meta-lbl" colspan="2">الساعات اليومية</td>
      <td colspan="3" style="font-weight:bold;">${escapeHtmlText(`${expectedDailyHours} ساعة`)}</td>
    </tr>
    <tr>
      <td class="meta-lbl" colspan="2">أجر اليوم (÷30)</td>
      <td colspan="2" dir="ltr" style="font-weight:bold;">${escapeHtmlText(formatExactDecimal(dailyRate))}</td>
      <td class="meta-lbl" colspan="2">سعر الساعة</td>
      <td colspan="2" dir="ltr" style="font-weight:bold;">${escapeHtmlText(formatExactDecimal(hourlyRate))}</td>
      <td class="meta-lbl" colspan="2">نتيجة الشهر</td>
      <td colspan="3" style="font-weight:bold;color:${finalBalance >= 0 ? "#047857" : "#B91C1C"};">${escapeHtmlText(netStatusText)}</td>
    </tr>
  </table>

  <table>
    <thead>
      <tr class="tbl-head">
        <th rowspan="2">اليوم</th>
        <th rowspan="2">التاريخ</th>
        <th rowspan="2">تأكيد التاريخ</th>
        <th rowspan="2">الوردية</th>
        <th rowspan="2">الحضور (24س)</th>
        <th rowspan="2">الانصراف (24س)</th>
        <th colspan="2">ساعات العمل الفعلي</th>
        <th colspan="2">فرق ساعات العمل</th>
        <th rowspan="2">مستحق اليوم</th>
        <th rowspan="2">السلف</th>
        <th rowspan="2">الخصم</th>
        <th rowspan="2">صافي اليوم</th>
        <th rowspan="2">ملاحظات</th>
      </tr>
      <tr class="tbl-head">
        <th>س</th>
        <th>د</th>
        <th>س</th>
        <th>د</th>
      </tr>
    </thead>
    <tbody>
      ${bodyRowsHtml}
    </tbody>
    <tfoot>
      <tr class="tot-row">
        <td colspan="6">الإجمالي الشهري</td>
        <td dir="ltr">${escapeHtmlText(workedTot.hoursLabel)}</td>
        <td dir="ltr">${escapeHtmlText(workedTot.minutesLabel)}</td>
        <td dir="ltr">${escapeHtmlText(diffTot.hoursLabel)}</td>
        <td dir="ltr">${escapeHtmlText(diffTot.minutesLabel)}</td>
        <td dir="ltr">${escapeHtmlText(formatExactDecimal(totalEarned))}</td>
        <td dir="ltr">${escapeHtmlText(formatExactDecimal(totalAdvances))}</td>
        <td dir="ltr">${escapeHtmlText(formatExactDecimal(totalDeductions))}</td>
        <td colspan="2" style="color:${finalBalance >= 0 ? "#047857" : "#B91C1C"};">${escapeHtmlText(netStatusText)}</td>
      </tr>
    </tfoot>
  </table>

  <table>
    <tr>
      <td class="settle-lbl">رصيد في الشهر السابق</td>
      <td class="settle-val" dir="ltr">${escapeHtmlText(formatExactDecimal(previousMonthBalance))}</td>
      <td class="settle-lbl">راتب الموظف الفعلي</td>
      <td class="settle-val" dir="ltr">${escapeHtmlText(formatExactDecimal(actualEmployeeSalary))}</td>
      <td class="settle-lbl">الراتب الذي تم قبضه</td>
      <td class="settle-val" dir="ltr">${escapeHtmlText(formatExactDecimal(paidSalary))}</td>
      <td class="settle-lbl">${remainingOrCarryNextMonth >= 0 ? "المتبقي / مرحّل للشهر التالي" : "مرحّل عليه للشهر التالي"}</td>
      <td class="settle-val" dir="ltr" style="color:${remainingOrCarryNextMonth >= 0 ? "#047857" : "#B91C1C"};">${escapeHtmlText(formatExactDecimal(remainingOrCarryNextMonth))}</td>
    </tr>
  </table>
</body>
</html>`;

  downloadFileContent(
    `schedule-with-photo-${employeeName.replace(/\s+/g, "_")}-${monthKey}.html`,
    html,
    "text/html;charset=utf-8",
  );
}

async function exportMonthlyScheduleAsPng(params: {
  employeeName: string;
  roleName?: string;
  monthKey: string;
  daysInMonth: number;
  daysDeltaFrom30: number;
  expectedDailyHours: number;
  baseMonthlySalary: number;
  effectiveMonthlySalary: number;
  dailyRate: number;
  hourlyRate: number;
  avatarDataUrl: string | null;
  rows: ExportScheduleRow[];
  totalWorkedMinutes: number;
  totalDiffMinutes: number;
  totalEarned: number;
  totalAdvances: number;
  totalDeductions: number;
  finalBalance: number;
  previousMonthBalance: number;
  actualEmployeeSalary: number;
  paidSalary: number;
  remainingOrCarryNextMonth: number;
}): Promise<void> {
  const {
    employeeName,
    roleName,
    monthKey,
    daysInMonth,
    daysDeltaFrom30,
    expectedDailyHours,
    baseMonthlySalary,
    effectiveMonthlySalary,
    dailyRate,
    hourlyRate,
    avatarDataUrl,
    rows,
    totalWorkedMinutes,
    totalDiffMinutes,
    totalEarned,
    totalAdvances,
    totalDeductions,
    finalBalance,
    previousMonthBalance,
    actualEmployeeSalary,
    paidSalary,
    remainingOrCarryNextMonth,
  } = params;

  const colWidths = [92, 104, 88, 112, 126, 126, 62, 62, 62, 62, 108, 94, 94, 146, 154];
  const tableWidth = colWidths.reduce((a, b) => a + b, 0);
  const padX = 24;
  const padY = 24;
  const width = tableWidth + padX * 2;

  const titleH = 54;
  const metaRowH = 40;
  const metaBlockH = metaRowH * 3;
  const gap1H = 14;
  const headerRowH = 44;
  const dataRowH = 38;
  const totalRowH = 44;
  const gap2H = 14;
  const settleRowH = 46;
  const footerNoteH = 28;

  const height =
    padY * 2 +
    titleH +
    metaBlockH +
    gap1H +
    headerRowH +
    Math.max(rows.length, 1) * dataRowH +
    totalRowH +
    gap2H +
    settleRowH +
    footerNoteH;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.scale(scale, scale);

  ctx.fillStyle = "#F8FAFC";
  ctx.fillRect(0, 0, width, height);

  const startX = padX;
  let y = padY;

  const drawCell = (
    x: number,
    cellY: number,
    w: number,
    h: number,
    textVal: string,
    opts?: {
      bg?: string;
      color?: string;
      font?: string;
      borderColor?: string;
      align?: CanvasTextAlign;
      pad?: number;
    },
  ) => {
    const bg = opts?.bg ?? "#FFFFFF";
    const color = opts?.color ?? "#0F172A";
    const font = opts?.font ?? "600 13px Tahoma, Arial, sans-serif";
    const borderColor = opts?.borderColor ?? "#CBD5E1";
    const align = opts?.align ?? "center";
    const pad = opts?.pad ?? 6;

    ctx.fillStyle = bg;
    ctx.fillRect(x, cellY, w, h);

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, cellY + 0.5, w - 1, h - 1);

    ctx.fillStyle = color;
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";

    let tx = x + w / 2;
    if (align === "right") tx = x + w - pad;
    else if (align === "left") tx = x + pad;

    const maxTextW = Math.max(10, w - pad * 2);
    let display = textVal;
    if (ctx.measureText(display).width > maxTextW) {
      while (display.length > 1 && ctx.measureText(`${display}…`).width > maxTextW) {
        display = display.slice(0, -1);
      }
      display = `${display}…`;
    }
    ctx.fillText(display, tx, cellY + h / 2 + 0.5);
  };

  drawCell(
    startX,
    y,
    tableWidth,
    titleH,
    `كشف الحضور والانصراف واليومية الشهرية — ${employeeName}${roleName ? ` (${roleName})` : ""}`,
    {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 19px Tahoma, Arial, sans-serif",
      borderColor: "#1E3A5F",
    },
  );
  y += titleH;

  let avatarImg: HTMLImageElement | null = null;
  if (avatarDataUrl && avatarDataUrl.trim()) {
    avatarImg = await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = avatarDataUrl;
    });
  }

  const avatarColW = colWidths[0]! + colWidths[1]!;
  const metaRightX = startX + tableWidth - avatarColW;
  const metaAreaW = tableWidth - avatarColW;

  ctx.fillStyle = "#F1F5F9";
  ctx.fillRect(metaRightX, y, avatarColW, metaBlockH);
  ctx.strokeStyle = "#94A3B8";
  ctx.lineWidth = 1;
  ctx.strokeRect(metaRightX + 0.5, y + 0.5, avatarColW - 1, metaBlockH - 1);

  const imgSize = 92;
  const imgX = metaRightX + (avatarColW - imgSize) / 2;
  const imgY = y + (metaBlockH - imgSize) / 2;

  if (avatarImg) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(imgX, imgY, imgSize, imgSize, 10);
    ctx.clip();
    const iw = avatarImg.naturalWidth || avatarImg.width;
    const ih = avatarImg.naturalHeight || avatarImg.height;
    const side = Math.min(iw, ih);
    const sx = (iw - side) / 2;
    const sy = (ih - side) / 2;
    ctx.drawImage(avatarImg, sx, sy, side, side, imgX, imgY, imgSize, imgSize);
    ctx.restore();
    ctx.strokeStyle = "#1E3A5F";
    ctx.lineWidth = 2;
    ctx.strokeRect(imgX, imgY, imgSize, imgSize);
  } else {
    ctx.fillStyle = "#1E3A5F";
    ctx.beginPath();
    ctx.roundRect(imgX, imgY, imgSize, imgSize, 10);
    ctx.fill();
    const initials =
      employeeName
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0] ?? "")
        .join("")
        .toUpperCase() || "؟";
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 28px Tahoma, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(initials, imgX + imgSize / 2, imgY + imgSize / 2 + 1);
  }

  const deltaText =
    daysDeltaFrom30 > 0
      ? ` (+${daysDeltaFrom30} يوم)`
      : daysDeltaFrom30 < 0
        ? ` (${daysDeltaFrom30} يوم)`
        : " (30 يوم)";
  const netLabel =
    finalBalance >= 0
      ? `صافي ليه: ${formatExactDecimal(finalBalance)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(finalBalance))}`;

  const metaLayout: Array<
    Array<{ text: string; ratio: number; bg: string; color: string; bold?: boolean }>
  > = [
    [
      { text: `${monthKey} (${daysInMonth} يوم${deltaText})`, ratio: 0.24, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "الشهر وأيامه", ratio: 0.14, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
      { text: employeeName, ratio: 0.44, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "اسم الموظف", ratio: 0.18, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
    ],
    [
      { text: `${expectedDailyHours} ساعة`, ratio: 0.14, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "الساعات اليومية", ratio: 0.16, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
      { text: formatExactDecimal(effectiveMonthlySalary), ratio: 0.18, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: `مرتب (${daysInMonth} يوم)`, ratio: 0.16, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
      { text: formatExactDecimal(baseMonthlySalary), ratio: 0.18, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "المرتب الأساسي", ratio: 0.18, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
    ],
    [
      {
        text: netLabel,
        ratio: 0.24,
        bg: finalBalance >= 0 ? "#ECFDF5" : "#FEF2F2",
        color: finalBalance >= 0 ? "#047857" : "#B91C1C",
        bold: true,
      },
      { text: "نتيجة الشهر", ratio: 0.14, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
      { text: formatExactDecimal(hourlyRate), ratio: 0.14, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "سعر الساعة", ratio: 0.12, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
      { text: formatExactDecimal(dailyRate), ratio: 0.18, bg: "#FFFFFF", color: "#0F172A", bold: true },
      { text: "أجر اليوم (÷30)", ratio: 0.18, bg: "#E2E8F0", color: "#1E3A5F", bold: true },
    ],
  ];

  metaLayout.forEach((rowItems, rIdx) => {
    let cursorX = startX;
    rowItems.forEach((item) => {
      const segW = metaAreaW * item.ratio;
      drawCell(cursorX, y + rIdx * metaRowH, segW, metaRowH, item.text, {
        bg: item.bg,
        color: item.color,
        font: `${item.bold ? "bold" : "600"} 13px Tahoma, Arial, sans-serif`,
        borderColor: "#94A3B8",
      });
      cursorX += segW;
    });
  });

  y += metaBlockH + gap1H;

  const headers = [
    "اليوم",
    "التاريخ",
    "تأكيد التاريخ",
    "الوردية",
    "الحضور (24س)",
    "الانصراف (24س)",
    "الفعلي س",
    "الفعلي د",
    "الفرق س",
    "الفرق د",
    "مستحق اليوم",
    "السلف",
    "الخصم",
    "صافي اليوم",
    "ملاحظات",
  ];

  let rtlCursorX = startX + tableWidth;
  headers.forEach((hText, idx) => {
    const cw = colWidths[idx]!;
    rtlCursorX -= cw;
    drawCell(rtlCursorX, y, cw, headerRowH, hText, {
      bg: "#0F4C81",
      color: "#FFFFFF",
      font: "bold 13px Tahoma, Arial, sans-serif",
      borderColor: "#CBD5E1",
    });
  });
  y += headerRowH;

  if (rows.length === 0) {
    drawCell(startX, y, tableWidth, dataRowH, `لا توجد سجلات حضور أو إجازات أو سلف أو خصومات في شهر ${monthKey}`, {
      bg: "#FFFFFF",
      color: "#475569",
      font: "bold 13px Tahoma, Arial, sans-serif",
    });
    y += dataRowH;
  } else {
    rows.forEach((r, idx) => {
      if (r.isLeave) {
        const leaveCells: Array<{ text: string; bg?: string; color?: string; bold?: boolean }> = [
          { text: formatWeekdayArabic(r.date) || "—", bold: true },
          { text: r.date, bold: true },
          { text: r.dateConfirmed ? "مؤكد" : "غير مؤكد", bold: true },
          { text: "إجازة", color: "#0369A1", bold: true },
          { text: "00:00" },
          { text: "00:00" },
          { text: "0" },
          { text: "00" },
          { text: "0" },
          { text: "00" },
          { text: "0.00" },
          { text: "0.00" },
          { text: "0.00" },
          { text: "0.00", bg: "#F0F9FF", color: "#0369A1", bold: true },
          { text: "إجازة" },
        ];
        let rx = startX + tableWidth;
        leaveCells.forEach((cell, cIdx) => {
          const cw = colWidths[cIdx]!;
          rx -= cw;
          drawCell(rx, y, cw, dataRowH, cell.text, {
            bg: cell.bg ?? "#F0F9FF",
            color: cell.color ?? "#0F172A",
            font: `${cell.bold ? "bold" : "600"} 12.5px Tahoma, Arial, sans-serif`,
          });
        });
        y += dataRowH;
        return;
      }

      const rowBg = idx % 2 === 1 ? "#F1F5F9" : "#FFFFFF";
      const dayNetVal = roundToTwoDecimals(r.dayNet ?? r.runningBalance);
      const balPositive = dayNetVal >= 0;
      const balText = balPositive
        ? `ليه ${formatExactDecimal(dayNetVal)}`
        : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
      const diffColor =
        r.diffMinutes > 0 ? "#047857" : r.diffMinutes < 0 ? "#B91C1C" : "#0F172A";

      const workedSplit = splitMinutesToHoursAndMinutes(r.workedMinutes);
      const diffSplit = splitMinutesToHoursAndMinutes(r.diffMinutes);
      const values: Array<{ text: string; bg?: string; color?: string; bold?: boolean }> = [
        { text: formatWeekdayArabic(r.date) || "—", bold: true },
        { text: r.date, bold: true },
        {
          text: r.dateConfirmed ? "مؤكد" : "غير مؤكد",
          color: r.dateConfirmed ? "#047857" : "#B45309",
          bold: true,
        },
        { text: r.shiftLabel, bold: true },
        { text: r.checkIn24 ?? "—" },
        { text: r.checkOut24 ?? "—" },
        { text: workedSplit.hoursLabel, bold: true },
        { text: workedSplit.minutesLabel, bold: true },
        { text: diffSplit.hoursLabel, color: diffColor, bold: diffSplit.hoursValue !== 0 },
        { text: diffSplit.minutesLabel, color: diffColor, bold: diffSplit.minutesValue !== 0 },
        { text: formatExactDecimal(r.dayEarned), bold: true },
        { text: formatExactDecimal(r.advanceAmount) },
        { text: formatExactDecimal(r.deductionAmount) },
        {
          text: balText,
          bg: balPositive ? "#ECFDF5" : "#FEF2F2",
          color: balPositive ? "#047857" : "#B91C1C",
          bold: true,
        },
        { text: r.dateConfirmed && !r.checkIn24 && !r.checkOut24 && (r.advanceAmount > 0 || r.deductionAmount > 0) ? "مالية" : "" },
      ];

      let rx = startX + tableWidth;
      values.forEach((cell, cIdx) => {
        const cw = colWidths[cIdx]!;
        rx -= cw;
        drawCell(rx, y, cw, dataRowH, cell.text, {
          bg: cell.bg ?? rowBg,
          color: cell.color ?? "#0F172A",
          font: `${cell.bold ? "bold" : "600"} 12.5px Tahoma, Arial, sans-serif`,
        });
      });
      y += dataRowH;
    });
  }

  const totalSpanRightW = colWidths.slice(0, 6).reduce((a, b) => a + b, 0);
  const totalSpanLeftW = colWidths.slice(13, 15).reduce((a, b) => a + b, 0);
  const totalWorkedSplit = splitMinutesToHoursAndMinutes(totalWorkedMinutes);
  const totalDiffSplit = splitMinutesToHoursAndMinutes(totalDiffMinutes);
  let txCursor = startX + tableWidth;

  txCursor -= totalSpanRightW;
  drawCell(txCursor, y, totalSpanRightW, totalRowH, "الإجمالي الشهري", {
    bg: "#DBEAFE",
    color: "#0F172A",
    font: "bold 14px Tahoma, Arial, sans-serif",
    borderColor: "#1E3A5F",
  });

  const totCells: Array<{ idx: number; text: string }> = [
    { idx: 6, text: totalWorkedSplit.hoursLabel },
    { idx: 7, text: totalWorkedSplit.minutesLabel },
    { idx: 8, text: totalDiffSplit.hoursLabel },
    { idx: 9, text: totalDiffSplit.minutesLabel },
    { idx: 10, text: formatExactDecimal(totalEarned) },
    { idx: 11, text: formatExactDecimal(totalAdvances) },
    { idx: 12, text: formatExactDecimal(totalDeductions) },
  ];

  totCells.forEach((tc) => {
    const cw = colWidths[tc.idx]!;
    txCursor -= cw;
    drawCell(txCursor, y, cw, totalRowH, tc.text, {
      bg: "#DBEAFE",
      color: "#0F172A",
      font: "bold 13px Tahoma, Arial, sans-serif",
      borderColor: "#1E3A5F",
    });
  });

  txCursor -= totalSpanLeftW;
  drawCell(txCursor, y, totalSpanLeftW, totalRowH, netLabel, {
    bg: finalBalance >= 0 ? "#ECFDF5" : "#FEF2F2",
    color: finalBalance >= 0 ? "#047857" : "#B91C1C",
    font: "bold 13.5px Tahoma, Arial, sans-serif",
    borderColor: "#1E3A5F",
  });

  y += totalRowH + gap2H;

  const settleItems: Array<{ label: string; value: string; bg: string; color: string }> = [
    {
      label: "رصيد سابق",
      value: formatExactDecimal(previousMonthBalance),
      bg: previousMonthBalance >= 0 ? "#ECFDF5" : "#FEF2F2",
      color: previousMonthBalance >= 0 ? "#047857" : "#B91C1C",
    },
    {
      label: "الراتب الفعلي",
      value: formatExactDecimal(actualEmployeeSalary),
      bg: "#FFFFFF",
      color: "#0F172A",
    },
    {
      label: "ما تم قبضه",
      value: formatExactDecimal(paidSalary),
      bg: "#FFFFFF",
      color: "#0F172A",
    },
    {
      label: remainingOrCarryNextMonth >= 0 ? "المتبقي / مرحّل" : "مرحّل عليه",
      value: formatExactDecimal(remainingOrCarryNextMonth),
      bg: remainingOrCarryNextMonth >= 0 ? "#ECFDF5" : "#FEF2F2",
      color: remainingOrCarryNextMonth >= 0 ? "#047857" : "#B91C1C",
    },
  ];

  const eachBoxW = tableWidth / (settleItems.length * 2);
  let sxCursor = startX + tableWidth;
  settleItems.forEach((item) => {
    sxCursor -= eachBoxW;
    drawCell(sxCursor, y, eachBoxW, settleRowH, item.label, {
      bg: "#E2E8F0",
      color: "#1E3A5F",
      font: "bold 13px Tahoma, Arial, sans-serif",
      borderColor: "#94A3B8",
    });
    sxCursor -= eachBoxW;
    drawCell(sxCursor, y, eachBoxW, settleRowH, item.value, {
      bg: item.bg,
      color: item.color,
      font: "bold 14px Tahoma, Arial, sans-serif",
      borderColor: "#94A3B8",
    });
  });

  y += settleRowH + 6;
  ctx.fillStyle = "#64748B";
  ctx.font = "600 11.5px Tahoma, Arial, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    `تم استخراج كشف الشهر الكامل (${monthKey}) للموظف: ${employeeName} — جميع الخانات والأرصدة مضمّنة بدون نقصان`,
    startX + tableWidth,
    y + 12,
  );

  const pngUrl = canvas.toDataURL("image/png");
  const link = document.createElement("a");
  link.href = pngUrl;
  link.download = `schedule-${employeeName.replace(/\s+/g, "_")}-${monthKey}.png`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function parseMajorMoneyInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "").replace(/٬/g, "").replace(/٫/g, ".");
  if (cleaned === "") return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundToTwoDecimals(num);
}

function stripShiftTagFromNote(note: string | undefined): string {
  if (!note) return "";
  return note.replace(/\s*\[shift:(morning|evening|between_shifts)\]\s*/g, " ").trim();
}

function composeNoteWithShift(note: string | undefined, shift: EmployeeShiftType): string {
  const cleanText = stripShiftTagFromNote(note);
  return cleanText ? `${cleanText} [shift:${shift}]` : `[shift:${shift}]`;
}

function AttendanceSheetCard({
  employee,
  dailyHours,
  shift,
  onShiftChange,
  records,
  onRecordsChange,
  repaidAmountForMonth,
  selectedMonth,
  onSelectedMonthChange,
  activeDate,
  onActiveDateChange,
  paidMap,
  onPaidMapChange,
}: {
  employee: StaffProfile;
  dailyHours: number;
  shift: EmployeeShiftType;
  onShiftChange: (nextShift: EmployeeShiftType) => void;
  records: ReturnType<typeof readAllAttendanceRecords>;
  onRecordsChange: (next: ReturnType<typeof readAllAttendanceRecords>) => void;
  repaidAmountForMonth: number;
  selectedMonth: string;
  onSelectedMonthChange: (nextMonth: string) => void;
  activeDate: string;
  onActiveDateChange: (nextDate: string) => void;
  paidMap: Record<string, number>;
  onPaidMapChange: (nextMap: Record<string, number>) => void;
}) {
  const initialMeridiems = getShiftDefaultMeridiems(shift);
  const [dateConfirmed, setDateConfirmed] = useState<boolean>(true);
  const [isLeaveForm, setIsLeaveForm] = useState<boolean>(false);
  const [checkInDec, setCheckInDec] = useState<string>("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>(initialMeridiems.checkIn);
  const [checkOutDec, setCheckOutDec] = useState<string>("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>(initialMeridiems.checkOut);
  const [advanceInput, setAdvanceInput] = useState<string>("");
  const [deductionInput, setDeductionInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);

  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<RowEditDraft | null>(null);

  useEffect(() => {
    const nextMeridiems = getShiftDefaultMeridiems(shift);
    setCheckInMeridiem(nextMeridiems.checkIn);
    setCheckOutMeridiem(nextMeridiems.checkOut);
  }, [shift]);

  const [prevOverrideMap, setPrevOverrideMap] = useState<Record<string, number>>(() =>
    readSignedMoneyMap(PREV_BALANCE_OVERRIDE_KEY),
  );

  const monthKeyId = `${employee.userId}::${selectedMonth}`;
  const prevMonthKey = previousMonthKeyFrom(selectedMonth);
  const prevMonthId = prevMonthKey ? `${employee.userId}::${prevMonthKey}` : "";

  const prevMonthSummary = useMemo(() => {
    if (!prevMonthKey) return null;
    return buildMonthlyAttendanceSheet({
      userId: employee.userId,
      monthKey: prevMonthKey,
      monthlySalary: employee.monthlySalary,
      expectedDailyHours: dailyHours,
      records,
    });
  }, [dailyHours, employee.monthlySalary, employee.userId, prevMonthKey, records]);

  const computedPrevMonthBalance = useMemo(() => {
    if (!prevMonthSummary || prevMonthSummary.rows.length === 0) return 0;
    const prevCarryIn = prevMonthId && prevMonthId in prevOverrideMap ? prevOverrideMap[prevMonthId]! : 0;
    const prevActualSalary = roundToTwoDecimals(prevCarryIn + prevMonthSummary.finalBalance);
    const prevPaid = prevMonthId && prevMonthId in paidMap ? paidMap[prevMonthId]! : 0;
    return roundToTwoDecimals(prevActualSalary - prevPaid);
  }, [paidMap, prevMonthId, prevMonthSummary, prevOverrideMap]);

  const previousMonthBalance = useMemo(() => {
    if (monthKeyId in prevOverrideMap) {
      return prevOverrideMap[monthKeyId]!;
    }
    return computedPrevMonthBalance;
  }, [computedPrevMonthBalance, monthKeyId, prevOverrideMap]);

  const [prevBalanceInput, setPrevBalanceInput] = useState<string>(() =>
    previousMonthBalance ? formatExactDecimal(previousMonthBalance) : "0",
  );
  const [paidSalaryInput, setPaidSalaryInput] = useState<string>(() =>
    paidMap[monthKeyId] ? formatExactDecimal(paidMap[monthKeyId]!) : "",
  );
  const [isEditingPaidSalary, setIsEditingPaidSalary] = useState<boolean>(false);

  useEffect(() => {
    setPrevBalanceInput(previousMonthBalance ? formatExactDecimal(previousMonthBalance) : "0");
    if (prevMonthKey && prevMonthSummary && prevMonthSummary.rows.length > 0) {
      const nextVal = roundToTwoDecimals(computedPrevMonthBalance);
      if (!(monthKeyId in prevOverrideMap) || prevOverrideMap[monthKeyId] !== nextVal) {
        if (!(monthKeyId in prevOverrideMap)) {
          const nextOverrides = {
            ...prevOverrideMap,
            [monthKeyId]: nextVal,
          };
          setPrevOverrideMap(nextOverrides);
          writeSignedMoneyMap(PREV_BALANCE_OVERRIDE_KEY, nextOverrides);
        }
      }
    }
  }, [computedPrevMonthBalance, monthKeyId, prevMonthKey, prevMonthSummary, prevOverrideMap, previousMonthBalance]);

  useEffect(() => {
    if (!isEditingPaidSalary) {
      setPaidSalaryInput(paidMap[monthKeyId] ? formatExactDecimal(paidMap[monthKeyId]!) : "");
    }
  }, [isEditingPaidSalary, monthKeyId, paidMap]);

  const dateCheck = useMemo(
    () => inspectAttendanceDate(activeDate, dateConfirmed),
    [dateConfirmed, activeDate],
  );

  const rates = useMemo(
    () => calculateMonthRates(employee.monthlySalary, dailyHours, selectedMonth),
    [dailyHours, employee.monthlySalary, selectedMonth],
  );

  const summary = useMemo(
    () =>
      buildMonthlyAttendanceSheet({
        userId: employee.userId,
        monthKey: selectedMonth,
        monthlySalary: employee.monthlySalary,
        expectedDailyHours: dailyHours,
        records,
      }),
    [dailyHours, employee.monthlySalary, employee.userId, records, selectedMonth],
  );

  const actualEmployeeSalary = useMemo(
    () => roundToTwoDecimals(previousMonthBalance + summary.finalBalance),
    [previousMonthBalance, summary.finalBalance],
  );

  const paidSalaryValue = useMemo(() => {
    const parsed = parseSignedMoneyInput(paidSalaryInput);
    if (parsed !== null) return parsed;
    return paidMap[monthKeyId] ?? 0;
  }, [monthKeyId, paidMap, paidSalaryInput]);

  const remainingOrCarryNextMonth = useMemo(
    () => roundToTwoDecimals(actualEmployeeSalary - paidSalaryValue),
    [actualEmployeeSalary, paidSalaryValue],
  );

  const handlePrevBalanceChange = (raw: string) => {
    setPrevBalanceInput(raw);
    const parsed = parseSignedMoneyInput(raw);
    if (parsed === null) return;
    const nextMap = { ...prevOverrideMap, [monthKeyId]: roundToTwoDecimals(parsed) };
    setPrevOverrideMap(nextMap);
    writeSignedMoneyMap(PREV_BALANCE_OVERRIDE_KEY, nextMap);
  };

  const handlePaidSalaryChange = (raw: string) => {
    setPaidSalaryInput(raw);
    const parsed = parseSignedMoneyInput(raw);
    if (parsed === null) return;
    const nextMap = { ...paidMap, [monthKeyId]: parsed };
    onPaidMapChange(nextMap);
    writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextMap);
  };

  const commitPaidSalaryInput = (rawValue: string, showSavedToast = false) => {
    const parsed = parseSignedMoneyInput(rawValue);
    if (parsed !== null) {
      const safeAmount = Math.max(0, roundToTwoDecimals(parsed));
      const nextMap = { ...paidMap, [monthKeyId]: safeAmount };
      onPaidMapChange(nextMap);
      writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextMap);
      setPaidSalaryInput(safeAmount === 0 ? "" : formatExactDecimal(safeAmount));
      if (showSavedToast) {
        toast.success(`تم حفظ الراتب الذي تم قبضه (${formatExactDecimal(safeAmount)})`);
      }
      return safeAmount;
    }
    return null;
  };

  const handlePaidSalaryBlur = () => {
    setIsEditingPaidSalary(false);
    commitPaidSalaryInput(paidSalaryInput, false);
  };

  const handleLoadExistingDay = (dateStr: string) => {
    onActiveDateChange(dateStr);
    const existing = records.find((r) => r.userId === employee.userId && r.date === dateStr);
    setDateConfirmed(existing ? existing.dateConfirmed !== false : dateStr === todayDateString());
    if (existing) {
      const rowShift = resolveRecordShift(existing, shift);
      onShiftChange(rowShift);
      const rowLeave = isLeaveRecord(existing);
      setIsLeaveForm(rowLeave);
      const inParsed = time24hToDecimalAndMeridiem(rowLeave ? null : existing.checkIn24);
      const outParsed = time24hToDecimalAndMeridiem(rowLeave ? null : existing.checkOut24);
      const defaults = getShiftDefaultMeridiems(rowShift);
      setCheckInDec(inParsed.decimalText);
      setCheckInMeridiem(!rowLeave && existing.checkIn24 ? inParsed.meridiem : defaults.checkIn);
      setCheckOutDec(outParsed.decimalText);
      setCheckOutMeridiem(!rowLeave && existing.checkOut24 ? outParsed.meridiem : defaults.checkOut);
      setAdvanceInput("");
      setDeductionInput("");
      setNoteInput(stripLeaveTagFromNote(stripShiftTagFromNote(existing.note)));
    } else {
      setIsLeaveForm(false);
    }
  };

  const handleMarkSelectedDayLeave = () => {
    if (!activeDate || !dateCheck.validFormat) {
      toast.error(dateCheck.warningMessage ?? "اختر تاريخاً صحيحاً أولاً");
      return;
    }
    if (!dateCheck.isTrusted) {
      toast.error("يرجى تأكيد صحة التاريخ أولاً قبل تسجيل الإجازة");
      return;
    }

    const updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: true,
      checkIn24: null,
      checkOut24: null,
      advanceAmount: 0,
      deductionAmount: 0,
      note: composeNoteWithShift(noteInput.trim() || "إجازة", shift),
    });
    onRecordsChange(updated);
    if (activeDate.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(activeDate.slice(0, 7));
    }
    setIsLeaveForm(false);
    setCheckInDec("");
    setCheckOutDec("");
    setAdvanceInput("");
    setDeductionInput("");
    setNoteInput("");
    notifyAttendanceChanged();
    toast.success(`تم تسجيل يوم ${activeDate} إجازة (0.00) لـ ${employee.displayName}`);
  };

  const handleSaveDay = (e: FormEvent) => {
    e.preventDefault();
    if (!activeDate || !dateCheck.validFormat) {
      toast.error(dateCheck.warningMessage ?? "اختر تاريخاً صحيحاً أولاً");
      return;
    }
    if (!dateCheck.isTrusted) {
      toast.error("يرجى تأكيد صحة التاريخ أولاً قبل حفظ اليومية");
      return;
    }

    if (isLeaveForm) {
      handleMarkSelectedDayLeave();
      return;
    }

    let checkIn24: string | null | undefined = undefined;
    if (checkInDec.trim() !== "") {
      const parsedIn = decimalAndMeridiemTo24h(checkInDec, checkInMeridiem);
      if (!parsedIn) {
        toast.error("صيغة وقت الحضور غير صحيحة (مثال: 8.30 أو 8.2)");
        return;
      }
      checkIn24 = parsedIn;
    }

    let checkOut24: string | null | undefined = undefined;
    if (checkOutDec.trim() !== "") {
      const parsedOut = decimalAndMeridiemTo24h(checkOutDec, checkOutMeridiem);
      if (!parsedOut) {
        toast.error("صيغة وقت الانصراف غير صحيحة (مثال: 8.30 أو 8.2)");
        return;
      }
      checkOut24 = parsedOut;
    }

    const latestRecords = readAllAttendanceRecords();
    const existing = latestRecords.find(
      (r) => r.userId === employee.userId && r.date === activeDate,
    );
    const wasLeave = existing ? isLeaveRecord(existing) : false;
    const currentAdvance = wasLeave ? 0 : roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const currentDeduction = wasLeave ? 0 : roundToTwoDecimals(existing?.deductionAmount ?? 0);

    const addedAdv =
      advanceInput.trim() === "" ? 0 : parseMajorMoneyInput(advanceInput);
    if (addedAdv === null) {
      toast.error("قيمة السلفة غير صحيحة");
      return;
    }

    const addedDed =
      deductionInput.trim() === "" ? 0 : parseMajorMoneyInput(deductionInput);
    if (addedDed === null) {
      toast.error("قيمة الخصم غير صحيحة");
      return;
    }

    const nextAdvance = roundToTwoDecimals(currentAdvance + addedAdv);
    const nextDeduction = roundToTwoDecimals(currentDeduction + addedDed);
    const rawNote = noteInput.trim() || (wasLeave ? "" : stripShiftTagFromNote(existing?.note));

    const updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: false,
      checkIn24: checkIn24 !== undefined ? checkIn24 : wasLeave ? null : existing?.checkIn24,
      checkOut24: checkOut24 !== undefined ? checkOut24 : wasLeave ? null : existing?.checkOut24,
      advanceAmount: nextAdvance,
      deductionAmount: nextDeduction,
      note: composeNoteWithShift(rawNote, shift),
    });
    onRecordsChange(updated);
    if (activeDate.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(activeDate.slice(0, 7));
    }
    const defaults = getShiftDefaultMeridiems(shift);
    setCheckInDec("");
    setCheckOutDec("");
    setCheckInMeridiem(defaults.checkIn);
    setCheckOutMeridiem(defaults.checkOut);
    setAdvanceInput("");
    setDeductionInput("");
    setNoteInput("");
    notifyAttendanceChanged();
    toast.success("تم تأكيد التاريخ وحفظ يومية الموظف والوردية وتجميع السلف والخصومات");
  };

  const beginEditRow = (row: (typeof summary.rows)[number]) => {
    const rowShift = resolveRecordShift(row.record, shift);
    const rowLeave = isLeaveRecord(row.record);
    const inParsed = time24hToDecimalAndMeridiem(rowLeave ? null : row.record.checkIn24);
    const outParsed = time24hToDecimalAndMeridiem(rowLeave ? null : row.record.checkOut24);
    const defaults = getShiftDefaultMeridiems(rowShift);
    setEditingRecordId(row.record.id);
    setEditDraft({
      date: row.record.date,
      dateConfirmed: row.record.dateConfirmed !== false,
      shift: rowShift,
      isLeave: rowLeave,
      checkInDec: inParsed.decimalText,
      checkInMeridiem: !rowLeave && row.record.checkIn24 ? inParsed.meridiem : defaults.checkIn,
      checkOutDec: outParsed.decimalText,
      checkOutMeridiem: !rowLeave && row.record.checkOut24 ? outParsed.meridiem : defaults.checkOut,
      advance: rowLeave ? "0.00" : formatExactDecimal(row.record.advanceAmount),
      deduction: rowLeave ? "0.00" : formatExactDecimal(row.record.deductionAmount),
    });
  };

  const cancelEditRow = () => {
    setEditingRecordId(null);
    setEditDraft(null);
  };

  const commitEditRow = (recordId: string, originalDate: string, originalNote?: string) => {
    if (!editDraft || !editDraft.date.trim()) {
      toast.error("يرجى إدخال تاريخ صحيح");
      return;
    }

    if (editDraft.isLeave) {
      let nextRecords = records;
      if (editDraft.date !== originalDate) {
        nextRecords = deleteAttendanceRecord(recordId);
      }
      nextRecords = upsertAttendanceRecord({
        userId: employee.userId,
        date: editDraft.date,
        dateConfirmed: editDraft.dateConfirmed,
        shift: editDraft.shift,
        isLeave: true,
        checkIn24: null,
        checkOut24: null,
        advanceAmount: 0,
        deductionAmount: 0,
        note: composeNoteWithShift(originalNote || "إجازة", editDraft.shift),
      });
      onRecordsChange(nextRecords);
      if (editDraft.date.slice(0, 7) !== selectedMonth) {
        onSelectedMonthChange(editDraft.date.slice(0, 7));
      }
      setEditingRecordId(null);
      setEditDraft(null);
      notifyAttendanceChanged();
      toast.success("تم حفظ اليوم كإجازة وتصفير القيم");
      return;
    }

    let checkIn24: string | null = null;
    if (editDraft.checkInDec.trim() !== "") {
      const parsedIn = decimalAndMeridiemTo24h(editDraft.checkInDec, editDraft.checkInMeridiem);
      if (!parsedIn) {
        toast.error("صيغة وقت الحضور غير صحيحة");
        return;
      }
      checkIn24 = parsedIn;
    }

    let checkOut24: string | null = null;
    if (editDraft.checkOutDec.trim() !== "") {
      const parsedOut = decimalAndMeridiemTo24h(editDraft.checkOutDec, editDraft.checkOutMeridiem);
      if (!parsedOut) {
        toast.error("صيغة وقت الانصراف غير صحيحة");
        return;
      }
      checkOut24 = parsedOut;
    }

    const adv = parseMajorMoneyInput(editDraft.advance);
    if (adv === null) {
      toast.error("قيمة السلفة غير صحيحة");
      return;
    }

    const ded = parseMajorMoneyInput(editDraft.deduction);
    if (ded === null) {
      toast.error("قيمة الخصم غير صحيحة");
      return;
    }

    let nextRecords = records;
    if (editDraft.date !== originalDate) {
      nextRecords = deleteAttendanceRecord(recordId);
    }

    nextRecords = upsertAttendanceRecord({
      userId: employee.userId,
      date: editDraft.date,
      dateConfirmed: editDraft.dateConfirmed,
      shift: editDraft.shift,
      isLeave: false,
      checkIn24,
      checkOut24,
      advanceAmount: roundToTwoDecimals(adv),
      deductionAmount: roundToTwoDecimals(ded),
      note: composeNoteWithShift(originalNote, editDraft.shift),
    });

    onRecordsChange(nextRecords);
    if (editDraft.date.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(editDraft.date.slice(0, 7));
    }
    setEditingRecordId(null);
    setEditDraft(null);
    notifyAttendanceChanged();
    toast.success("تم حفظ التعديلات وتحديث الرصيد التراكمي");
  };

  const handleDeleteRow = (recordId: string) => {
    if (editingRecordId === recordId) {
      cancelEditRow();
    }
    const updated = deleteAttendanceRecord(recordId);
    onRecordsChange(updated);
    const remainingMonthRows = updated.filter(
      (r) => r.userId === employee.userId && r.date.startsWith(selectedMonth),
    );
    const currentPaid = paidMap[monthKeyId] ?? 0;
    if (remainingMonthRows.length === 0 || currentPaid < 0) {
      const nextPaid = { ...paidMap, [monthKeyId]: 0 };
      onPaidMapChange(nextPaid);
      writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextPaid);
      setPaidSalaryInput("");
    }
    notifyAttendanceChanged();
    toast.success("تم حذف اليوم من السجل وتحديث المستحقات");
  };

  const buildExportRows = (): ExportScheduleRow[] =>
    summary.rows.map((r) => ({
      id: r.record.id,
      date: r.record.date,
      dateConfirmed: r.record.dateConfirmed !== false,
      isLeave: r.isLeave,
      shiftLabel: r.isLeave
        ? "إجازة"
        : getEmployeeShiftLabel(resolveRecordShift(r.record, shift)),
      checkIn24: r.isLeave ? "00:00" : r.record.checkIn24,
      checkOut24: r.isLeave ? "00:00" : r.record.checkOut24,
      workedMinutes: r.workedMinutes,
      diffMinutes: r.diffMinutes,
      dayEarned: r.dayEarned,
      advanceAmount: r.record.advanceAmount,
      deductionAmount: r.record.deductionAmount,
      dayNet: r.dayNet,
      runningBalance: r.runningBalance,
    }));

  const handleExportScheduleImage = async () => {
    setExportMenuOpen(false);
    const avatarMap = readUserAvatarsMap();
    const avatarDataUrl = avatarMap[employee.userId] ?? null;
    await exportMonthlyScheduleAsPng({
      employeeName: employee.displayName,
      roleName: employee.roleName,
      monthKey: selectedMonth,
      daysInMonth: rates.daysInMonth,
      daysDeltaFrom30: rates.daysDeltaFrom30,
      expectedDailyHours: rates.expectedDailyHours,
      baseMonthlySalary: rates.baseMonthlySalary,
      effectiveMonthlySalary: rates.effectiveMonthlySalary,
      dailyRate: rates.dailyRate,
      hourlyRate: rates.hourlyRate,
      avatarDataUrl,
      rows: buildExportRows(),
      totalWorkedMinutes: summary.totalWorkedMinutes,
      totalDiffMinutes: summary.totalWorkedMinutes - summary.totalExpectedMinutes,
      totalEarned: summary.totalEarned,
      totalAdvances: summary.totalAdvances,
      totalDeductions: summary.totalDeductions,
      finalBalance: summary.finalBalance,
      previousMonthBalance,
      actualEmployeeSalary,
      paidSalary: paidSalaryValue,
      remainingOrCarryNextMonth,
    });
    toast.success("تم حفظ جدول الشهر كاملاً كصورة PNG بدون نقصان أي خانة");
  };

  const handleFullSalaryReceived = () => {
    const targetFullSalary = roundToTwoDecimals(actualEmployeeSalary);
    const nextMap: Record<string, number> = {
      ...paidMap,
      [monthKeyId]: targetFullSalary,
    };
    const nextMonth = nextMonthKeyFrom(selectedMonth);
    let nextOverrides = prevOverrideMap;
    if (nextMonth) {
      const nextMonthId = `${employee.userId}::${nextMonth}`;
      nextOverrides = {
        ...nextOverrides,
        [nextMonthId]: 0,
      };
      setPrevOverrideMap(nextOverrides);
      writeSignedMoneyMap(PREV_BALANCE_OVERRIDE_KEY, nextOverrides);
    }
    onPaidMapChange(nextMap);
    writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextMap);
    setIsEditingPaidSalary(false);
    setPaidSalaryInput(formatExactDecimal(targetFullSalary));
    notifyAttendanceChanged();
    toast.success(
      nextMonth
        ? `تم تسجيل استلام المرتب كاملاً (${formatExactDecimal(targetFullSalary)}) وتصفير الرصيد المرحّل لشهر ${nextMonth}`
        : `تم تسجيل استلام المرتب كاملاً (${formatExactDecimal(targetFullSalary)})`,
    );
  };

  const handleExportCleanExcel = async () => {
    setExportMenuOpen(false);
    await exportAttendanceToExcelCsv({
      employeeName: employee.displayName,
      avatarDataUrl: null,
      summary,
      previousMonthBalance,
      actualEmployeeSalary,
      paidSalary: paidSalaryValue,
      remainingOrCarryNextMonth,
    });
    toast.success("تم تصدير جدول Excel نظيف بدون صورة الموظف");
  };

  const handleExportTableWithPhoto = () => {
    setExportMenuOpen(false);
    const avatarMap = readUserAvatarsMap();
    const avatarDataUrl = avatarMap[employee.userId] ?? null;
    exportScheduleWithAvatarHtml({
      employeeName: employee.displayName,
      roleName: employee.roleName,
      monthKey: selectedMonth,
      daysInMonth: rates.daysInMonth,
      daysDeltaFrom30: rates.daysDeltaFrom30,
      expectedDailyHours: rates.expectedDailyHours,
      baseMonthlySalary: rates.baseMonthlySalary,
      effectiveMonthlySalary: rates.effectiveMonthlySalary,
      dailyRate: rates.dailyRate,
      hourlyRate: rates.hourlyRate,
      avatarDataUrl,
      rows: buildExportRows(),
      totalWorkedMinutes: summary.totalWorkedMinutes,
      totalDiffMinutes: summary.totalWorkedMinutes - summary.totalExpectedMinutes,
      totalEarned: summary.totalEarned,
      totalAdvances: summary.totalAdvances,
      totalDeductions: summary.totalDeductions,
      finalBalance: summary.finalBalance,
      previousMonthBalance,
      actualEmployeeSalary,
      paidSalary: paidSalaryValue,
      remainingOrCarryNextMonth,
    });
    toast.success("تم تصدير الجدول الكامل متضمناً صورة الموظف");
  };

  void repaidAmountForMonth;

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Calendar aria-hidden className="size-5 text-brand" />
          <h2 className="text-xl font-bold">الحضور والانصراف واليومية الشهرية</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <span>الوردية:</span>
            <NativeSelect
              aria-label="الوردية الحالية للموظف"
              value={shift}
              onChange={(e) => onShiftChange(normalizeEmployeeShift(e.target.value))}
              className="w-40"
            >
              <option value="morning">وردية صباحية</option>
              <option value="evening">وردية مسائية</option>
              <option value="between_shifts">بين الصباح والمساء</option>
            </NativeSelect>
          </label>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <span>الشهر:</span>
            <Input
              type="month"
              dir="ltr"
              value={selectedMonth}
              onChange={(e) => onSelectedMonthChange(e.target.value || currentMonthKey())}
              className="w-40"
            />
          </label>
          <Button type="button" variant="outline" onClick={() => void handleExportScheduleImage()}>
            <ImageIcon aria-hidden />
            حفظ الجدول كصورة
          </Button>

          <div className="relative">
            <Button
              type="button"
              variant="outline"
              onClick={() => setExportMenuOpen((prev) => !prev)}
            >
              <Download aria-hidden />
              <span>تصدير Excel</span>
              <ChevronDown aria-hidden className="size-4" />
            </Button>
            {exportMenuOpen ? (
              <div
                role="menu"
                className="absolute end-0 top-full z-30 mt-1.5 w-72 rounded-control border border-line bg-surface p-1.5 shadow-xl"
              >
                <button
                  type="button"
                  onClick={() => void handleExportCleanExcel()}
                  className="flex w-full items-center gap-2.5 rounded px-3 py-2.5 text-start text-xs font-bold hover:bg-surface-2"
                >
                  <FileSpreadsheet aria-hidden className="size-4 shrink-0 text-emerald-600" />
                  <div>
                    <div>Excel أصلي نظيف (بدون صورة)</div>
                    <div className="text-[11px] font-normal text-ink-2">
                      جدول بيانات نظيف جاهز للإكسل بدون سحب صورة الموظف
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleExportTableWithPhoto}
                  className="flex w-full items-center gap-2.5 rounded px-3 py-2.5 text-start text-xs font-bold hover:bg-surface-2"
                >
                  <FileText aria-hidden className="size-4 shrink-0 text-brand" />
                  <div>
                    <div>تصدير جدول متكامل بصورة الموظف (HTML / Sheet)</div>
                    <div className="text-[11px] font-normal text-ink-2">
                      نفس تفاصيل الجدول بالكامل مع تضمين صورة الموظف
                    </div>
                  </div>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-control border border-line bg-surface-2 p-3">
          <div className="text-xs text-ink-2">
            أيام الشهر ({rates.monthKey}): {rates.daysInMonth} يوم
          </div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            <bdi dir="ltr">{formatExactDecimal(rates.effectiveMonthlySalary)}</bdi>
          </div>
          <div className="mt-0.5 text-xs text-ink-2">
            {rates.daysDeltaFrom30 > 0
              ? `+${rates.daysDeltaFrom30} يوم زيادة عن 30`
              : rates.daysDeltaFrom30 < 0
                ? `${rates.daysInMonth} يوم × أجر اليوم (أساس 30)`
                : "شهر قياسي (30 يوم)"}
          </div>
        </div>
        <div className="rounded-control border border-line bg-surface-2 p-3">
          <div className="text-xs text-ink-2">الساعات اليومية المتفق عليها</div>
          <div className="mt-1 text-lg font-bold">{rates.expectedDailyHours} ساعة</div>
        </div>
        <div className="rounded-control border border-line bg-surface-2 p-3">
          <div className="text-xs text-ink-2">أجر اليوم (المرتب ÷ 30)</div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            <bdi dir="ltr">{formatExactDecimal(rates.dailyRate)}</bdi>
          </div>
        </div>
        <div className="rounded-control border border-line bg-surface-2 p-3">
          <div className="text-xs text-ink-2">سعر الساعة (بالكسور الدقيقة)</div>
          <div className="mt-1 text-lg font-bold tabular-nums">
            <bdi dir="ltr">{formatExactDecimal(rates.hourlyRate)}</bdi>
          </div>
        </div>
        <div className="rounded-control border border-line bg-surface-2 p-3">
          <div className="text-xs text-ink-2">رصيد من الشهر السابق</div>
          <div
            className={`mt-1 text-lg font-bold tabular-nums ${
              previousMonthBalance >= 0 ? "text-emerald-600" : "text-danger"
            }`}
          >
            {previousMonthBalance >= 0 ? "له: +" : "عليه: "}
            <bdi dir="ltr">{formatExactDecimal(previousMonthBalance)}</bdi>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSaveDay}
        className="mt-4 flex flex-col gap-3 rounded-control border border-line bg-surface-2/60 p-3"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Field id="att-date" label="التاريخ">
            <Input
              id="att-date"
              type="date"
              dir="ltr"
              value={activeDate}
              onChange={(e) => {
                const next = e.target.value;
                onActiveDateChange(next);
                setDateConfirmed(next === todayDateString());
              }}
            />
          </Field>

          <Field id="att-in" label="الحضور (مثال: 8.30 أو 8.2)">
            <div className="flex gap-1">
              <Input
                id="att-in"
                dir="ltr"
                inputMode="decimal"
                placeholder="8.30"
                disabled={isLeaveForm}
                value={checkInDec}
                onChange={(e) => setCheckInDec(e.target.value)}
              />
              <NativeSelect
                aria-label="فترة الحضور"
                disabled={isLeaveForm}
                value={checkInMeridiem}
                onChange={(e) => setCheckInMeridiem(e.target.value as Meridiem)}
                className="w-20"
              >
                <option value="AM">ص</option>
                <option value="PM">م</option>
              </NativeSelect>
            </div>
          </Field>

          <Field id="att-out" label="الانصراف (مثال: 8.30 أو 8.2)">
            <div className="flex gap-1">
              <Input
                id="att-out"
                dir="ltr"
                inputMode="decimal"
                placeholder="8.30"
                disabled={isLeaveForm}
                value={checkOutDec}
                onChange={(e) => setCheckOutDec(e.target.value)}
              />
              <NativeSelect
                aria-label="فترة الانصراف"
                disabled={isLeaveForm}
                value={checkOutMeridiem}
                onChange={(e) => setCheckOutMeridiem(e.target.value as Meridiem)}
                className="w-20"
              >
                <option value="AM">ص</option>
                <option value="PM">م</option>
              </NativeSelect>
            </div>
          </Field>

          <Field id="att-adv" label="إضافة سلفة لليوم">
            <NumericInput
              id="att-adv"
              value={isLeaveForm ? "0.00" : advanceInput}
              onValueChange={setAdvanceInput}
            />
          </Field>

          <Field id="att-ded" label="إضافة خصم لليوم">
            <NumericInput
              id="att-ded"
              value={isLeaveForm ? "0.00" : deductionInput}
              onValueChange={setDeductionInput}
            />
          </Field>

          <div className="flex items-end gap-1.5">
            <Button type="submit" variant="primary" className="flex-1" disabled={!dateCheck.isTrusted}>
              <Plus aria-hidden />
              حفظ اليوم
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!dateCheck.isTrusted}
              onClick={handleMarkSelectedDayLeave}
              title="تسجيل اليوم إجازة مع جعل باقي الخانات أصفار (0.00)"
            >
              <Palmtree aria-hidden className="size-4 text-sky-600" />
              إجازة
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-ink">
              <CalendarCheck aria-hidden className="size-4 text-emerald-600" />
              <span>{formatReadableDateArabic(activeDate)}</span>
            </span>
            <span className="rounded-full bg-brand/15 px-2 py-0.5 font-bold text-brand">
              {getEmployeeShiftLabel(shift)}
            </span>
            <span
              className={`rounded-full px-2 py-0.5 font-bold ${
                dateCheck.isTrusted
                  ? "bg-emerald-500/15 text-emerald-600"
                  : "bg-amber-500/20 text-amber-600"
              }`}
            >
              {dateCheck.isTrusted ? "التاريخ مؤكد ومعتمد" : "تنبيه: التاريخ يحتاج تأكيداً"}
            </span>
            {dateCheck.warningMessage ? (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-600">
                <ShieldAlert aria-hidden className="size-4 text-amber-500" />
                <span>{dateCheck.warningMessage}</span>
              </span>
            ) : null}
          </div>

          {!dateCheck.isToday && dateCheck.validFormat ? (
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex cursor-pointer items-center gap-1.5 font-bold text-ink">
                <input
                  type="checkbox"
                  checked={dateConfirmed}
                  onChange={(e) => setDateConfirmed(e.target.checked)}
                />
                <span>أؤكد أن التاريخ صحيح ويُعتمد عليه</span>
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const nowStr = todayDateString();
                  onActiveDateChange(nowStr);
                  setDateConfirmed(true);
                }}
              >
                ضبط على تاريخ اليوم ({todayDateString()})
              </Button>
            </div>
          ) : null}
        </div>
      </form>

      {summary.rows.length === 0 ? (
        <p className="mt-4 text-ink-2">لا توجد سجلات حضور أو إجازات أو سلف أو خصومات في شهر {selectedMonth}.</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-surface-2 text-sm text-ink-2">
              <tr className="h-9">
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  اليوم
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  التاريخ
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  تأكيد التاريخ
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  الوردية
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  الحضور (24س)
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-start font-semibold">
                  الانصراف (24س)
                </th>
                <th scope="colgroup" colSpan={2} className="border border-line px-2 text-center font-bold text-ink">
                  ساعات العمل الفعلي
                </th>
                <th scope="colgroup" colSpan={2} className="border border-line px-2 text-center font-bold text-ink">
                  فرق ساعات العمل
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-end font-semibold">
                  مستحق اليوم
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-end font-semibold">
                  السلف
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-end font-semibold">
                  الخصم
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-end font-semibold">
                  صافي اليوم
                </th>
                <th scope="col" rowSpan={2} className="border border-line px-2 text-end font-semibold">
                  إجراءات
                </th>
              </tr>
              <tr className="h-8 text-xs">
                <th scope="col" className="border border-line px-1.5 text-center font-semibold whitespace-nowrap">
                  س
                </th>
                <th scope="col" className="border border-line px-1.5 text-center font-semibold whitespace-nowrap">
                  د
                </th>
                <th scope="col" className="border border-line px-1.5 text-center font-semibold whitespace-nowrap">
                  س
                </th>
                <th scope="col" className="border border-line px-1.5 text-center font-semibold whitespace-nowrap">
                  د
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((row) => {
                const isLeaveRow = isEditing ? editDraft!.isLeave : row.isLeave;
                const dayNetAmount = isLeaveRow ? 0 : roundToTwoDecimals(row.dayNet ?? row.runningBalance);
                const isOwedToEmp = dayNetAmount >= 0;
                const isEditing = editingRecordId === row.record.id && editDraft !== null;
                const effectiveDate = isEditing ? editDraft.date : row.record.date;
                const isConfirmedRow = isEditing
                  ? editDraft.dateConfirmed
                  : row.record.dateConfirmed !== false;
                const rowShift = isEditing
                  ? editDraft.shift
                  : resolveRecordShift(row.record, shift);

                return (
                  <tr
                    key={row.record.id}
                    className={`h-10 cursor-pointer border-t border-line ${
                      isLeaveRow
                        ? "bg-sky-500/10 hover:bg-sky-500/15"
                        : "even:bg-surface-2 hover:bg-brand-soft/40"
                    }`}
                    onClick={() => {
                      if (!isEditing) handleLoadExistingDay(row.record.date);
                    }}
                  >
                    <td className="px-2 font-semibold whitespace-nowrap">
                      {formatWeekdayArabic(effectiveDate) || "—"}
                    </td>

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <Input
                          type="date"
                          dir="ltr"
                          value={editDraft.date}
                          onChange={(e) => setEditDraft({ ...editDraft, date: e.target.value })}
                          className="h-8 w-36"
                        />
                      ) : (
                        <bdi dir="ltr">{row.record.date}</bdi>
                      )}
                    </td>

                    <td className="px-2" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <label className="inline-flex items-center gap-1 text-xs">
                          <input
                            type="checkbox"
                            checked={editDraft.dateConfirmed}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, dateConfirmed: e.target.checked })
                            }
                          />
                          <span>مؤكد</span>
                        </label>
                      ) : (
                        <span
                          className={`inline-block rounded px-1.5 py-0.5 text-xs font-bold ${
                            isConfirmedRow
                              ? "bg-emerald-500/15 text-emerald-600"
                              : "bg-amber-500/20 text-amber-600"
                          }`}
                        >
                          {isConfirmedRow ? "مؤكد" : "غير مؤكد"}
                        </span>
                      )}
                    </td>

                    <td className="px-2 whitespace-nowrap" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
                          <NativeSelect
                            aria-label="تعديل وردية اليوم"
                            disabled={editDraft.isLeave}
                            value={editDraft.shift}
                            onChange={(e) => {
                              const nextShift = normalizeEmployeeShift(e.target.value);
                              const defaults = getShiftDefaultMeridiems(nextShift);
                              setEditDraft({
                                ...editDraft,
                                shift: nextShift,
                                checkInMeridiem: defaults.checkIn,
                                checkOutMeridiem: defaults.checkOut,
                              });
                            }}
                            className="h-8 w-28"
                          >
                            <option value="morning">وردية صباحية</option>
                            <option value="evening">وردية مسائية</option>
                            <option value="between_shifts">بين الصباح والمساء</option>
                          </NativeSelect>
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded bg-sky-500/15 px-1.5 py-1 text-xs font-bold text-sky-700">
                            <input
                              type="checkbox"
                              checked={editDraft.isLeave}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  isLeave: e.target.checked,
                                  checkInDec: e.target.checked ? "" : editDraft.checkInDec,
                                  checkOutDec: e.target.checked ? "" : editDraft.checkOutDec,
                                  advance: e.target.checked ? "0.00" : editDraft.advance,
                                  deduction: e.target.checked ? "0.00" : editDraft.deduction,
                                })
                              }
                            />
                            <span>إجازة</span>
                          </label>
                        </div>
                      ) : isLeaveRow ? (
                        <span className="inline-block rounded bg-sky-500/20 px-2 py-0.5 text-xs font-bold text-sky-700">
                          إجازة
                        </span>
                      ) : (
                        <span className="inline-block rounded bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">
                          {getEmployeeShiftLabel(rowShift)}
                        </span>
                      )}
                    </td>

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex gap-1">
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            disabled={editDraft.isLeave}
                            value={editDraft.isLeave ? "00:00" : editDraft.checkInDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkInDec: e.target.value })}
                            className="h-8 w-20"
                          />
                          <NativeSelect
                            aria-label="تعديل فترة الحضور"
                            disabled={editDraft.isLeave}
                            value={editDraft.checkInMeridiem}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                checkInMeridiem: e.target.value as Meridiem,
                              })
                            }
                            className="h-8 w-16"
                          >
                            <option value="AM">ص</option>
                            <option value="PM">م</option>
                          </NativeSelect>
                        </div>
                      ) : (
                        <bdi dir="ltr">{isLeaveRow ? "00:00" : row.record.checkIn24 ?? "—"}</bdi>
                      )}
                    </td>

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex gap-1">
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            disabled={editDraft.isLeave}
                            value={editDraft.isLeave ? "00:00" : editDraft.checkOutDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkOutDec: e.target.value })}
                            className="h-8 w-20"
                          />
                          <NativeSelect
                            aria-label="تعديل فترة الانصراف"
                            disabled={editDraft.isLeave}
                            value={editDraft.checkOutMeridiem}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                checkOutMeridiem: e.target.value as Meridiem,
                              })
                            }
                            className="h-8 w-16"
                          >
                            <option value="AM">ص</option>
                            <option value="PM">م</option>
                          </NativeSelect>
                        </div>
                      ) : (
                        <bdi dir="ltr">{isLeaveRow ? "00:00" : row.record.checkOut24 ?? "—"}</bdi>
                      )}
                    </td>

                    {(() => {
                      if (isLeaveRow) {
                        return (
                          <>
                            <td className="px-1.5 text-center tabular-nums whitespace-nowrap text-sky-700 font-semibold">
                              <bdi dir="ltr">0</bdi>
                            </td>
                            <td className="px-1.5 text-center tabular-nums whitespace-nowrap text-sky-700 font-semibold">
                              <bdi dir="ltr">00</bdi>
                            </td>
                            <td className="px-1.5 text-center tabular-nums whitespace-nowrap text-sky-700 font-semibold">
                              <bdi dir="ltr">0</bdi>
                            </td>
                            <td className="px-1.5 text-center tabular-nums whitespace-nowrap text-sky-700 font-semibold">
                              <bdi dir="ltr">00</bdi>
                            </td>
                          </>
                        );
                      }
                      const workedSplit = splitMinutesToHoursAndMinutes(row.workedMinutes);
                      const diffSplit = splitMinutesToHoursAndMinutes(row.diffMinutes);
                      return (
                        <>
                          <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                            <bdi dir="ltr">{workedSplit.hoursLabel}</bdi>
                          </td>
                          <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                            <bdi dir="ltr">{workedSplit.minutesLabel}</bdi>
                          </td>
                          <td
                            className={`px-1.5 text-center tabular-nums whitespace-nowrap ${
                              diffSplit.hoursValue > 0
                                ? "text-emerald-600"
                                : diffSplit.hoursValue < 0
                                  ? "text-danger"
                                  : "text-ink-2"
                            }`}
                          >
                            <bdi dir="ltr">{diffSplit.hoursLabel}</bdi>
                          </td>
                          <td
                            className={`px-1.5 text-center tabular-nums whitespace-nowrap ${
                              diffSplit.minutesValue > 0
                                ? "text-emerald-600"
                                : diffSplit.minutesValue < 0
                                  ? "text-danger"
                                  : "text-ink-2"
                            }`}
                          >
                            <bdi dir="ltr">{diffSplit.minutesLabel}</bdi>
                          </td>
                        </>
                      );
                    })()}

                    <td className="px-2 text-end font-semibold tabular-nums">
                      <bdi dir="ltr">{isLeaveRow ? "0.00" : formatExactDecimal(row.dayEarned)}</bdi>
                    </td>

                    <td className="px-2 text-end tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <Input
                          dir="ltr"
                          inputMode="decimal"
                          disabled={editDraft.isLeave}
                          value={editDraft.isLeave ? "0.00" : editDraft.advance}
                          onChange={(e) => setEditDraft({ ...editDraft, advance: e.target.value })}
                          className="h-8 w-24"
                        />
                      ) : (
                        <bdi dir="ltr">
                          {isLeaveRow ? "0.00" : formatExactDecimal(roundToTwoDecimals(row.record.advanceAmount))}
                        </bdi>
                      )}
                    </td>

                    <td className="px-2 text-end tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <Input
                          dir="ltr"
                          inputMode="decimal"
                          disabled={editDraft.isLeave}
                          value={editDraft.isLeave ? "0.00" : editDraft.deduction}
                          onChange={(e) => setEditDraft({ ...editDraft, deduction: e.target.value })}
                          className="h-8 w-24"
                        />
                      ) : (
                        <bdi dir="ltr">
                          {isLeaveRow ? "0.00" : formatExactDecimal(roundToTwoDecimals(row.record.deductionAmount))}
                        </bdi>
                      )}
                    </td>

                    <td
                      className={`px-2 text-end font-bold tabular-nums ${
                        isLeaveRow
                          ? "text-sky-700"
                          : isOwedToEmp
                            ? "text-emerald-600"
                            : "text-danger"
                      }`}
                    >
                      {isLeaveRow ? (
                        <bdi dir="ltr">0.00</bdi>
                      ) : (
                        <>
                          <span>{isOwedToEmp ? "ليه " : "عليه "}</span>
                          <bdi dir="ltr">{formatExactDecimal(Math.abs(dayNetAmount))}</bdi>
                        </>
                      )}
                    </td>

                    <td
                      className="px-2 text-end whitespace-nowrap"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      {isEditing ? (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="حفظ التعديل"
                            onClick={() =>
                              commitEditRow(row.record.id, row.record.date, row.record.note)
                            }
                          >
                            <Check aria-hidden className="size-4 text-emerald-600" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="إلغاء التعديل"
                            onClick={cancelEditRow}
                          >
                            <X aria-hidden className="size-4 text-ink-2" />
                          </Button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="تعديل اليوم"
                            onClick={() => beginEditRow(row)}
                          >
                            <Pencil aria-hidden className="size-4 text-brand" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="حذف اليوم"
                            onClick={() => handleDeleteRow(row.record.id)}
                          >
                            <Trash2 aria-hidden className="size-4 text-danger" />
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-line bg-surface-2 font-bold">
              <tr className="h-11">
                <td colSpan={6} className="px-2">
                  الإجمالي
                </td>
                {(() => {
                  const totWorked = splitMinutesToHoursAndMinutes(summary.totalWorkedMinutes);
                  const totDiff = splitMinutesToHoursAndMinutes(
                    summary.totalWorkedMinutes - summary.totalExpectedMinutes,
                  );
                  return (
                    <>
                      <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                        <bdi dir="ltr">{totWorked.hoursLabel}</bdi>
                      </td>
                      <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                        <bdi dir="ltr">{totWorked.minutesLabel}</bdi>
                      </td>
                      <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                        <bdi dir="ltr">{totDiff.hoursLabel}</bdi>
                      </td>
                      <td className="px-1.5 text-center tabular-nums whitespace-nowrap">
                        <bdi dir="ltr">{totDiff.minutesLabel}</bdi>
                      </td>
                    </>
                  );
                })()}
                <td className="px-2 text-end tabular-nums">
                  <bdi dir="ltr">{formatExactDecimal(summary.totalEarned)}</bdi>
                </td>
                <td className="px-2 text-end tabular-nums">
                  <bdi dir="ltr">{formatExactDecimal(summary.totalAdvances)}</bdi>
                </td>
                <td className="px-2 text-end tabular-nums">
                  <bdi dir="ltr">{formatExactDecimal(summary.totalDeductions)}</bdi>
                </td>
                <td
                  colSpan={2}
                  className={`px-2 text-end tabular-nums ${
                    summary.finalBalance >= 0 ? "text-emerald-600" : "text-danger"
                  }`}
                >
                  <span>{summary.finalBalance >= 0 ? "صافي ليه: " : "صافي عليه: "}</span>
                  <bdi dir="ltr">{formatExactDecimal(Math.abs(summary.finalBalance))}</bdi>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <div className="mt-5 grid gap-4 rounded-control border border-line bg-surface-2/70 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          id="staff-prev-month-balance"
          label="رصيد من الشهر السابق"
          hint="بالموجب إذا له باقي، أو بالسالب إذا عليه"
        >
          <Input
            id="staff-prev-month-balance"
            dir="ltr"
            inputMode="decimal"
            value={prevBalanceInput}
            onChange={(e) => handlePrevBalanceChange(e.target.value)}
            className={`font-bold tabular-nums ${
              previousMonthBalance >= 0 ? "text-emerald-600" : "text-danger"
            }`}
          />
        </Field>

        <div className="flex flex-col justify-between rounded-control border border-line bg-surface p-3">
          <span className="text-xs font-semibold text-ink-2">راتب الموظف الفعلي</span>
          <span
            className={`mt-1 text-xl font-bold tabular-nums ${
              actualEmployeeSalary >= 0 ? "text-ink" : "text-danger"
            }`}
          >
            <bdi dir="ltr">{formatExactDecimal(actualEmployeeSalary)}</bdi>
          </span>
          <span className="mt-0.5 text-[11px] text-ink-2">
            مجموع الأيام والخصومات + رصيد الشهر السابق
          </span>
        </div>

        <div className="flex flex-col gap-2">
          <Field
            id="staff-paid-salary"
            label="الراتب الذي تم قبضه"
            hint="أدخل المبلغ الذي تم صرفه فعلياً"
          >
            <Input
              id="staff-paid-salary"
              dir="ltr"
              type="text"
              inputMode="decimal"
              placeholder="0.00"
              value={paidSalaryInput}
              onFocus={() => setIsEditingPaidSalary(true)}
              onChange={(e) => handlePaidSalaryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  setIsEditingPaidSalary(false);
                  commitPaidSalaryInput(paidSalaryInput, true);
                  e.currentTarget.blur();
                }
              }}
              onBlur={handlePaidSalaryBlur}
              className="font-bold tabular-nums"
            />
          </Field>
          <Button
            type="button"
            variant="secondary"
            onClick={handleFullSalaryReceived}
            className="w-full justify-center gap-1.5"
          >
            <CheckCircle2 aria-hidden className="size-4 text-emerald-600" />
            <span>تم استلام المرتب كاملا</span>
          </Button>
        </div>

        <div className="flex flex-col justify-between rounded-control border border-line bg-surface p-3">
          <span className="text-xs font-semibold text-ink-2">
            {remainingOrCarryNextMonth >= 0
              ? "المتبقي للموظف (يُرحّل للشهر التالي)"
              : "رصيد مرحّل عليه للشهر التالي"}
          </span>
          <span
            className={`mt-1 text-xl font-bold tabular-nums ${
              remainingOrCarryNextMonth >= 0 ? "text-emerald-600" : "text-danger"
            }`}
          >
            <bdi dir="ltr">{formatExactDecimal(remainingOrCarryNextMonth)}</bdi>
          </span>
          <span className="mt-0.5 text-[11px] text-ink-2">
            راتب الموظف الفعلي − الراتب الذي تم قبضه
          </span>
        </div>
      </div>
    </Card>
  );
}

export function Shifts({ userId }: { userId: string | null }) {
  const { t } = useTranslation();
  const [range, setRange] = useState<DateRange>(() => rangeOf("this_month", today()));
  return (
    <Card>
      <h2 className="text-xl font-bold">{t("staff:shifts.title")}</h2>
      <DateRangePicker value={range} onChange={setRange} />
      <ShiftTable from={range.from} to={range.to} userId={userId} />
    </Card>
  );
}

function ShiftTable({ from, to, userId }: { from: string; to: string; userId: string | null }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const shifts = useShifts(from, to, userId);
  const rows: ShiftRow[] = shifts.data ?? [];
  if (shifts.error) {
    return (
      <p role="alert" className="text-danger">
        {errorText(shifts.error)}
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p className="text-ink-2">{shifts.isPending ? t("common:status.loading") : t("staff:shifts.empty")}</p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead className="text-sm text-ink-2">
          <tr className="h-10">
            {userId === null ? (
              <th scope="col" className="text-start font-semibold">
                {t("staff:columns.name")}
              </th>
            ) : null}
            <th scope="col" className="text-start font-semibold">
              {t("staff:shifts.terminal")}
            </th>
            <th scope="col" className="text-start font-semibold">
              {t("staff:shifts.opened")}
            </th>
            <th scope="col" className="text-start font-semibold">
              {t("staff:shifts.closed")}
            </th>
            <th scope="col" className="text-end font-semibold">
              {t("staff:shifts.duration")}
            </th>
            <th scope="col" className="text-end font-semibold">
              {t("staff:shifts.tickets")}
            </th>
            <th scope="col" className="text-end font-semibold">
              {t("staff:shifts.sales")}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.sessionId} className="h-10 border-t border-line even:bg-surface-2">
              {userId === null ? <td>{row.name}</td> : null}
              <td>
                <bdi dir="ltr">{row.terminalCode}</bdi>
              </td>
              <td>
                <bdi dir="ltr">{formatDate(row.openedAt, lang, { withTime: true })}</bdi>
              </td>
              <td>
                {row.closedAt === null ? (
                  <Badge tone="ok">{t("staff:shifts.running")}</Badge>
                ) : (
                  <bdi dir="ltr">{formatDate(row.closedAt, lang, { withTime: true })}</bdi>
                )}
              </td>
              <td className="text-end tabular-nums">
                {t("staff:shifts.hours", {
                  hours: Math.floor(row.minutes / 60),
                  minutes: String(row.minutes % 60).padStart(2, "0"),
                })}
              </td>
              <td className="text-end tabular-nums">{row.tickets}</td>
              <td className="text-end">
                <Amount value={row.salesTtc} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
