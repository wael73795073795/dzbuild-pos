import { ArrowLeft, FileBarChart2, Lock } from "lucide-react";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  EMPLOYEE_SHIFT_STORAGE_KEY,
  getEmployeeShift,
  getEmployeeShiftLabel,
} from "@/lib/attendance";
import { useSession } from "@/lib/ipc/auth";
import { useStaff } from "@/lib/ipc/staff";
import type { Permission, StaffProfile } from "@/lib/ipc/types";
import { useErrorText } from "@/lib/use-error-text";

export const ATTENDANCE_MANAGE_PERMISSION = "staff.attendance.manage";

export function canManageAttendance(permissions: readonly Permission[] | undefined): boolean {
  if (!permissions) return false;
  return permissions.includes("settings.users") || permissions.includes(ATTENDANCE_MANAGE_PERMISSION as Permission);
}

export function SuperStaffPage({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const navigate = useNavigate();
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

  if (!canManageAttendance(session.data.permissions)) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <Card className="border-danger/40 bg-danger-soft/20">
          <div className="flex items-center gap-3 text-danger">
            <Lock aria-hidden className="size-6 shrink-0" />
            <div>
              <h1 className="text-xl font-bold">غير مسموح — صلاحية الحضور والانصراف مطلوبة</h1>
              <p className="text-sm text-ink-2">
                الدخول والتعديل الداخلي على قسم الحضور والانصراف مقصور على المالك أو من مُنح الصلاحية.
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
    <SuperEmployeeFile
      key={employee.userId}
      employee={employee}
      back={back}
      onOpenReports={() => void navigate("/reports/advances")}
    />
  );
}

function SuperEmployeeFile({
  employee,
  back,
  onOpenReports,
}: {
  employee: StaffProfile;
  back: ReactNode;
  onOpenReports: () => void;
}) {
  const { t } = useTranslation();
  const shift = getEmployeeShift(employee.userId);

  return (
    <div className="flex flex-col gap-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {back}
        <Button type="button" variant="primary" onClick={onOpenReports}>
          <FileBarChart2 aria-hidden className="size-4" />
          <span>التقارير المتعددة (SuperReportView)</span>
        </Button>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={employee.displayName} userId={employee.userId} size="lg" />
          <div className="flex flex-col gap-2">
            <h1 className="flex flex-wrap items-center gap-3 text-3xl font-bold">
              {employee.displayName}
              {employee.active ? null : <Badge>{t("staff:inactive")}</Badge>}
              <Badge tone={shift === "morning" ? "ok" : "warn"}>
                {getEmployeeShiftLabel(shift)}
              </Badge>
            </h1>
            <p className="text-ink-2">{employee.roleName}</p>
          </div>
        </div>
      </header>

      <Card className="text-xs text-ink-2">
        مفتاح مزامنة الوردية الموحّد: <code dir="ltr">{EMPLOYEE_SHIFT_STORAGE_KEY}</code>
      </Card>
    </div>
  );
}
