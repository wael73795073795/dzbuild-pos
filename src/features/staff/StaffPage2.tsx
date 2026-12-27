import { ArrowLeft, Calendar, CalendarCheck, Check, CheckCircle2, ChevronDown, Download, FileSpreadsheet, FileText, Image as ImageIcon, Lock, Palmtree, Pencil, Plus, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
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
  composeNoteWithShift,
  currentMonthKey,
  decimalAndMeridiemTo24h,
  deleteAttendanceRecord,
  exportAdvancesOnlyReport,
  exportAttendanceToExcelCsv,
  type ExportPeriodFilter,
  type ExportPeriodMode,
  filterMonthDatesByPeriod,
  formatExactDecimal,
  getPeriodLabelArabic,
  isRecordLeave,
  splitMinutesToHoursAndMinutes,
  roundToTwoDecimals,
  formatReadableDateArabic,
  formatWeekdayArabic,
  getEmployeeDailyHours,
  inspectAttendanceDate,
  readAllAttendanceRecords,
  setEmployeeDailyHours,
  stripShiftTagFromNote,
  time24hToDecimalAndMeridiem,
  todayDateString,
  upsertAttendanceRecord,
  writeAllAttendanceRecords,
} from "@/lib/attendance";
import { type DateRange, rangeOf, today } from "@/lib/dates";
import { formatAmountInput, formatDate, formatPercentInput, parsePercentBp } from "@/lib/format";
import { useSession } from "@/lib/ipc/auth";
import { useSetProfile, useShifts, useStaff } from "@/lib/ipc/staff";
import type { Permission, ShiftRow, StaffProfile } from "@/lib/ipc/types";
import { parseAmount } from "@/lib/numeric";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";

type Open = "advance" | "repay" | "deduct" | null;
type ResetScope = "day" | "week" | "month" | "range";

export type EmployeeShiftType = "morning" | "evening" | "between_shifts";

const EMPLOYEE_SHIFT_STORAGE_KEY = "dzbuild_staff_shift_v1";
const EMPLOYEE_SHIFT_EVENT_NAME = "dzbuild:employee-shift-changed";
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";
const PAID_SALARY_STORAGE_KEY = "dzbuild_staff_paid_salary_v1";
const PREV_BALANCE_OVERRIDE_KEY = "dzbuild_staff_prev_balance_override_v1";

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

function writeRepayLedger(entries: RepayLedgerEntry[]): void {
  try {
    window.localStorage.setItem(STAFF_REPAY_LEDGER_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors
  }
}

function appendRepayLedgerEntry(entry: RepayLedgerEntry): RepayLedgerEntry[] {
  const existing = readRepayLedger();
  const next = [...existing, entry];
  writeRepayLedger(next);
  try {
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore event dispatch errors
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

function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const match = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return dateStr;
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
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

  const monthRepaidEntries = useMemo(
    () =>
      repayLedger.filter(
        (entry: RepayLedgerEntry) =>
          entry.userId === employee.userId && entry.date.startsWith(selectedMonth),
      ),
    [employee.userId, repayLedger, selectedMonth],
  );

  const monthRepaidAmount = useMemo(() => {
    const sum = monthRepaidEntries.reduce(
      (acc: number, entry: RepayLedgerEntry) => acc + entry.amount,
      0,
    );
    return roundToTwoDecimals(sum);
  }, [monthRepaidEntries]);

  useEffect(() => {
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
    };
    window.addEventListener(EMPLOYEE_SHIFT_EVENT_NAME, syncShift);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EMPLOYEE_SHIFT_EVENT_NAME, syncShift);
      window.removeEventListener("storage", onStorage);
    };
  }, [employee.userId]);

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

    const nextLedger = appendRepayLedgerEntry({
      id: `${employee.userId}_${targetDate}_${Date.now()}`,
      userId: employee.userId,
      date: targetDate,
      amount: cleanAmount,
      note: note || undefined,
      createdAt: Date.now(),
    });
    setRepayLedger(nextLedger);
    if (targetDate.slice(0, 7) !== selectedMonth) {
      setSelectedMonth(targetDate.slice(0, 7));
    }
    notifyAttendanceChanged();
    toast.success(`تم تسجيل سداد ${formatExactDecimal(cleanAmount)} مع الإبقاء على إجمالي السلف تراكمياً`);
  };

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
        repaidLedger={repayLedger}
        onRepayLedgerChange={setRepayLedger}
        repaidAmountForMonth={monthRepaidAmount}
        monthRepaidEntries={monthRepaidEntries}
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
          hint="تُضاف إلى إجمالي المصروف مقدماً وتبقى تراكمية"
          submitLabel="حفظ السلفة"
          onClose={() => setOpen(null)}
          onConfirm={(amount, note) => applyQuickActionToSheet("advance", amount, note)}
        />
      ) : null}
      {open === "repay" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.repay")}
          description="أدخل المبلغ المسدد واضغط Enter لتسجيله في المسدد وحساب الباقي بدقة"
          label="قيمة السداد"
          hint="الباقي = المصروف مقدماً − المسدد (دون إنقاص إجمالي المصروف مقدماً)"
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
  shiftLabel: string;
  isLeave?: boolean;
  checkIn24: string | null;
  checkOut24: string | null;
  workedMinutes: number;
  diffMinutes: number;
  dayEarned: number;
  advanceAmount: number;
  deductionAmount: number;
  dayNet: number;
  runningBalance: number;
  note?: string;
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
  periodFilter?: ExportPeriodFilter;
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
    periodFilter,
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

  const rowByDate = new Map(rows.map((item) => [item.date, item]));
  const selectedDates = filterMonthDatesByPeriod(
    monthKey,
    daysInMonth,
    rows.map((item) => item.date),
    periodFilter,
  );

  const bodyRowsHtml =
    selectedDates.length === 0
      ? `<tr><td colspan="15" style="padding:12px;color:#475569;font-weight:bold;">لا توجد سجلات مطابقة للفترة المختارة في شهر ${escapeHtmlText(monthKey)}</td></tr>`
      : selectedDates
          .map((dateStr) => {
            const r = rowByDate.get(dateStr);
            const leaveDay = Boolean(r?.isLeave);
            const wSplit = splitMinutesToHoursAndMinutes(r && !leaveDay ? r.workedMinutes : 0);
            const dSplit = splitMinutesToHoursAndMinutes(r && !leaveDay ? r.diffMinutes : 0);
            const dayNetVal = r ? roundToTwoDecimals(r.dayNet ?? r.runningBalance) : 0;
            const isPos = dayNetVal >= 0;
            const netCell = `${isPos ? "ليه " : "عليه "}${formatExactDecimal(Math.abs(dayNetVal))}`;
            const noteStr = leaveDay
              ? stripShiftTagFromNote(r?.note)
                ? `إجازة — ${stripShiftTagFromNote(r?.note)}`
                : "إجازة"
              : r?.dateConfirmed && !r?.checkIn24 && !r?.checkOut24 && ((r?.advanceAmount ?? 0) > 0 || (r?.deductionAmount ?? 0) > 0)
                ? "مالية"
                : stripShiftTagFromNote(r?.note);
            return `
              <tr>
                <td>${escapeHtmlText(formatWeekdayArabic(dateStr) || "—")}</td>
                <td dir="ltr">${escapeHtmlText(dateStr)}</td>
                <td>${r ? (r.dateConfirmed ? "مؤكد" : "غير مؤكد") : "—"}</td>
                <td>${escapeHtmlText(r?.shiftLabel ?? "—")}</td>
                <td dir="ltr">${escapeHtmlText(leaveDay ? "إجازة" : (r?.checkIn24 ?? "—"))}</td>
                <td dir="ltr">${escapeHtmlText(leaveDay ? "إجازة" : (r?.checkOut24 ?? "—"))}</td>
                <td dir="ltr">${escapeHtmlText(wSplit.hoursLabel)}</td>
                <td dir="ltr">${escapeHtmlText(wSplit.minutesLabel)}</td>
                <td dir="ltr">${escapeHtmlText(dSplit.hoursLabel)}</td>
                <td dir="ltr">${escapeHtmlText(dSplit.minutesLabel)}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r && !leaveDay ? r.dayEarned : 0))}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r?.advanceAmount ?? 0))}</td>
                <td dir="ltr">${escapeHtmlText(formatExactDecimal(r?.deductionAmount ?? 0))}</td>
                <td dir="ltr" style="font-weight:bold;color:${isPos ? "#047857" : "#B91C1C"};background:${isPos ? "#ECFDF5" : "#FEF2F2"};">${escapeHtmlText(netCell)}</td>
                <td style="${leaveDay ? "background:#FEF3C7;color:#B45309;font-weight:bold;" : ""}">${escapeHtmlText(noteStr)}</td>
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
      <td colspan="15" class="title-banner">كشف الحضور والانصراف واليومية الشهرية — الموظف: ${escapeHtmlText(employeeName)}${roleName ? ` (${escapeHtmlText(roleName)})` : ""} — ${escapeHtmlText(getPeriodLabelArabic(monthKey, periodFilter))}</td>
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
  periodFilter?: ExportPeriodFilter;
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
}): Promise<boolean> {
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
    periodFilter,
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

  const colWidths = [96, 106, 84, 114, 124, 124, 60, 60, 60, 60, 108, 92, 92, 144, 160];
  const tableWidth = colWidths.reduce((a, b) => a + b, 0);
  const padX = 28;
  const padY = 28;
  const width = tableWidth + padX * 2;

  const titleH = 58;
  const metaRowH = 42;
  const metaBlockH = metaRowH * 3;
  const gap1H = 16;
  const headerTopH = 26;
  const headerSubH = 24;
  const dataRowH = 38;
  const totalRowH = 46;
  const gap2H = 16;
  const settleRowH = 48;
  const footerNoteH = 32;

  const rowByDate = new Map<string, ExportScheduleRow>();
  for (const r of rows) rowByDate.set(r.date, r);

  const selectedDates = filterMonthDatesByPeriod(
    monthKey,
    daysInMonth,
    rows.map((item) => item.date),
    periodFilter,
  );
  const displayRowsCount = Math.max(selectedDates.length, 1);

  const height =
    padY * 2 +
    titleH +
    metaBlockH +
    gap1H +
    headerTopH +
    headerSubH +
    displayRowsCount * dataRowH +
    totalRowH +
    gap2H +
    settleRowH +
    footerNoteH;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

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
    `كشف الحضور والانصراف واليومية الشهرية — ${employeeName}${roleName ? ` (${roleName})` : ""} — ${getPeriodLabelArabic(monthKey, periodFilter)}`,
    {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 18.5px Tahoma, Arial, sans-serif",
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

  const imgSize = 96;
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
    ctx.drawImage(avatarImg, (iw - side) / 2, (ih - side) / 2, side, side, imgX, imgY, imgSize, imgSize);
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

  let rtlCursorX = startX + tableWidth;
  const drawSingleHead = (colIdx: number, label: string) => {
    const cw = colWidths[colIdx]!;
    rtlCursorX -= cw;
    drawCell(rtlCursorX, y, cw, headerTopH + headerSubH, label, {
      bg: "#0F4C81",
      color: "#FFFFFF",
      font: "bold 12.5px Tahoma, Arial, sans-serif",
      borderColor: "#CBD5E1",
    });
  };
  const drawGroupHead = (c1: number, c2: number, groupTitle: string) => {
    const w1 = colWidths[c1]!;
    const w2 = colWidths[c2]!;
    const gw = w1 + w2;
    rtlCursorX -= gw;
    drawCell(rtlCursorX, y, gw, headerTopH, groupTitle, {
      bg: "#0F4C81",
      color: "#FFFFFF",
      font: "bold 12px Tahoma, Arial, sans-serif",
      borderColor: "#CBD5E1",
    });
    drawCell(rtlCursorX + w2, y + headerTopH, w1, headerSubH, "س", {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 12px Tahoma, Arial, sans-serif",
      borderColor: "#CBD5E1",
    });
    drawCell(rtlCursorX, y + headerTopH, w2, headerSubH, "د", {
      bg: "#1E3A5F",
      color: "#FFFFFF",
      font: "bold 12px Tahoma, Arial, sans-serif",
      borderColor: "#CBD5E1",
    });
  };

  drawSingleHead(0, "اليوم");
  drawSingleHead(1, "التاريخ");
  drawSingleHead(2, "تأكيد التاريخ");
  drawSingleHead(3, "الوردية");
  drawSingleHead(4, "الحضور (24س)");
  drawSingleHead(5, "الانصراف (24س)");
  drawGroupHead(6, 7, "الفعلي");
  drawGroupHead(8, 9, "الفرق");
  drawSingleHead(10, "مستحق اليوم");
  drawSingleHead(11, "السلف");
  drawSingleHead(12, "الخصم");
  drawSingleHead(13, "صافي اليوم");
  drawSingleHead(14, "ملاحظات");
  y += headerTopH + headerSubH;

  if (selectedDates.length === 0) {
    drawCell(startX, y, tableWidth, dataRowH, `لا توجد سجلات مطابقة للفترة المختارة في شهر ${monthKey}`, {
      bg: "#FFFFFF",
      color: "#64748B",
      font: "bold 13px Tahoma, Arial, sans-serif",
    });
    y += dataRowH;
  } else {
    selectedDates.forEach((dateStr, idx) => {
      const r = rowByDate.get(dateStr);
      const leaveDay = Boolean(r?.isLeave);
      const rowBg = idx % 2 === 1 ? "#F1F5F9" : "#FFFFFF";

      const dayNetVal = r ? roundToTwoDecimals(r.dayNet ?? r.runningBalance) : 0;
      const balPositive = dayNetVal >= 0;
      const balText = balPositive
        ? `ليه ${formatExactDecimal(dayNetVal)}`
        : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
      const diffMin = r && !leaveDay ? r.diffMinutes : 0;
      const diffColor = diffMin > 0 ? "#047857" : diffMin < 0 ? "#B91C1C" : "#0F172A";
      const workedSplit = splitMinutesToHoursAndMinutes(r && !leaveDay ? r.workedMinutes : 0);
      const diffSplit = splitMinutesToHoursAndMinutes(diffMin);
      const cleanNote = stripShiftTagFromNote(r?.note);
      const noteDisplay = leaveDay
        ? cleanNote
          ? `إجازة — ${cleanNote}`
          : "إجازة (بدون أجر)"
        : cleanNote;

      const values: Array<{ text: string; bg?: string; color?: string; bold?: boolean }> = [
        { text: formatWeekdayArabic(dateStr) || "—", bold: true },
        { text: dateStr, bold: true },
        {
          text: r ? (r.dateConfirmed ? "مؤكد" : "غير مؤكد") : "—",
          color: r ? (r.dateConfirmed ? "#047857" : "#B45309") : "#64748B",
          bold: true,
        },
        { text: r?.shiftLabel ?? "—", bold: true },
        { text: leaveDay ? "إجازة" : (r?.checkIn24 ?? "—"), color: leaveDay ? "#B45309" : "#0F172A", bold: leaveDay },
        { text: leaveDay ? "إجازة" : (r?.checkOut24 ?? "—"), color: leaveDay ? "#B45309" : "#0F172A", bold: leaveDay },
        { text: workedSplit.hoursLabel, bold: true },
        { text: workedSplit.minutesLabel, bold: true },
        { text: diffSplit.hoursLabel, color: diffColor, bold: diffSplit.hoursValue !== 0 },
        { text: diffSplit.minutesLabel, color: diffColor, bold: diffSplit.minutesValue !== 0 },
        { text: formatExactDecimal(r && !leaveDay ? r.dayEarned : 0), bold: true },
        { text: formatExactDecimal(r?.advanceAmount ?? 0) },
        { text: formatExactDecimal(r?.deductionAmount ?? 0) },
        {
          text: balText,
          bg: balPositive ? "#ECFDF5" : "#FEF2F2",
          color: balPositive ? "#047857" : "#B91C1C",
          bold: true,
        },
        {
          text: noteDisplay,
          bg: leaveDay ? "#FEF3C7" : rowBg,
          color: leaveDay ? "#B45309" : "#0F172A",
          bold: leaveDay,
        },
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

  y += settleRowH + 8;
  ctx.fillStyle = "#475569";
  ctx.font = "600 12px Tahoma, Arial, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    `كشف الموظف: ${employeeName} — الشهر: ${monthKey} — النطاق: ${getPeriodLabelArabic(monthKey, periodFilter)} (${selectedDates.length} يوم معروض)`,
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
  return true;
}

function exportMonthlyScheduleAsPdf(params: {
  employeeName: string;
  roleName?: string;
  monthKey: string;
  daysInMonth: number;
  avatarDataUrl?: string | null;
  rows: ExportScheduleRow[];
  periodFilter?: ExportPeriodFilter;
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
    avatarDataUrl,
    rows,
    periodFilter,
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

  const rowByDate = new Map<string, ExportScheduleRow>();
  for (const r of rows) rowByDate.set(r.date, r);

  const selectedDates = filterMonthDatesByPeriod(
    monthKey,
    daysInMonth,
    rows.map((item) => item.date),
    periodFilter,
  );

  const bodyHtml =
    selectedDates.length === 0
      ? `<tr><td colspan="15" style="padding:10px;color:#64748b;">لا توجد أيام مطابقة للفترة المختارة</td></tr>`
      : selectedDates
          .map((dateStr) => {
            const r = rowByDate.get(dateStr);
            const leaveDay = Boolean(r?.isLeave);
            const workedSplit = splitMinutesToHoursAndMinutes(r && !leaveDay ? r.workedMinutes : 0);
            const diffSplit = splitMinutesToHoursAndMinutes(r && !leaveDay ? r.diffMinutes : 0);
            const dayNetVal = r ? roundToTwoDecimals(r.dayNet ?? r.runningBalance) : 0;
            const netText =
              dayNetVal >= 0
                ? `ليه ${formatExactDecimal(dayNetVal)}`
                : `عليه ${formatExactDecimal(Math.abs(dayNetVal))}`;
            const cleanNote = stripShiftTagFromNote(r?.note);
            const noteText = leaveDay ? (cleanNote ? `إجازة — ${cleanNote}` : "إجازة") : cleanNote;

            return `<tr>
              <td>${formatWeekdayArabic(dateStr) || "—"}</td>
              <td>${dateStr}</td>
              <td>${r ? (r.dateConfirmed ? "مؤكد" : "غير مؤكد") : "—"}</td>
              <td>${r?.shiftLabel ?? "—"}</td>
              <td>${leaveDay ? "إجازة" : (r?.checkIn24 ?? "—")}</td>
              <td>${leaveDay ? "إجازة" : (r?.checkOut24 ?? "—")}</td>
              <td>${workedSplit.hoursLabel}</td>
              <td>${workedSplit.minutesLabel}</td>
              <td>${diffSplit.hoursLabel}</td>
              <td>${diffSplit.minutesLabel}</td>
              <td>${formatExactDecimal(r && !leaveDay ? r.dayEarned : 0)}</td>
              <td>${formatExactDecimal(r?.advanceAmount ?? 0)}</td>
              <td>${formatExactDecimal(r?.deductionAmount ?? 0)}</td>
              <td>${netText}</td>
              <td>${escapeHtmlText(noteText)}</td>
            </tr>`;
          })
          .join("");

  const totalWorkedSplit = splitMinutesToHoursAndMinutes(totalWorkedMinutes);
  const totalDiffSplit = splitMinutesToHoursAndMinutes(totalDiffMinutes);
  const netLabel =
    finalBalance >= 0
      ? `صافي ليه: ${formatExactDecimal(finalBalance)}`
      : `صافي عليه: ${formatExactDecimal(Math.abs(finalBalance))}`;

  const avatarHtml = avatarDataUrl
    ? `<img src="${escapeHtmlText(avatarDataUrl)}" alt="${escapeHtmlText(employeeName)}" style="width:68px;height:68px;object-fit:cover;border-radius:10px;border:2px solid #1e3a5f;" />`
    : `<div style="width:68px;height:68px;border-radius:10px;background:#1e3a5f;color:#ffffff;display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:bold;">${escapeHtmlText(employeeName.slice(0, 1) || "؟")}</div>`;

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>كشف الحضور — ${escapeHtmlText(employeeName)} (${escapeHtmlText(monthKey)})</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    body { font-family: Tahoma, Arial, sans-serif; color: #0f172a; margin: 0; padding: 10px; }
    .header-box { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 10px; border-bottom: 2px solid #1e3a5f; padding-bottom: 8px; }
    h1 { font-size: 17px; margin: 0 0 6px; color: #1e3a5f; }
    .summary { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 4px 5px; text-align: center; }
    thead th { background: #0f4c81; color: #ffffff; font-weight: bold; }
    tfoot td { background: #dbeafe; font-weight: bold; border-top: 2px solid #1e3a5f; }
  </style>
</head>
<body>
  <div class="header-box">
    <div>
      <h1>كشف الحضور والانصراف واليومية الشهرية — ${escapeHtmlText(employeeName)}${roleName ? ` (${escapeHtmlText(roleName)})` : ""} — ${escapeHtmlText(getPeriodLabelArabic(monthKey, periodFilter))}</h1>
      <div class="summary">
        <span><strong>رصيد سابق:</strong> ${formatExactDecimal(previousMonthBalance)}</span>
        <span><strong>الراتب الفعلي:</strong> ${formatExactDecimal(actualEmployeeSalary)}</span>
        <span><strong>ما تم قبضه:</strong> ${formatExactDecimal(paidSalary)}</span>
        <span><strong>المتبقي / مرحّل:</strong> ${formatExactDecimal(remainingOrCarryNextMonth)}</span>
      </div>
    </div>
    <div>${avatarHtml}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th rowspan="2">اليوم</th>
        <th rowspan="2">التاريخ</th>
        <th rowspan="2">تأكيد التاريخ</th>
        <th rowspan="2">الوردية</th>
        <th rowspan="2">الحضور</th>
        <th rowspan="2">الانصراف</th>
        <th colspan="2">ساعات العمل الفعلي</th>
        <th colspan="2">فرق ساعات العمل</th>
        <th rowspan="2">مستحق اليوم</th>
        <th rowspan="2">السلف</th>
        <th rowspan="2">الخصم</th>
        <th rowspan="2">صافي اليوم</th>
        <th rowspan="2">ملاحظات</th>
      </tr>
      <tr>
        <th>س</th>
        <th>د</th>
        <th>س</th>
        <th>د</th>
      </tr>
    </thead>
    <tbody>${bodyHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="6">الإجمالي الشهري</td>
        <td>${totalWorkedSplit.hoursLabel}</td>
        <td>${totalWorkedSplit.minutesLabel}</td>
        <td>${totalDiffSplit.hoursLabel}</td>
        <td>${totalDiffSplit.minutesLabel}</td>
        <td>${formatExactDecimal(totalEarned)}</td>
        <td>${formatExactDecimal(totalAdvances)}</td>
        <td>${formatExactDecimal(totalDeductions)}</td>
        <td colspan="2">${netLabel}</td>
      </tr>
    </tfoot>
  </table>
</body>
</html>`;

  try {
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.setAttribute("aria-hidden", "true");
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (doc && iframe.contentWindow) {
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(() => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
        } finally {
          setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 1500);
        }
      }, 200);
      return;
    }
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  } catch {
    // Fallback to downloadable printable HTML file if print frame is restricted
  }

  downloadFileContent(
    `schedule-pdf-${employeeName.replace(/\s+/g, "_")}-${monthKey}.html`,
    html,
    "text/html;charset=utf-8",
  );
  toast.success("تم تجهيز ملف الكشف للطباعة / الحفظ كـ PDF مباشرة");
}

function parseMajorMoneyInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "").replace(/٬/g, "").replace(/٫/g, ".");
  if (cleaned === "") return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundToTwoDecimals(num);
}

function parseRowShiftFromNote(note: string | undefined, fallback: EmployeeShiftType): EmployeeShiftType {
  if (!note) return fallback;
  const match = note.match(/\[shift:(morning|evening|between_shifts)\]/);
  if (match?.[1]) return normalizeEmployeeShift(match[1]);
  return fallback;
}

function AttendanceSheetCard({
  employee,
  dailyHours,
  shift,
  onShiftChange,
  records,
  onRecordsChange,
  repaidLedger,
  onRepayLedgerChange,
  repaidAmountForMonth,
  monthRepaidEntries,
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
  repaidLedger: RepayLedgerEntry[];
  onRepayLedgerChange: (next: RepayLedgerEntry[]) => void;
  repaidAmountForMonth: number;
  monthRepaidEntries: RepayLedgerEntry[];
  selectedMonth: string;
  onSelectedMonthChange: (nextMonth: string) => void;
  activeDate: string;
  onActiveDateChange: (nextDate: string) => void;
  paidMap: Record<string, number>;
  onPaidMapChange: (nextMap: Record<string, number>) => void;
}) {
  const initialMeridiems = getShiftDefaultMeridiems(shift);
  const [dateConfirmed, setDateConfirmed] = useState<boolean>(true);
  const [checkInDec, setCheckInDec] = useState<string>("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>(initialMeridiems.checkIn);
  const [checkOutDec, setCheckOutDec] = useState<string>("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>(initialMeridiems.checkOut);
  const [advanceInput, setAdvanceInput] = useState<string>("");
  const [deductionInput, setDeductionInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");
  const [exportMenuOpen, setExportMenuOpen] = useState<boolean>(false);

  const [periodMode, setPeriodMode] = useState<ExportPeriodMode>("worked_only");
  const [upToDate, setUpToDate] = useState<string>(() => todayDateString());
  const [rangeFrom, setRangeFrom] = useState<string>(() => `${currentMonthKey()}-01`);
  const [rangeTo, setRangeTo] = useState<string>(() => todayDateString());

  const [resetScope, setResetScope] = useState<ResetScope>("day");
  const [resetFrom, setResetFrom] = useState<string>(() => `${currentMonthKey()}-01`);
  const [resetTo, setResetTo] = useState<string>(() => todayDateString());

  const [editingRecordId, setEditingRecordId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<RowEditDraft | null>(null);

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
    if (prevMonthKey && prevMonthSummary && prevMonthSummary.rows.length > 0) {
      return computedPrevMonthBalance;
    }
    if (monthKeyId in prevOverrideMap) {
      return prevOverrideMap[monthKeyId]!;
    }
    return computedPrevMonthBalance;
  }, [computedPrevMonthBalance, monthKeyId, prevMonthKey, prevMonthSummary, prevOverrideMap]);

  const [prevBalanceInput, setPrevBalanceInput] = useState<string>(() =>
    previousMonthBalance ? formatExactDecimal(previousMonthBalance) : "0",
  );
  const [paidSalaryInput, setPaidSalaryInput] = useState<string>(() =>
    paidMap[monthKeyId] ? formatExactDecimal(paidMap[monthKeyId]!) : "",
  );
  const [isEditingPaidSalary, setIsEditingPaidSalary] = useState<boolean>(false);

  useEffect(() => {
    const nextMeridiems = getShiftDefaultMeridiems(shift);
    setCheckInMeridiem(nextMeridiems.checkIn);
    setCheckOutMeridiem(nextMeridiems.checkOut);
  }, [shift]);

  useEffect(() => {
    setUpToDate(`${selectedMonth}-15`);
    setRangeFrom(`${selectedMonth}-01`);
    setRangeTo(`${selectedMonth}-15`);
    setResetFrom(`${selectedMonth}-01`);
    setResetTo(`${selectedMonth}-15`);
  }, [selectedMonth]);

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

  const periodFilter: ExportPeriodFilter = useMemo(
    () => ({
      mode: periodMode,
      upToDate,
      rangeFrom,
      rangeTo,
    }),
    [periodMode, upToDate, rangeFrom, rangeTo],
  );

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

  const totalAdvancesCumulative = useMemo(
    () => roundToTwoDecimals(summary.totalAdvances),
    [summary.totalAdvances],
  );

  const totalRepaidCumulative = useMemo(
    () => roundToTwoDecimals(repaidAmountForMonth),
    [repaidAmountForMonth],
  );

  const lastRepaymentDate = useMemo(() => {
    let latest: string | null = null;
    for (const entry of monthRepaidEntries) {
      if (entry.date && (!latest || entry.date > latest)) {
        latest = entry.date;
      }
    }
    return latest;
  }, [monthRepaidEntries]);

  const remainingAdvancesBalance = useMemo(
    () => roundToTwoDecimals(totalAdvancesCumulative - totalRepaidCumulative),
    [totalAdvancesCumulative, totalRepaidCumulative],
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
      const rowShift = parseRowShiftFromNote(existing.note, shift);
      onShiftChange(rowShift);
      const leaveDay = isRecordLeave(existing);
      const inParsed = time24hToDecimalAndMeridiem(leaveDay ? null : existing.checkIn24);
      const outParsed = time24hToDecimalAndMeridiem(leaveDay ? null : existing.checkOut24);
      const defaults = getShiftDefaultMeridiems(rowShift);
      setCheckInDec(leaveDay ? "" : inParsed.decimalText);
      setCheckInMeridiem(existing.checkIn24 && !leaveDay ? inParsed.meridiem : defaults.checkIn);
      setCheckOutDec(leaveDay ? "" : outParsed.decimalText);
      setCheckOutMeridiem(existing.checkOut24 && !leaveDay ? outParsed.meridiem : defaults.checkOut);
      setAdvanceInput("");
      setDeductionInput("");
      setNoteInput(stripShiftTagFromNote(existing.note));
    }
  };

  const handleMarkLeaveDay = () => {
    if (!activeDate || !dateCheck.validFormat) {
      toast.error(dateCheck.warningMessage ?? "اختر تاريخاً صحيحاً أولاً");
      return;
    }
    if (!dateCheck.isTrusted) {
      toast.error("يرجى تأكيد صحة التاريخ أولاً قبل تسجيل الإجازة");
      return;
    }

    const latestRecords = readAllAttendanceRecords();
    const existing = latestRecords.find(
      (r) => r.userId === employee.userId && r.date === activeDate,
    );
    const currentAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const addedDed =
      deductionInput.trim() === "" ? 0 : parseMajorMoneyInput(deductionInput);
    if (addedDed === null) {
      toast.error("قيمة الخصم غير صحيحة");
      return;
    }
    const nextDeduction = roundToTwoDecimals(
      roundToTwoDecimals(existing?.deductionAmount ?? 0) + addedDed,
    );
    const baseNote = noteInput.trim() || stripShiftTagFromNote(existing?.note);
    const leaveNote = baseNote ? `إجازة — ${baseNote}` : "إجازة";

    const updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: true,
      checkIn24: null,
      checkOut24: null,
      advanceAmount: currentAdvance,
      deductionAmount: nextDeduction,
      note: composeNoteWithShift(leaveNote, shift, true),
    });

    onRecordsChange(updated);
    if (activeDate.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(activeDate.slice(0, 7));
    }
    setCheckInDec("");
    setCheckOutDec("");
    setDeductionInput("");
    setNoteInput("");
    notifyAttendanceChanged();
    toast.success(`تم تسجيل يوم ${activeDate} كـ «إجازة» بدون أجر مستحق`);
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
    const currentAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const currentDeduction = roundToTwoDecimals(existing?.deductionAmount ?? 0);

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
    const hasExplicitTime = checkIn24 !== undefined || checkOut24 !== undefined;
    const isLeaveDay = hasExplicitTime ? false : isRecordLeave(existing);
    const rawNote = noteInput.trim() || stripShiftTagFromNote(existing?.note);

    const updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: isLeaveDay,
      checkIn24: isLeaveDay ? null : checkIn24 !== undefined ? checkIn24 : existing?.checkIn24,
      checkOut24: isLeaveDay ? null : checkOut24 !== undefined ? checkOut24 : existing?.checkOut24,
      advanceAmount: nextAdvance,
      deductionAmount: nextDeduction,
      note: composeNoteWithShift(rawNote, shift, isLeaveDay),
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

  const handleResetByScope = () => {
    let fromDate = activeDate;
    let toDate = activeDate;
    let scopeLabel = `يوم (${activeDate})`;

    if (resetScope === "week") {
      fromDate = addDaysToIsoDate(activeDate, -6);
      toDate = activeDate;
      scopeLabel = `أسبوع (${fromDate} إلى ${toDate})`;
    } else if (resetScope === "month") {
      fromDate = `${selectedMonth}-01`;
      toDate = `${selectedMonth}-31`;
      scopeLabel = `شهر (${selectedMonth})`;
    } else if (resetScope === "range") {
      const a = resetFrom || activeDate;
      const b = resetTo || a;
      fromDate = a <= b ? a : b;
      toDate = a <= b ? b : a;
      scopeLabel = `فترة (${fromDate} إلى ${toDate})`;
    }

    const inScope = (d: string) => d >= fromDate && d <= toDate;
    const nextRecords = records.filter((r) => !(r.userId === employee.userId && inScope(r.date)));
    const nextRepay = repaidLedger.filter(
      (entry: RepayLedgerEntry) => !(entry.userId === employee.userId && inScope(entry.date)),
    );

    writeAllAttendanceRecords(nextRecords);
    writeRepayLedger(nextRepay);
    onRecordsChange(nextRecords);
    onRepayLedgerChange(nextRepay);

    if (editingRecordId && !nextRecords.some((r) => r.id === editingRecordId)) {
      setEditingRecordId(null);
      setEditDraft(null);
    }

    notifyAttendanceChanged();
    toast.success(`تم التصفير الشامل بنجاح (${scopeLabel})`);
  };

  const beginEditRow = (row: (typeof summary.rows)[number]) => {
    const rowShift = parseRowShiftFromNote(row.record.note, shift);
    const leaveDay = isRecordLeave(row.record);
    const inParsed = time24hToDecimalAndMeridiem(leaveDay ? null : row.record.checkIn24);
    const outParsed = time24hToDecimalAndMeridiem(leaveDay ? null : row.record.checkOut24);
    const defaults = getShiftDefaultMeridiems(rowShift);
    setEditingRecordId(row.record.id);
    setEditDraft({
      date: row.record.date,
      dateConfirmed: row.record.dateConfirmed !== false,
      shift: rowShift,
      isLeave: leaveDay,
      checkInDec: leaveDay ? "" : inParsed.decimalText,
      checkInMeridiem: row.record.checkIn24 && !leaveDay ? inParsed.meridiem : defaults.checkIn,
      checkOutDec: leaveDay ? "" : outParsed.decimalText,
      checkOutMeridiem: row.record.checkOut24 && !leaveDay ? outParsed.meridiem : defaults.checkOut,
      advance: row.record.advanceAmount ? formatExactDecimal(row.record.advanceAmount) : "0",
      deduction: row.record.deductionAmount ? formatExactDecimal(row.record.deductionAmount) : "0",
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

    let checkIn24: string | null = null;
    let checkOut24: string | null = null;
    if (!editDraft.isLeave) {
      if (editDraft.checkInDec.trim() !== "") {
        const parsedIn = decimalAndMeridiemTo24h(editDraft.checkInDec, editDraft.checkInMeridiem);
        if (!parsedIn) {
          toast.error("صيغة وقت الحضور غير صحيحة");
          return;
        }
        checkIn24 = parsedIn;
      }

      if (editDraft.checkOutDec.trim() !== "") {
        const parsedOut = decimalAndMeridiemTo24h(editDraft.checkOutDec, editDraft.checkOutMeridiem);
        if (!parsedOut) {
          toast.error("صيغة وقت الانصراف غير صحيحة");
          return;
        }
        checkOut24 = parsedOut;
      }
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

    const existingNoteClean = stripShiftTagFromNote(originalNote);
    const nextNoteText = editDraft.isLeave
      ? existingNoteClean.includes("إجازة")
        ? existingNoteClean
        : existingNoteClean
          ? `إجازة — ${existingNoteClean}`
          : "إجازة"
      : existingNoteClean;

    nextRecords = upsertAttendanceRecord({
      userId: employee.userId,
      date: editDraft.date,
      dateConfirmed: editDraft.dateConfirmed,
      shift: editDraft.shift,
      isLeave: editDraft.isLeave,
      checkIn24: editDraft.isLeave ? null : checkIn24,
      checkOut24: editDraft.isLeave ? null : checkOut24,
      advanceAmount: roundToTwoDecimals(adv),
      deductionAmount: roundToTwoDecimals(ded),
      note: composeNoteWithShift(nextNoteText, editDraft.shift, editDraft.isLeave),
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
      shiftLabel: getEmployeeShiftLabel(parseRowShiftFromNote(r.record.note, shift)),
      isLeave: r.isLeave,
      checkIn24: r.record.checkIn24,
      checkOut24: r.record.checkOut24,
      workedMinutes: r.workedMinutes,
      diffMinutes: r.diffMinutes,
      dayEarned: r.dayEarned,
      advanceAmount: r.record.advanceAmount,
      deductionAmount: r.record.deductionAmount,
      dayNet: r.dayNet,
      runningBalance: r.runningBalance,
      note: r.record.note,
    }));

  const handleExportScheduleImage = async () => {
    setExportMenuOpen(false);
    const avatarMap = readUserAvatarsMap();
    const avatarDataUrl = avatarMap[employee.userId] ?? null;
    const ok = await exportMonthlyScheduleAsPng({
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
      periodFilter,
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
    if (ok) {
      toast.success("تم حفظ الصورة بنجاح");
    } else {
      toast.error("تعذر حفظ الصورة");
    }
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
      periodFilter,
      previousMonthBalance,
      actualEmployeeSalary,
      paidSalary: paidSalaryValue,
      remainingOrCarryNextMonth,
    });
    toast.success(`تم تصدير جدول Excel نظيف (${getPeriodLabelArabic(selectedMonth, periodFilter)})`);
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
      periodFilter,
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
    toast.success("تم تصدير الجدول المتكامل متضمناً صورة الموظف");
  };

  const handleExportSchedulePdf = () => {
    setExportMenuOpen(false);
    const avatarMap = readUserAvatarsMap();
    const avatarDataUrl = avatarMap[employee.userId] ?? null;
    exportMonthlyScheduleAsPdf({
      employeeName: employee.displayName,
      roleName: employee.roleName,
      monthKey: selectedMonth,
      daysInMonth: rates.daysInMonth,
      avatarDataUrl,
      rows: buildExportRows(),
      periodFilter,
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
  };

  const handleExportAdvancesOnly = (format: "html" | "excel") => {
    setExportMenuOpen(false);
    exportAdvancesOnlyReport({
      employeeName: employee.displayName,
      monthKey: selectedMonth,
      daysInMonth: rates.daysInMonth,
      rows: summary.rows.map((r) => ({
        date: r.record.date,
        advanceAmount: r.record.advanceAmount,
        note: r.record.note,
        isLeave: r.isLeave,
      })),
      periodFilter,
      format,
    });
    toast.success("تم تصدير تقرير السلف (يوم بيوم)");
  };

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
                className="absolute end-0 top-full z-30 mt-1.5 w-80 rounded-control border border-line bg-surface p-1.5 shadow-xl"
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
                      جدول بيانات نظيف حسب نطاق الأيام المحدد ({getPeriodLabelArabic(selectedMonth, periodFilter)})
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
                <button
                  type="button"
                  onClick={handleExportSchedulePdf}
                  className="flex w-full items-center gap-2.5 rounded px-3 py-2.5 text-start text-xs font-bold hover:bg-surface-2"
                >
                  <FileText aria-hidden className="size-4 shrink-0 text-rose-600" />
                  <div>
                    <div>تصدير ملف PDF مباشرة</div>
                    <div className="text-[11px] font-normal text-ink-2">
                      طباعة أو حفظ كـ PDF بدون توقف على النوافذ المنبثقة
                    </div>
                  </div>
                </button>
                <div className="my-1 border-t border-line" />
                <button
                  type="button"
                  onClick={() => handleExportAdvancesOnly("html")}
                  className="flex w-full items-center gap-2.5 rounded px-3 py-2 text-start text-xs font-bold hover:bg-surface-2"
                >
                  <FileText aria-hidden className="size-4 shrink-0 text-amber-600" />
                  <div>
                    <div>تقرير السلف فقط (يوم بيوم)</div>
                    <div className="text-[11px] font-normal text-ink-2">
                      سلف الموظف فقط لكل يوم على حدة بدون زحمة الكشف الكامل
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportAdvancesOnly("excel")}
                  className="flex w-full items-center gap-2.5 rounded px-3 py-2 text-start text-xs font-bold hover:bg-surface-2"
                >
                  <FileSpreadsheet aria-hidden className="size-4 shrink-0 text-amber-600" />
                  <div>
                    <div>تقرير السلف فقط (CSV / Excel)</div>
                    <div className="text-[11px] font-normal text-ink-2">
                      تنزيل حركات السلف اليومية كملف جدول بيانات
                    </div>
                  </div>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-surface-2/80 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-ink">نطاق أيام التصدير:</span>
          <NativeSelect
            aria-label="نطاق أيام التصدير"
            value={periodMode}
            onChange={(e) => setPeriodMode(e.target.value as ExportPeriodMode)}
            className="h-8 w-52 text-xs font-bold"
          >
            <option value="worked_only">الأيام الفعلية المشتغلة فقط (افتراضي)</option>
            <option value="full_month">الجدول كامل (كل أيام الشهر)</option>
            <option value="up_to_date">لحد يوم / تاريخ كذا</option>
            <option value="date_range">من فترة (من تاريخ إلى تاريخ)</option>
          </NativeSelect>

          {periodMode === "up_to_date" ? (
            <label className="flex items-center gap-1.5 font-semibold">
              <span>حتى تاريخ:</span>
              <Input
                type="date"
                dir="ltr"
                value={upToDate}
                onChange={(e) => setUpToDate(e.target.value)}
                className="h-8 w-40 text-xs"
              />
            </label>
          ) : null}

          {periodMode === "date_range" ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 font-semibold">
                <span>من:</span>
                <Input
                  type="date"
                  dir="ltr"
                  value={rangeFrom}
                  onChange={(e) => setRangeFrom(e.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </label>
              <label className="flex items-center gap-1.5 font-semibold">
                <span>إلى:</span>
                <Input
                  type="date"
                  dir="ltr"
                  value={rangeTo}
                  onChange={(e) => setRangeTo(e.target.value)}
                  className="h-8 w-40 text-xs"
                />
              </label>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-ink">تصفير شامل:</span>
          <NativeSelect
            aria-label="نطاق التصفير الشامل"
            value={resetScope}
            onChange={(e) => setResetScope(e.target.value as ResetScope)}
            className="h-8 w-36 text-xs font-bold"
          >
            <option value="day">تصفير يوم</option>
            <option value="week">تصفير أسبوع</option>
            <option value="month">تصفير شهر</option>
            <option value="range">فترة محددة</option>
          </NativeSelect>
          {resetScope === "range" ? (
            <>
              <Input
                type="date"
                dir="ltr"
                value={resetFrom}
                onChange={(e) => setResetFrom(e.target.value)}
                className="h-8 w-36 text-xs"
              />
              <Input
                type="date"
                dir="ltr"
                value={resetTo}
                onChange={(e) => setResetTo(e.target.value)}
                className="h-8 w-36 text-xs"
              />
            </>
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={handleResetByScope}
            className="h-8 border-danger/40 px-2.5 text-xs font-bold text-danger hover:bg-danger/10"
          >
            <RotateCcw aria-hidden className="size-3.5" />
            <span>تصفير</span>
          </Button>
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

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <div className="rounded-control border border-line bg-surface p-3">
          <div className="text-xs text-ink-2">المصروف مقدماً (إجمالي السلف التراكمي)</div>
          <div className="mt-1 text-lg font-bold tabular-nums text-ink">
            <bdi dir="ltr">{formatExactDecimal(totalAdvancesCumulative)}</bdi>
          </div>
        </div>
        <div className="rounded-control border border-line bg-surface p-3">
          <div className="text-xs text-ink-2">المسدد (إجمالي السداد)</div>
          <div className="mt-1 text-lg font-bold tabular-nums text-emerald-600">
            <bdi dir="ltr">{formatExactDecimal(totalRepaidCumulative)}</bdi>
          </div>
          {lastRepaymentDate ? (
            <div className="mt-0.5 text-[11px] text-ink-2">
              آخر سداد: <bdi dir="ltr">{lastRepaymentDate}</bdi>
            </div>
          ) : null}
        </div>
        <div className="rounded-control border border-line bg-surface p-3">
          <div className="text-xs text-ink-2">الباقي (المصروف مقدماً − المسدد)</div>
          <div
            className={`mt-1 text-lg font-bold tabular-nums ${
              remainingAdvancesBalance >= 0 ? "text-amber-600" : "text-emerald-600"
            }`}
          >
            <bdi dir="ltr">{formatExactDecimal(remainingAdvancesBalance)}</bdi>
          </div>
        </div>
      </div>

      <form
        onSubmit={handleSaveDay}
        className="mt-4 flex flex-col gap-3 rounded-control border border-line bg-surface-2/60 p-3"
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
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
                value={checkInDec}
                onChange={(e) => setCheckInDec(e.target.value)}
              />
              <NativeSelect
                aria-label="فترة الحضور"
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
                value={checkOutDec}
                onChange={(e) => setCheckOutDec(e.target.value)}
              />
              <NativeSelect
                aria-label="فترة الانصراف"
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
            <NumericInput id="att-adv" value={advanceInput} onValueChange={setAdvanceInput} />
          </Field>

          <Field id="att-ded" label="إضافة خصم لليوم">
            <NumericInput id="att-ded" value={deductionInput} onValueChange={setDeductionInput} />
          </Field>

          <div className="flex items-end">
            <Button
              type="button"
              variant="outline"
              onClick={handleMarkLeaveDay}
              disabled={!dateCheck.isTrusted}
              className="w-full border-amber-500/40 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
            >
              <Palmtree aria-hidden />
              إجازة
            </Button>
          </div>

          <div className="flex items-end">
            <Button type="submit" variant="primary" className="w-full" disabled={!dateCheck.isTrusted}>
              <Plus aria-hidden />
              حفظ اليوم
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
        <p className="mt-4 text-ink-2">لا توجد سجلات حضور أو سلف أو خصومات في شهر {selectedMonth}.</p>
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
                const dayNetAmount = roundToTwoDecimals(row.dayNet ?? row.runningBalance);
                const isOwedToEmp = dayNetAmount >= 0;
                const isEditing = editingRecordId === row.record.id && editDraft !== null;
                const effectiveDate = isEditing ? editDraft.date : row.record.date;
                const isConfirmedRow = isEditing
                  ? editDraft.dateConfirmed
                  : row.record.dateConfirmed !== false;
                const rowShift = isEditing
                  ? editDraft.shift
                  : parseRowShiftFromNote(row.record.note, shift);
                const leaveRow = isEditing ? editDraft.isLeave : row.isLeave;

                return (
                  <tr
                    key={row.record.id}
                    className={
                      leaveRow
                        ? "h-10 cursor-pointer border-t border-line bg-amber-500/10 hover:bg-amber-500/15"
                        : "h-10 cursor-pointer border-t border-line even:bg-surface-2 hover:bg-brand-soft/40"
                    }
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
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitEditRow(row.record.id, row.record.date, row.record.note);
                            } else if (e.key === "Escape") {
                              cancelEditRow();
                            }
                          }}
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
                          <label className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-300">
                            <input
                              type="checkbox"
                              checked={editDraft.isLeave}
                              onChange={(e) =>
                                setEditDraft({
                                  ...editDraft,
                                  isLeave: e.target.checked,
                                  checkInDec: e.target.checked ? "" : editDraft.checkInDec,
                                  checkOutDec: e.target.checked ? "" : editDraft.checkOutDec,
                                })
                              }
                            />
                            <span>إجازة</span>
                          </label>
                        </div>
                      ) : leaveRow ? (
                        <span className="inline-block rounded bg-amber-500/20 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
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
                            value={editDraft.checkInDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkInDec: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitEditRow(row.record.id, row.record.date, row.record.note);
                              } else if (e.key === "Escape") {
                                cancelEditRow();
                              }
                            }}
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
                      ) : leaveRow ? (
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-300">إجازة</span>
                      ) : (
                        <bdi dir="ltr">{row.record.checkIn24 ?? "—"}</bdi>
                      )}
                    </td>

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex gap-1">
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            disabled={editDraft.isLeave}
                            value={editDraft.checkOutDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkOutDec: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                commitEditRow(row.record.id, row.record.date, row.record.note);
                              } else if (e.key === "Escape") {
                                cancelEditRow();
                              }
                            }}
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
                      ) : leaveRow ? (
                        <span className="text-xs font-bold text-amber-700 dark:text-amber-300">إجازة</span>
                      ) : (
                        <bdi dir="ltr">{row.record.checkOut24 ?? "—"}</bdi>
                      )}
                    </td>

                    {(() => {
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
                      <bdi dir="ltr">{formatExactDecimal(row.dayEarned)}</bdi>
                    </td>

                    <td className="px-2 text-end tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <Input
                          dir="ltr"
                          inputMode="decimal"
                          value={editDraft.advance}
                          onChange={(e) => setEditDraft({ ...editDraft, advance: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitEditRow(row.record.id, row.record.date, row.record.note);
                            } else if (e.key === "Escape") {
                              cancelEditRow();
                            }
                          }}
                          className="h-8 w-24"
                        />
                      ) : (
                        <bdi dir="ltr">{formatExactDecimal(roundToTwoDecimals(row.record.advanceAmount))}</bdi>
                      )}
                    </td>

                    <td className="px-2 text-end tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <Input
                          dir="ltr"
                          inputMode="decimal"
                          value={editDraft.deduction}
                          onChange={(e) => setEditDraft({ ...editDraft, deduction: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitEditRow(row.record.id, row.record.date, row.record.note);
                            } else if (e.key === "Escape") {
                              cancelEditRow();
                            }
                          }}
                          className="h-8 w-24"
                        />
                      ) : (
                        <bdi dir="ltr">{formatExactDecimal(roundToTwoDecimals(row.record.deductionAmount))}</bdi>
                      )}
                    </td>

                    <td
                      className={`px-2 text-end font-bold tabular-nums ${
                        isOwedToEmp ? "text-emerald-600" : "text-danger"
                      }`}
                    >
                      <span>{isOwedToEmp ? "ليه " : "عليه "}</span>
                      <bdi dir="ltr">{formatExactDecimal(Math.abs(dayNetAmount))}</bdi>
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

        <div className="rounded-control border border-line bg-surface p-3">
          <div className="text-xs text-ink-2">راتب الموظف الفعلي</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-ink">
            <bdi dir="ltr">{formatExactDecimal(actualEmployeeSalary)}</bdi>
          </div>
          <div className="mt-0.5 text-xs text-ink-2">
            رصيد سابق + صافي الشهر الحالي
          </div>
        </div>

        <Field
          id="staff-paid-salary"
          label="الراتب الذي تم قبضه"
          hint="أدخل المبلغ المقبوض أو اضغط زر استلام المرتب كاملاً"
        >
          <div className="flex items-center gap-1.5">
            <Input
              id="staff-paid-salary"
              dir="ltr"
              inputMode="decimal"
              placeholder="0.00"
              value={paidSalaryInput}
              onFocus={() => setIsEditingPaidSalary(true)}
              onChange={(e) => handlePaidSalaryChange(e.target.value)}
              onBlur={handlePaidSalaryBlur}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitPaidSalaryInput(paidSalaryInput, true);
                  setIsEditingPaidSalary(false);
                }
              }}
              className="font-bold tabular-nums"
            />
            <Button
              type="button"
              variant="outline"
              onClick={handleFullSalaryReceived}
              className="shrink-0 whitespace-nowrap border-emerald-600/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              <CheckCircle2 aria-hidden className="size-4" />
              <span>استلام المرتب كاملاً</span>
            </Button>
          </div>
        </Field>

        <div className="rounded-control border border-line bg-surface p-3">
          <div className="text-xs text-ink-2">
            {remainingOrCarryNextMonth >= 0 ? "المتبقي / مرحّل للشهر التالي" : "مرحّل عليه للشهر التالي"}
          </div>
          <div
            className={`mt-1 text-xl font-bold tabular-nums ${
              remainingOrCarryNextMonth >= 0 ? "text-emerald-600" : "text-danger"
            }`}
          >
            <bdi dir="ltr">{formatExactDecimal(remainingOrCarryNextMonth)}</bdi>
          </div>
          <div className="mt-0.5 text-xs text-ink-2">
            الراتب الفعلي − الراتب الذي تم قبضه
          </div>
        </div>
      </div>
    </Card>
  );
}

function Shifts({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const [range, setRange] = useState<DateRange>(() => rangeOf("this_month", today()));
  const shifts = useShifts(range.from, range.to, userId);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold">{t("staff:shifts.title")}</h2>
        <DateRangePicker value={range} onChange={setRange} />
      </div>
      {shifts.error ? (
        <p role="alert" className="mt-4 text-danger">
          {errorText(shifts.error)}
        </p>
      ) : !shifts.data ? (
        <p className="mt-4 text-ink-2">{t("common:status.loading")}</p>
      ) : shifts.data.length === 0 ? (
        <p className="mt-4 text-ink-2">{t("staff:shifts.empty")}</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-surface-2 text-sm text-ink-2">
              <tr className="h-10">
                <th scope="col" className="px-3 text-start font-semibold">
                  {t("staff:shifts.opened")}
                </th>
                <th scope="col" className="px-3 text-start font-semibold">
                  {t("staff:shifts.closed")}
                </th>
                <th scope="col" className="px-3 text-end font-semibold">
                  {t("staff:shifts.opening")}
                </th>
                <th scope="col" className="px-3 text-end font-semibold">
                  {t("staff:shifts.closing")}
                </th>
                <th scope="col" className="px-3 text-end font-semibold">
                  {t("staff:shifts.overShort")}
                </th>
              </tr>
            </thead>
            <tbody>
              {shifts.data.map((s: ShiftRow, idx: number) => {
                const row = s as ShiftRow & {
                  id?: string;
                  shiftId?: string;
                  openingCash?: number;
                  openingFloat?: number;
                  closingCash?: number | null;
                  countedCash?: number | null;
                  overShort?: number | null;
                  variance?: number | null;
                };
                const key = row.id ?? row.shiftId ?? `${row.openedAt}_${idx}`;
                const opening = row.openingCash ?? row.openingFloat ?? 0;
                const closing = row.closingCash ?? row.countedCash ?? null;
                const diff = row.overShort ?? row.variance ?? null;

                return (
                  <tr key={key} className="h-11 border-t border-line even:bg-surface-2">
                    <td className="px-3">{formatDate(s.openedAt, lang, { withTime: true })}</td>
                    <td className="px-3">
                      {s.closedAt ? formatDate(s.closedAt, lang, { withTime: true }) : t("staff:shifts.open")}
                    </td>
                    <td className="px-3 text-end tabular-nums">
                      <Amount value={opening} />
                    </td>
                    <td className="px-3 text-end tabular-nums">
                      {closing === null ? "—" : <Amount value={closing} />}
                    </td>
                    <td
                      className={`px-3 text-end tabular-nums ${
                        diff !== null && diff < 0
                          ? "text-danger"
                          : diff !== null && diff > 0
                            ? "text-emerald-600"
                            : ""
                      }`}
                    >
                      {diff === null ? "—" : <Amount value={diff} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export { StaffPage as StaffPage2 };
