import { type ReactNode, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  getAllRegisteredPlugins,
  PLUGINS_CHANGED_EVENT,
} from "@/lib/plugins/host";
import type {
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
        e.key === "dzbuild_plugins_registry_v1" ||
        e.key === "dzbuild_plugin_role_permissions_v1"
      ) {
        reload();
      }
    };
    const onCustom = () => reload();
    window.addEventListener("storage", onStorage);
    window.addEventListener(PLUGINS_CHANGED_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onCustom);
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
    <div className="inline-flex flex-wrap items-center gap-1.5">
      {matching.map((plugin) => {
        const CustomRenderer = plugin.definition.slotRenderers?.[slot];
        if (!CustomRenderer) return null;
        const Renderer = CustomRenderer as (props: PluginSlotViewProps) => ReactNode | null;

        return (
          <PluginErrorBoundary
            key={`${slot}:${plugin.definition.id}`}
            pluginId={plugin.definition.id}
            pluginName={plugin.definition.name}
          >
            <Renderer plugin={plugin} host={host} slot={slot} />
          </PluginErrorBoundary>
        );
      })}
    </div>
  );
}