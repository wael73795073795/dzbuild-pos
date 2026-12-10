import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useStaff } from "@/lib/ipc/staff";
import {
  ATTENDANCE_UPDATED_EVENT,
  type AttendanceRecord,
  type AttendanceShiftType,
  buildMonthlyAttendanceSheet,
  computeDurationMinutes,
  deleteAttendanceRecord,
  deleteEmployeeAttendanceRecords,
  exportMonthlyAttendanceExcelMhtml,
  formatMinutesAsHoursText,
  getPaidSalaryForEmployee,
  readAttendanceRecords,
  setPaidSalaryForEmployee,
  writeAttendanceRecords,
} from "@/lib/attendance";

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function currentMonthIso(): string {
  return new Date().toISOString().slice(0, 7);
}

export function CashierAttendanceDropdown() {
  const { t } = useTranslation();
  const staffQuery = useStaff();
  const employees = staffQuery.data ?? [];

  const [records, setRecords] = useState<AttendanceRecord[]>(() => readAttendanceRecords());
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("");
  const [selectedDate, setSelectedDate] = useState<string>(() => todayIso());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => currentMonthIso());
  const [shiftType, setShiftType] = useState<AttendanceShiftType>("morning");
  const [checkInTime, setCheckInTime] = useState<string>("09:00");
  const [checkOutTime, setCheckOutTime] = useState<string>("17:00");
  const [scheduledHours, setScheduledHours] = useState<string>("8");
  const [dailySalary, setDailySalary] = useState<string>("0");
  const [advanceAmount, setAdvanceAmount] = useState<string>("0");
  const [deductionAmount, setDeductionAmount] = useState<string>("0");
  const [notes, setNotes] = useState<string>("");

  const paidSalaryInputRef = useRef<HTMLInputElement | null>(null);
  const [paidSalaryDraft, setPaidSalaryDraft] = useState<string>("0");

  useEffect(() => {
    const firstEmployee = employees[0];
    if (!selectedEmployeeId && firstEmployee) {
      setSelectedEmployeeId(firstEmployee.userId);
    }
  }, [employees, selectedEmployeeId]);

  useEffect(() => {
    const sync = () => setRecords(readAttendanceRecords());
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const selectedEmployee = useMemo(
    () => employees.find((e) => e.userId === selectedEmployeeId) ?? null,
    [employees, selectedEmployeeId],
  );

  useEffect(() => {
    if (!selectedEmployeeId) return;
    const savedPaid = getPaidSalaryForEmployee(selectedEmployeeId, selectedMonth);
    setPaidSalaryDraft(savedPaid > 0 ? String(savedPaid) : "0");
  }, [selectedEmployeeId, selectedMonth, records]);

  const commitPaidSalary = (rawValue: string, releaseFocus = false) => {
    if (!selectedEmployeeId) return;
    const parsed = Math.max(0, Number(rawValue) || 0);
    setPaidSalaryForEmployee(selectedEmployeeId, parsed, selectedMonth);
    setPaidSalaryDraft(parsed > 0 ? String(parsed) : "0");
    if (releaseFocus) {
      paidSalaryInputRef.current?.blur();
    }
  };

  const handleSaveAttendance = () => {
    if (!selectedEmployeeId) {
      toast.error("اختر موظفاً أولاً");
      return;
    }
    const name = selectedEmployee?.displayName ?? selectedEmployeeId;
    const sched = Math.max(0, Number(scheduledHours) || 0);
    const mins = computeDurationMinutes(checkInTime, checkOutTime);
    const actual = Number((mins / 60).toFixed(2));
    const salary = Math.max(0, Number(dailySalary) || 0);
    const advance = Math.max(0, Number(advanceAmount) || 0);
    const deduction = Math.max(0, Number(deductionAmount) || 0);

    const recordId = `${selectedEmployeeId}::${selectedDate}`;
    const nextRecord: AttendanceRecord = {
      id: recordId,
      userId: selectedEmployeeId,
      employeeId: selectedEmployeeId,
      employeeName: name,
      date: selectedDate,
      shiftType,
      checkInTime,
      checkOutTime,
      scheduledHours: sched,
      actualHours: actual,
      dailySalary: salary,
      advanceAmount: advance,
      deductionAmount: deduction,
      notes: notes.trim() || undefined,
    };

    const existing = readAttendanceRecords();
    const idx = existing.findIndex((r: AttendanceRecord) => r.id === recordId);
    const updated =
      idx >= 0
        ? existing.map((item: AttendanceRecord, i: number) => (i === idx ? nextRecord : item))
        : [...existing, nextRecord];

    writeAttendanceRecords(updated);
    setRecords(updated);
    toast.success("تم حفظ سجل اليومية");
  };

  const handleDeleteDay = (recordId: string) => {
    const updated = deleteAttendanceRecord(recordId);
    setRecords(updated);
    if (selectedEmployeeId) {
      const remainingPaid = getPaidSalaryForEmployee(selectedEmployeeId, selectedMonth);
      setPaidSalaryDraft(remainingPaid > 0 ? String(remainingPaid) : "0");
    }
    toast.success("تم حذف سجل اليوم");
  };

  const handleDeleteMonth = () => {
    if (!selectedEmployeeId) return;
    const updated = deleteEmployeeAttendanceRecords(selectedEmployeeId, selectedMonth);
    setRecords(updated);
    setPaidSalaryDraft("0");
    toast.success("تم حذف سجلات الشهر وتصفير المقبوض");
  };

  const monthlySummary = useMemo(() => {
    const name = selectedEmployee?.displayName ?? selectedEmployeeId;
    return buildMonthlyAttendanceSheet(selectedEmployeeId, name, selectedMonth, records);
  }, [selectedEmployee, selectedEmployeeId, selectedMonth, records]);

  const handleExportExcel = () => {
    if (!selectedEmployeeId) return;
    const mhtml = exportMonthlyAttendanceExcelMhtml(monthlySummary);
    const blob = new Blob([mhtml], { type: "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `attendance-${monthlySummary.employeeName}-${selectedMonth}.xls`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const presentRows = monthlySummary.rows.filter((r) => r.statusText === "حاضر");

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {selectedEmployee ? (
            <Avatar name={selectedEmployee.displayName} userId={selectedEmployee.userId} />
          ) : null}
          <h2 className="text-xl font-bold">{t("staff:shifts.title", "يومية الحضور والانصراف")}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={handleExportExcel}>
            تصدير إكسيل (MHTML)
          </Button>
          <Button type="button" variant="danger" onClick={handleDeleteMonth}>
            حذف الشهر وتصفير المقبوض
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id="att-emp" label="الموظف">
          <select
            id="att-emp"
            className="min-h-11 w-full rounded-control border border-line bg-surface px-3"
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
          >
            {employees.map((emp) => (
              <option key={emp.userId} value={emp.userId}>
                {emp.displayName}
              </option>
            ))}
          </select>
        </Field>
        <Field id="att-date" label="التاريخ">
          <Input
            id="att-date"
            type="date"
            dir="ltr"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
          />
        </Field>
        <Field id="att-month" label="الشهر">
          <Input
            id="att-month"
            type="month"
            dir="ltr"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
          />
        </Field>
        <Field id="att-shift" label="الوردية">
          <select
            id="att-shift"
            className="min-h-11 w-full rounded-control border border-line bg-surface px-3"
            value={shiftType}
            onChange={(e) => setShiftType(e.target.value as AttendanceShiftType)}
          >
            <option value="morning">صباحية</option>
            <option value="evening">مسائية</option>
            <option value="full">كاملة</option>
            <option value="custom">مخصصة</option>
          </select>
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Field id="att-in" label="حضور">
          <Input
            id="att-in"
            type="time"
            dir="ltr"
            value={checkInTime}
            onChange={(e) => setCheckInTime(e.target.value)}
          />
        </Field>
        <Field id="att-out" label="انصراف">
          <Input
            id="att-out"
            type="time"
            dir="ltr"
            value={checkOutTime}
            onChange={(e) => setCheckOutTime(e.target.value)}
          />
        </Field>
        <Field id="att-sched" label="ساعات الوردية">
          <Input
            id="att-sched"
            type="number"
            step="0.5"
            dir="ltr"
            value={scheduledHours}
            onChange={(e) => setScheduledHours(e.target.value)}
          />
        </Field>
        <Field id="att-salary" label="يومية الأساسي">
          <Input
            id="att-salary"
            type="number"
            step="0.01"
            dir="ltr"
            value={dailySalary}
            onChange={(e) => setDailySalary(e.target.value)}
          />
        </Field>
        <Field id="att-advance" label="سلفة اليوم">
          <Input
            id="att-advance"
            type="number"
            step="0.01"
            dir="ltr"
            value={advanceAmount}
            onChange={(e) => setAdvanceAmount(e.target.value)}
          />
        </Field>
        <Field id="att-deduction" label="خصم اليوم">
          <Input
            id="att-deduction"
            type="number"
            step="0.01"
            dir="ltr"
            value={deductionAmount}
            onChange={(e) => setDeductionAmount(e.target.value)}
          />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field id="att-notes" label="ملاحظات">
          <Input
            id="att-notes"
            dir="auto"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        <Field id="att-paid" label="الراتب الذي تم قبضه (Enter للحفظ وتحرير المؤشر)">
          <Input
            ref={paidSalaryInputRef}
            id="att-paid"
            type="number"
            step="0.01"
            dir="ltr"
            value={paidSalaryDraft}
            onChange={(e) => setPaidSalaryDraft(e.target.value)}
            onBlur={() => commitPaidSalary(paidSalaryDraft, false)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitPaidSalary(paidSalaryDraft, true);
              }
            }}
          />
        </Field>
        <div className="flex items-end">
          <Button type="button" variant="primary" className="w-full" onClick={handleSaveAttendance}>
            حفظ اليومية
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-4 rounded-control border border-line bg-surface-2 p-3 text-sm">
        <span>
          <strong>الساعات الفعلية:</strong> {monthlySummary.totalActualHoursText}
        </span>
        <span>
          <strong>الفرق:</strong> {monthlySummary.totalDiffHoursText}
        </span>
        <span>
          <strong>إجمالي السلف:</strong> {monthlySummary.totalAdvances.toFixed(2)}
        </span>
        <span>
          <strong>الراتب المقبوض:</strong> {monthlySummary.paidSalary.toFixed(2)}
        </span>
        <span>
          <strong>صافي المستحق:</strong> {monthlySummary.finalBalance.toFixed(2)}
        </span>
      </div>

      <div className="overflow-x-auto rounded-control border border-line">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2 text-ink-2">
            <tr className="h-10">
              <th className="px-2 text-start">التاريخ</th>
              <th className="px-2 text-start">حضور / انصراف</th>
              <th className="px-2 text-start">الفعلي</th>
              <th className="px-2 text-start">الفرق</th>
              <th className="px-2 text-end">سلفة</th>
              <th className="px-2 text-end">خصم</th>
              <th className="px-2 text-end">صافي اليوم</th>
              <th className="px-2 text-end">حذف</th>
            </tr>
          </thead>
          <tbody>
            {presentRows.map((row) => {
              const recId = `${selectedEmployeeId}::${row.date}`;
              const netTone =
                row.dayNet > 0
                  ? "text-emerald-700 font-semibold"
                  : row.dayNet < 0
                    ? "text-rose-700 font-semibold"
                    : "text-ink-2";
              return (
                <tr key={recId} className="h-11 border-t border-line">
                  <td className="px-2">{row.date}</td>
                  <td className="px-2">
                    <bdi dir="ltr">
                      {row.checkInText} - {row.checkOutText}
                    </bdi>
                  </td>
                  <td className="px-2">{row.actualHoursText}</td>
                  <td className="px-2">{row.diffHoursText}</td>
                  <td className="px-2 text-end">{row.advanceText}</td>
                  <td className="px-2 text-end">{row.deductionText}</td>
                  <td className={`px-2 text-end ${netTone}`}>{row.dayNetText}</td>
                  <td className="px-2 text-end">
                    <Button type="button" variant="ghost" size="md" onClick={() => handleDeleteDay(recId)}>
                      حذف
                    </Button>
                  </td>
                </tr>
              );
            })}
            {presentRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-6 text-center text-ink-2">
                  لا توجد سجلات حضور مسجلة لهذا الشهر ({formatMinutesAsHoursText(0)})
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
