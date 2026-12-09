import type { ComponentType } from "react";
import type { Permission, Session } from "@/lib/ipc/types";

export type PluginSlotId =
  | "pos.menu.cards"
  | "pos.entry.top"
  | "settings.sections"
  | "login.banner"
  | "login.logo";

export type LogoFitMode = "auto" | "contain" | "cover" | "custom";

export interface StoreLogoPluginSettings {
  logoDataUrl: string | null;
  fitMode: LogoFitMode;
  widthPx: number;
  heightPx: number;
  scalePercent: number;
  showTitleBesideLogo: boolean;
  customTitle: string;
}

export interface PluginCustomizeModeState {
  active: boolean;
  pluginId: string | null;
  pluginName: string | null;
  targetSlots: PluginSlotId[];
  startedAt: number | null;
}

export interface PluginHostContextValue {
  session: Session | null;
  lang: string;
  programPathHint: string;
  pluginsFolderName: string;
  activePluginsFolderPath: string;
  usingFallbackFolder: boolean;
  customizeMode: PluginCustomizeModeState;
  notify: (message: string, kind?: "info" | "success" | "error") => void;
  refreshPlugins: () => PluginRefreshResult;
  importExternalAddon: (files: ImportedAddonFile[], folderName?: string) => Promise<PluginRefreshResult>;
  updatePluginSettings: (
    pluginId: string,
    patch: Record<string, unknown>,
    options?: { replace?: boolean },
  ) => RegisteredPlugin[];
  resetPluginSettings: (pluginId: string) => RegisteredPlugin[];
  startPluginCustomizeMode: (pluginId: string) => PluginCustomizeModeState;
  stopPluginCustomizeMode: (pluginId?: string) => PluginCustomizeModeState;
}

export interface ImportedAddonFile {
  relativePath: string;
  content: Uint8Array | string;
}

export interface PluginSettingsProps {
  plugin: RegisteredPlugin;
  host: PluginHostContextValue;
  onClose: () => void;
  onSaved: () => void;
}

export interface PluginSlotViewProps {
  plugin: RegisteredPlugin;
  host: PluginHostContextValue;
}

export interface ExternalPluginManifest {
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  defaultEnabled?: boolean;
  requiredPermission?: Permission;
  slots?: PluginSlotId[];
  defaultSettings?: Record<string, unknown>;
  /** Optional relative path inside plugin folder or filename, e.g. "logo.png" */
  logoFile?: string;
  /** Optional relative HTML/JS/CSS or snippet code */
  bannerText?: string;
  bannerSubtext?: string;
  customTitle?: string;
  logoDataUrl?: string | null;
  fitMode?: LogoFitMode;
  widthPx?: number;
  heightPx?: number;
  scalePercent?: number;
  showTitleBesideLogo?: boolean;
}

export type InternalPluginManifest = ExternalPluginManifest;

export interface PluginDefinition {
  id: string;
  name: string;
  version: string;
  author?: string;
  description: string;
  defaultEnabled?: boolean;
  requiredPermission?: Permission;
  slots: readonly PluginSlotId[];
  defaultSettings?: Record<string, unknown>;
  SettingsComponent?: ComponentType<PluginSettingsProps>;
  slotRenderers?: Partial<Record<PluginSlotId, ComponentType<PluginSlotViewProps>>>;
}

export interface PluginRuntimeState {
  enabled: boolean;
  settings: Record<string, unknown>;
  lastError?: string | null;
  updatedAt: number;
}

export interface RegisteredPlugin {
  definition: PluginDefinition;
  state: PluginRuntimeState;
  source: "internal-folder" | "external-folder";
  fileName: string;
  folderName?: string;
  presentInFolder: boolean;
}

export interface PluginRefreshResult {
  totalDiscovered: number;
  enabledCount: number;
  folderPath: string;
  usingFallback: boolean;
  scannedAt: number;
  message: string;
}
