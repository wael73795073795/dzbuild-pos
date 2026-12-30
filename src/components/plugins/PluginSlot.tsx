import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  CUSTOMIZE_MODE_EVENT,
  CUSTOMIZE_MODE_KEY,
  getAllRegisteredPlugins,
  getPluginCustomizeMode,
  PLUGINS_CHANGED_EVENT,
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

function hasPluginPermission(
  session: ReturnType<typeof useSession>["data"] | null,
  requiredPermission: unknown,
): boolean {
  if (!requiredPermission || typeof requiredPermission !== "string") return true;
  if (session?.isOwner) return true;
  if (Array.isArray(session?.permissions) && session.permissions.includes(requiredPermission as any)) {
    return true;
  }
  try {
    const roleId = (session as unknown as Record<string, unknown> | null)?.roleId;
    if (typeof roleId === "string" && roleId.length > 0) {
      const raw = globalThis.localStorage?.getItem("dzbuild_plugin_role_permissions_v1");
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const list = parsed[roleId];
        if (Array.isArray(list) && list.includes(requiredPermission)) {
          return true;
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

function InternalDynamicSlotRenderer({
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
      data-plugin-id={plugin.definition.id}
      data-plugin-slot={slot}
      className="inline-flex flex-wrap items-center gap-2 rounded bg-surface px-2 py-0.5"
    >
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
      <span className="text-xs font-bold text-ink">{headline}</span>
      {bannerSubtext ? <span className="text-[11px] text-ink-2">{bannerSubtext}</span> : null}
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
        e.key === "dzbuild_plugins_registry_v1" ||
        e.key === "dzbuild_plugin_role_permissions_v1" ||
        e.key === CUSTOMIZE_MODE_KEY
      ) {
        reload();
      }
    };
    const onCustom = () => reload();
    const onCustomizeEvent = (e: Event) => {
      const detail = (e as CustomEvent<PluginCustomizeModeState>).detail;
      if (detail && typeof detail === "object") {
        setCustomizeMode(detail);
      } else {
        setCustomizeMode(getPluginCustomizeMode());
      }
      setPlugins(getAllRegisteredPlugins());
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PLUGINS_CHANGED_EVENT, onCustom);
    window.addEventListener(CUSTOMIZE_MODE_EVENT, onCustomizeEvent);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onCustom);
      window.removeEventListener(CUSTOMIZE_MODE_EVENT, onCustomizeEvent);
    };
  }, [reload]);

  const host = createPluginHostContext({
    session,
    lang,
    customizeMode,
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
    return hasPluginPermission(session, p.definition.requiredPermission);
  });

  if (matching.length === 0) {
    return null;
  }

  return (
    <div
      className={
        slot === "login.logo"
          ? "pointer-events-none fixed inset-0 z-0"
          : "inline-flex flex-wrap items-center gap-1.5"
      }
    >
      {matching.map((plugin) => {
        const CustomRenderer = plugin.definition.slotRenderers?.[slot];
        const Renderer =
          CustomRenderer ??
          ((props: PluginSlotViewProps) => (
            <InternalDynamicSlotRenderer plugin={props.plugin} slot={slot} />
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
    </div>
  );
}
