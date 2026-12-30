import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck, ChevronDown, Clock, Palmtree, ShieldAlert, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { useStaff } from "@/lib/ipc/staff";
import {
  composeNoteWithShift,
  decimalAndMeridiemTo24h,
  EMPLOYEE_SHIFT_EVENT_NAME,
  type EmployeeShiftType,
  formatReadableDateArabic,
  getEmployeeShift,
  getEmployeeShiftLabel,
  getShiftDefaultMeridiems,
  inspectAttendanceDate,
  isRecordLeave,
  type Meridiem,
  readAllAttendanceRecords,
  resolveRecordShift,
  roundToTwoDecimals,
  setEmployeeShift,
  stripShiftTagFromNote,
  time24hToDecimalAndMeridiem,
  todayDateString,
  upsertAttendanceRecord,
} from "@/lib/attendance";
import { cn } from "@/lib/utils";

const ARCHIVED_USERS_STORAGE_KEY = "dzbuild_archived_users_v1";
const ARCHIVED_USERS_UPDATED_EVENT = "dzbuild:archived-users-updated";

function readArchivedUserIds(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(ARCHIVED_USERS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0));
  } catch {
    return new Set();
  }
}

function parseExactNumber(raw: string): number | null {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  const persianDigits = "۰۱۲۳۴۵۶۷۸۹";

  let normalized = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(arabicDigits.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(persianDigits.indexOf(d)))
    .replace(/،/g, ".")
    .replace(/٫/g, ".")
    .replace(/٬/g, "")
    .replace(/\s+/g, "");

  if (!normalized) return null;

  if (normalized.includes(",") && normalized.includes(".")) {
    normalized = normalized.replace(/,/g, "");
  } else if (normalized.includes(",")) {
    const parts = normalized.split(",");
    if (parts.length === 2 && parts[1]!.length > 0 && parts[1]!.length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = normalized.replace(/,/g, "");
    }
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return roundToTwoDecimals(parsed);
}

export function CashierAttendanceDropdown({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const staff = useStaff();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const [archiveTick, setArchiveTick] = useState(0);

  useEffect(() => {
    const onArchiveChange = () => setArchiveTick((prev) => prev + 1);
    window.addEventListener(ARCHIVED_USERS_UPDATED_EVENT, onArchiveChange);
    window.addEventListener("storage", onArchiveChange);
    return () => {
      window.removeEventListener(ARCHIVED_USERS_UPDATED_EVENT, onArchiveChange);
      window.removeEventListener("storage", onArchiveChange);
    };
  }, []);

  const employees = useMemo(() => {
    void archiveTick;
    const archivedIds = readArchivedUserIds();
    return (staff.data ?? []).filter((emp) => !archivedIds.has(emp.userId));
  }, [staff.data, archiveTick]);
  const [selectedUserId, setSelectedUserId] = useState<string>("");

  const [entryDate, setEntryDate] = useState<string>(() => todayDateString());
  const [dateConfirmed, setDateConfirmed] = useState<boolean>(true);
  const [shift, setShift] = useState<EmployeeShiftType>("morning");
  const [checkInDec, setCheckInDec] = useState("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>("AM");
  const [checkOutDec, setCheckOutDec] = useState("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>("PM");
  const [advanceText, setAdvanceText] = useState("");
  const [deductionText, setDeductionText] = useState("");
  const [lastConvertedInfo, setLastConvertedInfo] = useState<string | null>(null);

  const systemToday = todayDateString();
  const dateCheck = useMemo(
    () => inspectAttendanceDate(entryDate, dateConfirmed),
    [entryDate, dateConfirmed],
  );

  const activeEmployee = employees.find((e) => e.userId === selectedUserId) ?? employees[0];
  const activeUserId = activeEmployee?.userId ?? "";

  const getExistingDayRecord = (userId: string, date: string) =>
    readAllAttendanceRecords().find((r) => r.userId === userId && r.date === date);

  const notifyStaffPage2Sync = () => {
    try {
      window.dispatchEvent(new Event("dzbuild:attendance-updated"));
      window.dispatchEvent(new Event("dzbuild:staff-page-2-sync"));
    } catch {
      // ignore event dispatch errors
    }
  };

  const syncShiftAndFields = (userId: string, targetDate: string) => {
    if (!userId) return;
    const existing = getExistingDayRecord(userId, targetDate);
    const resolvedShift = existing ? resolveRecordShift(existing) : getEmployeeShift(userId);
    const defaults = getShiftDefaultMeridiems(resolvedShift);

    setShift(resolvedShift);

    if (existing && !isRecordLeave(existing) && existing.checkIn24) {
      const parsedIn = time24hToDecimalAndMeridiem(existing.checkIn24);
      setCheckInDec(parsedIn.decimalText);
      setCheckInMeridiem(parsedIn.meridiem);
    } else {
      setCheckInDec("");
      setCheckInMeridiem(defaults.checkIn);
    }

    if (existing && !isRecordLeave(existing) && existing.checkOut24) {
      const parsedOut = time24hToDecimalAndMeridiem(existing.checkOut24);
      setCheckOutDec(parsedOut.decimalText);
      setCheckOutMeridiem(parsedOut.meridiem);
    } else {
      setCheckOutDec("");
      setCheckOutMeridiem(defaults.checkOut);
    }
  };

  useEffect(() => {
    if (employees.length === 0) {
      if (selectedUserId) setSelectedUserId("");
      return;
    }
    if (!selectedUserId || !employees.some((e) => e.userId === selectedUserId)) {
      setSelectedUserId(employees[0]!.userId);
    }
  }, [employees, selectedUserId]);

  useEffect(() => {
    if (activeUserId) {
      syncShiftAndFields(activeUserId, entryDate);
    }
  }, [activeUserId, entryDate]);

  useEffect(() => {
    const handleExternalShiftChange = (event: Event) => {
      const customEvent = event as CustomEvent<{ userId?: string; shift?: EmployeeShiftType }>;
      if (customEvent.detail?.userId && customEvent.detail.userId === activeUserId && customEvent.detail?.shift) {
        const nextShift = customEvent.detail.shift;
        const defaults = getShiftDefaultMeridiems(nextShift);
        setShift(nextShift);
        if (!checkInDec.trim()) {
          setCheckInMeridiem(defaults.checkIn);
        }
        if (!checkOutDec.trim()) {
          setCheckOutMeridiem(defaults.checkOut);
        }
      }
    };

    window.addEventListener(EMPLOYEE_SHIFT_EVENT_NAME, handleExternalShiftChange);
    return () => {
      window.removeEventListener(EMPLOYEE_SHIFT_EVENT_NAME, handleExternalShiftChange);
    };
  }, [activeUserId, checkInDec, checkOutDec]);

  useEffect(() => {
    if (!open) return;
    const currentNow = todayDateString();
    setEntryDate(currentNow);
    setDateConfirmed(true);
    if (activeUserId) {
      syncShiftAndFields(activeUserId, currentNow);
    }

    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, activeUserId]);

  const handleShiftSelect = (nextShift: EmployeeShiftType) => {
    setShift(nextShift);
    if (activeEmployee) {
      setEmployeeShift(activeEmployee.userId, nextShift);
    }
    const defaults = getShiftDefaultMeridiems(nextShift);
    setCheckInMeridiem(defaults.checkIn);
    setCheckOutMeridiem(defaults.checkOut);
  };

  const handleDateChange = (nextDate: string) => {
    setEntryDate(nextDate);
    setDateConfirmed(nextDate === todayDateString());
  };

  const ensureDateIsVerified = (): boolean => {
    if (!dateCheck.validFormat) {
      toast.error(dateCheck.warningMessage ?? "التاريخ غير صحيح");
      return false;
    }
    if (!dateCheck.isTrusted) {
      toast.error("يجب تأكيد صحة التاريخ أولاً قبل الاعتماد أو الحفظ");
      return false;
    }
    return true;
  };

  const handleRecordLeave = () => {
    if (!activeEmployee) {
      toast.error("اختر موظفاً أولاً");
      return;
    }
    if (!ensureDateIsVerified()) return;

    const existing = getExistingDayRecord(activeEmployee.userId, entryDate);
    const currentAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const currentDeduction = roundToTwoDecimals(existing?.deductionAmount ?? 0);
    const cleanNote = stripShiftTagFromNote(existing?.note);
    const leaveNoteText = cleanNote ? `إجازة — ${cleanNote}` : "إجازة";

    upsertAttendanceRecord({
      userId: activeEmployee.userId,
      date: entryDate,
      dateConfirmed: true,
      shift,
      isLeave: true,
      checkIn24: null,
      checkOut24: null,
      advanceAmount: currentAdvance,
      deductionAmount: currentDeduction,
      note: composeNoteWithShift(leaveNoteText, shift, true),
    });

    setCheckInDec("");
    setCheckOutDec("");
    setLastConvertedInfo(`تم تسجيل «إجازة» لـ ${activeEmployee.displayName} بتاريخ ${entryDate} (بدون أجر)`);
    toast.success(`تم تسجيل يوم ${entryDate} كـ «إجازة» لـ ${activeEmployee.displayName}`);
    notifyStaffPage2Sync();
    onSaved?.();
  };

  const commitField = (
    field: "checkIn" | "checkOut" | "advance" | "deduction",
  ): boolean => {
    if (!activeEmployee) {
      toast.error("اختر موظفاً أولاً");
      return false;
    }
    if (!ensureDateIsVerified()) return false;

    const existing = getExistingDayRecord(activeEmployee.userId, entryDate);
    const currentAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    const currentDeduction = roundToTwoDecimals(existing?.deductionAmount ?? 0);

    if (field === "checkIn") {
      if (!checkInDec.trim()) return false;
      const t24 = decimalAndMeridiemTo24h(checkInDec, checkInMeridiem);
      if (!t24) {
        toast.error("صيغة وقت الحضور غير صحيحة (مثال: 8.30 أو 8.2)");
        return false;
      }
      upsertAttendanceRecord({
        userId: activeEmployee.userId,
        date: entryDate,
        dateConfirmed: true,
        shift,
        isLeave: false,
        checkIn24: t24,
        checkOut24: existing?.checkOut24 ?? null,
        advanceAmount: currentAdvance,
        deductionAmount: currentDeduction,
        note: composeNoteWithShift(stripShiftTagFromNote(existing?.note), shift, false),
      });
      setLastConvertedInfo(`حضور ${activeEmployee.displayName} بتاريخ ${entryDate}: ${t24}`);
      toast.success(`تم تسجيل حضور ${activeEmployee.displayName} (${t24})`);
      setCheckInDec("");
      notifyStaffPage2Sync();
      onSaved?.();
      return true;
    }

    if (field === "checkOut") {
      if (!checkOutDec.trim()) return false;
      const t24 = decimalAndMeridiemTo24h(checkOutDec, checkOutMeridiem);
      if (!t24) {
        toast.error("صيغة وقت الانصراف غير صحيحة (مثال: 8.30 أو 8.2)");
        return false;
      }
      upsertAttendanceRecord({
        userId: activeEmployee.userId,
        date: entryDate,
        dateConfirmed: true,
        shift,
        isLeave: false,
        checkIn24: existing?.checkIn24 ?? null,
        checkOut24: t24,
        advanceAmount: currentAdvance,
        deductionAmount: currentDeduction,
        note: composeNoteWithShift(stripShiftTagFromNote(existing?.note), shift, false),
      });
      setLastConvertedInfo(`انصراف ${activeEmployee.displayName} بتاريخ ${entryDate}: ${t24}`);
      toast.success(`تم تسجيل انصراف ${activeEmployee.displayName} (${t24})`);
      setCheckOutDec("");
      notifyStaffPage2Sync();
      onSaved?.();
      return true;
    }

    if (field === "advance") {
      if (!advanceText.trim()) return false;
      const amt = parseExactNumber(advanceText);
      if (amt === null || amt < 0) {
        toast.error("قيمة السلفة غير صحيحة");
        return false;
      }
      const nextAdvance = roundToTwoDecimals(currentAdvance + amt);
      const existingLeave = isRecordLeave(existing);
      upsertAttendanceRecord({
        userId: activeEmployee.userId,
        date: entryDate,
        dateConfirmed: true,
        shift,
        isLeave: existingLeave,
        checkIn24: existingLeave ? null : (existing?.checkIn24 ?? null),
        checkOut24: existingLeave ? null : (existing?.checkOut24 ?? null),
        advanceAmount: nextAdvance,
        deductionAmount: currentDeduction,
        note: existing?.note ?? "",
      });
      setLastConvertedInfo(
        `سلفة ${activeEmployee.displayName} بتاريخ ${entryDate}: +${amt} (الإجمالي: ${nextAdvance})`,
      );
      toast.success(`تم إضافة سلفة (${amt}) لـ ${activeEmployee.displayName}`);
      setAdvanceText("");
      notifyStaffPage2Sync();
      onSaved?.();
      return true;
    }

    if (!deductionText.trim()) return false;
    const ded = parseExactNumber(deductionText);
    if (ded === null || ded < 0) {
      toast.error("قيمة الخصم غير صحيحة");
      return false;
    }
    const nextDeduction = roundToTwoDecimals(currentDeduction + ded);
    const existingLeave = isRecordLeave(existing);
    upsertAttendanceRecord({
      userId: activeEmployee.userId,
      date: entryDate,
      dateConfirmed: true,
      shift,
      isLeave: existingLeave,
      checkIn24: existingLeave ? null : (existing?.checkIn24 ?? null),
      checkOut24: existingLeave ? null : (existing?.checkOut24 ?? null),
      advanceAmount: currentAdvance,
      deductionAmount: nextDeduction,
      note: existing?.note ?? "",
    });
    setLastConvertedInfo(
      `خصم ${activeEmployee.displayName} بتاريخ ${entryDate}: +${ded} (الإجمالي: ${nextDeduction})`,
    );
    toast.success(`تم إضافة خصم (${ded}) على ${activeEmployee.displayName}`);
    setDeductionText("");
    notifyStaffPage2Sync();
    onSaved?.();
    return true;
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeEmployee) return;
    if (!ensureDateIsVerified()) return;

    const existing = getExistingDayRecord(activeEmployee.userId, entryDate);
    let nextAdvance = roundToTwoDecimals(existing?.advanceAmount ?? 0);
    let nextDeduction = roundToTwoDecimals(existing?.deductionAmount ?? 0);
    const hasTimeInput = Boolean(checkInDec.trim() || checkOutDec.trim());
    const leaveFlag = hasTimeInput ? false : isRecordLeave(existing);

    const patch: Parameters<typeof upsertAttendanceRecord>[0] = {
      userId: activeEmployee.userId,
      date: entryDate,
      dateConfirmed: true,
      shift,
      isLeave: leaveFlag,
      checkIn24: leaveFlag ? null : (existing?.checkIn24 ?? null),
      checkOut24: leaveFlag ? null : (existing?.checkOut24 ?? null),
      advanceAmount: nextAdvance,
      deductionAmount: nextDeduction,
      note: existing?.note ?? "",
    };

    if (checkInDec.trim()) {
      const t24 = decimalAndMeridiemTo24h(checkInDec, checkInMeridiem);
      if (!t24) {
        toast.error("صيغة وقت الحضور غير صحيحة");
        return;
      }
      patch.checkIn24 = t24;
    }
    if (checkOutDec.trim()) {
      const t24 = decimalAndMeridiemTo24h(checkOutDec, checkOutMeridiem);
      if (!t24) {
        toast.error("صيغة وقت الانصراف غير صحيحة");
        return;
      }
      patch.checkOut24 = t24;
    }

    let addedAdvance: number | undefined;
    if (advanceText.trim()) {
      const amt = parseExactNumber(advanceText);
      if (amt === null || amt < 0) {
        toast.error("قيمة السلفة غير صحيحة");
        return;
      }
      addedAdvance = amt;
      nextAdvance = roundToTwoDecimals(nextAdvance + amt);
      patch.advanceAmount = nextAdvance;
    }

    let addedDeduction: number | undefined;
    if (deductionText.trim()) {
      const ded = parseExactNumber(deductionText);
      if (ded === null || ded < 0) {
        toast.error("قيمة الخصم غير صحيحة");
        return;
      }
      addedDeduction = ded;
      nextDeduction = roundToTwoDecimals(nextDeduction + ded);
      patch.deductionAmount = nextDeduction;
    }

    upsertAttendanceRecord(patch);
    const summaryParts: string[] = [];
    if (addedAdvance !== undefined) {
      summaryParts.push(`سلفة: +${addedAdvance} (الإجمالي: ${nextAdvance})`);
    }
    if (addedDeduction !== undefined) {
      summaryParts.push(`خصم: +${addedDeduction} (الإجمالي: ${nextDeduction})`);
    }
    if (summaryParts.length > 0) {
      setLastConvertedInfo(`${activeEmployee.displayName} (${entryDate}) — ${summaryParts.join(" | ")}`);
    }
    setCheckInDec("");
    setCheckOutDec("");
    setAdvanceText("");
    setDeductionText("");
    toast.success(`تم حفظ بيانات يوم ${entryDate} لـ ${activeEmployee.displayName}`);
    notifyStaffPage2Sync();
    onSaved?.();
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cn(
          "inline-flex h-6 items-center gap-1.5 rounded px-2 font-bold transition-colors",
          open
            ? "bg-amber-400 text-slate-950"
            : "bg-surface text-ink hover:bg-brand-soft hover:text-brand",
        )}
      >
        <UserCheck aria-hidden className="size-3.5" />
        <span>حضور وانصراف</span>
        <ChevronDown aria-hidden className="size-3.5" />
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="حضور وانصراف وإجازة وسلف وخصومات"
          className="absolute start-0 top-full z-50 mt-1 w-[368px] rounded-xl border border-line bg-surface p-3 text-xs text-ink shadow-2xl"
        >
          <form onSubmit={handleFormSubmit} className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between border-b border-line pb-1.5">
              <span className="flex items-center gap-1.5 font-bold text-ink">
                <Clock aria-hidden className="size-3.5 text-brand" />
                <span>تسجيل سريع (ادخال + Enter)</span>
              </span>
              <span className="text-[11px] text-ink-2" dir="ltr">
                اليوم: {systemToday}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-1 font-semibold">
                <span>الموظف</span>
                <select
                  value={activeEmployee?.userId ?? ""}
                  onChange={(e) => {
                    setSelectedUserId(e.target.value);
                    setLastConvertedInfo(null);
                  }}
                  className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink focus:border-brand focus:outline-none"
                >
                  {employees.length === 0 ? (
                    <option value="">لا يوجد موظفون</option>
                  ) : (
                    employees.map((emp) => (
                      <option key={emp.userId} value={emp.userId}>
                        {emp.displayName}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label className="flex flex-col gap-1 font-semibold">
                <span>تاريخ اليومية</span>
                <input
                  type="date"
                  dir="ltr"
                  value={entryDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className={cn(
                    "h-8 rounded-lg border bg-surface-2 px-2 text-xs font-bold text-ink focus:outline-none",
                    !dateCheck.validFormat
                      ? "border-red-500"
                      : !dateCheck.isToday
                        ? "border-amber-400"
                        : "border-line focus:border-brand",
                  )}
                />
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-2/60 px-2 py-1.5">
              <span className="text-[11px] font-bold text-ink-2">الوردية:</span>
              <select
                aria-label="الوردية"
                value={shift}
                onChange={(e) => handleShiftSelect(e.target.value as EmployeeShiftType)}
                className="h-7 rounded border border-line bg-surface px-2 text-[11px] font-bold text-ink focus:border-brand focus:outline-none"
              >
                <option value="morning">{getEmployeeShiftLabel("morning")}</option>
                <option value="evening">{getEmployeeShiftLabel("evening")}</option>
                <option value="between_shifts">{getEmployeeShiftLabel("between_shifts")}</option>
              </select>
            </div>

            <div className="rounded-lg border border-line bg-surface-2/80 p-2 text-[11px]">
              <div className="flex items-center justify-between gap-1 font-semibold">
                <span className="inline-flex items-center gap-1 text-ink">
                  <CalendarCheck aria-hidden className="size-3.5 text-emerald-600" />
                  <span>{formatReadableDateArabic(entryDate)}</span>
                </span>
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 font-bold",
                    dateCheck.isTrusted
                      ? "bg-emerald-500/15 text-emerald-600"
                      : "bg-amber-500/20 text-amber-600",
                  )}
                >
                  {dateCheck.isTrusted ? "تاريخ معتمد" : "يحتاج تأكيد"}
                </span>
              </div>

              {dateCheck.warningMessage ? (
                <div className="mt-1.5 flex items-start gap-1.5 text-amber-600">
                  <ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                  <span>{dateCheck.warningMessage}</span>
                </div>
              ) : null}

              {!dateCheck.isToday && dateCheck.validFormat ? (
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-1.5 font-bold text-ink">
                    <input
                      type="checkbox"
                      checked={dateConfirmed}
                      onChange={(e) => setDateConfirmed(e.target.checked)}
                    />
                    <span>أؤكد أن التاريخ صحيح ومعتمد</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => handleDateChange(todayDateString())}
                    className="rounded bg-surface px-1.5 py-0.5 font-bold text-brand hover:underline"
                  >
                    تصحيح لتاريخ اليوم
                  </button>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-[1fr_auto] items-end gap-1.5">
              <label className="flex flex-col gap-1 font-semibold">
                <span>الحضور (مثال: 8.30 أو 8.2)</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  placeholder="8.30"
                  value={checkInDec}
                  onChange={(e) => setCheckInDec(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitField("checkIn");
                    }
                  }}
                  className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink focus:border-brand focus:outline-none"
                />
              </label>
              <select
                aria-label="صباحاً أو مساءً للحضور"
                value={checkInMeridiem}
                onChange={(e) => setCheckInMeridiem(e.target.value as Meridiem)}
                className="h-8 rounded-lg border border-line bg-surface-2 px-1.5 text-xs font-bold text-ink"
              >
                <option value="AM">صباحاً</option>
                <option value="PM">مساءً</option>
              </select>
            </div>

            <div className="grid grid-cols-[1fr_auto] items-end gap-1.5">
              <label className="flex flex-col gap-1 font-semibold">
                <span>الانصراف (مثال: 8.30 أو 8.2)</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  placeholder="8.30"
                  value={checkOutDec}
                  onChange={(e) => setCheckOutDec(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitField("checkOut");
                    }
                  }}
                  className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink focus:border-brand focus:outline-none"
                />
              </label>
              <select
                aria-label="صباحاً أو مساءً للانصراف"
                value={checkOutMeridiem}
                onChange={(e) => setCheckOutMeridiem(e.target.value as Meridiem)}
                className="h-8 rounded-lg border border-line bg-surface-2 px-1.5 text-xs font-bold text-ink"
              >
                <option value="AM">صباحاً</option>
                <option value="PM">مساءً</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-1 font-semibold">
                <span>إضافة سلفة (Enter)</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={advanceText}
                  onChange={(e) => setAdvanceText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitField("advance");
                    }
                  }}
                  className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink focus:border-brand focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1 font-semibold">
                <span>إضافة خصم (Enter)</span>
                <input
                  type="text"
                  dir="ltr"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={deductionText}
                  onChange={(e) => setDeductionText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitField("deduction");
                    }
                  }}
                  className="h-8 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink focus:border-brand focus:outline-none"
                />
              </label>
            </div>

            {lastConvertedInfo ? (
              <div className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-bold text-emerald-600">
                {lastConvertedInfo}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              <button
                type="button"
                disabled={!dateCheck.isTrusted}
                onClick={handleRecordLeave}
                className={cn(
                  "inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 font-bold transition-colors",
                  dateCheck.isTrusted
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
                    : "cursor-not-allowed border-line bg-surface-2 text-ink-2",
                )}
              >
                <Palmtree aria-hidden className="size-3.5" />
                <span>إجازة</span>
              </button>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="h-7 rounded-lg border border-line bg-surface-2 px-2.5 font-semibold text-ink-2 hover:text-ink"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={!dateCheck.isTrusted}
                  className={cn(
                    "h-7 rounded-lg px-3 font-bold transition-colors",
                    dateCheck.isTrusted
                      ? "bg-amber-400 text-slate-950 hover:bg-amber-300"
                      : "cursor-not-allowed bg-slate-500/30 text-ink-2",
                  )}
                >
                  حفظ الكل
                </button>
              </div>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
