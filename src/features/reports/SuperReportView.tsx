import { ArrowLeft, FileX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useSearchParams } from "react-router";
import { toast } from "sonner";
import { type BarRow, BarChart } from "@/components/bar-chart";
import { formatCell } from "@/components/data-table/cells";
import { EmptyState } from "@/components/empty-state";
import { Splash } from "@/components/splash";
import {
  ATTENDANCE_DATA_CHANGED_EVENT,
  ATTENDANCE_RECORDS_STORAGE_KEY,
  ATTENDANCE_UPDATED_EVENT,
  formatExactDecimal,
  formatWeekdayArabic,
  getDaysInMonth,
  readAllAttendanceRecords,
  roundToTwoDecimals,
  todayDateString,
  toWesternDigits,
} from "@/lib/attendance";
import { formatNumber } from "@/lib/format";
import type { Lang } from "@/lib/i18n";
import { useReport, useReportCatalog } from "@/lib/ipc/reports";
import { useStaff } from "@/lib/ipc/staff";
import type { ReportInfo, ReportRequest, ReportView as View } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { type FilterState, ReportFilters, initialFilters, missingFilter, requestOf } from "./ReportFilters";

const CHART_ROWS = 20;
const STAFF_REPAY_LEDGER_KEY = "dzbuild_staff_repay_ledger_v1";
const STAFF_ZEROED_ADVANCES_KEY = "dzbuild_staff_zeroed_advances_v1";

type PeriodFilterType = "today" | "week" | "month" | "year" | "custom";
type DaysDisplayMode = "recorded_only" | "all_days";
type ExportFormatKind = "image" | "excel" | "pdf";
type ResetModeKind = "none" | "global" | "custom_select_employee" | "custom_select_period";

interface RepayLedgerEntry {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note?: string;
  createdAt: number;
}

interface ZeroedAdvanceRecord {
  userId: string;
  settledDate: string;
  zeroedAt: string;
  totalAdvance: number;
  totalRepaid: number;
}

interface AdvanceRowItem {
  key: string;
  userId: string;
  employeeName: string;
  date: string;
  weekday: string;
  advancesTaken: number;
  advancesRepaid: number;
  remainingBalance: number;
  note: string;
  isEmptyDay?: boolean;
}

interface EmployeeAdvanceProfile {
  userId: string;
  employeeName: string;
  totalAdvances: number;
  totalRepaid: number;
  remaining: number;
  lastPaymentDate: string | null;
  isFullySettled: boolean;
  isSettledOnLastPaymentDay: boolean;
  isZeroed: boolean;
  canZeroAdvance: boolean;
  dayRows: AdvanceRowItem[];
}

function normalizeIsoDate(raw: string): string {
  const s = toWesternDigits(String(raw ?? "")).trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    const p1 = Number(slashMatch[1]);
    const p2 = Number(slashMatch[2]);
    const yyyy = slashMatch[3];
    let mm = p1;
    let dd = p2;
    if (p1 > 12 && p2 <= 12) {
      dd = p1;
      mm = p2;
    } else if (p2 > 12 && p1 <= 12) {
      mm = p1;
      dd = p2;
    }
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }
  }
  return s;
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const norm = normalizeIsoDate(isoDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(norm)) return isoDate;
  const [y, m, d] = norm.split("-").map(Number);
  const dt = new Date(y!, (m ?? 1) - 1, (d ?? 1) + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function enumerateDatesInRange(fromDate: string, toDate: string): string[] {
  const a = normalizeIsoDate(fromDate);
  const b = normalizeIsoDate(toDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return [];
  const start = a <= b ? a : b;
  const end = a <= b ? b : a;
  const out: string[] = [];
  let cursor = start;
  let guard = 0;
  while (cursor <= end && guard < 370) {
    out.push(cursor);
    cursor = addDaysIso(cursor, 1);
    guard++;
  }
  return out;
}

function readRepayLedger(): RepayLedgerEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STAFF_REPAY_LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is RepayLedgerEntry => Boolean(item && typeof item === "object"))
      .map((item) => ({
        id: String(item.id ?? `${item.userId ?? ""}_${item.date ?? ""}_${item.createdAt ?? Date.now()}`),
        userId: String(item.userId ?? ""),
        date: normalizeIsoDate(String(item.date ?? "")),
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
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAFF_REPAY_LEDGER_KEY, JSON.stringify(entries));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

function readZeroedAdvances(): Record<string, ZeroedAdvanceRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STAFF_ZEROED_ADVANCES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, ZeroedAdvanceRecord>;
  } catch {
    return {};
  }
}

function writeZeroedAdvances(map: Record<string, ZeroedAdvanceRecord>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STAFF_ZEROED_ADVANCES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(ATTENDANCE_DATA_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

function isAdvanceReportKind(kind: string | undefined): boolean {
  if (!kind) return true;
  const k = kind.toLowerCase();
  return (
    k.includes("advance") ||
    k.includes("advances") ||
    k.includes("loan") ||
    k.includes("staff_advance") ||
    k.includes("سلف") ||
    k.includes("سلفيات")
  );
}

function getPeriodBounds(
  period: PeriodFilterType,
  customFrom: string,
  customTo: string,
): { from: string; to: string; label: string } {
  const today = todayDateString();
  if (period === "today") {
    return { from: today, to: today, label: `هذا اليوم (${today})` };
  }
  if (period === "week") {
    const from = addDaysIso(today, -6);
    return { from, to: today, label: `هذا الأسبوع (${from} إلى ${today})` };
  }
  if (period === "month") {
    const ym = today.slice(0, 7);
    const [yStr, mStr] = ym.split("-");
    const days = getDaysInMonth(Number(yStr) || new Date().getFullYear(), Number(mStr) || 1);
    return { from: `${ym}-01`, to: `${ym}-${String(days).padStart(2, "0")}`, label: `هذا الشهر (${ym})` };
  }
  if (period === "year") {
    const yy = today.slice(0, 4);
    return { from: `${yy}-01-01`, to: `${yy}-12-31`, label: `هذه السنة (${yy})` };
  }
  const f = normalizeIsoDate(customFrom) || today;
  const t = normalizeIsoDate(customTo) || f;
  const start = f <= t ? f : t;
  const end = f <= t ? t : f;
  return { from: start, to: end, label: `فترة مخصصة (${start} إلى ${end})` };
}

export function SuperReportView() {
  const { t } = useTranslation();
  const lang = useLang();
  const { kind } = useParams();
  const catalog = useReportCatalog(lang);
  const info = catalog.data?.find((r) => r.kind === kind);
  if (catalog.isPending) return <Splash inline />;
  if (!info?.allowed) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <EmptyState
          icon={FileX}
          title={t("reports:unavailable.title")}
          body={t("reports:unavailable.body")}
        />
      </div>
    );
  }
  return <SuperReportScreen key={info.kind} info={info} />;
}

function BackLink() {
  const { t } = useTranslation();
  return (
    <Link
      to="/reports"
      className="inline-flex min-h-11 items-center gap-2 self-start font-semibold text-ink-2 hover:text-ink"
    >
      <ArrowLeft aria-hidden className="size-5 rtl:-scale-x-100" />
      {t("reports:back")}
    </Link>
  );
}

function SuperReportScreen({ info }: { info: ReportInfo }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const [params] = useSearchParams();
  const [filters, setFilters] = useState<FilterState>(() => initialFilters(params));
  const [syncTick, setSyncTick] = useState<number>(0);
  const [zeroedMap, setZeroedMap] = useState<Record<string, ZeroedAdvanceRecord>>(() =>
    readZeroedAdvances(),
  );
  const [dismissedSettlementIds, setDismissedSettlementIds] = useState<Record<string, boolean>>({});
  const staff = useStaff();

  useEffect(() => {
    const handleSync = () => {
      setSyncTick((prev) => prev + 1);
      setZeroedMap(readZeroedAdvances());
    };
    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key.includes("dzbuild_staff_") || e.key.includes("attendance")) {
        handleSync();
      }
    };
    window.addEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
    window.addEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(ATTENDANCE_UPDATED_EVENT, handleSync);
      window.removeEventListener(ATTENDANCE_DATA_CHANGED_EVENT, handleSync);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const isAdvanceReport = isAdvanceReportKind(info.kind);
  const request = requestOf(info, filters);
  const report = useReport(!isAdvanceReport && request ? { ...request, lang } : null);
  const missing = isAdvanceReport ? null : missingFilter(info, filters);

  const handleZeroEmployeeAdvance = useCallback(
    (userId: string, employeeName: string, settledDate: string, totalAdvance: number, totalRepaid: number) => {
      setZeroedMap((prev) => {
        const next: Record<string, ZeroedAdvanceRecord> = {
          ...prev,
          [userId]: {
            userId,
            settledDate,
            zeroedAt: new Date().toISOString(),
            totalAdvance,
            totalRepaid,
          },
        };
        writeZeroedAdvances(next);
        return next;
      });
      setSyncTick((prev) => prev + 1);
      toast.success(`تم تصفير سجل سلف الموظف (${employeeName}) بعد التسوية`);
    },
    [],
  );

  const handleResetAllAdvances = useCallback(() => {
    const allRecords = readAllAttendanceRecords().map((r) => ({
      ...r,
      advanceAmount: 0,
    }));
    try {
      window.localStorage.setItem(ATTENDANCE_RECORDS_STORAGE_KEY, JSON.stringify(allRecords));
    } catch {
      // ignore storage errors
    }
    writeRepayLedger([]);
    writeZeroedAdvances({});
    setZeroedMap({});
    setDismissedSettlementIds({});
    setSyncTick((prev) => prev + 1);
    window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
    toast.success("تم التصفير العام لسجل السلف بالكامل لجميع الموظفين");
  }, []);

  const handleResetCustomPeriodForEmployee = useCallback(
    (targetUserId: string, fromDate: string, toDate: string, labelText: string) => {
      const start = fromDate <= toDate ? fromDate : toDate;
      const end = fromDate <= toDate ? toDate : fromDate;
      const inRange = (d: string) => {
        const nd = normalizeIsoDate(d);
        return /^\d{4}-\d{2}-\d{2}$/.test(nd) && nd >= start && nd <= end;
      };

      const updatedRecords = readAllAttendanceRecords().map((rec) => {
        if (targetUserId === "all" || rec.userId === targetUserId) {
          if (inRange(rec.date)) {
            return { ...rec, advanceAmount: 0 };
          }
        }
        return rec;
      });
      try {
        window.localStorage.setItem(ATTENDANCE_RECORDS_STORAGE_KEY, JSON.stringify(updatedRecords));
      } catch {
        // ignore storage errors
      }

      const remainingRepay = readRepayLedger().filter((entry) => {
        const matchUser = targetUserId === "all" || entry.userId === targetUserId;
        return !(matchUser && inRange(entry.date));
      });
      writeRepayLedger(remainingRepay);

      if (targetUserId !== "all") {
        setZeroedMap((prev) => {
          const copy = { ...prev };
          delete copy[targetUserId];
          writeZeroedAdvances(copy);
          return copy;
        });
      }

      setSyncTick((prev) => prev + 1);
      window.dispatchEvent(new Event(ATTENDANCE_UPDATED_EVENT));
      toast.success(`تم التصفير المخصص بنجاح (${labelText})`);
    },
    [],
  );

  return (
    <div className="flex flex-col gap-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink />
        <Link
          to="/staff"
          className="inline-flex min-h-10 items-center rounded-control border border-line bg-surface px-3.5 py-1.5 text-sm font-bold text-ink hover:bg-surface-2"
        >
          العودة إلى ملفات الموظفين
        </Link>
      </div>
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">{info.title}</h1>
      </div>

      {isAdvanceReport ? (
        <AdvancesRebuildScreen
          title={info.title}
          staffList={staff.data ?? []}
          syncTick={syncTick}
          zeroedMap={zeroedMap}
          dismissedSettlementIds={dismissedSettlementIds}
          onDismissSettlement={(uid) =>
            setDismissedSettlementIds((prev) => ({ ...prev, [uid]: true }))
          }
          onZeroEmployeeAdvance={handleZeroEmployeeAdvance}
          onResetAllAdvances={handleResetAllAdvances}
          onResetCustomPeriod={handleResetCustomPeriodForEmployee}
        />
      ) : (
        <>
          <ReportFilters info={info} value={filters} onChange={setFilters} />
          {missing ? (
            <p className="rounded-card border border-dashed border-line p-6 text-ink-2">
              {t(`reports:required.${missing}`)}
            </p>
          ) : request && report.error ? (
            <p role="alert" className="text-danger">
              {errorText(report.error)}
            </p>
          ) : request && report.data ? (
            <LegacyGenericReportBody view={report.data} request={request} title={info.title} />
          ) : (
            <Splash inline />
          )}
        </>
      )}
    </div>
  );
}

function AdvancesRebuildScreen({
  title,
  staffList,
  syncTick,
  zeroedMap,
  dismissedSettlementIds,
  onDismissSettlement,
  onZeroEmployeeAdvance,
  onResetAllAdvances,
  onResetCustomPeriod,
}: {
  title: string;
  staffList: ReadonlyArray<{ userId: string; displayName?: string | null; active?: boolean | null }>;
  syncTick: number;
  zeroedMap: Record<string, ZeroedAdvanceRecord>;
  dismissedSettlementIds: Record<string, boolean>;
  onDismissSettlement: (userId: string) => void;
  onZeroEmployeeAdvance: (
    userId: string,
    employeeName: string,
    settledDate: string,
    totalAdvance: number,
    totalRepaid: number,
  ) => void;
  onResetAllAdvances: () => void;
  onResetCustomPeriod: (
    targetUserId: string,
    fromDate: string,
    toDate: string,
    labelText: string,
  ) => void;
}) {
  const today = todayDateString();
  const [periodFilter, setPeriodFilter] = useState<PeriodFilterType>("today");
  const [customFrom, setCustomFrom] = useState<string>(today);
  const [customTo, setCustomTo] = useState<string>(today);
  const [daysDisplayMode, setDaysDisplayMode] = useState<DaysDisplayMode>("recorded_only");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("all");
  const [resetMode, setResetMode] = useState<ResetModeKind>("none");
  const [resetTargetEmployeeId, setResetTargetEmployeeId] = useState<string>("all");
  const [resetPeriodChoice, setResetPeriodChoice] = useState<PeriodFilterType>("today");
  const [resetCustomFrom, setResetCustomFrom] = useState<string>(today);
  const [resetCustomTo, setResetCustomTo] = useState<string>(today);
  const [exportDropdownOpen, setExportDropdownOpen] = useState<boolean>(false);

  const registeredEmployees = useMemo(() => {
    void syncTick;
    const map = new Map<string, { userId: string; displayName: string }>();
    for (const member of staffList) {
      const uid = String(member.userId ?? "").trim();
      if (!uid) continue;
      map.set(uid, { userId: uid, displayName: String(member.displayName ?? "").trim() || uid });
    }
    for (const rec of readAllAttendanceRecords()) {
      const uid = String(rec.userId ?? "").trim();
      if (uid && !map.has(uid)) map.set(uid, { userId: uid, displayName: uid });
    }
    for (const rep of readRepayLedger()) {
      const uid = String(rep.userId ?? "").trim();
      if (uid && !map.has(uid)) map.set(uid, { userId: uid, displayName: uid });
    }
    return Array.from(map.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, "ar"));
  }, [staffList, syncTick]);

  const { profiles, activeTableRows, activeTotals, periodBounds } = useMemo(() => {
    void syncTick;
    const bounds = getPeriodBounds(periodFilter, customFrom, customTo);
    const allRecords = readAllAttendanceRecords();
    const allRepays = readRepayLedger();
    const nameById = new Map<string, string>(registeredEmployees.map((e) => [e.userId, e.displayName]));
    const empDayMap = new Map<string, Map<string, { advancesTaken: number; advancesRepaid: number; note: string }>>();

    for (const emp of registeredEmployees) empDayMap.set(emp.userId, new Map());

    for (const rec of allRecords) {
      const uid = String(rec.userId ?? "").trim();
      const d = normalizeIsoDate(rec.date || "");
      const adv = roundToTwoDecimals(Number(rec.advanceAmount) || 0);
      if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(d) || adv <= 0) continue;
      if (!empDayMap.has(uid)) empDayMap.set(uid, new Map());
      const dayMap = empDayMap.get(uid)!;
      const cur = dayMap.get(d) ?? { advancesTaken: 0, advancesRepaid: 0, note: "" };
      cur.advancesTaken = roundToTwoDecimals(cur.advancesTaken + adv);
      if (rec.note && !cur.note) cur.note = String(rec.note);
      dayMap.set(d, cur);
    }

    for (const rep of allRepays) {
      const uid = String(rep.userId ?? "").trim();
      const d = normalizeIsoDate(rep.date || "");
      const amt = roundToTwoDecimals(Number(rep.amount) || 0);
      if (!uid || !/^\d{4}-\d{2}-\d{2}$/.test(d) || amt <= 0) continue;
      if (!empDayMap.has(uid)) empDayMap.set(uid, new Map());
      const dayMap = empDayMap.get(uid)!;
      const cur = dayMap.get(d) ?? { advancesTaken: 0, advancesRepaid: 0, note: "" };
      cur.advancesRepaid = roundToTwoDecimals(cur.advancesRepaid + amt);
      if (rep.note && !cur.note) cur.note = String(rep.note);
      dayMap.set(d, cur);
    }

    const targetEmployees =
      selectedEmployeeId === "all"
        ? registeredEmployees
        : registeredEmployees.filter((e) => e.userId === selectedEmployeeId);
    const rangeDates = enumerateDatesInRange(bounds.from, bounds.to);
    const builtProfiles: EmployeeAdvanceProfile[] = [];

    for (const emp of targetEmployees) {
      const empName = nameById.get(emp.userId) || emp.userId;
      const dayMap = empDayMap.get(emp.userId) ?? new Map();
      const isZeroed = Boolean(zeroedMap[emp.userId]);
      let overallTaken = 0;
      let overallRepaid = 0;
      let lastRepayDate: string | null = null;

      dayMap.forEach((mv, dStr) => {
        overallTaken = roundToTwoDecimals(overallTaken + mv.advancesTaken);
        overallRepaid = roundToTwoDecimals(overallRepaid + mv.advancesRepaid);
        if (mv.advancesRepaid > 0 && (!lastRepayDate || dStr > lastRepayDate)) {
          lastRepayDate = dStr;
        }
      });

      const rawRemAll = roundToTwoDecimals(overallTaken - overallRepaid);
      const remAll = isZeroed ? 0 : Math.max(0, rawRemAll);
      const isFullySettled = overallTaken > 0 && overallRepaid >= overallTaken && rawRemAll <= 0;
      const isSettledOnLastPaymentDay =
        isFullySettled &&
        lastRepayDate !== null &&
        (lastRepayDate === today || (lastRepayDate >= bounds.from && lastRepayDate <= bounds.to));

      const datesToRender =
        periodFilter === "today" || daysDisplayMode === "recorded_only"
          ? Array.from(dayMap.keys()).filter((dStr) => dStr >= bounds.from && dStr <= bounds.to).sort()
          : rangeDates;

      const dayRows: AdvanceRowItem[] = [];
      let runTaken = 0;
      let runRepaid = 0;

      for (const dStr of datesToRender) {
        const mv = dayMap.get(dStr);
        const dayTaken = isZeroed ? 0 : roundToTwoDecimals(mv?.advancesTaken ?? 0);
        const dayRepaid = isZeroed ? 0 : roundToTwoDecimals(mv?.advancesRepaid ?? 0);
        if (periodFilter !== "today" && daysDisplayMode === "recorded_only" && dayTaken === 0 && dayRepaid === 0) {
          continue;
        }
        runTaken = roundToTwoDecimals(runTaken + dayTaken);
        runRepaid = roundToTwoDecimals(runRepaid + dayRepaid);
        dayRows.push({
          key: `${emp.userId}__${dStr}`,
          userId: emp.userId,
          employeeName: empName,
          date: dStr,
          weekday: formatWeekdayArabic(dStr) || "—",
          advancesTaken: dayTaken,
          advancesRepaid: dayRepaid,
          remainingBalance: roundToTwoDecimals(runTaken - runRepaid),
          note: mv?.note ?? "",
          isEmptyDay: dayTaken === 0 && dayRepaid === 0,
        });
      }

      builtProfiles.push({
        userId: emp.userId,
        employeeName: empName,
        totalAdvances: isZeroed ? 0 : overallTaken,
        totalRepaid: isZeroed ? 0 : overallRepaid,
        remaining: remAll,
        lastPaymentDate: lastRepayDate,
        isFullySettled,
        isSettledOnLastPaymentDay,
        isZeroed,
        canZeroAdvance: isSettledOnLastPaymentDay && !isZeroed,
        dayRows,
      });
    }

    const flatRows = builtProfiles.flatMap((p) => p.dayRows).sort(
      (a, b) => a.date.localeCompare(b.date) || a.employeeName.localeCompare(b.employeeName, "ar"),
    );
    const totalAdvances = roundToTwoDecimals(flatRows.reduce((s, r) => s + r.advancesTaken, 0));
    const totalRepaid = roundToTwoDecimals(flatRows.reduce((s, r) => s + r.advancesRepaid, 0));

    return {
      profiles: builtProfiles,
      activeTableRows: flatRows,
      activeTotals: {
        totalAdvances,
        totalRepaid,
        remaining: roundToTwoDecimals(totalAdvances - totalRepaid),
      },
      periodBounds: bounds,
    };
  }, [customFrom, customTo, daysDisplayMode, periodFilter, registeredEmployees, selectedEmployeeId, syncTick, today, zeroedMap]);

  const pendingSettlementAlerts = useMemo(
    () => profiles.filter((p) => p.canZeroAdvance && !dismissedSettlementIds[p.userId]),
    [dismissedSettlementIds, profiles],
  );

  const exportCsvSnapshot = () => {
    setExportDropdownOpen(false);
    const headers = ["اليوم", "التاريخ", "اسم الموظف", "السلف المصروفة", "السلف المسددة", "الباقي"];
    const lines = [
      headers.join(","),
      ...activeTableRows.map((r) =>
        [
          r.weekday,
          r.date,
          r.employeeName,
          formatExactDecimal(r.advancesTaken),
          formatExactDecimal(r.advancesRepaid),
          formatExactDecimal(r.remainingBalance),
        ].join(","),
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `super-advances-${today}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`تم تصدير ${title} بنجاح`);
  };

  return (
    <div className="flex flex-col gap-4" dir="rtl">
      {pendingSettlementAlerts.map((item) => (
        <div
          key={item.userId}
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-emerald-600/40 bg-emerald-500/10 p-3.5 text-sm"
        >
          <div className="font-bold text-emerald-900 dark:text-emerald-200">
            تم تسوية السلف للموظف: <span className="underline">{item.employeeName}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                onZeroEmployeeAdvance(
                  item.userId,
                  item.employeeName,
                  item.lastPaymentDate || today,
                  item.totalAdvances,
                  item.totalRepaid,
                )
              }
              className="rounded-control bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white"
            >
              تصفير السجل
            </button>
            <button
              type="button"
              onClick={() => onDismissSettlement(item.userId)}
              className="rounded-control border border-line bg-surface px-3 py-1.5 text-xs font-bold"
            >
              إبقاء
            </button>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value as PeriodFilterType)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-3 text-sm font-bold"
          >
            <option value="today">هذا اليوم</option>
            <option value="week">هذا الأسبوع</option>
            <option value="month">هذا الشهر</option>
            <option value="year">هذه السنة</option>
            <option value="custom">فترة مخصصة</option>
          </select>
          <input
            type="date"
            dir="ltr"
            value={periodFilter === "today" ? today : customFrom}
            disabled={periodFilter !== "custom"}
            onChange={(e) => setCustomFrom(e.target.value)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-2.5 text-xs"
          />
          <input
            type="date"
            dir="ltr"
            value={periodFilter === "today" ? today : customTo}
            disabled={periodFilter !== "custom"}
            onChange={(e) => setCustomTo(e.target.value)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-2.5 text-xs"
          />
          <select
            value={selectedEmployeeId}
            onChange={(e) => setSelectedEmployeeId(e.target.value)}
            className="min-h-10 rounded-control border border-line bg-surface-2 px-3 text-sm font-bold"
          >
            <option value="all">كل الموظفين</option>
            {registeredEmployees.map((emp) => (
              <option key={emp.userId} value={emp.userId}>
                {emp.displayName}
              </option>
            ))}
          </select>
          {periodFilter !== "today" ? (
            <button
              type="button"
              onClick={() =>
                setDaysDisplayMode((m) => (m === "recorded_only" ? "all_days" : "recorded_only"))
              }
              className="min-h-10 rounded-control border border-line bg-surface-2 px-3 text-xs font-bold"
            >
              {daysDisplayMode === "recorded_only" ? "الأيام المسجلة" : "كل الأيام"}
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setResetMode(resetMode === "none" ? "global" : "none")}
            className="min-h-10 rounded-control border border-danger/50 bg-danger/10 px-3 text-sm font-bold text-danger"
          >
            تصفير
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setExportDropdownOpen((o) => !o)}
              className="min-h-10 rounded-control border border-line bg-surface-2 px-3 text-sm font-bold"
            >
              تصدير ▾
            </button>
            {exportDropdownOpen ? (
              <div className="absolute start-0 top-full z-30 mt-1 w-48 rounded-control border border-line bg-surface p-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={exportCsvSnapshot}
                  className="w-full rounded px-3 py-2 text-start text-xs font-bold hover:bg-surface-2"
                >
                  تصدير Excel / CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportDropdownOpen(false);
                    window.print();
                  }}
                  className="w-full rounded px-3 py-2 text-start text-xs font-bold hover:bg-surface-2"
                >
                  طباعة / PDF
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {resetMode !== "none" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-danger/40 bg-surface-2 p-3.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onResetAllAdvances}
              className="rounded-control bg-danger px-3 py-1.5 font-bold text-white"
            >
              تصفير عام لكل السلف
            </button>
            <select
              value={resetTargetEmployeeId}
              onChange={(e) => setResetTargetEmployeeId(e.target.value)}
              className="rounded-control border border-line bg-surface px-2 py-1.5"
            >
              <option value="all">كل الموظفين</option>
              {registeredEmployees.map((e) => (
                <option key={e.userId} value={e.userId}>
                  {e.displayName}
                </option>
              ))}
            </select>
            <select
              value={resetPeriodChoice}
              onChange={(e) => setResetPeriodChoice(e.target.value as PeriodFilterType)}
              className="rounded-control border border-line bg-surface px-2 py-1.5"
            >
              <option value="today">هذا اليوم</option>
              <option value="week">هذا الأسبوع</option>
              <option value="month">هذا الشهر</option>
              <option value="year">هذه السنة</option>
              <option value="custom">مخصص</option>
            </select>
            <input
              type="date"
              dir="ltr"
              value={resetCustomFrom}
              onChange={(e) => setResetCustomFrom(e.target.value)}
              className="rounded-control border border-line bg-surface px-2 py-1"
            />
            <input
              type="date"
              dir="ltr"
              value={resetCustomTo}
              onChange={(e) => setResetCustomTo(e.target.value)}
              className="rounded-control border border-line bg-surface px-2 py-1"
            />
            <button
              type="button"
              onClick={() => {
                const rb = getPeriodBounds(resetPeriodChoice, resetCustomFrom, resetCustomTo);
                onResetCustomPeriod(resetTargetEmployeeId, rb.from, rb.to, rb.label);
                setResetMode("none");
              }}
              className="rounded-control bg-brand px-3 py-1.5 font-bold text-white"
            >
              تصفير مخصص
            </button>
          </div>
          <button type="button" onClick={() => setResetMode("none")} className="font-bold">
            إغلاق ✕
          </button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-surface-2">
            <tr className="h-11 border-b border-line">
              <th className="border-e border-line px-3">اليوم</th>
              <th className="border-e border-line px-3">التاريخ</th>
              <th className="border-e border-line px-3">اسم الموظف</th>
              <th className="border-e border-line px-3">السلف المصروفة</th>
              <th className="border-e border-line px-3">السلف المسددة</th>
              <th className="px-3">الباقي</th>
            </tr>
          </thead>
          <tbody>
            {activeTableRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-ink-2">
                  لا توجد بيانات سلف مسجلة ({periodBounds.label}).
                </td>
              </tr>
            ) : (
              activeTableRows.map((row) => (
                <tr key={row.key} className="h-11 border-b border-line even:bg-surface-2/50">
                  <td className="border-e border-line px-3 text-center">{row.weekday}</td>
                  <td className="border-e border-line px-3 text-center" dir="ltr">
                    {row.date}
                  </td>
                  <td className="border-e border-line px-3 text-center font-bold">{row.employeeName}</td>
                  <td className="border-e border-line px-3 text-center" dir="ltr">
                    {formatExactDecimal(row.advancesTaken)}
                  </td>
                  <td className="border-e border-line px-3 text-center text-emerald-700" dir="ltr">
                    {formatExactDecimal(row.advancesRepaid)}
                  </td>
                  <td className="px-3 text-center font-bold" dir="ltr">
                    {formatExactDecimal(row.remainingBalance)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot className="bg-surface-2 font-bold">
            <tr className="h-11">
              <td colSpan={3} className="border-e border-line px-3 text-center">
                الإجمالي
              </td>
              <td className="border-e border-line px-3 text-center" dir="ltr">
                {formatExactDecimal(activeTotals.totalAdvances)}
              </td>
              <td className="border-e border-line px-3 text-center text-emerald-700" dir="ltr">
                {formatExactDecimal(activeTotals.totalRepaid)}
              </td>
              <td className="px-3 text-center" dir="ltr">
                {formatExactDecimal(activeTotals.remaining)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function LegacyGenericReportBody({
  view,
  request,
  title,
}: {
  view: View;
  request: ReportRequest;
  title: string;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const chart = chartOf(view, lang);
  void request;
  void title;
  if (!chart) return null;
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <BarChart
        title={t("reports:chart.title", { value: chart.valueLabel })}
        kind={chart.kind}
        rows={chart.rows}
        formatValue={chart.formatValue}
      />
    </div>
  );
}

function chartOf(view: View, lang: Lang) {
  const chart = view.report.chart;
  if (!chart) return null;
  const { columns, rows } = view.report.table;
  const labelAt = columns.findIndex((c) => c.key === chart.label);
  const valueAt = columns.findIndex((c) => c.key === chart.value);
  const label = columns[labelAt];
  const value = columns[valueAt];
  if (!label || !value) return null;
  const all: BarRow[] = rows.flatMap((row) => {
    const cell = row[valueAt];
    if (typeof cell !== "number") return [];
    const name = formatCell(label.kind, row[labelAt] ?? null, lang, label.tag ?? null, view.tagLabels);
    return [{ label: name, value: cell }];
  });
  const ranked = chart.kind === "h_bar";
  return {
    kind: ranked ? ("hbar" as const) : ("bar" as const),
    rows: ranked ? all.slice(0, CHART_ROWS) : all,
    valueLabel: view.labels[valueAt] ?? value.key,
    formatValue: (v: number) => formatCell(value.kind, v, lang),
  };
}
