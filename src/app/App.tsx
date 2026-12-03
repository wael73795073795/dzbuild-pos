import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Outlet, useNavigate } from "react-router";
import { Splash } from "@/components/splash";
import { HelpHotkey } from "@/features/help/HelpHotkey";
import { LicenseBanner } from "@/features/license/LicenseBanner";
import type { CustomShortcutEntry } from "@/features/settings/KeysSettings";
import { UpdateReadyDialog } from "@/features/updates/UpdateReadyDialog";
import { useTillKeyMap } from "@/lib/ipc/privacy";
import type { Session } from "@/lib/ipc/types";
import { BackupAlerts } from "./BackupAlerts";
import { DemoRibbon } from "./DemoRibbon";
import { LanBanner } from "./LanBanner";
import { NavRail } from "./NavRail";
import { MainScroll } from "./ScrollToTop";
import { TopBar } from "./TopBar";

const CUSTOM_SHORTCUTS_STORAGE_KEY = "dzpos.custom.shortcuts.v1";
const CUSTOM_KEY_MAP_STORAGE_KEY = "dzpos.custom.keymap.v1";

const DEFAULT_SESSION = {
  userId: "",
  username: "",
  displayName: "",
  role: "cashier",
  roleId: "",
  roleNameAr: "",
  roleNameFr: "",
  permissions: [],
} as unknown as Session;

const ROUTE_ALIASES: Record<string, string> = {
  pos: "/pos",
  sale: "/pos",
  sales: "/sales",
  settings: "/settings",
  products: "/catalog/products",
  categories: "/catalog/categories",
  customers: "/customers",
  suppliers: "/suppliers",
  inventory: "/inventory",
  reports: "/reports",
};

export function formatShortcutFromEvent(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  const key = event.key;
  if (!key || ["Control", "Alt", "Shift", "Meta"].includes(key)) return "";
  const normalized = key.length === 1 ? key.toUpperCase() : key;
  if (!parts.includes(normalized)) parts.push(normalized);
  return parts.join("+");
}

function readCustomShortcutsList(): CustomShortcutEntry[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_SHORTCUTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CustomShortcutEntry => {
      if (!item || typeof item !== "object") return false;
      const entry = item as Record<string, unknown>;
      return (
        typeof entry.id === "string" &&
        typeof entry.label === "string" &&
        typeof entry.target === "string" &&
        typeof entry.key === "string" &&
        entry.key.trim().length > 0
      );
    });
  } catch {
    return [];
  }
}

function readStoredKeyMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEY_MAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) result[k] = v.trim();
    }
    return result;
  } catch {
    return {};
  }
}

function resolveRouteTarget(rawTarget: string): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/")) return trimmed;
  const normalized = trimmed.toLowerCase();
  return ROUTE_ALIASES[normalized] ?? null;
}

function safeNavigate(navigateFn: ReturnType<typeof useNavigate> | null, route: string) {
  if (!navigateFn) return;
  try {
    void navigateFn(route);
  } catch (err) {
    console.error("Shortcut navigation error:", err);
  }
}

function AppCustomShortcuts() {
  let navigate: ReturnType<typeof useNavigate> | null = null;
  try {
    navigate = useNavigate();
  } catch {
    navigate = null;
  }

  let tillMap: unknown = [];
  try {
    const result = useTillKeyMap();
    tillMap = result?.data ?? [];
  } catch {
    tillMap = [];
  }

  const [shortcuts, setShortcuts] = useState<CustomShortcutEntry[]>(() => readCustomShortcutsList());
  const [customKeyMap, setCustomKeyMap] = useState<Record<string, string>>(() => readStoredKeyMap());

  useEffect(() => {
    const syncShortcuts = () => setShortcuts(readCustomShortcutsList());
    const syncKeyMap = () => setCustomKeyMap(readStoredKeyMap());
    window.addEventListener("dzpos:custom-shortcuts-updated", syncShortcuts);
    window.addEventListener("dzpos:key-map-updated", syncKeyMap);
    window.addEventListener("storage", syncShortcuts);
    window.addEventListener("storage", syncKeyMap);
    return () => {
      window.removeEventListener("dzpos:custom-shortcuts-updated", syncShortcuts);
      window.removeEventListener("dzpos:key-map-updated", syncKeyMap);
      window.removeEventListener("storage", syncShortcuts);
      window.removeEventListener("storage", syncKeyMap);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const pressedKey = formatShortcutFromEvent(event);
      if (!pressedKey) return;

      const target = event.target as HTMLElement | null;
      const inEditable =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      const isFunctionOrEsc =
        event.key === "Escape" || /^F([1-9]|1[0-2])$/.test(event.key) || event.ctrlKey || event.altKey;
      if (inEditable && !isFunctionOrEsc) return;

      const matchedCustom = shortcuts.find(
        (item) => item.enabled !== false && item.key.toLowerCase() === pressedKey.toLowerCase(),
      );
      if (matchedCustom) {
        const route = resolveRouteTarget(matchedCustom.target);
        if (route) {
          event.preventDefault();
          safeNavigate(navigate, route);
          return;
        }
        event.preventDefault();
        window.dispatchEvent(
          new CustomEvent("dzpos:custom-shortcut", {
            detail: { target: matchedCustom.target, label: matchedCustom.label, key: pressedKey },
          }),
        );
        return;
      }

      const mappedAction = Object.entries(customKeyMap).find(
        ([, key]) => key.toLowerCase() === pressedKey.toLowerCase(),
      )?.[0];
      const safeTillMap = Array.isArray(tillMap) ? tillMap : [];
      const backendAction = safeTillMap.find(
        (entry) => Array.isArray(entry) && String(entry[1]).toLowerCase() === pressedKey.toLowerCase(),
      )?.[0];
      const actionName = mappedAction ?? (backendAction ? String(backendAction) : undefined);
      if (actionName && actionName in ROUTE_ALIASES) {
        const route = ROUTE_ALIASES[actionName];
        if (route) {
          event.preventDefault();
          safeNavigate(navigate, route);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [customKeyMap, navigate, shortcuts, tillMap]);

  return null;
}

export function App({ session }: { session?: Session } = {}) {
  const { t } = useTranslation();
  const activeSession = session ?? DEFAULT_SESSION;
  return (
    <div className="flex h-dvh bg-bg text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-surface focus:p-2"
      >
        {t("nav:skipToContent")}
      </a>
      <NavRail session={activeSession} />
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoRibbon />
        <LicenseBanner />
        <TopBar session={activeSession} />
        <BackupAlerts session={activeSession} />
        <LanBanner />
        <UpdateReadyDialog session={activeSession} />
        <HelpHotkey />
        <AppCustomShortcuts />
        <MainScroll />
        <main
          id="main"
          tabIndex={-1}
          className="min-h-0 flex-1 overflow-y-auto pb-[var(--osk-inset,0px)] outline-none"
        >
          <div className="max-w-[1280px] px-6 py-6">
            <Suspense fallback={<Splash inline />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
