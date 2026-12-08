import { RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  CUSTOMIZE_MODE_EVENT,
  FOLDER_FILES_KEY,
  getAllRegisteredPlugins,
  getPluginCustomizeMode,
  PLUGINS_CHANGED_EVENT,
  resetPluginSettings,
  stopPluginCustomizeMode,
  updatePluginSettings,
} from "@/lib/plugins/host";
import type {
  LogoFitMode,
  PluginCustomizeModeState,
  PluginSlotId,
  PluginSlotViewProps,
  RegisteredPlugin,
} from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";
import { PluginErrorBoundary } from "./PluginErrorBoundary";

function ExternalDynamicSlotRenderer({
  plugin,
  slot,
}: {
  plugin: RegisteredPlugin;
  slot: PluginSlotId;
}) {
  const s = plugin.state.settings ?? {};
  const logoDataUrl =
    typeof s.logoDataUrl === "string" && s.logoDataUrl.trim() ? s.logoDataUrl.trim() : null;
  const customTitle =
    typeof s.customTitle === "string" && s.customTitle.trim() ? s.customTitle.trim() : "";
  const bannerText =
    typeof s.bannerText === "string" && s.bannerText.trim() ? s.bannerText.trim() : "";
  const bannerSubtext =
    typeof s.bannerSubtext === "string" && s.bannerSubtext.trim() ? s.bannerSubtext.trim() : "";
  const showTitleBesideLogo =
    typeof s.showTitleBesideLogo === "boolean" ? s.showTitleBesideLogo : true;

  const fitMode: LogoFitMode =
    s.fitMode === "contain" || s.fitMode === "cover" || s.fitMode === "custom" || s.fitMode === "auto"
      ? s.fitMode
      : "auto";
  const widthPx =
    typeof s.widthPx === "number" && Number.isFinite(s.widthPx) && s.widthPx >= 24 && s.widthPx <= 1200
      ? Math.round(s.widthPx)
      : 160;
  const heightPx =
    typeof s.heightPx === "number" && Number.isFinite(s.heightPx) && s.heightPx >= 24 && s.heightPx <= 800
      ? Math.round(s.heightPx)
      : 56;
  const scalePercent =
    typeof s.scalePercent === "number" &&
    Number.isFinite(s.scalePercent) &&
    s.scalePercent >= 25 &&
    s.scalePercent <= 250
      ? Math.round(s.scalePercent)
      : 100;

  const computedW = Math.round((widthPx * scalePercent) / 100);
  const computedH = Math.round((heightPx * scalePercent) / 100);

  const headline = bannerText || (showTitleBesideLogo ? customTitle : "") || plugin.definition.name;

  if (!logoDataUrl && !headline && !bannerSubtext) {
    return null;
  }

  return (
    <div
      data-external-plugin-id={plugin.definition.id}
      data-external-plugin-slot={slot}
      className="my-2 flex flex-wrap items-center justify-between gap-3 rounded-control border border-brand/35 bg-surface px-4 py-2.5 shadow-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        {logoDataUrl ? (
          <img
            src={logoDataUrl}
            alt={headline}
            style={{
              width: fitMode === "custom" ? `${computedW}px` : undefined,
              height: fitMode === "custom" ? `${computedH}px` : undefined,
              maxWidth: fitMode !== "custom" ? `${computedW}px` : undefined,
              maxHeight: fitMode !== "custom" ? `${computedH}px` : undefined,
              objectFit:
                fitMode === "cover" ? "cover" : fitMode === "contain" ? "contain" : "scale-down",
            }}
            className="shrink-0 rounded"
          />
        ) : null}
        <div className="flex flex-col">
          <span className="text-sm font-bold text-ink">{headline}</span>
          {bannerSubtext ? <span className="text-xs text-ink-2">{bannerSubtext}</span> : null}
        </div>
      </div>
    </div>
  );
}

function CustomizeModeBanner({
  slot,
  customizeMode,
  onReset,
  onDone,
}: {
  slot: PluginSlotId;
  customizeMode: PluginCustomizeModeState;
  onReset: () => void;
  onDone: () => void;
}) {
  if (!customizeMode.active || !customizeMode.pluginId) return null;
  if (!customizeMode.targetSlots.includes(slot)) return null;

  return (
    <div
      data-plugin-customize-banner="true"
      data-customize-plugin-id={customizeMode.pluginId}
      data-customize-slot={slot}
      className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-control border border-brand/50 bg-brand/10 px-3 py-2 text-xs"
    >
      <div className="flex items-center gap-2 font-bold text-ink">
        <SlidersHorizontal aria-hidden className="size-4 text-brand" />
        <span>
          وضع تخصيص الإضافة نشط: «{customizeMode.pluginName}» (المكان: <bdi dir="ltr">{slot}</bdi>)
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2.5 py-1 font-bold text-ink hover:bg-surface-2"
        >
          <RotateCcw aria-hidden className="size-3.5" />
          <span>رجوع للوضع الافتراضي</span>
        </button>
        <button
          type="button"
          onClick={onDone}
          className="inline-flex items-center gap-1 rounded bg-brand px-2.5 py-1 font-bold text-white hover:opacity-90"
        >
          <X aria-hidden className="size-3.5" />
          <span>إنهاء التخصيص</span>
        </button>
      </div>
    </div>
  );
}

export function PluginSlot({ slot }: { slot: PluginSlotId }) {
  const session = useSession().data ?? null;
  const lang = useLang();
  const [plugins, setPlugins] = useState<RegisteredPlugin[]>(() => getAllRegisteredPlugins());
  const [customizeMode, setCustomizeMode] = useState<PluginCustomizeModeState>(() =>
    getPluginCustomizeMode(),
  );

  const reload = useCallback(() => {
    setPlugins(getAllRegisteredPlugins());
    setCustomizeMode(getPluginCustomizeMode());
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === "dzbuild_plugins_runtime_state_v1" ||
        e.key === "dzbuild_external_plugins_registry_v1" ||
        e.key === FOLDER_FILES_KEY ||
        e.key === "dzbuild_plugins_customize_mode_v1"
      ) {
        reload();
      }
    };
    const onCustom = () => reload();
    window.addEventListener("storage", onStorage);
    window.addEventListener(PLUGINS_CHANGED_EVENT, onCustom);
    window.addEventListener(CUSTOMIZE_MODE_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onCustom);
      window.removeEventListener(CUSTOMIZE_MODE_EVENT, onCustom);
    };
  }, [reload]);

  const host = createPluginHostContext({
    session,
    lang,
    notify: (message, kind = "info") => {
      if (kind === "error") toast.error(message);
      else if (kind === "success") toast.success(message);
      else toast.info(message);
    },
    onPluginsUpdated: (nextPlugins) => {
      setPlugins(nextPlugins);
      setCustomizeMode(getPluginCustomizeMode());
    },
  });

  const matching = plugins.filter((p) => {
    if (!p.state.enabled) return false;
    if (!p.definition.slots.includes(slot)) return false;
    if (p.definition.requiredPermission) {
      return Boolean(session?.permissions.includes(p.definition.requiredPermission));
    }
    return true;
  });

  const showCustomizeHere = customizeMode.active && customizeMode.targetSlots.includes(slot);

  if (matching.length === 0 && !showCustomizeHere) {
    return null;
  }

  return (
    <>
      <CustomizeModeBanner
        slot={slot}
        customizeMode={customizeMode}
        onReset={() => {
          if (!customizeMode.pluginId) return;
          resetPluginSettings(customizeMode.pluginId);
          reload();
          toast.success("تمت إعادة إعدادات الإضافة إلى الوضع الافتراضي");
        }}
        onDone={() => {
          stopPluginCustomizeMode(customizeMode.pluginId ?? undefined);
          reload();
          toast.info("تم إنهاء وضع التخصيص");
        }}
      />
      {matching.map((plugin) => {
        const CustomRenderer = plugin.definition.slotRenderers?.[slot];
        const Renderer =
          CustomRenderer ??
          ((props: PluginSlotViewProps) => (
            <ExternalDynamicSlotRenderer plugin={props.plugin} slot={slot} />
          ));

        const isCustomizingThis =
          customizeMode.active && customizeMode.pluginId === plugin.definition.id;
        const effectivePlugin: RegisteredPlugin = isCustomizingThis
          ? {
              ...plugin,
              state: {
                ...plugin.state,
                settings: {
                  ...plugin.state.settings,
                  customizeMode: true,
                },
              },
            }
          : plugin;

        const effectiveHost = {
          ...host,
          updatePluginSettings: (
            pid: string,
            patch: Record<string, unknown>,
            opts?: { replace?: boolean },
          ) => {
            const res = updatePluginSettings(pid, patch, opts);
            reload();
            return res;
          },
          resetPluginSettings: (pid: string) => {
            const res = resetPluginSettings(pid);
            reload();
            return res;
          },
        };

        return (
          <PluginErrorBoundary
            key={`${slot}:${plugin.definition.id}`}
            pluginId={plugin.definition.id}
            pluginName={plugin.definition.name}
          >
            <Renderer plugin={effectivePlugin} host={effectiveHost} />
          </PluginErrorBoundary>
        );
      })}
    </>
  );
}
