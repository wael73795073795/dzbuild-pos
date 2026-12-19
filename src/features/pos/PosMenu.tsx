import { CalendarCheck, Check, ChevronDown, LayoutGrid, List, Puzzle, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { visibleItems } from "@/app/nav";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useLogout } from "@/lib/ipc/auth";
import { usePriceLevels } from "@/lib/ipc/catalog";
import { useCloudStatus } from "@/lib/ipc/cloud";
import { usePackState } from "@/lib/ipc/pack-state";
import type { Permission, Session } from "@/lib/ipc/types";
import { localizedName } from "@/lib/names";
import {
  getAllRegisteredPlugins,
  PLUGINS_CHANGED_EVENT,
  resetPluginSettings,
} from "@/lib/plugins/host";
import { POS_MENU_ICONS_PLUGIN_ID, type PosMenuViewMode } from "@/lib/plugins/posMenuIconsPlugin";
import { useLang } from "@/lib/use-language";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

export const ATTENDANCE_MANAGE_PERMISSION = "staff.attendance.manage";

export function PosMenu({
  ctx,
  sessionProp,
  onClose,
}: {
  ctx?: PosContext;
  sessionProp?: Session;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const logout = useLogout();
  const levels = usePriceLevels();
  const cloudStatus = useCloudStatus().data;
  const packStateModules = usePackState().data?.modules;
  const priceLevelId = useCart((s) => s.priceLevelId);
  const docLang = useCart((s) => s.lang);
  const hasLines = useCart((s) => s.lines.length > 0);

  const activeSession = ctx?.session ?? sessionProp;
  const can = (permission: Permission) =>
    Boolean(activeSession?.permissions.includes(permission));
  const canAccessAttendanceInternal =
    can("settings.users") || can(ATTENDANCE_MANAGE_PERMISSION as Permission);

  const [menuPlugin, setMenuPlugin] = useState(() =>
    getAllRegisteredPlugins().find((p) => p.definition.id === POS_MENU_ICONS_PLUGIN_ID),
  );
  const [viewMenuOpen, setViewMenuOpen] = useState(false);

  const refreshMenuPlugin = useCallback(() => {
    setMenuPlugin(getAllRegisteredPlugins().find((p) => p.definition.id === POS_MENU_ICONS_PLUGIN_ID));
  }, []);

  useEffect(() => {
    window.addEventListener(PLUGINS_CHANGED_EVENT, refreshMenuPlugin);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, refreshMenuPlugin);
  }, [refreshMenuPlugin]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onClose]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  const baseModules = ctx?.modules ?? [];
  const activeModules = packStateModules && packStateModules.length > 0 ? packStateModules : baseModules;
  const railShortcuts = activeSession
    ? visibleItems(activeSession, activeModules, cloudStatus?.linked === true).filter((e) => e.path !== "/pos")
    : [];
  const viewMode: PosMenuViewMode =
    menuPlugin?.state.settings?.viewMode === "grid_lg" ||
    menuPlugin?.state.settings?.viewMode === "grid_xl" ||
    menuPlugin?.state.settings?.viewMode === "list"
      ? menuPlugin.state.settings.viewMode
      : "grid_md";

  const gridClass = useMemo(() => {
    if (viewMode === "list") return "flex flex-col gap-3";
    if (viewMode === "grid_xl") return "grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3";
    if (viewMode === "grid_lg") return "grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4";
    return "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5";
  }, [viewMode]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pos:menu.title")}
      style={{ direction: "ltr" }}
      className="fixed inset-0 z-50 flex h-dvh w-screen overflow-hidden bg-bg/95 text-ink backdrop-blur-sm"
    >
      <section dir={lang === "ar" ? "rtl" : "ltr"} className="flex min-w-0 flex-1 flex-col overflow-y-auto p-6">
        <div className="mb-5 flex items-center justify-between border-b border-line pb-3">
          <h2 className="text-lg font-bold">{t("nav:mainMenu")}</h2>
          <div className="relative flex items-center gap-2">
            <Button type="button" variant="outline" onClick={() => setViewMenuOpen((v) => !v)}>
              <LayoutGrid aria-hidden className="size-4" />
              <span>عرض</span>
              <ChevronDown aria-hidden className="size-4" />
            </Button>
            {viewMenuOpen ? (
              <div className="absolute end-0 top-full z-30 mt-1.5 w-48 rounded-control border border-line bg-surface p-1.5 shadow-xl">
                {(["grid_xl", "grid_lg", "grid_md", "list"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMenuOpen(false)}
                    className="flex w-full items-center justify-between rounded px-2.5 py-2 text-xs font-bold hover:bg-surface-2"
                  >
                    <span>{m}</span>
                    {viewMode === m ? <Check className="size-3.5 text-brand" /> : null}
                  </button>
                ))}
              </div>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (menuPlugin) resetPluginSettings(menuPlugin.definition.id);
                refreshMenuPlugin();
              }}
            >
              <RotateCcw aria-hidden className="size-4" />
              افتراضي
            </Button>
            <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
              ✕
            </Button>
          </div>
        </div>

        <div className={gridClass}>
          {railShortcuts.map((entry) => (
            <button
              key={entry.path}
              type="button"
              onClick={() => go(entry.path)}
              className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border border-line bg-surface p-4 text-center shadow-sm hover:bg-surface-2"
            >
              <entry.icon aria-hidden className="size-8 text-brand" />
              <span className="text-sm font-bold">{t(entry.labelKey)}</span>
            </button>
          ))}

          {canAccessAttendanceInternal ? (
            <button
              type="button"
              onClick={() => go("/staff")}
              className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border border-emerald-500/50 bg-emerald-500/10 p-4 text-center shadow-sm hover:bg-emerald-500/20"
            >
              <CalendarCheck aria-hidden className="size-8 text-emerald-600" />
              <span className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                قسم الحضور والانصراف
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => go("/plugins")}
            className="flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border border-line bg-surface p-4 text-center shadow-sm hover:bg-surface-2"
          >
            <Puzzle aria-hidden className="size-8 text-brand" />
            <span className="text-sm font-bold">الإضافات</span>
          </button>
        </div>
      </section>

      <aside dir={lang === "ar" ? "rtl" : "ltr"} className="flex w-96 shrink-0 flex-col gap-3 border-s border-line bg-surface p-5">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <h1 className="text-lg font-bold">{t("pos:menu.title")}</h1>
          <Button variant="ghost" onClick={onClose}>
            ✕
          </Button>
        </div>
        <NativeSelect
          value={priceLevelId ?? ""}
          onChange={(e) => useCart.getState().setPriceLevel(e.target.value || null)}
        >
          {(levels.data ?? [])
            .filter((l) => !l.archived)
            .map((l) => (
              <option key={l.id} value={l.isDefault ? "" : l.id}>
                {localizedName(l, lang)}
              </option>
            ))}
        </NativeSelect>
        <LanguageToggle value={docLang} onChange={(l) => useCart.getState().setLang(l)} />
        {ctx && hasLines ? (
          <Button variant="danger" onClick={() => void ctx.cancelSale().then(onClose)}>
            {t("pos:menu.cancelSale")}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={() => logout.mutate()}>
          {t("pos:menu.lock")}
        </Button>
      </aside>
    </div>
  );
}
