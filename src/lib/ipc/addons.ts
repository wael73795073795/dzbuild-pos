import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";

export interface AddonInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  folderPath: string;
  enabled: boolean;
  isNew: boolean;
  settings: Record<string, unknown>;
}

export interface AddonsScanResult {
  addonsDir: string;
  addons: AddonInfo[];
  newCount: number;
  updated: boolean;
  message: string;
}

export interface AddonsChangedPayload {
  addonsDir: string;
  totalCount: number;
  newCount: number;
  updated: boolean;
  message: string;
}

export const ADDONS_QUERY_KEY = ["addons", "list"] as const;

export async function scanAddons(): Promise<AddonsScanResult> {
  return invoke<AddonsScanResult>("addons_scan");
}

export async function setAddonEnabled(
  addonId: string,
  enabled: boolean,
): Promise<AddonsScanResult> {
  return invoke<AddonsScanResult>("addons_set_enabled", { addonId, enabled });
}

export async function updateAddonSettings(
  addonId: string,
  settings: Record<string, unknown>,
): Promise<AddonsScanResult> {
  return invoke<AddonsScanResult>("addons_update_settings", { addonId, settings });
}

export async function openAddonsFolder(): Promise<string> {
  return invoke<string>("addons_open_dir");
}

export function useAddonsList(enabled = true) {
  return useQuery({
    queryKey: ADDONS_QUERY_KEY,
    queryFn: scanAddons,
    enabled,
    staleTime: 10_000,
  });
}

export function useScanAddonsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: scanAddons,
    onSuccess: (data) => {
      queryClient.setQueryData(ADDONS_QUERY_KEY, data);
      if (data.message) {
        toast.success(data.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });
}

export function useSetAddonEnabledMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ addonId, enabled }: { addonId: string; enabled: boolean }) =>
      setAddonEnabled(addonId, enabled),
    onSuccess: (data) => {
      queryClient.setQueryData(ADDONS_QUERY_KEY, data);
      if (data.message) {
        toast.success(data.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });
}

export function useUpdateAddonSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      addonId,
      settings,
    }: {
      addonId: string;
      settings: Record<string, unknown>;
    }) => updateAddonSettings(addonId, settings),
    onSuccess: (data) => {
      queryClient.setQueryData(ADDONS_QUERY_KEY, data);
      if (data.message) {
        toast.success(data.message);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });
}

export function useOpenAddonsFolderMutation() {
  return useMutation({
    mutationFn: openAddonsFolder,
    onSuccess: (dirPath) => {
      toast.success(dirPath);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : String(err));
    },
  });
}

export function AddonsWatcher() {
  const queryClient = useQueryClient();
  const [lastNotice, setLastNotice] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<AddonsChangedPayload>("addonsChanged", (event) => {
      const payload = event.payload;
      void queryClient.invalidateQueries({ queryKey: ADDONS_QUERY_KEY });
      if (payload?.message && payload.message !== lastNotice) {
        setLastNotice(payload.message);
        toast.info(payload.message);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, [queryClient, lastNotice]);

  return null;
}
