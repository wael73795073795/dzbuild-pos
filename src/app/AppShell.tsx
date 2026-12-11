import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation, useNavigate } from "react-router";
import { Splash } from "@/components/splash";
import { HelpHotkey } from "@/features/help/HelpHotkey";
import { LicenseBanner } from "@/features/license/LicenseBanner";
import { UpdateReadyDialog } from "@/features/updates/UpdateReadyDialog";
import type { Session } from "@/lib/ipc/types";
import { BackupAlerts } from "./BackupAlerts";
import { DemoRibbon } from "./DemoRibbon";
import { LanBanner } from "./LanBanner";
import { NavRail } from "./NavRail";
import { MainScroll } from "./ScrollToTop";
import { TopBar } from "./TopBar";

interface PosMenuEntry {
  key: string;
  label: string;
  subtitle: string;
  path: string;
}

const POS_MENU_ITEMS: PosMenuEntry[] = [
  { key: "pos", label: "شاشة البيع والكاشير (POS)", subtitle: "العودة الفورية لشاشة البيع", path: "/pos" },
  { key: "staff", label: "إدارة الموظفين والرواتب", subtitle: "ملفات الموظفين والحضور والسلف", path: "/staff" },
  { key: "reports", label: "التقارير والإحصائيات", subtitle: "تقارير المبيعات والسلف والورديات", path: "/reports" },
  { key: "customers", label: "العملاء والحسابات", subtitle: "سجل العملاء والأرصدة", path: "/customers" },
  { key: "settings", label: "الإعدادات والنظام", subtitle: "إعدادات البرنامج والطابعات والإضافات", path: "/settings" },
];

function isEditableOrModalTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[role="dialog"], [aria-modal="true"], [data-modal="true"]'));
}

function isPosQuickReturnShortcut(event: KeyboardEvent): boolean {
  if (!event.ctrlKey || event.altKey || event.metaKey) return false;
  // Physical 'B' key (KeyB / keyCode 66) works whether CapsLock/Shift is on or off,
  // and regardless of active keyboard layout (EN/AR: 'b', 'B', or 'لا' on KeyB).
  const keyLower = event.key.toLowerCase();
  return (
    event.code === "KeyB" ||
    event.keyCode === 66 ||
    keyLower === "b" ||
    event.key === "لا"
  );
}

export function AppShell({ session }: { session: Session }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Capture-phase Ctrl+B quick return to POS screen from anywhere (even inside inputs/dialogs)
      if (isPosQuickReturnShortcut(event)) {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        void navigate("/pos");
        return;
      }

      if (event.key === "Escape") {
        if (menuOpen) {
          event.preventDefault();
          event.stopPropagation();
          setMenuOpen(false);
          return;
        }
        if (isEditableOrModalTarget(event.target)) {
          return;
        }
        event.preventDefault();
        setSelectedIndex(0);
        setMenuOpen(true);
        return;
      }

      if (!menuOpen) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % POS_MENU_ITEMS.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + POS_MENU_ITEMS.length) % POS_MENU_ITEMS.length);
      } else if (event.key === "Enter") {
        const chosen = POS_MENU_ITEMS[selectedIndex] ?? POS_MENU_ITEMS[0];
        if (chosen) {
          event.preventDefault();
          setMenuOpen(false);
          void navigate(chosen.path);
        }
      }
    };

    // Use capture: true so browser/webview or child components cannot swallow Ctrl+B before AppShell sees it
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [menuOpen, navigate, selectedIndex]);

  const openPosMenu = () => {
    setSelectedIndex(0);
    setMenuOpen(true);
  };

  const navigateToItem = (path: string) => {
    setMenuOpen(false);
    void navigate(path);
  };

  return (
    <div className="flex h-dvh bg-bg text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-surface focus:p-2"
      >
        {t("nav:skipToContent")}
      </a>
      <NavRail session={session} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoRibbon />
        <LicenseBanner />
        <TopBar session={session} />
        <BackupAlerts session={session} />
        <LanBanner />
        <UpdateReadyDialog session={session} />
        <HelpHotkey />
        {/* back to the top on every page change, and the floating "back to top" button */}
        <MainScroll />
        {/* focusable (tabIndex -1) for the skip link and the "back to top" button, never in the Tab order */}
        <main
          id="main"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto pb-[var(--osk-inset,0px)] outline-none"
        >
          <div className="max-w-[1280px] px-6 py-6">
            {/* A back-office screen loads its chunk on first use: the rail and the top bar stay. */}
            <Suspense fallback={<Splash inline />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>

      {/* Global hotkey hook (Esc opens POS Menu on any screen; Ctrl+B jumps straight to /pos) */}
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        data-pos-menu-hotkey="Escape"
        onClick={openPosMenu}
        className="sr-only"
      />

      {menuOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="POS Menu"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-card border border-line bg-surface p-5 text-ink shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-lg font-bold">قائمة النظام السريعة (POS Menu)</h2>
                <p className="text-xs text-ink-2">
                  اضغط Esc للإغلاق أو الأسهم و Enter للانتقال السريع (Ctrl+B لشاشة البيع)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="rounded-control border border-line px-2.5 py-1 text-xs font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink"
              >
                Esc
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-2">
              {POS_MENU_ITEMS.map((item, idx) => {
                const active = idx === selectedIndex;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => navigateToItem(item.path)}
                    className={`flex w-full items-center justify-between rounded-control border px-3.5 py-2.5 text-start transition ${
                      active
                        ? "border-brand bg-brand/10 text-brand"
                        : "border-line bg-surface-2/60 text-ink hover:bg-surface-2"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-bold">{item.label}</div>
                      <div className="text-xs text-ink-2">{item.subtitle}</div>
                    </div>
                    <span className="text-xs font-bold opacity-80">↵</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
