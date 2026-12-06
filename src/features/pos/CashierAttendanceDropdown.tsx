import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronDown, Clock, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { useStaff } from "@/lib/ipc/staff";
import {
  decimalAndMeridiemTo24h,
  type Meridiem,
  todayDateString,
  upsertAttendanceRecord,
} from "@/lib/attendance";
import { parseAmount } from "@/lib/numeric";
import { cn } from "@/lib/utils";

export function CashierAttendanceDropdown({
  onSaved,
}: {
  onSaved?: () => void;
}) {
  const staff = useStaff();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const employees = useMemo(() => staff.data ?? [], [staff.data]);
  const [selectedUserId, setSelectedUserId] = useState<string>("");

  const [checkInDec, setCheckInDec] = useState("");
  const [checkInMeridiem, setCheckInMeridiem] = useState<Meridiem>("AM");
  const [checkOutDec, setCheckOutDec] = useState("");
  const [checkOutMeridiem, setCheckOutMeridiem] = useState<Meridiem>("PM");
  const [advanceText, setAdvanceText] = useState("");
  const [deductionText, setDeductionText] = useState("");
  const [lastConvertedInfo, setLastConvertedInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedUserId && employees.length > 0) {
      setSelectedUserId(employees[0]!.userId);
    }
  }, [employees, selectedUserId]);

  useEffect(() => {
    if (!open) return;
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
  }, [open]);

  const activeEmployee = employees.find((e) => e.userId === selectedUserId) ?? employees[0];

  const commitField = (
    field: "checkIn" | "checkOut" | "advance" | "deduction",
  ): boolean => {
    if (!activeEmployee) {
      toast.error("اختر موظفاً أولاً");
      return false;
    }

    const dateStr = todayDateString();

    if (field === "checkIn") {
      if (!checkInDec.trim()) return false;
      const t24 = decimalAndMeridiemTo24h(checkInDec, checkInMeridiem);
      if (!t24) {
        toast.error("صيغة وقت الحضور غير صحيحة (مثال: 8.30 أو 8.2)");
        return false;
      }
      upsertAttendanceRecord({
        userId: activeEmployee.userId,
        date: dateStr,
        checkIn24: t24,
      });
      setLastConvertedInfo(`حضور ${activeEmployee.displayName}: ${t24}`);
      toast.success(`تم تسجيل حضور ${activeEmployee.displayName} (${t24})`);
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
        date: dateStr,
        checkOut24: t24,
      });
      setLastConvertedInfo(`انصراف ${activeEmployee.displayName}: ${t24}`);
      toast.success(`تم تسجيل انصراف ${activeEmployee.displayName} (${t24})`);
      onSaved?.();
      return true;
    }

    if (field === "advance") {
      if (!advanceText.trim()) return false;
      const amt = parseAmount(advanceText);
      if (amt === null || amt < 0) {
        toast.error("قيمة السلفة غير صحيحة");
        return false;
      }
      upsertAttendanceRecord({
        userId: activeEmployee.userId,
        date: dateStr,
        advanceAmount: amt,
      });
      setLastConvertedInfo(`سلفة ${activeEmployee.displayName}: ${advanceText}`);
      toast.success(`تم تسجيل السلفة لـ ${activeEmployee.displayName}`);
      onSaved?.();
      return true;
    }

    if (!deductionText.trim()) return false;
    const ded = parseAmount(deductionText);
    if (ded === null || ded < 0) {
      toast.error("قيمة الخصم غير صحيحة");
      return false;
    }
    upsertAttendanceRecord({
      userId: activeEmployee.userId,
      date: dateStr,
      deductionAmount: ded,
    });
    setLastConvertedInfo(`خصم ${activeEmployee.displayName}: ${deductionText}`);
    toast.success(`تم تسجيل الخصم على ${activeEmployee.displayName}`);
    onSaved?.();
    return true;
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeEmployee) return;
    const dateStr = todayDateString();
    const patch: Parameters<typeof upsertAttendanceRecord>[0] = {
      userId: activeEmployee.userId,
      date: dateStr,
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
    if (advanceText.trim()) {
      const amt = parseAmount(advanceText);
      if (amt === null || amt < 0) {
        toast.error("قيمة السلفة غير صحيحة");
        return;
      }
      patch.advanceAmount = amt;
    }
    if (deductionText.trim()) {
      const ded = parseAmount(deductionText);
      if (ded === null || ded < 0) {
        toast.error("قيمة الخصم غير صحيحة");
        return;
      }
      patch.deductionAmount = ded;
    }

    upsertAttendanceRecord(patch);
    toast.success(`تم حفظ بيانات اليوم لـ ${activeEmployee.displayName}`);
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
          aria-label="حضور وانصراف وسلف وخصومات"
          className="absolute start-0 top-full z-50 mt-1 w-[340px] rounded-xl border border-line bg-surface p-3 text-xs text-ink shadow-2xl"
        >
          <form onSubmit={handleFormSubmit} className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between border-b border-line pb-1.5">
              <span className="flex items-center gap-1.5 font-bold text-ink">
                <Clock aria-hidden className="size-3.5 text-brand" />
                <span>تسجيل سريع (ادخال + Enter)</span>
              </span>
              <span className="text-[11px] text-ink-2">24 ساعة تلقائي</span>
            </div>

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
                <span>السلف (Enter)</span>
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
                <span>الخصم (Enter)</span>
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

            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-7 rounded-lg border border-line bg-surface-2 px-2.5 font-semibold text-ink-2 hover:text-ink"
              >
                إغلاق
              </button>
              <button
                type="submit"
                className="h-7 rounded-lg bg-amber-400 px-3 font-bold text-slate-950 hover:bg-amber-300"
              >
                حفظ الكل
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
