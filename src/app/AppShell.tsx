import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useLocation, useNavigate } from "react-router";
import { Splash } from "@/components/splash";
import { HelpHotkey } from "@/features/help/HelpHotkey";
import { LicenseBanner } from "@/features/license/LicenseBanner";
import { PosMenu } from "@/features/pos/PosMenu";
import { UpdateReadyDialog } from "@/features/updates/UpdateReadyDialog";
import type { Session } from "@/lib/ipc/types";
import { BackupAlerts } from "./BackupAlerts";
import { DemoRibbon } from "./DemoRibbon";
import { LanBanner } from "./LanBanner";
import { NavRail } from "./NavRail";
import { MainScroll } from "./ScrollToTop";
import { TopBar } from "./TopBar";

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
        event.stopPropagation();
        setMenuOpen(true);
      }
    };

    // Use capture: true so browser/webview or child components cannot swallow Ctrl+B before AppShell sees it
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [menuOpen, navigate]);

  const openPosMenu = () => {
    setMenuOpen(true);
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
        <PosMenu sessionProp={session} onClose={() => setMenuOpen(false)} />
      ) : null}
    </div>
  );
}
