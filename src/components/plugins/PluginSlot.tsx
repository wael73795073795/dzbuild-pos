import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  getAllRegisteredPlugins,
} from "@/lib/plugins/host";
import type { PluginSlotId, RegisteredPlugin } from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";
import { PluginErrorBoundary } from "./PluginErrorBoundary";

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
    if (!p.definition.slotRenderers?.[slot]) return false;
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
        const Renderer = plugin.definition.slotRenderers?.[slot];
        if (!Renderer) return null;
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
