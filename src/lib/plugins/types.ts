import type { ComponentType } from "react";
import type { Permission, Session } from "@/lib/ipc/types";

export type PluginSlotId =
  | "pos.menu.cards"
  | "pos.entry.top"
  | "login.who-is-working.above"
  | "settings.sections";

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

export interface PluginHostContextValue {
  session: Session | null;
  lang: string;
  programPathHint: string;
  pluginsFolderName: string;
  activePluginsFolderPath: string;
  usingFallbackFolder: boolean;
  notify: (message: string, kind?: "info" | "success" | "error") => void;
  refreshPlugins: () => PluginRefreshResult;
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
  source: "external-folder";
  fileName: string;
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
