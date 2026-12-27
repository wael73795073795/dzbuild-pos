import {
  Check,
  ChevronDown,
  ImagePlus,
  LayoutGrid,
  List,
  Maximize2,
  Minimize2,
  Plus,
  Puzzle,
  RotateCcw,
} from "lucide-react";
import {
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { ariaKey, keyLabel } from "@/lib/key-map";
import { localizedName } from "@/lib/names";
import {
  getAllRegisteredPlugins,
  hasPluginPermission,
  PLUGINS_CHANGED_EVENT,
  resetPluginSettings,
  updatePluginSettings,
} from "@/lib/plugins/host";
import { POS_MENU_ICONS_PLUGIN_ID, type PosMenuViewMode } from "@/lib/plugins/posMenuIconsPlugin";
import type { RegisteredPlugin } from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

export const POS_MENU_ICONS_PERMISSION = "pos.menu.icons.customize";

export type PosCardShape = "auto" | "square" | "circle";

export interface PosCardOverride {
  customIconDataUrl?: string | null;
  shape?: PosCardShape;
  scalePercent?: number;
  minHeightPx?: number;
  fillCard?: boolean;
  posX?: number;
  posY?: number;
}

export interface PosMenuIconsPluginSettings {
  orderKeys: string[];
  cardOverrides: Record<string, PosCardOverride>;
  defaultShape: PosCardShape;
  defaultScalePercent: number;
  viewMode: PosMenuViewMode;
  pinned: boolean;
}

interface CardPalette {
  iconBg: string;
  iconColor: string;
  cardStyle: string;
}

const CARD_PALETTES: readonly CardPalette[] = [
  {
    iconBg: "rgba(56, 189, 248, 0.22)",
    iconColor: "#38bdf8",
    cardStyle: "linear-gradient(135deg, rgba(14, 165, 233, 0.16), rgba(14, 165, 233, 0.04))",
  },
  {
    iconBg: "rgba(52, 211, 153, 0.22)",
    iconColor: "#34d399",
    cardStyle: "linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(16, 185, 129, 0.04))",
  },
  {
    iconBg: "rgba(251, 191, 36, 0.22)",
    iconColor: "#fbbf24",
    cardStyle: "linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(245, 158, 11, 0.04))",
  },
  {
    iconBg: "rgba(167, 139, 250, 0.22)",
    iconColor: "#a78bfa",
    cardStyle: "linear-gradient(135deg, rgba(139, 92, 246, 0.16), rgba(139, 92, 246, 0.04))",
  },
  {
    iconBg: "rgba(251, 113, 133, 0.22)",
    iconColor: "#fb7185",
    cardStyle: "linear-gradient(135deg, rgba(244, 63, 94, 0.16), rgba(244, 63, 94, 0.04))",
  },
  {
    iconBg: "rgba(34, 211, 238, 0.22)",
    iconColor: "#22d3ee",
    cardStyle: "linear-gradient(135deg, rgba(6, 182, 212, 0.16), rgba(6, 182, 212, 0.04))",
  },
  {
    iconBg: "rgba(163, 230, 53, 0.22)",
    iconColor: "#a3e635",
    cardStyle: "linear-gradient(135deg, rgba(132, 204, 22, 0.16), rgba(132, 204, 22, 0.04))",
  },
  {
    iconBg: "rgba(232, 121, 249, 0.22)",
    iconColor: "#e879f9",
    cardStyle: "linear-gradient(135deg, rgba(217, 70, 239, 0.16), rgba(217, 70, 239, 0.04))",
  },
  {
    iconBg: "rgba(251, 146, 60, 0.22)",
    iconColor: "#fb923c",
    cardStyle: "linear-gradient(135deg, rgba(249, 115, 22, 0.16), rgba(249, 115, 22, 0.04))",
  },
  {
    iconBg: "rgba(45, 212, 191, 0.22)",
    iconColor: "#2dd4bf",
    cardStyle: "linear-gradient(135deg, rgba(20, 184, 166, 0.16), rgba(20, 184, 166, 0.04))",
  },
  {
    iconBg: "rgba(129, 140, 248, 0.22)",
    iconColor: "#818cf8",
    cardStyle: "linear-gradient(135deg, rgba(99, 102, 241, 0.16), rgba(99, 102, 241, 0.04))",
  },
  {
    iconBg: "rgba(244, 114, 182, 0.22)",
    iconColor: "#f472b6",
    cardStyle: "linear-gradient(135deg, rgba(236, 72, 153, 0.16), rgba(236, 72, 153, 0.04))",
  },
];

const FALLBACK_PALETTE: CardPalette = CARD_PALETTES[0] ?? {
  iconBg: "rgba(56, 189, 248, 0.22)",
  iconColor: "#38bdf8",
  cardStyle: "linear-gradient(135deg, rgba(14, 165, 233, 0.16), rgba(14, 165, 233, 0.04))",
};

const PLUGINS_CARD_PALETTE: CardPalette = {
  iconBg: "rgba(45, 212, 191, 0.22)",
  iconColor: "#2dd4bf",
  cardStyle: "linear-gradient(135deg, rgba(20, 184, 166, 0.18), rgba(20, 184, 166, 0.05))",
};

function parseMenuPluginSettings(plugin: RegisteredPlugin | undefined): PosMenuIconsPluginSettings {
  const s = plugin?.state.settings ?? {};
  const orderKeys = Array.isArray(s.orderKeys)
    ? s.orderKeys.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
    : [];
  const rawOverrides =
    s.cardOverrides && typeof s.cardOverrides === "object"
      ? (s.cardOverrides as Record<string, unknown>)
      : {};
  const cardOverrides: Record<string, PosCardOverride> = {};
  for (const [key, val] of Object.entries(rawOverrides)) {
    if (!val || typeof val !== "object") continue;
    const obj = val as Record<string, unknown>;
    cardOverrides[key] = {
      customIconDataUrl:
        typeof obj.customIconDataUrl === "string" && obj.customIconDataUrl.trim()
          ? obj.customIconDataUrl.trim()
          : null,
      shape:
        obj.shape === "square" || obj.shape === "circle" || obj.shape === "auto"
          ? obj.shape
          : undefined,
      scalePercent:
        typeof obj.scalePercent === "number" && Number.isFinite(obj.scalePercent)
          ? Math.max(60, Math.min(220, Math.round(obj.scalePercent)))
          : undefined,
      minHeightPx:
        typeof obj.minHeightPx === "number" && Number.isFinite(obj.minHeightPx)
          ? Math.max(96, Math.min(360, Math.round(obj.minHeightPx)))
          : undefined,
      fillCard: typeof obj.fillCard === "boolean" ? obj.fillCard : false,
      posX: typeof obj.posX === "number" && Number.isFinite(obj.posX) ? Math.round(obj.posX) : 0,
      posY: typeof obj.posY === "number" && Number.isFinite(obj.posY) ? Math.round(obj.posY) : 0,
    };
  }

  const defaultShape: PosCardShape =
    s.defaultShape === "square" || s.defaultShape === "circle" || s.defaultShape === "auto"
      ? s.defaultShape
      : "auto";
  const defaultScalePercent =
    typeof s.defaultScalePercent === "number" && Number.isFinite(s.defaultScalePercent)
      ? Math.max(60, Math.min(220, Math.round(s.defaultScalePercent)))
      : 100;
  const viewMode: PosMenuViewMode =
    s.viewMode === "grid_lg" || s.viewMode === "grid_xl" || s.viewMode === "list"
      ? s.viewMode
      : "grid_md";
  const pinned = Boolean(s.pinned);

  return {
    orderKeys,
    cardOverrides,
    defaultShape,
    defaultScalePercent,
    viewMode,
    pinned,
  };
}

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
  const exchanging = useCart((s) => s.exchange !== null);

  const activeSession = ctx?.session ?? sessionProp;
  const can = (permission: Permission) =>
    Boolean(activeSession?.permissions.includes(permission));
  const [confirmCancel, setConfirmCancel] = useState(false);

  const [menuPlugin, setMenuPlugin] = useState<RegisteredPlugin | undefined>(() =>
    getAllRegisteredPlugins().find((p) => p.definition.id === POS_MENU_ICONS_PLUGIN_ID),
  );
  const [editingCardKey, setEditingCardKey] = useState<string | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [plusSlotsCount, setPlusSlotsCount] = useState(1);
  const [pickerSlotIndex, setPickerSlotIndex] = useState<number | null>(null);
  const iconFileInputRef = useRef<HTMLInputElement | null>(null);

  const dragCardRef = useRef<{
    cardKey: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [liveOffsets, setLiveOffsets] = useState<Record<string, { x: number; y: number }>>({});

  const refreshMenuPlugin = useCallback(() => {
    const found = getAllRegisteredPlugins().find((p) => p.definition.id === POS_MENU_ICONS_PLUGIN_ID);
    setMenuPlugin(found);
  }, []);

  useEffect(() => {
    const onChanged = () => refreshMenuPlugin();
    window.addEventListener(PLUGINS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PLUGINS_CHANGED_EVENT, onChanged);
  }, [refreshMenuPlugin]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (pickerSlotIndex !== null) {
          setPickerSlotIndex(null);
          return;
        }
        if (viewMenuOpen) {
          setViewMenuOpen(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onClose, pickerSlotIndex, viewMenuOpen]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  const item = "justify-start";
  const baseModules = ctx?.modules ?? [];
  const on = (moduleName: string) =>
    baseModules.includes(moduleName as (typeof baseModules)[number]);
  const activeModules =
    packStateModules && packStateModules.length > 0 ? packStateModules : baseModules;
  const railShortcuts = activeSession
    ? visibleItems(activeSession, activeModules, cloudStatus?.linked === true)
    : [];
  const unseenOrders = cloudStatus?.unseenOrders ?? 0;
  const pluginsLabel = "الإضافات";

  const canCustomizeMenu = hasPluginPermission(activeSession, POS_MENU_ICONS_PERMISSION);
  const isPluginActive = Boolean(menuPlugin?.state.enabled) && canCustomizeMenu;
  const pluginCfg = useMemo(() => parseMenuPluginSettings(menuPlugin), [menuPlugin]);

  const orderedShortcuts = useMemo(() => {
    const baseList = railShortcuts.filter((entry) => entry.path !== "/pos");
    const allByPath = new Map(railShortcuts.map((entry) => [entry.path, entry]));
    if (!isPluginActive || pluginCfg.orderKeys.length === 0) {
      return baseList;
    }
    const ordered: typeof railShortcuts = [];
    const seen = new Set<string>();
    for (const key of pluginCfg.orderKeys) {
      const hit = allByPath.get(key);
      if (hit && !seen.has(hit.path)) {
        ordered.push(hit);
        seen.add(hit.path);
      }
    }
    for (const rest of baseList) {
      if (!seen.has(rest.path)) {
        ordered.push(rest);
        seen.add(rest.path);
      }
    }
    return ordered;
  }, [isPluginActive, pluginCfg.orderKeys, railShortcuts]);

  const persistSettings = (next: PosMenuIconsPluginSettings) => {
    if (!menuPlugin) return;
    updatePluginSettings(menuPlugin.definition.id, {
      orderKeys: next.orderKeys,
      cardOverrides: next.cardOverrides,
      defaultShape: next.defaultShape,
      defaultScalePercent: next.defaultScalePercent,
      viewMode: next.viewMode,
      pinned: next.pinned,
    });
    refreshMenuPlugin();
  };

  const handleTriggerIconPick = (cardKey: string) => {
    setEditingCardKey(cardKey);
    iconFileInputRef.current?.click();
  };

  const handleIconFileSelected = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetKey = editingCardKey;
    e.target.value = "";
    if (!file || !targetKey) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const resolvedDataUrl =
        file.type === "image/svg+xml" && !reader.result.startsWith("data:image/svg+xml")
          ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(reader.result)))}`
          : reader.result;
      const prevOverride = pluginCfg.cardOverrides[targetKey] ?? {};
      persistSettings({
        ...pluginCfg,
        cardOverrides: {
          ...pluginCfg.cardOverrides,
          [targetKey]: {
            ...prevOverride,
            customIconDataUrl: resolvedDataUrl,
          },
        },
        pinned: false,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleCardShapeChange = (cardKey: string, shape: PosCardShape) => {
    const prevOverride = pluginCfg.cardOverrides[cardKey] ?? {};
    persistSettings({
      ...pluginCfg,
      cardOverrides: {
        ...pluginCfg.cardOverrides,
        [cardKey]: {
          ...prevOverride,
          shape,
        },
      },
      pinned: false,
    });
  };

  const handleCardScaleChange = (cardKey: string, scalePercent: number) => {
    const prevOverride = pluginCfg.cardOverrides[cardKey] ?? {};
    const clamped = Math.max(60, Math.min(220, scalePercent));
    persistSettings({
      ...pluginCfg,
      cardOverrides: {
        ...pluginCfg.cardOverrides,
        [cardKey]: {
          ...prevOverride,
          scalePercent: clamped,
          minHeightPx: Math.max(128, Math.round((136 * clamped) / 100)),
        },
      },
      pinned: false,
    });
  };

  const handleToggleFillCard = (cardKey: string) => {
    const prevOverride = pluginCfg.cardOverrides[cardKey] ?? {};
    persistSettings({
      ...pluginCfg,
      cardOverrides: {
        ...pluginCfg.cardOverrides,
        [cardKey]: {
          ...prevOverride,
          fillCard: !prevOverride.fillCard,
        },
      },
      pinned: false,
    });
  };

  const handleViewModeChange = (mode: PosMenuViewMode) => {
    const nextScale =
      mode === "grid_xl" ? 130 : mode === "grid_lg" ? 115 : 100;
    persistSettings({
      ...pluginCfg,
      viewMode: mode,
      defaultScalePercent: nextScale,
      pinned: false,
    });
    setViewMenuOpen(false);
  };

  const handleSelectSectionForPlus = (routePath: string, slotIdx: number) => {
    const currentOrder =
      pluginCfg.orderKeys.length > 0
        ? [...pluginCfg.orderKeys]
        : orderedShortcuts.map((e) => e.path);
    if (!currentOrder.includes(routePath)) {
      currentOrder.push(routePath);
    }
    persistSettings({
      ...pluginCfg,
      orderKeys: currentOrder,
      pinned: false,
    });
    setPickerSlotIndex(null);
    setPlusSlotsCount((prev) => Math.max(prev, slotIdx + 2));
  };

  const handlePinCurrentLayout = () => {
    const currentOrder = orderedShortcuts.map((e) => e.path);
    persistSettings({
      ...pluginCfg,
      orderKeys: currentOrder,
      pinned: true,
    });
    setEditingCardKey(null);
  };

  const handleResetToDefault = () => {
    if (!menuPlugin) return;
    resetPluginSettings(menuPlugin.definition.id);
    setLiveOffsets({});
    setEditingCardKey(null);
    setPlusSlotsCount(1);
    refreshMenuPlugin();
  };

  const onCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>, cardKey: string) => {
    if (!isPluginActive) return;
    const target = e.target as HTMLElement;
    if (target.closest("button, select, input")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const saved = pluginCfg.cardOverrides[cardKey];
    const current = liveOffsets[cardKey] ?? { x: saved?.posX ?? 0, y: saved?.posY ?? 0 };
    dragCardRef.current = {
      cardKey,
      startX: e.clientX,
      startY: e.clientY,
      origX: current.x,
      origY: current.y,
    };
  };

  const onCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>, cardKey: string) => {
    const st = dragCardRef.current;
    if (!st || st.cardKey !== cardKey) return;
    const dx = Math.round(e.clientX - st.startX);
    const dy = Math.round(e.clientY - st.startY);
    setLiveOffsets((prev) => ({
      ...prev,
      [cardKey]: { x: st.origX + dx, y: st.origY + dy },
    }));
  };

  const onCardPointerUp = (e: ReactPointerEvent<HTMLDivElement>, cardKey: string) => {
    const st = dragCardRef.current;
    if (!st || st.cardKey !== cardKey) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const finalPos = liveOffsets[cardKey] ?? { x: st.origX, y: st.origY };
    dragCardRef.current = null;
    const prevOverride = pluginCfg.cardOverrides[cardKey] ?? {};
    persistSettings({
      ...pluginCfg,
      cardOverrides: {
        ...pluginCfg.cardOverrides,
        [cardKey]: {
          ...prevOverride,
          posX: finalPos.x,
          posY: finalPos.y,
        },
      },
      pinned: false,
    });
  };

  const containerLayoutClass =
    isPluginActive && pluginCfg.viewMode === "list"
      ? "flex flex-col gap-3"
      : isPluginActive && pluginCfg.viewMode === "grid_xl"
        ? "grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-3"
        : isPluginActive && pluginCfg.viewMode === "grid_lg"
          ? "grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4"
          : "grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pos:menu.title")}
      style={{ direction: "ltr" }}
      className="fixed inset-0 z-50 flex h-dvh w-screen overflow-hidden bg-bg/95 text-ink backdrop-blur-sm"
    >
      <input
        ref={iconFileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleIconFileSelected}
      />

      <section
        dir={lang === "ar" ? "rtl" : "ltr"}
        aria-label={t("nav:mainMenu")}
        className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-bg p-6"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h2 className="text-lg font-bold text-ink">{t("nav:mainMenu")}</h2>
          <div className="relative flex flex-wrap items-center gap-2">
            {isPluginActive ? (
              <>
                <div className="relative">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setViewMenuOpen((prev) => !prev)}
                  >
                    <LayoutGrid aria-hidden className="size-4" />
                    <span>عرض</span>
                    <ChevronDown aria-hidden className="size-4" />
                  </Button>
                  {viewMenuOpen ? (
                    <div className="absolute end-0 top-full z-30 mt-1.5 w-52 rounded-control border border-line bg-surface p-1.5 shadow-xl">
                      <button
                        type="button"
                        onClick={() => handleViewModeChange("grid_xl")}
                        className="flex w-full items-center justify-between rounded px-2.5 py-2 text-start text-xs font-bold hover:bg-surface-2"
                      >
                        <span>كبير جداً (Extra Large)</span>
                        {pluginCfg.viewMode === "grid_xl" ? <Check className="size-3.5 text-brand" /> : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleViewModeChange("grid_lg")}
                        className="flex w-full items-center justify-between rounded px-2.5 py-2 text-start text-xs font-bold hover:bg-surface-2"
                      >
                        <span>كبير (Large)</span>
                        {pluginCfg.viewMode === "grid_lg" ? <Check className="size-3.5 text-brand" /> : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleViewModeChange("grid_md")}
                        className="flex w-full items-center justify-between rounded px-2.5 py-2 text-start text-xs font-bold hover:bg-surface-2"
                      >
                        <span>متوسط (Medium)</span>
                        {pluginCfg.viewMode === "grid_md" ? <Check className="size-3.5 text-brand" /> : null}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleViewModeChange("list")}
                        className="flex w-full items-center justify-between rounded px-2.5 py-2 text-start text-xs font-bold hover:bg-surface-2"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <List className="size-3.5" />
                          قائمة (List)
                        </span>
                        {pluginCfg.viewMode === "list" ? <Check className="size-3.5 text-brand" /> : null}
                      </button>
                    </div>
                  ) : null}
                </div>
                <Button type="button" variant="primary" onClick={handlePinCurrentLayout}>
                  <Check aria-hidden className="size-4" />
                  تثبيت الوضع الحالي
                </Button>
                <Button type="button" variant="outline" onClick={handleResetToDefault}>
                  <RotateCcw aria-hidden className="size-4" />
                  افتراضي
                </Button>
              </>
            ) : null}
            <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
              ✕
            </Button>
          </div>
        </div>

        <div className={containerLayoutClass}>
          {orderedShortcuts.map((entry, idx) => {
            const label = t(entry.labelKey);
            const palette = CARD_PALETTES[idx % CARD_PALETTES.length] ?? FALLBACK_PALETTE;
            const badge = entry.path === "/orders" && unseenOrders > 0;
            const override = isPluginActive ? pluginCfg.cardOverrides[entry.path] : undefined;
            const effectiveShape: PosCardShape = isPluginActive
              ? (override?.shape ?? pluginCfg.defaultShape)
              : "auto";
            const effectiveScale = isPluginActive
              ? (override?.scalePercent ?? pluginCfg.defaultScalePercent)
              : 100;
            const fillCard = Boolean(isPluginActive && override?.fillCard);
            const customIconUrl = isPluginActive ? override?.customIconDataUrl : null;
            const posOffset = isPluginActive
              ? (liveOffsets[entry.path] ?? { x: override?.posX ?? 0, y: override?.posY ?? 0 })
              : { x: 0, y: 0 };
            const cardMinH =
              isPluginActive && override?.minHeightPx
                ? override.minHeightPx
                : Math.max(128, Math.round((132 * effectiveScale) / 100));

            const iconShapeClass =
              effectiveShape === "circle"
                ? "rounded-full"
                : effectiveShape === "square"
                  ? "rounded-md"
                  : "rounded-2xl";

            const cardShapeClass =
              effectiveShape === "circle"
                ? "rounded-3xl"
                : effectiveShape === "square"
                  ? "rounded-md"
                  : "rounded-control";

            return (
              <div
                key={entry.path}
                onPointerDown={(e) => onCardPointerDown(e, entry.path)}
                onPointerMove={(e) => onCardPointerMove(e, entry.path)}
                onPointerUp={(e) => onCardPointerUp(e, entry.path)}
                onPointerCancel={(e) => onCardPointerUp(e, entry.path)}
                style={{
                  transform:
                    posOffset.x !== 0 || posOffset.y !== 0
                      ? `translate3d(${posOffset.x}px, ${posOffset.y}px, 0)`
                      : undefined,
                  touchAction: isPluginActive ? "none" : undefined,
                }}
                className={`flex flex-col gap-1.5 ${isPluginActive ? "cursor-grab select-none active:cursor-grabbing" : ""}`}
              >
                <button
                  type="button"
                  onClick={() => go(entry.path)}
                  title={label}
                  style={{
                    backgroundImage: fillCard ? undefined : palette.cardStyle,
                    borderColor: `${palette.iconColor}55`,
                    minHeight: `${cardMinH}px`,
                  }}
                  className={`group relative flex w-full ${
                    isPluginActive && pluginCfg.viewMode === "list"
                      ? "flex-row items-center justify-start gap-4 px-5 py-3 text-start"
                      : "flex-col items-center justify-center gap-3 text-center"
                  } ${fillCard ? "overflow-hidden p-0" : "p-4"} border bg-surface shadow-sm transition-colors hover:bg-surface-2/80 ${cardShapeClass}`}
                >
                  {fillCard && customIconUrl ? (
                    <>
                      <img
                        src={customIconUrl}
                        alt={label}
                        className="h-full w-full object-cover"
                        style={{ minHeight: `${cardMinH}px` }}
                      />
                      <span className="absolute inset-x-0 bottom-0 bg-black/65 px-2 py-1 text-center text-xs font-bold text-white">
                        {label}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        style={{
                          backgroundColor: palette.iconBg,
                          color: palette.iconColor,
                        }}
                        className={`flex size-14 shrink-0 items-center justify-center overflow-hidden transition-transform group-hover:scale-105 ${iconShapeClass}`}
                      >
                        {customIconUrl ? (
                          <img
                            src={customIconUrl}
                            alt={label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Suspense fallback={<span aria-hidden className="size-8" />}>
                            <entry.icon
                              aria-hidden
                              style={{ color: palette.iconColor }}
                              className="size-8"
                            />
                          </Suspense>
                        )}
                      </span>
                      <span className="text-sm font-bold leading-snug text-ink">{label}</span>
                    </>
                  )}
                  {badge ? (
                    <span className="absolute end-2.5 top-2.5 min-w-6 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-surface tabular-nums">
                      <bdi dir="ltr">{unseenOrders}</bdi>
                    </span>
                  ) : null}
                </button>

                {isPluginActive ? (
                  <div className="flex flex-col gap-1 rounded border border-line bg-surface p-1.5 text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => handleTriggerIconPick(entry.path)}
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-surface-2 px-1.5 py-1 font-bold text-ink hover:opacity-90"
                      >
                        <ImagePlus aria-hidden className="size-3.5" />
                        <span>تغيير الأيقونة</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleFillCard(entry.path)}
                        title="ملء الكارت بالكامل"
                        aria-label="ملء الكارت بالكامل"
                        className={`rounded border px-1.5 py-1 text-[11px] font-bold ${
                          fillCard
                            ? "border-brand bg-brand/15 text-brand"
                            : "border-line text-ink hover:bg-surface-2"
                        }`}
                      >
                        ملء
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCardScaleChange(entry.path, effectiveScale + 15)}
                        title="تكبير الكارت"
                        aria-label="تكبير الكارت"
                        className="rounded border border-line p-1 text-ink hover:bg-surface-2"
                      >
                        <Maximize2 aria-hidden className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCardScaleChange(entry.path, effectiveScale - 15)}
                        title="تصغير الكارت"
                        aria-label="تصغير الكارت"
                        className="rounded border border-line p-1 text-ink hover:bg-surface-2"
                      >
                        <Minimize2 aria-hidden className="size-3" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <select
                        value={effectiveShape}
                        onChange={(e) =>
                          handleCardShapeChange(entry.path, e.target.value as PosCardShape)
                        }
                        className="w-1/2 rounded border border-line bg-surface px-1 py-0.5 text-[11px] text-ink"
                      >
                        <option value="auto">تلقائي</option>
                        <option value="square">مربع</option>
                        <option value="circle">دائري</option>
                      </select>
                      <input
                        type="number"
                        min={60}
                        max={220}
                        value={effectiveScale}
                        onChange={(e) =>
                          handleCardScaleChange(entry.path, Number(e.target.value) || 100)
                        }
                        className="w-1/2 rounded border border-line bg-surface px-1 py-0.5 text-[11px] text-ink"
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}

          {isPluginActive
            ? Array.from({ length: plusSlotsCount }).map((_, slotIdx) => {
                const isOddSlot = slotIdx % 2 === 1;
                return (
                  <button
                    key={`pos-plus-slot-${slotIdx}`}
                    type="button"
                    onClick={() => setPickerSlotIndex(slotIdx)}
                    aria-label="إضافة قسم جديد"
                    className={`group flex min-h-32 flex-col items-center justify-center gap-2 rounded-control border-2 border-dashed p-4 text-center transition ${
                      isOddSlot
                        ? "border-emerald-500/70 bg-emerald-500/5 text-emerald-600 hover:bg-emerald-500/15"
                        : "border-brand/70 bg-brand/5 text-brand hover:bg-brand/15"
                    }`}
                  >
                    <span className="flex size-12 items-center justify-center rounded-full bg-current/15">
                      <Plus aria-hidden className="size-7" />
                    </span>
                    <span className="text-xs font-bold">
                      {isOddSlot ? `إضافة قسم إضافي #${slotIdx + 1}` : "إضافة قسم جديد"}
                    </span>
                  </button>
                );
              })
            : null}

          <button
            type="button"
            onClick={() => go("/staff-attendance")}
            title="حضور وانصراف الموظفين"
            className="group relative flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border border-emerald-400/40 bg-surface p-4 text-center shadow-sm transition-transform hover:scale-[1.03]"
          >
            <span className="flex size-14 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-400 transition-transform group-hover:scale-110">
              <Puzzle aria-hidden className="size-8" />
            </span>
            <span className="text-sm font-bold leading-snug text-ink">حضور وانصراف الموظفين</span>
          </button>

          <button
            type="button"
            onClick={() => go("/plugins")}
            title={pluginsLabel}
            style={{
              backgroundImage: PLUGINS_CARD_PALETTE.cardStyle,
              borderColor: `${PLUGINS_CARD_PALETTE.iconColor}55`,
            }}
            className="group relative flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border bg-surface p-4 text-center shadow-sm transition-transform hover:scale-[1.03]"
          >
            <span
              style={{
                backgroundColor: PLUGINS_CARD_PALETTE.iconBg,
                color: PLUGINS_CARD_PALETTE.iconColor,
              }}
              className="flex size-14 items-center justify-center rounded-2xl transition-transform group-hover:scale-110"
            >
              <Puzzle
                aria-hidden
                style={{ color: PLUGINS_CARD_PALETTE.iconColor }}
                className="size-8"
              />
            </span>
            <span className="text-sm font-bold leading-snug text-ink">{pluginsLabel}</span>
          </button>
        </div>

        {pickerSlotIndex !== null ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="اختيار قسم البرنامج"
            className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
            onClick={() => setPickerSlotIndex(null)}
          >
            <div
              dir={lang === "ar" ? "rtl" : "ltr"}
              className="w-full max-w-lg rounded-card border border-line bg-surface p-5 text-ink shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h3 className="text-base font-bold">اختر قسماً لإضافته وربطه بمساره</h3>
                <Button type="button" variant="ghost" onClick={() => setPickerSlotIndex(null)}>
                  ✕
                </Button>
              </div>
              <div className="mt-3 grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                {railShortcuts.map((sec) => (
                  <button
                    key={sec.path}
                    type="button"
                    onClick={() => handleSelectSectionForPlus(sec.path, pickerSlotIndex)}
                    className="flex items-center justify-between rounded-control border border-line bg-surface-2/60 px-3 py-2.5 text-start text-sm font-bold hover:border-brand hover:bg-brand/10"
                  >
                    <span>{t(sec.labelKey)}</span>
                    <span className="text-xs text-ink-2" dir="ltr">
                      {sec.path}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </section>

      <div
        aria-hidden="true"
        className="w-1 shrink-0 bg-gradient-to-b from-brand/50 via-line to-brand/50"
      />

      <aside
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="flex w-96 max-w-[42vw] shrink-0 flex-col overflow-y-auto bg-surface p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
          <h1 className="text-lg font-bold text-ink">{t("pos:menu.title")}</h1>
          <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
            ✕
          </Button>
        </div>

        <div className="flex flex-col gap-3">
          {ctx ? (
            <>
              <Button className={item} onClick={() => ctx.open({ kind: "openItem" })}>
                {t("pos:menu.openItem")}
              </Button>
              {can("sales.create") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "quote" })}
                  shortcut="Control+D"
                  shortcutLabel={t("common:keys.ctrlD")}
                >
                  {t("billing:offer.menu")}
                </Button>
              ) : null}
              {on("instalments") && can("sales.create") ? (
                <Button className={item} disabled={exchanging} onClick={() => ctx.open({ kind: "instalment" })}>
                  {t("pos:menu.instalment")}
                </Button>
              ) : null}
              {on("orders") && can("documents.quote") ? (
                <Button
                  className={item}
                  disabled={!hasLines || exchanging}
                  onClick={() => ctx.open({ kind: "order" })}
                >
                  {t("pos:menu.order")}
                </Button>
              ) : null}
              {on("gift_vouchers") && can("sales.create") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "giftVoucher" })}
                  shortcut={ariaKey(ctx.keys.gift_voucher)}
                  shortcutLabel={keyLabel(ctx.keys.gift_voucher, t)}
                >
                  {t("pos:menu.giftVoucher")}
                </Button>
              ) : null}
              {on("flexy") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "pack", view: { kind: "flexy" } })}
                  shortcut={ariaKey(ctx.keys.flexy)}
                  shortcutLabel={keyLabel(ctx.keys.flexy, t)}
                >
                  {t("pos:menu.flexy")}
                </Button>
              ) : null}
              {on("department_keys") ? (
                <Button
                  className={item}
                  onClick={() => {
                    ctx.toggleDepartments();
                    onClose();
                  }}
                  shortcut={ariaKey(ctx.keys.department_keys)}
                  shortcutLabel={keyLabel(ctx.keys.department_keys, t)}
                >
                  {t("pos:menu.departments")}
                </Button>
              ) : null}
              {on("delivery_rounds") ? (
                <Button className={item} onClick={() => ctx.open({ kind: "pack", view: { kind: "van" } })}>
                  {t("pos:menu.van")}
                </Button>
              ) : null}
              <Button
                className={item}
                onClick={() => ctx.open({ kind: "price" })}
                shortcut={ariaKey(ctx.keys.price_check)}
                shortcutLabel={keyLabel(ctx.keys.price_check, t)}
              >
                {t("pos:menu.priceCheck")}
              </Button>
              <Button
                className={item}
                onClick={() => ctx.open({ kind: "held" })}
                shortcut={ariaKey(ctx.keys.held)}
                shortcutLabel={keyLabel(ctx.keys.held, t)}
              >
                {t("pos:menu.held")}
              </Button>
              <Button
                className={item}
                onClick={() => {
                  useCart.getState().repeatLast();
                  onClose();
                }}
                shortcut={ariaKey(ctx.keys.repeat_last)}
                shortcutLabel={keyLabel(ctx.keys.repeat_last, t)}
              >
                {t("pos:menu.repeat")}
              </Button>
            </>
          ) : null}
          <label htmlFor="pos-level" className="font-semibold">
            {t("pos:menu.priceLevel")}
          </label>
          <NativeSelect
            id="pos-level"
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
          <p className="font-semibold">{t("pos:menu.docLang")}</p>
          <LanguageToggle value={docLang} onChange={(l) => useCart.getState().setLang(l)} />
          {ctx && hasLines ? (
            confirmCancel ? (
              <Button variant="danger" className={item} onClick={() => void ctx.cancelSale().then(onClose)}>
                {t("pos:menu.confirmCancel")}
              </Button>
            ) : (
              <Button variant="danger" className={item} onClick={() => setConfirmCancel(true)}>
                {t("pos:menu.cancelSale")}
              </Button>
            )
          ) : null}
          <hr className="border-line" />
          <Button variant="outline" className={item} onClick={() => go("/sales")}>
            {t("pos:menu.history")}
          </Button>
          <Button variant="outline" className={item} onClick={() => go("/cash")}>
            {t("pos:menu.cash")}
          </Button>
          <Button variant="ghost" className={item} onClick={() => logout.mutate()}>
            {t("pos:menu.lock")}
          </Button>
        </div>
      </aside>
    </div>
  );
}
