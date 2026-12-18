import { ArrowLeft, Calendar, Palmtree, Plus, Trash2 } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { toast } from "sonner";
import { Amount } from "@/components/amount";
import { Avatar, readUserAvatarsMap } from "@/components/Avatar";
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
  composeNoteWithShift,
  currentMonthKey,
  decimalAndMeridiemTo24h,
  deleteAttendanceRecord,
  formatExactDecimal,
  formatWeekdayArabic,
  getEmployeeDailyHours,
  type Meridiem,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  splitMinutesToHoursAndMinutes,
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
type EmployeeShiftType = "morning" | "evening" | "between_shifts";

/** The highest commission a profile takes (pos-core `staff::COMMISSION_MAX_BP`, 50 %). */
const COMMISSION_MAX_BP = 5_000;

/** `/staff/:userId` (EMP lite): the employee's file, what they owe on their advances with its
 * ledger, the advance, repayment and deduction, and their shifts of a period. */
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
  // the actions depend on the user: the page waits for the session too
  if (!staff.data || !session.data) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <p className="text-ink-2">{t("common:status.loading")}</p>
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
  const [open, setOpen] = useState<Open>(null);
  const [showAttendanceSection, setShowAttendanceSection] = useState(false);
  const owes = employee.owed > 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        <Button
          type="button"
          variant={showAttendanceSection ? "outline" : "primary"}
          onClick={() => setShowAttendanceSection((prev) => !prev)}
          className="inline-flex items-center gap-2"
        >
          <Calendar aria-hidden className="size-4" />
          <span>
            {showAttendanceSection
              ? "العودة إلى ملف الموظف الأصلي"
              : "الدخول إلى قسم الحضور والانصراف"}
          </span>
        </Button>
      </div>
      {showAttendanceSection ? (
        <AttendanceSection employee={employee} />
      ) : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3">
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
              {can("settings.users") ? (
                <Button variant="outline" disabled={!owes} onClick={() => setOpen("deduct")}>
                  {t("staff:advance.deduct")}
                </Button>
              ) : null}
            </div>
          </header>
          {can("settings.users") ? <ProfileCard employee={employee} /> : null}
          {can("settings.users") ? <Ledger userId={employee.userId} /> : null}
          {can("reports.cash") ? <Shifts userId={employee.userId} /> : null}
          {open === "advance" ? <AdvanceDialog employee={employee} onClose={() => setOpen(null)} /> : null}
          {open === "repay" ? <RepayDialog employee={employee} onClose={() => setOpen(null)} /> : null}
          {open === "deduct" ? <DeductDialog employee={employee} onClose={() => setOpen(null)} /> : null}
        </>
      )}
    </div>
  );
}

function AttendanceSection({ employee }: { employee: StaffProfile }) {
  const [selectedMonth, setSelectedMonth] = useState<string>(() => currentMonthKey());
  const [activeDate, setActiveDate] = useState<string>(() => todayDateString());
  const [shift, setShift] = useState<EmployeeShiftType>("morning");
  const [checkInDec, setCheckInDec] = useState("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>("AM");
  const [checkOutDec, setCheckOutDec] = useState("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>("PM");
  const [advanceInput, setAdvanceInput] = useState("");
  const [deductionInput, setDeductionInput] = useState("");
  const [records, setRecords] = useState(() => readAllAttendanceRecords());
  const dailyHours = getEmployeeDailyHours(employee.userId);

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

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const in24 = checkInDec.trim() ? decimalAndMeridiemTo24h(checkInDec, checkInMeridiem) : null;
    const out24 = checkOutDec.trim() ? decimalAndMeridiemTo24h(checkOutDec, checkOutMeridiem) : null;
    const adv = roundToTwoDecimals(Number(advanceInput) || 0);
    const ded = roundToTwoDecimals(Number(deductionInput) || 0);
    const next = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: false,
      checkIn24: in24,
      checkOut24: out24,
      advanceAmount: adv,
      deductionAmount: ded,
      note: composeNoteWithShift("", shift, false),
    });
    setRecords(next);
    setCheckInDec("");
    setCheckOutDec("");
    setAdvanceInput("");
    setDeductionInput("");
    toast.success("تم حفظ اليومية وتحديث تقرير السلف تلقائياً");
  };

  const handleLeave = () => {
    const next = upsertAttendanceRecord({
      userId: employee.userId,
      date: activeDate,
      dateConfirmed: true,
      shift,
      isLeave: true,
      checkIn24: null,
      checkOut24: null,
      advanceAmount: 0,
      deductionAmount: 0,
      note: composeNoteWithShift("إجازة", shift, true),
    });
    setRecords(next);
    toast.success("تم تسجيل اليوم كإجازة");
  };

  return (
    <Card dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Calendar aria-hidden className="size-5 text-brand" />
          <h2 className="text-xl font-bold">الحضور والانصراف واليومية — {employee.displayName}</h2>
        </div>
        <Input
          type="month"
          dir="ltr"
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value || currentMonthKey())}
          className="w-40"
        />
      </div>

      <div className="mt-3 flex items-center gap-3 rounded-card border border-line bg-surface-2 p-3">
        <Avatar name={employee.displayName} userId={employee.userId} size="md" />
        <span className="text-sm font-semibold">{employee.displayName}</span>
      </div>
      <form onSubmit={handleSave} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field id="att-date" label="التاريخ">
          <Input id="att-date" type="date" dir="ltr" value={activeDate} onChange={(e) => setActiveDate(e.target.value)} />
        </Field>
        <Field id="att-shift" label="الوردية">
          <NativeSelect id="att-shift" value={shift} onChange={(e) => setShift(e.target.value as EmployeeShiftType)}>
            <option value="morning">وردية صباحية</option>
            <option value="evening">وردية مسائية</option>
            <option value="between_shifts">بين الصباح والمساء</option>
          </NativeSelect>
        </Field>
        <Field id="att-in" label="الحضور">
          <div className="flex gap-1">
            <Input id="att-in" dir="ltr" placeholder="8.30" value={checkInDec} onChange={(e) => setCheckInDec(e.target.value)} />
            <NativeSelect value={checkInMeridiem} onChange={(e) => setCheckInMeridiem(e.target.value as Meridiem)} className="w-16">
              <option value="AM">ص</option>
              <option value="PM">م</option>
            </NativeSelect>
          </div>
        </Field>
        <Field id="att-out" label="الانصراف">
          <div className="flex gap-1">
            <Input id="att-out" dir="ltr" placeholder="4.30" value={checkOutDec} onChange={(e) => setCheckOutDec(e.target.value)} />
            <NativeSelect value={checkOutMeridiem} onChange={(e) => setCheckOutMeridiem(e.target.value as Meridiem)} className="w-16">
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
        <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-6">
          <Button type="submit" variant="primary">
            <Plus aria-hidden className="size-4" />
            <span>حفظ اليوم</span>
          </Button>
          <Button type="button" variant="outline" onClick={handleLeave}>
            <Palmtree aria-hidden className="size-4" />
            <span>تسجيل إجازة</span>
          </Button>
        </div>
      </form>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2">
            <tr className="h-10 border-b border-line">
              <th className="px-2">اليوم</th>
              <th className="px-2">التاريخ</th>
              <th className="px-2">الحضور</th>
              <th className="px-2">الانصراف</th>
              <th className="px-2">العمل الفعلي</th>
              <th className="px-2">مستحق اليوم</th>
              <th className="px-2">السلف</th>
              <th className="px-2">الخصم</th>
              <th className="px-2">صافي اليوم</th>
              <th className="px-2">حذف</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows.map((row) => {
              const w = splitMinutesToHoursAndMinutes(row.workedMinutes);
              return (
                <tr key={row.record.id} className="h-10 border-b border-line even:bg-surface-2/60">
                  <td className="px-2 text-center">{formatWeekdayArabic(row.record.date)}</td>
                  <td className="px-2 text-center" dir="ltr">{row.record.date}</td>
                  <td className="px-2 text-center" dir="ltr">{row.isLeave ? "إجازة" : (row.record.checkIn24 ?? "—")}</td>
                  <td className="px-2 text-center" dir="ltr">{row.isLeave ? "إجازة" : (row.record.checkOut24 ?? "—")}</td>
                  <td className="px-2 text-center" dir="ltr">{w.hoursLabel}:{w.minutesLabel}</td>
                  <td className="px-2 text-center">{formatExactDecimal(row.dayEarned)}</td>
                  <td className="px-2 text-center">{formatExactDecimal(row.record.advanceAmount)}</td>
                  <td className="px-2 text-center">{formatExactDecimal(row.record.deductionAmount)}</td>
                  <td className="px-2 text-center font-bold">{formatExactDecimal(row.dayNet)}</td>
                  <td className="px-2 text-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label="حذف"
                      onClick={() => setRecords(deleteAttendanceRecord(row.record.id))}
                    >
                      <Trash2 aria-hidden className="size-4 text-danger" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const text = (value: string) => (value.trim() === "" ? null : value.trim());

/** Phone, hire date, salary, commission rate and note (`staff_profile_set`). */
function ProfileCard({ employee }: { employee: StaffProfile }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const save = useSetProfile();
  const [phone, setPhone] = useState(employee.phone ?? "");
  const [hireDate, setHireDate] = useState(employee.hireDate ?? "");
  const [salary, setSalary] = useState(
    employee.monthlySalary === null ? "" : formatAmountInput(employee.monthlySalary, lang),
  );
  const [commission, setCommission] = useState(formatPercentInput(employee.commissionBp, lang));
  const [note, setNote] = useState(employee.note ?? "");
  const [tried, setTried] = useState(false);
  const salaryValue = salary.trim() === "" ? null : parseAmount(salary);
  const salaryOk = salary.trim() === "" || (salaryValue !== null && salaryValue >= 0);
  const commissionBp = parsePercentBp(commission.trim() === "" ? "0" : commission);
  const commissionOk = commissionBp !== null && commissionBp <= COMMISSION_MAX_BP;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!salaryOk || commissionBp === null || !commissionOk) return;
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
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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

/** The advances ledger, newest first, each amount signed as it moves what is owed. */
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

/** The cash sessions of the period (`staff_shifts`), of `userId` or of everyone (`null`). */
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
