import { ArrowDown, ArrowUp, Check, ImagePlus, Puzzle, RotateCcw } from "lucide-react";
import { type ChangeEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { Permission } from "@/lib/ipc/types";
import { ariaKey, keyLabel } from "@/lib/key-map";
import { localizedName } from "@/lib/names";
import {
  getAllRegisteredPlugins,
  PLUGINS_CHANGED_EVENT,
  resetPluginSettings,
  updatePluginSettings,
} from "@/lib/plugins/host";
import { POS_MENU_ICONS_PLUGIN_ID } from "@/lib/plugins/posMenuIconsPlugin";
import type { RegisteredPlugin } from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

export type PosCardShape = "auto" | "square" | "circle";

export interface PosCardOverride {
  customIconDataUrl?: string | null;
  shape?: PosCardShape;
  scalePercent?: number;
  minHeightPx?: number;
}

export interface PosMenuIconsPluginSettings {
  orderKeys: string[];
  cardOverrides: Record<string, PosCardOverride>;
  defaultShape: PosCardShape;
  defaultScalePercent: number;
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
          ? Math.max(60, Math.min(180, Math.round(obj.scalePercent)))
          : undefined,
      minHeightPx:
        typeof obj.minHeightPx === "number" && Number.isFinite(obj.minHeightPx)
          ? Math.max(96, Math.min(280, Math.round(obj.minHeightPx)))
          : undefined,
    };
  }

  const defaultShape: PosCardShape =
    s.defaultShape === "square" || s.defaultShape === "circle" || s.defaultShape === "auto"
      ? s.defaultShape
      : "auto";
  const defaultScalePercent =
    typeof s.defaultScalePercent === "number" && Number.isFinite(s.defaultScalePercent)
      ? Math.max(60, Math.min(180, Math.round(s.defaultScalePercent)))
      : 100;
  const pinned = Boolean(s.pinned);

  return {
    orderKeys,
    cardOverrides,
    defaultShape,
    defaultScalePercent,
    pinned,
  };
}

export function PosMenu({ ctx, onClose }: { ctx: PosContext; onClose: () => void }) {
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
  const can = (permission: Permission) => ctx.session.permissions.includes(permission);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const [menuPlugin, setMenuPlugin] = useState<RegisteredPlugin | undefined>(() =>
    getAllRegisteredPlugins().find((p) => p.definition.id === POS_MENU_ICONS_PLUGIN_ID),
  );
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [editingCardKey, setEditingCardKey] = useState<string | null>(null);
  const iconFileInputRef = useRef<HTMLInputElement | null>(null);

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
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  const item = "justify-start";
  const on = (module: (typeof ctx.modules)[number]) => ctx.modules.includes(module);
  const activeModules = packStateModules && packStateModules.length > 0 ? packStateModules : ctx.modules;
  const railShortcuts = visibleItems(ctx.session, activeModules, cloudStatus?.linked === true).filter(
    (entry) => entry.path !== "/pos",
  );
  const unseenOrders = cloudStatus?.unseenOrders ?? 0;
  const pluginsLabel = "الإضافات";

  const isPluginActive = Boolean(menuPlugin?.state.enabled);
  const pluginCfg = useMemo(() => parseMenuPluginSettings(menuPlugin), [menuPlugin]);

  const orderedShortcuts = useMemo(() => {
    if (!isPluginActive || pluginCfg.orderKeys.length === 0) {
      return railShortcuts;
    }
    const map = new Map(railShortcuts.map((entry) => [entry.path, entry]));
    const ordered: typeof railShortcuts = [];
    for (const key of pluginCfg.orderKeys) {
      const hit = map.get(key);
      if (hit) {
        ordered.push(hit);
        map.delete(key);
      }
    }
    for (const rest of map.values()) {
      ordered.push(rest);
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
      pinned: next.pinned,
    });
    refreshMenuPlugin();
  };

  const reorderKeys = (sourceKey: string, targetKey: string) => {
    if (!sourceKey || !targetKey || sourceKey === targetKey) return;
    const baseKeys =
      pluginCfg.orderKeys.length > 0 ? [...pluginCfg.orderKeys] : railShortcuts.map((e) => e.path);
    const fromIdx = baseKeys.indexOf(sourceKey);
    const toIdx = baseKeys.indexOf(targetKey);
    if (fromIdx === -1 || toIdx === -1) return;
    baseKeys.splice(fromIdx, 1);
    baseKeys.splice(toIdx, 0, sourceKey);
    persistSettings({
      ...pluginCfg,
      orderKeys: baseKeys,
      pinned: false,
    });
  };

  const moveCardByStep = (cardKey: string, delta: -1 | 1) => {
    const baseKeys =
      pluginCfg.orderKeys.length > 0
        ? [...pluginCfg.orderKeys]
        : orderedShortcuts.map((e) => e.path);
    const idx = baseKeys.indexOf(cardKey);
    if (idx === -1) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= baseKeys.length) return;
    const temp = baseKeys[idx]!;
    baseKeys[idx] = baseKeys[nextIdx]!;
    baseKeys[nextIdx] = temp;
    persistSettings({
      ...pluginCfg,
      orderKeys: baseKeys,
      pinned: false,
    });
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
    persistSettings({
      ...pluginCfg,
      cardOverrides: {
        ...pluginCfg.cardOverrides,
        [cardKey]: {
          ...prevOverride,
          scalePercent: Math.max(60, Math.min(180, scalePercent)),
        },
      },
      pinned: false,
    });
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
    setEditingCardKey(null);
    refreshMenuPlugin();
  };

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
          <div className="flex flex-wrap items-center gap-2">
            {isPluginActive ? (
              <>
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

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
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
            const customIconUrl = isPluginActive ? override?.customIconDataUrl : null;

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
                draggable={isPluginActive}
                onDragStart={() => {
                  if (isPluginActive) setDraggedKey(entry.path);
                }}
                onDragOver={(e) => {
                  if (isPluginActive) e.preventDefault();
                }}
                onDrop={() => {
                  if (isPluginActive && draggedKey) {
                    reorderKeys(draggedKey, entry.path);
                    setDraggedKey(null);
                  }
                }}
                className="flex flex-col gap-1.5"
              >
                <button
                  type="button"
                  onClick={() => go(entry.path)}
                  title={label}
                  style={{
                    backgroundImage: palette.cardStyle,
                    borderColor: `${palette.iconColor}55`,
                    transform: effectiveScale !== 100 ? `scale(${effectiveScale / 100})` : undefined,
                  }}
                  className={`group relative flex min-h-32 flex-col items-center justify-center gap-3 border bg-surface p-4 text-center shadow-sm transition-transform hover:scale-[1.03] ${cardShapeClass}`}
                >
                  <span
                    style={{
                      backgroundColor: palette.iconBg,
                      color: palette.iconColor,
                    }}
                    className={`flex size-14 items-center justify-center overflow-hidden transition-transform group-hover:scale-110 ${iconShapeClass}`}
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
                        onClick={() => moveCardByStep(entry.path, -1)}
                        aria-label="تحريك للخلف"
                        className="rounded border border-line p-1 text-ink hover:bg-surface-2"
                      >
                        <ArrowUp aria-hidden className="size-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveCardByStep(entry.path, 1)}
                        aria-label="تحريك للأمام"
                        className="rounded border border-line p-1 text-ink hover:bg-surface-2"
                      >
                        <ArrowDown aria-hidden className="size-3" />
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
                        max={180}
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
          <Button className={item} onClick={() => ctx.open({ kind: "openItem" })}>
            {t("pos:menu.openItem")}
          </Button>
          {ctx.session.permissions.includes("sales.create") ? (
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
          {hasLines ? (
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
