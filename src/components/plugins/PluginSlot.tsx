import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  getAllRegisteredPlugins,
} from "@/lib/plugins/host";
import type {
  LogoFitMode,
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

export function PluginSlot({ slot }: { slot: PluginSlotId }) {
  const session = useSession().data ?? null;
  const lang = useLang();
  const [plugins, setPlugins] = useState<RegisteredPlugin[]>(() => getAllRegisteredPlugins());

  const reload = useCallback(() => {
    setPlugins(getAllRegisteredPlugins());
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === "dzbuild_plugins_runtime_state_v1" ||
        e.key === "dzbuild_external_plugins_registry_v1" ||
        e.key === "dzbuild_plugins_folder_files_v1"
      ) {
        reload();
      }
    };
    const onCustom = () => reload();
    window.addEventListener("storage", onStorage);
    window.addEventListener("dzbuild:plugins-changed", onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("dzbuild:plugins-changed", onCustom);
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
      window.dispatchEvent(new Event("dzbuild:plugins-changed"));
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

  if (matching.length === 0) {
    return null;
  }

  return (
    <>
      {matching.map((plugin) => {
        const CustomRenderer = plugin.definition.slotRenderers?.[slot];
        const Renderer =
          CustomRenderer ??
          ((props: PluginSlotViewProps) => (
            <ExternalDynamicSlotRenderer plugin={props.plugin} slot={slot} />
          ));

        return (
          <PluginErrorBoundary
            key={`${slot}:${plugin.definition.id}`}
            pluginId={plugin.definition.id}
            pluginName={plugin.definition.name}
          >
            <Renderer plugin={plugin} host={host} />
          </PluginErrorBoundary>
        );
      })}
    </>
  );
}
