import { loginLogoPlugin } from "./loginLogoPlugin";
import { posMenuIconsPlugin } from "./posMenuIconsPlugin";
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

const BUILTIN_INTERNAL_PLUGINS: ReadonlyArray<{
  fileName: string;
  definition: PluginDefinition;
}> = [
  {
    fileName: "loginLogoPlugin.tsx",
    definition: loginLogoPlugin,
  },
  {
    fileName: "posMenuIconsPlugin.tsx",
    definition: posMenuIconsPlugin,
  },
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

/**
 * Discovers any plugin modules/manifests placed internally inside src/lib/plugins
 * (excluding core framework files: types.ts, host.ts, index.ts).
 */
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
          entries.push({
            fileName: cleanName,
            exports: modExports,
          });
        }
      }
    }
  } catch {
    // ignore glob errors in non-Vite environments
  }

  for (const builtin of BUILTIN_INTERNAL_PLUGINS) {
    entries.push({
      fileName: builtin.fileName,
      exports: { default: builtin.definition, plugin: builtin.definition },
    });
  }

  if (typeof window !== "undefined" && Array.isArray(window.__DZBUILD_INTERNAL_PLUGINS__)) {
    for (const item of window.__DZBUILD_INTERNAL_PLUGINS__) {
      if (!item || typeof item !== "object") continue;
      const fname =
        typeof item.fileName === "string" && item.fileName.trim()
          ? item.fileName.trim()
          : `${String(item.id ?? "internal-plugin")}.tsx`;
      entries.push({
        fileName: fname,
        exports: { default: item, plugin: item },
      });
    }
  }

  return entries;
}

function extractPluginDefinitionsFromModule(
  entry: InternalPluginModuleEntry,
): Array<{ fileName: string; definition: PluginDefinition }> {
  const found: Array<{ fileName: string; definition: PluginDefinition }> = [];
  const candidates: unknown[] = [];

  if (entry.exports.default) candidates.push(entry.exports.default);
  if (entry.exports.plugin) candidates.push(entry.exports.plugin);
  if (entry.exports.definition) candidates.push(entry.exports.definition);
  if (Array.isArray(entry.exports.plugins)) {
    for (const p of entry.exports.plugins) candidates.push(p);
  }

  for (const val of Object.values(entry.exports)) {
    if (!candidates.includes(val)) candidates.push(val);
  }

  for (const cand of candidates) {
    if (isPluginDefinitionLike(cand)) {
      const baseName =
        entry.fileName.split("/").pop()?.replace(/(\.plugin)?\.(json|tsx|ts|jsx|js|mjs)$/i, "") ||
        cand.id;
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

  return found;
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

function writeRuntimeStateMap(map: Record<string, PluginRuntimeState>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(RUNTIME_STATE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function readDismissedInternalPluginIds(): Set<string> {
  try {
    if (typeof window === "undefined") return new Set();
    const raw = window.localStorage.getItem(INTERNAL_REGISTRY_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as { dismissedIds?: unknown };
    if (!Array.isArray(parsed?.dismissedIds)) return new Set();
    return new Set(parsed.dismissedIds.filter((x): x is string => typeof x === "string"));
  } catch {
    return new Set();
  }
}

function writeDismissedInternalPluginIds(ids: Set<string>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      INTERNAL_REGISTRY_KEY,
      JSON.stringify({ dismissedIds: Array.from(ids) }),
    );
  } catch {
    // ignore storage errors
  }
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
    if (!parsed.active || typeof parsed.pluginId !== "string" || !parsed.pluginId) {
      return empty;
    }
    return {
      active: true,
      pluginId: parsed.pluginId,
      pluginName: typeof parsed.pluginName === "string" ? parsed.pluginName : parsed.pluginId,
      targetSlots: normalizeSlots(parsed.targetSlots),
      startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : Date.now(),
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
  if (!target) {
    return getPluginCustomizeMode();
  }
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
  if (pluginId && current.pluginId && current.pluginId !== pluginId) {
    return current;
  }
  return setCustomizeModeInternal({
    active: false,
    pluginId: null,
    pluginName: null,
    targetSlots: [],
    startedAt: null,
  });
}

export function getAllRegisteredPlugins(): RegisteredPlugin[] {
  const stateMap = readRuntimeStateMap();
  const dismissed = readDismissedInternalPluginIds();
  const modules = discoverInternalPluginModules();
  const seenIds = new Set<string>();
  const list: RegisteredPlugin[] = [];

  for (const mod of modules) {
    const extracted = extractPluginDefinitionsFromModule(mod);
    for (const { fileName, definition } of extracted) {
      if (seenIds.has(definition.id) || dismissed.has(definition.id)) continue;
      seenIds.add(definition.id);

      const saved = stateMap[definition.id];
      const baseDefault = { ...(definition.defaultSettings ?? {}) };
      const enabled = saved ? Boolean(saved.enabled) : Boolean(definition.defaultEnabled ?? false);

      list.push({
        definition,
        source: "internal-folder",
        fileName,
        presentInFolder: true,
        state: {
          enabled,
          settings: saved?.settings ? { ...baseDefault, ...saved.settings } : baseDefault,
          lastError: saved?.lastError ?? null,
          updatedAt: saved?.updatedAt ?? 0,
        },
      });
    }
  }

  return list;
}

export function setPluginEnabled(pluginId: string, enabled: boolean): RegisteredPlugin[] {
  const plugins = getAllRegisteredPlugins();
  const target = plugins.find((p) => p.definition.id === pluginId);
  const map = readRuntimeStateMap();
  const existing = map[pluginId];

  map[pluginId] = {
    enabled,
    settings: existing?.settings ?? target?.state.settings ?? {},
    lastError: enabled ? null : existing?.lastError ?? null,
    updatedAt: Date.now(),
  };
  writeRuntimeStateMap(map);
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function updatePluginSettings(
  pluginId: string,
  patch: Record<string, unknown>,
  options?: { replace?: boolean },
): RegisteredPlugin[] {
  const plugins = getAllRegisteredPlugins();
  const target = plugins.find((p) => p.definition.id === pluginId);
  const map = readRuntimeStateMap();
  const existing = map[pluginId];
  const currentSettings = options?.replace
    ? { ...(target?.definition.defaultSettings ?? {}) }
    : { ...(target?.definition.defaultSettings ?? {}), ...(existing?.settings ?? {}) };

  const nextSettings: Record<string, unknown> = {
    ...currentSettings,
    ...patch,
  };

  map[pluginId] = {
    enabled: existing ? Boolean(existing.enabled) : Boolean(target?.definition.defaultEnabled ?? false),
    settings: nextSettings,
    lastError: existing?.lastError ?? null,
    updatedAt: Date.now(),
  };
  writeRuntimeStateMap(map);
  emitPluginsChanged();
  return getAllRegisteredPlugins();
}

export function resetPluginSettings(pluginId: string): RegisteredPlugin[] {
  const plugins = getAllRegisteredPlugins();
  const target = plugins.find((p) => p.definition.id === pluginId);
  const defaults = { ...(target?.definition.defaultSettings ?? {}) };
  return updatePluginSettings(pluginId, defaults, { replace: true });
}

export function setPluginError(pluginId: string, errorMessage: string | null): void {
  const map = readRuntimeStateMap();
  const existing = map[pluginId] ?? {
    enabled: false,
    settings: {},
    updatedAt: Date.now(),
  };
  map[pluginId] = {
    ...existing,
    lastError: errorMessage,
    updatedAt: Date.now(),
  };
  writeRuntimeStateMap(map);
  emitPluginsChanged();
}

export function deletePluginById(pluginId: string): {
  deletedPlugin: RegisteredPlugin | null;
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  const currentPlugins = getAllRegisteredPlugins();
  const target = currentPlugins.find((p) => p.definition.id === pluginId) ?? null;

  const dismissed = readDismissedInternalPluginIds();
  dismissed.add(pluginId);
  writeDismissedInternalPluginIds(dismissed);

  const map = readRuntimeStateMap();
  if (pluginId in map) {
    delete map[pluginId];
    writeRuntimeStateMap(map);
  }

  const customizeState = getPluginCustomizeMode();
  if (customizeState.pluginId === pluginId) {
    stopPluginCustomizeMode(pluginId);
  }

  const refreshed = refreshPluginsRegistry();
  emitPluginsChanged();
  return {
    deletedPlugin: target,
    plugins: refreshed.plugins,
    result: refreshed.result,
  };
}

export function refreshPluginsRegistry(): {
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  writeDismissedInternalPluginIds(new Set());
  const plugins = getAllRegisteredPlugins();
  const enabledCount = plugins.filter((p) => p.state.enabled).length;
  const now = Date.now();

  const result: PluginRefreshResult = {
    totalDiscovered: plugins.length,
    enabledCount,
    folderPath: PLUGINS_INTERNAL_DIR,
    usingFallback: false,
    scannedAt: now,
    message: `تم تحديث الإضافات الداخلية — تم العثور على ${plugins.length} إضافة (${enabledCount} مفعّلة).`,
  };

  emitPluginsChanged();
  return { plugins, result };
}

export function createPluginHostContext(params: {
  session: PluginHostContextValue["session"];
  lang: string;
  notify: PluginHostContextValue["notify"];
  onPluginsUpdated?: (plugins: RegisteredPlugin[], result: PluginRefreshResult) => void;
}): PluginHostContextValue {
  const customizeMode = getPluginCustomizeMode();

  return {
    session: params.session,
    lang: params.lang,
    programPathHint: PLUGINS_INTERNAL_DIR,
    pluginsFolderName: PLUGINS_FOLDER_NAME,
    activePluginsFolderPath: PLUGINS_INTERNAL_DIR,
    usingFallbackFolder: false,
    customizeMode,
    notify: params.notify,
    refreshPlugins: () => {
      const { plugins, result } = refreshPluginsRegistry();
      params.onPluginsUpdated?.(plugins, result);
      return result;
    },
    importExternalAddon: async (_files: ImportedAddonFile[]) => {
      const { plugins, result } = refreshPluginsRegistry();
      params.onPluginsUpdated?.(plugins, result);
      return result;
    },
    updatePluginSettings: (pluginId, patch, options) => {
      const next = updatePluginSettings(pluginId, patch, options);
      const refreshed = refreshPluginsRegistry();
      params.onPluginsUpdated?.(refreshed.plugins, refreshed.result);
      return next;
    },
    resetPluginSettings: (pluginId) => {
      const next = resetPluginSettings(pluginId);
      const refreshed = refreshPluginsRegistry();
      params.onPluginsUpdated?.(refreshed.plugins, refreshed.result);
      return next;
    },
    startPluginCustomizeMode: (pluginId) => {
      return startPluginCustomizeMode(pluginId);
    },
    stopPluginCustomizeMode: (pluginId) => {
      return stopPluginCustomizeMode(pluginId);
    },
  };
}
