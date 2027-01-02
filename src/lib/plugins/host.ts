import { loginLogoPlugin } from "./loginLogoPlugin";
import { posMenuIconsPlugin } from "./posMenuIconsPlugin";
import { quickProductEditPlugin } from "./quickProductEditPlugin";
import { themeStudioPlugin } from "./themeStudioPlugin";
import type {
  ExternalPluginManifest,
  ImportedAddonFile,
  PluginCustomizeModeState,
  PluginDefinition,
  PluginHostContextValue,
  PluginRefreshResult,
  PluginRuntimeState,
  PluginSlotId,
  RegisteredPlugin,
} from "./types";

export const PLUGINS_INTERNAL_DIR = "src/lib/plugins";
export const PLUGINS_FOLDER_NAME = "plugins";
export const RUNTIME_STATE_KEY = "dzbuild_plugins_runtime_state_v1";
export const INTERNAL_REGISTRY_KEY = "dzbuild_plugins_registry_v1";
export const CUSTOMIZE_MODE_KEY = "dzbuild_plugins_customize_mode_v1";
export const PLUGINS_CHANGED_EVENT = "dzbuild:plugins-changed";
export const CUSTOMIZE_MODE_EVENT = "dzbuild:plugin-customize-mode";

export const PLUGIN_PERMISSIONS_STORAGE_KEY = "dzbuild_plugin_role_permissions_v1";

export interface PluginRolePermissionDef {
  key: string;
  labelAr: string;
  labelEn: string;
  pluginId: string;
  isManager?: boolean;
}

export const PLUGIN_SECTION_PERMISSION_KEY = "plugins.manage";

export const BUILTIN_PLUGIN_PERMISSIONS: ReadonlyArray<PluginRolePermissionDef> = [
  {
    key: PLUGIN_SECTION_PERMISSION_KEY,
    labelAr: "الدخول وإدارة قسم الإضافات",
    labelEn: "Access & manage plugins section",
    pluginId: "__section__",
    isManager: true,
  },
  {
    key: "pos.quick_product_edit",
    labelAr: "تغيير منتج سريع (Quick Product Edit)",
    labelEn: "Quick product edit in POS",
    pluginId: "internal.pos.quick_product_edit",
  },
  {
    key: "login.logo.customize",
    labelAr: "تخصيص لوجو شاشة تسجيل الدخول (Login Logo)",
    labelEn: "Customize login screen logo",
    pluginId: "internal.login.logo",
  },
  {
    key: "pos.menu.icons.customize",
    labelAr: "تخصيص أيقونات وترتيب البوص منيو (POS Menu Icons)",
    labelEn: "Customize POS menu icons & layout",
    pluginId: "internal.pos.menu.icons",
  },
  {
    key: "theme.studio.customize",
    labelAr: "تخصيص ثيمات وألوان البرنامج (Theme Studio)",
    labelEn: "Customize extra app themes",
    pluginId: "internal.theme.studio",
  },
];

export function readPluginPermissionsMap(): Record<string, string[]> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(PLUGIN_PERMISSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [roleId, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        out[roleId] = list.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writePluginPermissionsMap(map: Record<string, string[]>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(PLUGIN_PERMISSIONS_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function hasPluginPermission(
  session: { isOwner?: boolean; roleId?: string; permissions?: readonly string[] } | null | undefined,
  permissionKey: string,
): boolean {
  if (!session) return false;
  if (session.isOwner) return true;
  if (Array.isArray(session.permissions) && session.permissions.includes(permissionKey)) {
    return true;
  }
  const roleId = session.roleId;
  if (!roleId) return false;
  const map = readPluginPermissionsMap();
  const rolePerms = map[roleId];
  return Array.isArray(rolePerms) && rolePerms.includes(permissionKey);
}

const BUILTIN_INTERNAL_PLUGINS: ReadonlyArray<{
  fileName: string;
  definition: PluginDefinition;
}> = [
  { fileName: "loginLogoPlugin.tsx", definition: loginLogoPlugin },
  { fileName: "posMenuIconsPlugin.tsx", definition: posMenuIconsPlugin },
  { fileName: "quickProductEditPlugin.tsx", definition: quickProductEditPlugin },
  { fileName: "themeStudioPlugin.tsx", definition: themeStudioPlugin },
];

type InternalPluginModuleEntry = {
  fileName: string;
  exports: Record<string, unknown>;
};

declare global {
  interface Window {
    __DZBUILD_INTERNAL_PLUGINS__?: Array<
      Partial<PluginDefinition> & ExternalPluginManifest & { fileName?: string }
    >;
  }
}

function emitPluginsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  }
}

function emitCustomizeModeChanged(state: PluginCustomizeModeState): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CUSTOMIZE_MODE_EVENT, { detail: state }));
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  }
}

function normalizeSlots(rawSlots: unknown): PluginSlotId[] {
  const valid: PluginSlotId[] = [
    "pos.menu.cards",
    "pos.entry.top",
    "pos.topbar",
    "settings.sections",
    "login.banner",
    "login.logo",
  ];
  if (!Array.isArray(rawSlots)) return ["login.banner", "pos.entry.top"];
  const filtered = rawSlots.filter((s): s is PluginSlotId =>
    typeof s === "string" && (valid as string[]).includes(s),
  );
  return filtered.length > 0 ? filtered : ["login.banner", "pos.entry.top"];
}

function isPluginDefinitionLike(val: unknown): val is PluginDefinition {
  if (!val || typeof val !== "object") return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.id === "string" &&
    obj.id.trim().length > 0 &&
    typeof obj.name === "string" &&
    obj.name.trim().length > 0 &&
    Array.isArray(obj.slots)
  );
}

function discoverInternalPluginModules(): InternalPluginModuleEntry[] {
  const entries: InternalPluginModuleEntry[] = [];
  const ignoredFiles = new Set(["types.ts", "host.ts", "index.ts"]);
  try {
    const viteMeta = import.meta as unknown as {
      glob?: (
        pattern: string | readonly string[],
        options?: { eager?: boolean },
      ) => Record<string, Record<string, unknown>>;
    };
    if (typeof viteMeta.glob === "function") {
      const globFn = viteMeta.glob as unknown as (
        pattern: string | readonly string[],
        options?: { eager?: boolean },
      ) => Record<string, Record<string, unknown>>;
      const modules = globFn(
        ["./**/*.{ts,tsx,js,jsx,mjs,json}", "!./types.ts", "!./host.ts", "!./index.ts"],
        { eager: true },
      );
      for (const [modPath, modExports] of Object.entries(modules)) {
        const cleanName = modPath.replace(/^\.\//, "");
        if (!cleanName || ignoredFiles.has(cleanName.split("/").pop() ?? "")) continue;
        if (modExports && typeof modExports === "object") {
          entries.push({ fileName: cleanName, exports: modExports as Record<string, unknown> });
        }
      }
    }
  } catch {
    // تجاهل
  }
  return entries;
}

function readRuntimeStateMap(): Record<string, PluginRuntimeState> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(RUNTIME_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<PluginRuntimeState>>;
    const out: Record<string, PluginRuntimeState> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== "object") continue;
      out[id] = {
        enabled: Boolean(entry.enabled),
        settings:
          entry.settings && typeof entry.settings === "object"
            ? (entry.settings as Record<string, unknown>)
            : {},
        lastError: typeof entry.lastError === "string" ? entry.lastError : null,
        updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : Date.now(),
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeRuntimeStateMap(map: Record<string, PluginRuntimeState>): boolean {
  try {
    if (typeof window === "undefined") return false;
    window.localStorage.setItem(RUNTIME_STATE_KEY, JSON.stringify(map));
    return true;
  } catch (err) {
    console.warn("[plugins:host] Failed to write runtime state:", err);
    return false;
  }
}

function collectDefinitions(): Array<{ fileName: string; definition: PluginDefinition }> {
  const found: Array<{ fileName: string; definition: PluginDefinition }> = [];
  const seen = new Set<string>();
  for (const item of BUILTIN_INTERNAL_PLUGINS) {
    seen.add(item.definition.id);
    found.push({
      fileName: item.fileName,
      definition: { ...item.definition, slots: normalizeSlots(item.definition.slots) },
    });
  }
  for (const entry of discoverInternalPluginModules()) {
    const candidates: unknown[] = [];
    for (const val of Object.values(entry.exports)) {
      if (!candidates.includes(val)) candidates.push(val);
    }
    for (const cand of candidates) {
      if (isPluginDefinitionLike(cand)) {
        const baseName =
          entry.fileName.split("/").pop()?.replace(/(\.plugin)?\.(json|tsx|ts|jsx|js|mjs)$/i, "") ||
          cand.id;
        if (seen.has(cand.id.trim())) continue;
        seen.add(cand.id.trim());
        found.push({
          fileName: entry.fileName,
          definition: {
            ...cand,
            id: cand.id.trim(),
            name: cand.name.trim() || baseName,
            version:
              typeof cand.version === "string" && cand.version.trim()
                ? cand.version.trim()
                : "1.0.0",
            description:
              typeof cand.description === "string" && cand.description.trim()
                ? cand.description.trim()
                : `إضافة داخلية من ${entry.fileName}`,
            defaultEnabled: Boolean(cand.defaultEnabled ?? false),
            slots: normalizeSlots(cand.slots),
            defaultSettings:
              cand.defaultSettings && typeof cand.defaultSettings === "object"
                ? { ...cand.defaultSettings }
                : {},
          },
        });
      }
    }
  }
  try {
    const extra = typeof window !== "undefined" ? window.__DZBUILD_INTERNAL_PLUGINS__ : undefined;
    if (Array.isArray(extra)) {
      for (const cand of extra) {
        if (isPluginDefinitionLike(cand) && !seen.has(cand.id.trim())) {
          seen.add(cand.id.trim());
          found.push({
            fileName: cand.fileName ?? `${cand.id}.tsx`,
            definition: {
              ...cand,
              id: cand.id.trim(),
              slots: normalizeSlots(cand.slots),
            } as PluginDefinition,
          });
        }
      }
    }
  } catch {
    // تجاهل
  }
  return found;
}

export function getAllRegisteredPlugins(): RegisteredPlugin[] {
  const runtime = readRuntimeStateMap();
  const defs = collectDefinitions();
  return defs.map((item) => {
    const saved = runtime[item.definition.id];
    const defaultSettings = item.definition.defaultSettings ?? {};
    return {
      definition: item.definition,
      state: {
        enabled: saved ? Boolean(saved.enabled) : Boolean(item.definition.defaultEnabled ?? false),
        settings: { ...defaultSettings, ...(saved?.settings ?? {}) },
        lastError: saved?.lastError ?? null,
        updatedAt: saved?.updatedAt ?? Date.now(),
      },
      source: "internal-folder" as const,
      fileName: item.fileName,
      presentInFolder: true,
    };
  });
}

export function getPluginCustomizeMode(): PluginCustomizeModeState {
  const empty: PluginCustomizeModeState = {
    active: false,
    pluginId: null,
    pluginName: null,
    targetSlots: [],
    startedAt: null,
  };
  try {
    if (typeof window === "undefined") return empty;
    const raw = window.localStorage.getItem(CUSTOMIZE_MODE_KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<PluginCustomizeModeState>;
    if (typeof parsed !== "object" || !parsed) return empty;
    return {
      active: Boolean(parsed.active),
      pluginId: typeof parsed.pluginId === "string" ? parsed.pluginId : null,
      pluginName: typeof parsed.pluginName === "string" ? parsed.pluginName : null,
      targetSlots: normalizeSlots(parsed.targetSlots),
      startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : null,
    };
  } catch {
    return empty;
  }
}

function setCustomizeModeInternal(state: PluginCustomizeModeState): PluginCustomizeModeState {
  try {
    if (typeof window !== "undefined") {
      if (!state.active || !state.pluginId) {
        const cleared: PluginCustomizeModeState = {
          active: false,
          pluginId: null,
          pluginName: null,
          targetSlots: [],
          startedAt: null,
        };
        window.localStorage.removeItem(CUSTOMIZE_MODE_KEY);
        emitCustomizeModeChanged(cleared);
        return cleared;
      }
      window.localStorage.setItem(CUSTOMIZE_MODE_KEY, JSON.stringify(state));
    }
    emitCustomizeModeChanged(state);
    return state;
  } catch {
    emitCustomizeModeChanged(state);
    return state;
  }
}

export function startPluginCustomizeMode(pluginId: string): PluginCustomizeModeState {
  const plugins = getAllRegisteredPlugins();
  const target = plugins.find((p) => p.definition.id === pluginId);
  if (!target) return getPluginCustomizeMode();
  return setCustomizeModeInternal({
    active: true,
    pluginId: target.definition.id,
    pluginName: target.definition.name,
    targetSlots: [...target.definition.slots],
    startedAt: Date.now(),
  });
}

export function stopPluginCustomizeMode(pluginId?: string): PluginCustomizeModeState {
  const current = getPluginCustomizeMode();
  if (pluginId && current.pluginId && current.pluginId !== pluginId) return current;
  return setCustomizeModeInternal({
    active: false,
    pluginId: null,
    pluginName: null,
    targetSlots: [],
    startedAt: null,
  });
}

export function updatePluginSettings(
  pluginId: string,
  patch: Record<string, unknown>,
  options?: { replace?: boolean },
): RegisteredPlugin[] {
  const map = readRuntimeStateMap();
  const current = map[pluginId] ?? {
    enabled: false,
    settings: {},
    lastError: null,
    updatedAt: Date.now(),
  };
  const base = getAllRegisteredPlugins().find((p) => p.definition.id === pluginId);
  const defaults = base?.definition.defaultSettings ?? {};
  map[pluginId] = {
    enabled: current.enabled,
    settings: options?.replace ? { ...patch } : { ...defaults, ...current.settings, ...patch },
    lastError: current.lastError ?? null,
    updatedAt: Date.now(),
  };
  const ok = writeRuntimeStateMap(map);
  if (!ok) {
    throw new Error("STORAGE_QUOTA_EXCEEDED");
  }
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function resetPluginSettings(pluginId: string): RegisteredPlugin[] {
  const map = readRuntimeStateMap();
  const base = getAllRegisteredPlugins().find((p) => p.definition.id === pluginId);
  const defaults = base?.definition.defaultSettings ?? {};
  if (map[pluginId]) {
    map[pluginId] = {
      enabled: map[pluginId].enabled,
      settings: { ...defaults },
      lastError: null,
      updatedAt: Date.now(),
    };
    writeRuntimeStateMap(map);
  }
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function setPluginEnabled(pluginId: string, enabled: boolean): RegisteredPlugin[] {
  const map = readRuntimeStateMap();
  const current = map[pluginId] ?? {
    enabled: false,
    settings: {},
    lastError: null,
    updatedAt: Date.now(),
  };
  map[pluginId] = { ...current, enabled, updatedAt: Date.now() };
  writeRuntimeStateMap(map);
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function setPluginError(pluginId: string, error: string | Error | null): RegisteredPlugin[] {
  const map = readRuntimeStateMap();
  const current = map[pluginId] ?? {
    enabled: false,
    settings: {},
    lastError: null,
    updatedAt: Date.now(),
  };
  const message = error == null ? null : error instanceof Error ? error.message : String(error);
  map[pluginId] = { ...current, lastError: message, updatedAt: Date.now() };
  writeRuntimeStateMap(map);
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function clearPluginError(pluginId: string): RegisteredPlugin[] {
  return setPluginError(pluginId, null);
}

export function deletePluginById(pluginId: string): {
  deletedPlugin: RegisteredPlugin | null;
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  const before = getAllRegisteredPlugins();
  const deletedPlugin = before.find((p) => p.definition.id === pluginId) ?? null;
  const map = readRuntimeStateMap();
  delete map[pluginId];
  writeRuntimeStateMap(map);
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(`${INTERNAL_REGISTRY_KEY}:${pluginId}`);
    }
  } catch {
    // تجاهل
  }
  emitPluginsChanged();
  const plugins = getAllRegisteredPlugins();
  const result: PluginRefreshResult = {
    totalDiscovered: plugins.length,
    enabledCount: plugins.filter((p) => p.state.enabled).length,
    folderPath: PLUGINS_INTERNAL_DIR,
    usingFallback: false,
    scannedAt: Date.now(),
    message: deletedPlugin ? `تم حذف إضافة «${deletedPlugin.definition.name}»` : "تم حذف الإضافة",
  };
  return { deletedPlugin, plugins, result };
}

export type RefreshPluginsCallback = (
  nextPlugins: RegisteredPlugin[],
  result: PluginRefreshResult,
) => void;

export function refreshPluginsRegistry(onUpdated?: RefreshPluginsCallback): {
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  const plugins = getAllRegisteredPlugins();
  const result: PluginRefreshResult = {
    totalDiscovered: plugins.length,
    enabledCount: plugins.filter((p) => p.state.enabled).length,
    folderPath: PLUGINS_INTERNAL_DIR,
    usingFallback: false,
    scannedAt: Date.now(),
    message: "تم تحديث الإضافات",
  };
  emitPluginsChanged();
  if (typeof onUpdated === "function") {
    try {
      onUpdated(plugins, result);
    } catch {
      // تجاهل
    }
  }
  return { plugins, result };
}

export function refreshPlugins(onUpdated?: RefreshPluginsCallback): {
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  return refreshPluginsRegistry(onUpdated);
}

export function createPluginHostContext(args: {
  session: PluginHostContextValue["session"];
  lang: string;
  customizeMode?: PluginCustomizeModeState;
  notify?: PluginHostContextValue["notify"];
  onPluginsUpdated?: (next: RegisteredPlugin[], result?: PluginRefreshResult) => void;
}): PluginHostContextValue {
  const customizeMode = args.customizeMode ?? getPluginCustomizeMode();
  return {
    session: args.session,
    lang: args.lang,
    programPathHint: "",
    pluginsFolderName: PLUGINS_FOLDER_NAME,
    activePluginsFolderPath: PLUGINS_INTERNAL_DIR,
    usingFallbackFolder: false,
    customizeMode,
    notify: args.notify ?? (() => undefined),
    refreshPlugins: (onUpdated?: RefreshPluginsCallback) => {
      const { plugins, result } = refreshPluginsRegistry(onUpdated);
      args.onPluginsUpdated?.(plugins, result);
      return result;
    },
    importExternalAddon: async () => {
      const plugins = getAllRegisteredPlugins();
      return {
        totalDiscovered: plugins.length,
        enabledCount: plugins.filter((p) => p.state.enabled).length,
        folderPath: PLUGINS_INTERNAL_DIR,
        usingFallback: false,
        scannedAt: Date.now(),
        message: "تم استيراد الإضافة",
      };
    },
    updatePluginSettings: (pluginId, patch, options) => {
      const next = updatePluginSettings(pluginId, patch, options);
      args.onPluginsUpdated?.(next);
      return next;
    },
    resetPluginSettings: (pluginId) => {
      const next = resetPluginSettings(pluginId);
      args.onPluginsUpdated?.(next);
      return next;
    },
    startPluginCustomizeMode: (pluginId) => startPluginCustomizeMode(pluginId),
    stopPluginCustomizeMode: (pluginId) => stopPluginCustomizeMode(pluginId),
  };
}

export async function importExternalAddon(
  _files: ImportedAddonFile[],
  _folderName?: string,
): Promise<PluginRefreshResult> {
  const { result } = refreshPlugins();
  return result;
}
