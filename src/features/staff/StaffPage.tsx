import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  EMPLOYEE_SHIFT_EVENT_NAME,
  type AttendanceRecord,
  type EmployeeShiftType,
  buildMonthlyAttendanceSheet,
  currentMonthKey,
  deleteAttendanceRecord,
  deleteEmployeeAttendanceRecords,
  formatExactDecimal,
  formatMinutesAsHoursText,
  getEmployeeDailyHours,
  getEmployeeShift,
  getEmployeeShiftLabel,
  getPaidSalaryForMonth,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  setEmployeeShift,
  setPaidSalaryForMonth,
  todayDateString,
  upsertAttendanceRecord,
} from "@/lib/attendance";

export interface StaffMember {
  id: string;
  name: string;
  role?: string;
  monthlySalary?: number | null;
  dailyHours?: number;
  shift?: EmployeeShiftType;
  avatarDataUrl?: string | null;
}

export interface StaffPageProps {
  userId?: string;
  staffList?: StaffMember[];
  onShiftUpdated?: (userId: string, shift: EmployeeShiftType) => void;
}

interface SheetRowItem {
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
  dayNet: number;
}

const DEFAULT_STAFF: StaffMember[] = [
  { id: "emp_1", name: "موظف 1", role: "كاشير", monthlySalary: 600000, dailyHours: 8, shift: "morning" },
  { id: "emp_2", name: "موظف 2", role: "كاشير", monthlySalary: 650000, dailyHours: 8, shift: "evening" },
];

export const StaffPage: React.FC<StaffPageProps> = ({
  userId,
  staffList = DEFAULT_STAFF,
  onShiftUpdated,
}) => {
  const [shiftsMap, setShiftsMap] = useState<Record<string, EmployeeShiftType>>(() => {
    const initial: Record<string, EmployeeShiftType> = {};
    for (const member of staffList) {
      initial[member.id] = getEmployeeShift(member.id) ?? member.shift ?? "morning";
    }
    return initial;
  });

  const [selectedUserId, setSelectedUserId] = useState<string>(
    () => userId || staffList[0]?.id || "emp_1",
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => todayDateString());
  const [selectedMonth, setSelectedMonth] = useState<string>(() => currentMonthKey());
  const [previousMonthBalance, setPreviousMonthBalance] = useState<number>(0);
  const [recordsTick, setRecordsTick] = useState<number>(0);
  const [paidSavedBanner, setPaidSavedBanner] = useState<string | null>(null);

  const paidSalaryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (userId) {
      setSelectedUserId(userId);
    }
  }, [userId]);

  useEffect(() => {
    const handleShiftChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ userId?: string; shift?: EmployeeShiftType }>;
      if (customEvent.detail?.userId && customEvent.detail?.shift) {
        setShiftsMap((prev) => ({
          ...prev,
          [customEvent.detail.userId!]: customEvent.detail.shift!,
        }));
        setRecordsTick((t) => t + 1);
      }
    };

    const handleDataChange = () => {
      setRecordsTick((t) => t + 1);
    };

    window.addEventListener(EMPLOYEE_SHIFT_EVENT_NAME, handleShiftChange);
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleDataChange);
    return () => {
      window.removeEventListener(EMPLOYEE_SHIFT_EVENT_NAME, handleShiftChange);
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleDataChange);
    };
  }, []);

  const activeMember = useMemo(
    () => staffList.find((m) => m.id === selectedUserId) ?? staffList[0],
    [staffList, selectedUserId],
  );

  const recordsForDate = useMemo(() => {
    void recordsTick;
    return readAllAttendanceRecords().filter((r: AttendanceRecord) => r.date === selectedDate);
  }, [selectedDate, recordsTick]);

  const sheetSummary = useMemo(() => {
    void recordsTick;
    const member = activeMember ?? DEFAULT_STAFF[0]!;
    const hours = member.dailyHours ?? getEmployeeDailyHours(member.id);
    return buildMonthlyAttendanceSheet({
      userId: member.id,
      monthKey: selectedMonth,
      monthlySalary: member.monthlySalary ?? 0,
      expectedDailyHours: hours,
    });
  }, [activeMember, selectedMonth, recordsTick]);

  const paidSalary = useMemo(() => {
    void recordsTick;
    if (!activeMember) return 0;
    return getPaidSalaryForMonth(activeMember.id, selectedMonth);
  }, [activeMember, selectedMonth, recordsTick]);

  const [paidSalaryDraft, setPaidSalaryDraft] = useState<string>(() => String(paidSalary));

  useEffect(() => {
    setPaidSalaryDraft(String(paidSalary));
  }, [paidSalary, activeMember?.id, selectedMonth]);

  const actualEmployeeSalary = useMemo(
    () => roundToTwoDecimals(previousMonthBalance + sheetSummary.finalBalance),
    [previousMonthBalance, sheetSummary.finalBalance],
  );

  const remainingOrCarryNextMonth = useMemo(
    () => roundToTwoDecimals(actualEmployeeSalary - paidSalary),
    [actualEmployeeSalary, paidSalary],
  );

  const handleShiftSelect = (targetUserId: string, newShift: EmployeeShiftType) => {
    setEmployeeShift(targetUserId, newShift);
    setShiftsMap((prev) => ({ ...prev, [targetUserId]: newShift }));

    const existingForDay = readAllAttendanceRecords().find(
      (r: AttendanceRecord) => r.userId === targetUserId && r.date === selectedDate,
    );
    if (existingForDay) {
      upsertAttendanceRecord({
        userId: targetUserId,
        date: selectedDate,
        shift: newShift,
        note: existingForDay.note,
      });
      setRecordsTick((t) => t + 1);
    }

    onShiftUpdated?.(targetUserId, newShift);
  };

  const commitPaidSalary = (rawVal: string, releaseFocus = false) => {
    if (!activeMember) return;
    const cleaned = rawVal.trim().replace(/،/g, ".").replace(",", ".");
    const parsed = cleaned === "" ? 0 : Number(cleaned);
    const safePaid = Number.isFinite(parsed) && parsed > 0 ? roundToTwoDecimals(parsed) : 0;
    setPaidSalaryForMonth(activeMember.id, selectedMonth, safePaid);
    setPaidSalaryDraft(String(safePaid));
    setRecordsTick((t) => t + 1);
    setPaidSavedBanner(`تم حفظ الراتب المقبوض (${formatExactDecimal(safePaid)})`);

    if (releaseFocus) {
      paidSalaryInputRef.current?.blur();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
  };

  const handleDeleteSingleRecord = (recordId: string) => {
    deleteAttendanceRecord(recordId);
    setRecordsTick((t) => t + 1);
    setPaidSavedBanner(null);
  };

  const handleDeleteAllMonthRecords = () => {
    if (!activeMember) return;
    deleteEmployeeAttendanceRecords(activeMember.id, selectedMonth);
    setPaidSalaryDraft("0");
    setRecordsTick((t) => t + 1);
    setPaidSavedBanner(null);
  };

  const sheetRows = (sheetSummary.rows ?? []) as unknown as SheetRowItem[];

  return (
    <div dir="rtl" className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
        <div>
          <h2 className="text-lg font-bold">إدارة الموظفين والورديات</h2>
          <p className="text-xs text-slate-500">
            الصباحية (حضور ص / انصراف م) — المسائية وبين الصباح والمساء (حضور م / انصراف ص)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <label htmlFor="staff-select-member" className="text-sm font-medium">
              الموظف:
            </label>
            <select
              id="staff-select-member"
              value={activeMember?.id ?? ""}
              onChange={(e) => setSelectedUserId(e.target.value)}
              className="border rounded px-2 py-1 text-sm bg-white"
            >
              {staffList.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="staff-select-month" className="text-sm font-medium">
              الشهر:
            </label>
            <input
              id="staff-select-month"
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || currentMonthKey())}
              className="border rounded px-2 py-1 text-sm"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <label htmlFor="staff-shift-date" className="text-sm font-medium">
              تاريخ السجل:
            </label>
            <input
              id="staff-shift-date"
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="border rounded px-2 py-1 text-sm"
            />
          </div>

          {activeMember && sheetRows.length > 0 ? (
            <button
              type="button"
              onClick={handleDeleteAllMonthRecords}
              className="rounded bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
            >
              حذف سجل الشهر وتصفير المقبوض
            </button>
          ) : null}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 text-right">
              <th className="border p-2">الموظف</th>
              <th className="border p-2">الوردية الحالية</th>
              <th className="border p-2">تغيير الوردية</th>
              <th className="border p-2">سجل اليوم ({selectedDate})</th>
            </tr>
          </thead>
          <tbody>
            {staffList.map((member) => {
              const currentShift: EmployeeShiftType = shiftsMap[member.id] ?? "morning";
              const dayRec = recordsForDate.find((r: AttendanceRecord) => r.userId === member.id);

              return (
                <tr key={member.id} className="hover:bg-slate-50">
                  <td className="border p-2 font-medium">{member.name}</td>
                  <td className="border p-2">{getEmployeeShiftLabel(currentShift)}</td>
                  <td className="border p-2">
                    <select
                      aria-label={`وردية ${member.name}`}
                      value={currentShift}
                      onChange={(e) =>
                        handleShiftSelect(member.id, e.target.value as EmployeeShiftType)
                      }
                      className="border rounded px-2 py-1 bg-white"
                    >
                      <option value="morning">{getEmployeeShiftLabel("morning")}</option>
                      <option value="evening">{getEmployeeShiftLabel("evening")}</option>
                      <option value="between_shifts">
                        {getEmployeeShiftLabel("between_shifts")}
                      </option>
                    </select>
                  </td>
                  <td className="border p-2 text-xs text-slate-600">
                    {dayRec
                      ? `${getEmployeeShiftLabel(dayRec.shift ?? currentShift)} | حضور: ${dayRec.checkIn24 ?? "-"} | انصراف: ${dayRec.checkOut24 ?? "-"}`
                      : "لا يوجد تسجيل لهذا اليوم"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-100 text-center">
              <th className="border p-2">التاريخ</th>
              <th className="border p-2">الوردية</th>
              <th className="border p-2">الساعات الفعلية</th>
              <th className="border p-2">الفرق</th>
              <th className="border p-2">مستحق اليوم</th>
              <th className="border p-2">السلف</th>
              <th className="border p-2">الخصم</th>
              <th className="border p-2">صافي اليوم</th>
              <th className="border p-2">حذف</th>
            </tr>
          </thead>
          <tbody>
            {sheetRows.length === 0 ? (
              <tr>
                <td colSpan={9} className="border p-3 text-center text-slate-500">
                  لا توجد سجلات حضور أو سلف أو خصومات في شهر {selectedMonth}.
                </td>
              </tr>
            ) : (
              sheetRows.map((row: SheetRowItem) => (
                <tr key={row.record.id} className="text-center hover:bg-slate-50">
                  <td className="border p-2" dir="ltr">
                    {row.record.date}
                  </td>
                  <td className="border p-2">{getEmployeeShiftLabel(row.shift)}</td>
                  <td className="border p-2">{formatMinutesAsHoursText(row.workedMinutes)}</td>
                  <td className="border p-2">{formatMinutesAsHoursText(row.diffMinutes)}</td>
                  <td className="border p-2">{formatExactDecimal(row.dayEarned)}</td>
                  <td className="border p-2">{formatExactDecimal(row.record.advanceAmount)}</td>
                  <td className="border p-2">{formatExactDecimal(row.record.deductionAmount)}</td>
                  <td
                    className={`border p-2 font-bold ${
                      row.dayNet >= 0 ? "text-emerald-700" : "text-red-700"
                    }`}
                  >
                    {row.dayNet >= 0
                      ? `ليه ${formatExactDecimal(row.dayNet)}`
                      : `عليه ${formatExactDecimal(Math.abs(row.dayNet))}`}
                  </td>
                  <td className="border p-2">
                    <button
                      type="button"
                      onClick={() => handleDeleteSingleRecord(row.record.id)}
                      className="rounded bg-red-100 px-2 py-0.5 text-xs font-bold text-red-700 hover:bg-red-200"
                    >
                      حذف
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 border rounded p-3 bg-slate-50 text-sm">
        <div className="border rounded p-2.5 bg-white">
          <div className="text-xs text-slate-500">رصيد من الشهر السابق</div>
          <input
            type="number"
            step="0.01"
            value={previousMonthBalance}
            onChange={(e) => setPreviousMonthBalance(Number(e.target.value) || 0)}
            className="mt-1 w-full border rounded px-2 py-1 text-sm font-bold"
          />
        </div>

        <div className="border rounded p-2.5 bg-white">
          <div className="text-xs text-slate-500">راتب الموظف الفعلي (صافي المستحق)</div>
          <div className="mt-1.5 text-base font-bold text-slate-900">
            {formatExactDecimal(actualEmployeeSalary)}
          </div>
        </div>

        <div className="border rounded p-2.5 bg-white">
          <div className="flex items-center justify-between gap-1">
            <label htmlFor="paid-salary-input" className="text-xs text-slate-500">
              الراتب الذي تم قبضه (Enter للحفظ)
            </label>
            {paidSavedBanner ? (
              <span className="text-[11px] font-bold text-emerald-700">{paidSavedBanner}</span>
            ) : null}
          </div>
          <input
            id="paid-salary-input"
            ref={paidSalaryInputRef}
            type="text"
            inputMode="decimal"
            dir="ltr"
            value={paidSalaryDraft}
            onChange={(e) => {
              setPaidSalaryDraft(e.target.value);
              setPaidSavedBanner(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                commitPaidSalary(paidSalaryDraft, true);
              }
            }}
            onBlur={() => commitPaidSalary(paidSalaryDraft, false)}
            className="mt-1 w-full border rounded px-2 py-1 text-sm font-bold"
          />
        </div>

        <div className="border rounded p-2.5 bg-white">
          <div className="text-xs text-slate-500">المتبقي / مرحّل للشهر التالي</div>
          <div
            className={`mt-1.5 text-base font-bold ${
              remainingOrCarryNextMonth >= 0 ? "text-emerald-700" : "text-red-700"
            }`}
          >
            {formatExactDecimal(remainingOrCarryNextMonth)}
          </div>
        </div>
      </div>
    </div>
  );
};

export default StaffPage;
