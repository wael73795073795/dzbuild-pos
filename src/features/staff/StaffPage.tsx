import { ArrowLeft, Calendar, CalendarCheck, Check, Download, Lock, Pencil, Plus, ShieldAlert, Trash2, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { toast } from "sonner";
import { Amount } from "@/components/amount";
import { Avatar, writeUserAvatar } from "@/components/avatar";
import { DateRangePicker } from "@/components/date-range";
import { NumericInput } from "@/components/numeric-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  buildMonthlyAttendanceSheet,
  type Meridiem,
  calculateMonthRates,
  currentMonthKey,
  decimalAndMeridiemTo24h,
  deleteAttendanceRecord,
  exportAttendanceToExcelCsv,
  formatExactDecimal,
  formatMinutesAsHoursText,
  formatReadableDateArabic,
  formatWeekdayArabic,
  getEmployeeDailyHours,
  inspectAttendanceDate,
  minorToMajorMoney,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  setEmployeeDailyHours,
  time24hToDecimalAndMeridiem,
  todayDateString,
  upsertAttendanceRecord,
} from "@/lib/attendance";
import { type DateRange, dayToMs, rangeOf, today } from "@/lib/dates";
import { formatAmountInput, formatDZD, formatDate, formatPercentInput, parsePercentBp } from "@/lib/format";
import { useSession } from "@/lib/ipc/auth";
import { useSetProfile, useShifts, useStaff, useStaffEntries } from "@/lib/ipc/staff";
import type { Permission, ShiftRow, StaffEntry, StaffProfile } from "@/lib/ipc/types";
import { parseAmount } from "@/lib/numeric";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { AdvanceDialog, DeductDialog, RepayDialog } from "./AdvanceDialog";

type Open = "advance" | "repay" | "deduct" | null;

/** The highest commission a profile takes (pos-core `staff::COMMISSION_MAX_BP`, 50 %). */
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
  const [records, setRecords] = useState(() => readAllAttendanceRecords());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => currentMonthKey());
  const [sheetDateInput, setSheetDateInput] = useState<string>(() => todayDateString());
  const [paidMap, setPaidMap] = useState<Record<string, number>>(() =>
    readSignedMoneyMap(PAID_SALARY_STORAGE_KEY),
  );
  const owes = employee.owed > 0;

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

  const applyQuickActionToSheet = (
    kind: "advance" | "repay" | "deduct",
    amount: number,
    note: string,
  ) => {
    const cleanAmount = roundToTwoDecimals(amount);
    const targetDate = sheetDateInput && /^\d{4}-\d{2}-\d{2}$/.test(sheetDateInput)
      ? sheetDateInput
      : todayDateString();
    const existing = records.find((r) => r.userId === employee.userId && r.date === targetDate);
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
      toast.success(`تم إضافة خصم ${formatExactDecimal(cleanAmount)} إلى خصم اليوم في الجدول`);
      return;
    }

    // repay: يخصم من السلفة المسجلة في اليوم أو يقلل السلفة/المدفوع ليخفف ما على الموظف
    const targetMonthKey = targetDate.slice(0, 7);
    const mKeyId = `${employee.userId}::${targetMonthKey}`;
    let remainingToOffset = cleanAmount;
    let nextAdvance = currentAdvance;

    if (nextAdvance > 0) {
      const reducedFromAdvance = Math.min(nextAdvance, remainingToOffset);
      nextAdvance = roundToTwoDecimals(nextAdvance - reducedFromAdvance);
      remainingToOffset = roundToTwoDecimals(remainingToOffset - reducedFromAdvance);
    }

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

    if (remainingToOffset > 0) {
      const prevPaid = paidMap[mKeyId] ?? 0;
      const nextPaid = roundToTwoDecimals(prevPaid + remainingToOffset);
      const nextPaidMap = { ...paidMap, [mKeyId]: nextPaid };
      setPaidMap(nextPaidMap);
      writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextPaidMap);
    }

    if (targetMonthKey !== selectedMonth) {
      setSelectedMonth(targetMonthKey);
    }
    toast.success(`تم تسجيل سداد ${formatExactDecimal(cleanAmount)} وتحديث المستحق في الجدول`);
  };

  return (
    <div className="flex flex-col gap-6">
      {back}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={employee.displayName} userId={employee.userId} size="lg" />
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold">
              {employee.displayName}
              {employee.active ? null : <Badge>{t("staff:inactive")}</Badge>}
            </h1>
            <p className="text-ink-2">{employee.roleName}</p>
            <p className="text-xl font-bold" role="status">
              {t("staff:ledger.owed", { amount: formatDZD(employee.owed, lang) })}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {can("cash.paid_in_out") ? (
            <>
              <Button variant="primary" onClick={() => setOpen("advance")}>
                {t("staff:advance.give")}
              </Button>
              <Button variant="outline" disabled={!owes} onClick={() => setOpen("repay")}>
                {t("staff:advance.repay")}
              </Button>
            </>
          ) : null}
          <Button variant="outline" disabled={!owes} onClick={() => setOpen("deduct")}>
            {t("staff:advance.deduct")}
          </Button>
        </div>
      </header>

      <ProfileCard
        employee={employee}
        dailyHours={dailyHours}
        onDailyHoursChange={handleDailyHoursChange}
      />
      <AttendanceSheetCard
        employee={employee}
        dailyHours={dailyHours}
        records={records}
        onRecordsChange={setRecords}
        selectedMonth={selectedMonth}
        onSelectedMonthChange={setSelectedMonth}
        activeDate={sheetDateInput}
        onActiveDateChange={setSheetDateInput}
        paidMap={paidMap}
        onPaidMapChange={setPaidMap}
      />
      <Ledger userId={employee.userId} />
      {can("reports.cash") ? <Shifts userId={employee.userId} /> : null}
      {open === "advance" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.give")}
          description="أدخل قيمة السلفة واضغط Enter لإضافتها مباشرة إلى سلفة اليوم في الجدول"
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
          description="أدخل المبلغ المسدد واضغط Enter ليُخصم مما على الموظف في الجدول"
          label="قيمة السداد"
          hint="يقلّل السلفة المسجلة أو الرصيد المستحق عليه في الجدول"
          submitLabel="تأكيد السداد"
          onClose={() => setOpen(null)}
          onConfirm={(amount, note) => applyQuickActionToSheet("repay", amount, note)}
        />
      ) : null}
      {open === "deduct" ? (
        <QuickStaffAmountDialog
          title={t("staff:advance.deduct")}
          description="أدخل قيمة الخصم واضغط Enter لإضافتها مباشرة إلى خصم اليوم في الجدول"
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
}: {
  employee: StaffProfile;
  dailyHours: number;
  onDailyHoursChange: (hours: number) => void;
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
  const [commission, setCommission] = useState(formatPercentInput(employee.commissionBp, lang));
  const [note, setNote] = useState(employee.note ?? "");
  const [tried, setTried] = useState(false);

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
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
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
  checkInDec: string;
  checkInMeridiem: Meridiem;
  checkOutDec: string;
  checkOutMeridiem: Meridiem;
  advance: string;
  deduction: string;
}

function parseMajorMoneyInput(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, "").replace(/٬/g, "").replace(/٫/g, ".");
  if (cleaned === "") return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return roundToTwoDecimals(num);
}

function AttendanceSheetCard({
  employee,
  dailyHours,
  records,
  onRecordsChange,
  selectedMonth,
  onSelectedMonthChange,
  activeDate,
  onActiveDateChange,
  paidMap,
  onPaidMapChange,
}: {
  employee: StaffProfile;
  dailyHours: number;
  records: ReturnType<typeof readAllAttendanceRecords>;
  onRecordsChange: (next: ReturnType<typeof readAllAttendanceRecords>) => void;
  selectedMonth: string;
  onSelectedMonthChange: (nextMonth: string) => void;
  activeDate: string;
  onActiveDateChange: (nextDate: string) => void;
  paidMap: Record<string, number>;
  onPaidMapChange: (nextMap: Record<string, number>) => void;
}) {
  const [dateConfirmed, setDateConfirmed] = useState<boolean>(true);
  const [checkInDec, setCheckInDec] = useState<string>("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>("AM");
  const [checkOutDec, setCheckOutDec] = useState<string>("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>("PM");
  const [advanceInput, setAdvanceInput] = useState<string>("");
  const [deductionInput, setDeductionInput] = useState<string>("");
  const [noteInput, setNoteInput] = useState<string>("");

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
  }, [monthKeyId, previousMonthBalance]);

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
    const nextMap = { ...prevOverrideMap, [monthKeyId]: parsed };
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

  const handlePaidSalaryBlur = () => {
    setIsEditingPaidSalary(false);
    const parsed = parseSignedMoneyInput(paidSalaryInput);
    if (parsed !== null) {
      const nextMap = { ...paidMap, [monthKeyId]: parsed };
      onPaidMapChange(nextMap);
      writeSignedMoneyMap(PAID_SALARY_STORAGE_KEY, nextMap);
      setPaidSalaryInput(parsed === 0 ? "" : formatExactDecimal(parsed));
    }
  };

  const handleLoadExistingDay = (dateStr: string) => {
    onActiveDateChange(dateStr);
    const existing = records.find((r) => r.userId === employee.userId && r.date === dateStr);
    setDateConfirmed(existing ? existing.dateConfirmed !== false : dateStr === todayDateString());
    if (existing) {
      const inParsed = time24hToDecimalAndMeridiem(existing.checkIn24);
      const outParsed = time24hToDecimalAndMeridiem(existing.checkOut24);
      setCheckInDec(inParsed.decimalText);
      setCheckInMeridiem(inParsed.meridiem);
      setCheckOutDec(outParsed.decimalText);
      setCheckOutMeridiem(outParsed.meridiem);
      setAdvanceInput(existing.advanceAmount ? formatExactDecimal(existing.advanceAmount) : "");
      setDeductionInput(existing.deductionAmount ? formatExactDecimal(existing.deductionAmount) : "");
      setNoteInput(existing.note ?? "");
    }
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

    const existing = records.find((r) => r.userId === employee.userId && r.date === activeDate);

    const adv =
      advanceInput.trim() === ""
        ? roundToTwoDecimals(existing?.advanceAmount ?? 0)
        : parseMajorMoneyInput(advanceInput);
    if (adv === null) {
      toast.error("قيمة السلفة غير صحيحة");
      return;
    }

    const ded =
      deductionInput.trim() === ""
        ? roundToTwoDecimals(existing?.deductionAmount ?? 0)
        : parseMajorMoneyInput(deductionInput);
    if (ded === null) {
      toast.error("قيمة الخصم غير صحيحة");
      return;
    }

    const updated = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      checkIn24: checkIn24 !== undefined ? checkIn24 : existing?.checkIn24,
      checkOut24: checkOut24 !== undefined ? checkOut24 : existing?.checkOut24,
      advanceAmount: roundToTwoDecimals(adv),
      deductionAmount: roundToTwoDecimals(ded),
      note: noteInput.trim() || existing?.note || "",
    });
    onRecordsChange(updated);
    if (activeDate.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(activeDate.slice(0, 7));
    }
    setCheckInDec("");
    setCheckOutDec("");
    setAdvanceInput("");
    setDeductionInput("");
    setNoteInput("");
    toast.success("تم تأكيد التاريخ وحفظ يومية الموظف وتحديث الرصيد التراكمي");
  };

  const beginEditRow = (row: (typeof summary.rows)[number]) => {
    const inParsed = time24hToDecimalAndMeridiem(row.record.checkIn24);
    const outParsed = time24hToDecimalAndMeridiem(row.record.checkOut24);
    setEditingRecordId(row.record.id);
    setEditDraft({
      date: row.record.date,
      dateConfirmed: row.record.dateConfirmed !== false,
      checkInDec: inParsed.decimalText,
      checkInMeridiem: inParsed.meridiem,
      checkOutDec: outParsed.decimalText,
      checkOutMeridiem: outParsed.meridiem,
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
      checkIn24,
      checkOut24,
      advanceAmount: roundToTwoDecimals(adv),
      deductionAmount: roundToTwoDecimals(ded),
      note: originalNote ?? "",
    });

    onRecordsChange(nextRecords);
    if (editDraft.date.slice(0, 7) !== selectedMonth) {
      onSelectedMonthChange(editDraft.date.slice(0, 7));
    }
    setEditingRecordId(null);
    setEditDraft(null);
    toast.success("تم حفظ التعديلات وتحديث الرصيد التراكمي");
  };

  const handleDeleteRow = (recordId: string) => {
    if (editingRecordId === recordId) {
      cancelEditRow();
    }
    const updated = deleteAttendanceRecord(recordId);
    onRecordsChange(updated);
    toast.success("تم حذف اليوم من السجل");
  };

  const handleExportExcel = () => {
    exportAttendanceToExcelCsv({
      employeeName: employee.displayName,
      summary,
      previousMonthBalance,
      actualEmployeeSalary,
      paidSalary: paidSalaryValue,
      remainingOrCarryNextMonth,
    });
    toast.success("تم تصدير كشف اليومية إلى ملف Excel باتجاه من اليمين لليسار");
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
            <span>الشهر:</span>
            <Input
              type="month"
              dir="ltr"
              value={selectedMonth}
              onChange={(e) => onSelectedMonthChange(e.target.value || currentMonthKey())}
              className="w-40"
            />
          </label>
          <Button type="button" variant="outline" onClick={handleExportExcel}>
            <Download aria-hidden />
            تصدير Excel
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

          <Field id="att-adv" label="سلفة اليوم">
            <NumericInput id="att-adv" value={advanceInput} onValueChange={setAdvanceInput} />
          </Field>

          <Field id="att-ded" label="خصم اليوم">
            <NumericInput id="att-ded" value={deductionInput} onValueChange={setDeductionInput} />
          </Field>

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
              <tr className="h-10">
                <th scope="col" className="px-2 text-start font-semibold">
                  اليوم
                </th>
                <th scope="col" className="px-2 text-start font-semibold">
                  التاريخ
                </th>
                <th scope="col" className="px-2 text-start font-semibold">
                  تأكيد التاريخ
                </th>
                <th scope="col" className="px-2 text-start font-semibold">
                  الحضور (24س)
                </th>
                <th scope="col" className="px-2 text-start font-semibold">
                  الانصراف (24س)
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  الفعلي
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  الفرق
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  مستحق اليوم
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  السلف
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  الخصم
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  الرصيد التراكمي
                </th>
                <th scope="col" className="px-2 text-end font-semibold">
                  إجراءات
                </th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((row) => {
                const isOwedToEmp = row.runningBalance >= 0;
                const isEditing = editingRecordId === row.record.id && editDraft !== null;
                const effectiveDate = isEditing ? editDraft.date : row.record.date;
                const isConfirmedRow = isEditing
                  ? editDraft.dateConfirmed
                  : row.record.dateConfirmed !== false;

                return (
                  <tr
                    key={row.record.id}
                    className="h-10 cursor-pointer border-t border-line even:bg-surface-2 hover:bg-brand-soft/40"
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

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex gap-1">
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            value={editDraft.checkInDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkInDec: e.target.value })}
                            className="h-8 w-20"
                          />
                          <NativeSelect
                            aria-label="تعديل فترة الحضور"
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
                        <bdi dir="ltr">{row.record.checkIn24 ?? "—"}</bdi>
                      )}
                    </td>

                    <td className="px-2 tabular-nums" onClick={(e) => isEditing && e.stopPropagation()}>
                      {isEditing ? (
                        <div className="flex gap-1">
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            value={editDraft.checkOutDec}
                            onChange={(e) => setEditDraft({ ...editDraft, checkOutDec: e.target.value })}
                            className="h-8 w-20"
                          />
                          <NativeSelect
                            aria-label="تعديل فترة الانصراف"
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
                        <bdi dir="ltr">{row.record.checkOut24 ?? "—"}</bdi>
                      )}
                    </td>

                    <td className="px-2 text-end tabular-nums">
                      <bdi dir="ltr">{formatMinutesAsHoursText(row.workedMinutes)}</bdi>
                    </td>

                    <td
                      className={`px-2 text-end tabular-nums ${
                        row.diffMinutes > 0
                          ? "text-emerald-600"
                          : row.diffMinutes < 0
                            ? "text-danger"
                            : "text-ink-2"
                      }`}
                    >
                      <bdi dir="ltr">{formatMinutesAsHoursText(row.diffMinutes)}</bdi>
                    </td>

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
                      <bdi dir="ltr">{formatExactDecimal(Math.abs(row.runningBalance))}</bdi>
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
                <td colSpan={5} className="px-2">
                  الإجمالي
                </td>
                <td className="px-2 text-end tabular-nums">
                  <bdi dir="ltr">{formatMinutesAsHoursText(summary.totalWorkedMinutes)}</bdi>
                </td>
                <td className="px-2 text-end tabular-nums">
                  <bdi dir="ltr">
                    {formatMinutesAsHoursText(
                      summary.totalWorkedMinutes - summary.totalExpectedMinutes,
                    )}
                  </bdi>
                </td>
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
            onBlur={handlePaidSalaryBlur}
            className="font-bold tabular-nums"
          />
        </Field>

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

function Ledger({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const entries = useStaffEntries(userId);
  const rows: StaffEntry[] = entries.data ?? [];
  return (
    <Card>
      <h2 className="text-xl font-bold">{t("staff:ledger.title")}</h2>
      {entries.error ? (
        <p role="alert" className="text-danger">
          {errorText(entries.error)}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-ink-2">
          {entries.isPending ? t("common:status.loading") : t("staff:ledger.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="text-sm text-ink-2">
              <tr className="h-10">
                <th scope="col" className="text-start font-semibold">
                  {t("staff:ledger.date")}
                </th>
                <th scope="col" className="text-start font-semibold">
                  {t("staff:ledger.kind")}
                </th>
                <th scope="col" className="text-end font-semibold">
                  {t("staff:ledger.amount")}
                </th>
                <th scope="col" className="text-start font-semibold">
                  {t("staff:ledger.method")}
                </th>
                <th scope="col" className="text-start font-semibold">
                  {t("staff:ledger.note")}
                </th>
                <th scope="col" className="text-start font-semibold">
                  {t("staff:ledger.by")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => (
                <tr key={entry.id} className="h-10 border-t border-line even:bg-surface-2">
                  <td>
                    <bdi dir="ltr">{formatDate(dayToMs(entry.businessDate), lang)}</bdi>
                  </td>
                  <td>
                    {t(`staff:ledger.${entry.kind}`)}
                    {entry.month ? (
                      <>
                        {" "}
                        <bdi dir="ltr" className="text-ink-2">
                          {entry.month}
                        </bdi>
                      </>
                    ) : null}
                  </td>
                  <td className="text-end">
                    <Amount value={entry.amount} className="font-semibold" />
                  </td>
                  <td>{entry.method ? t(`payments:tenders.${entry.method}`) : null}</td>
                  <td dir="auto">{entry.note}</td>
                  <td>{entry.createdByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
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
