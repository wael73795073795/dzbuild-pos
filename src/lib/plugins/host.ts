import {
  DEFAULT_STORE_LOGO_SETTINGS,
  STORE_LOGO_PLUGIN_FILE_NAME,
  storeLogoPlugin,
} from "./store-logo-plugin";
import type {
  PluginDefinition,
  PluginHostContextValue,
  PluginRefreshResult,
  PluginRuntimeState,
  RegisteredPlugin,
} from "./types";

export const PLUGINS_FOLDER_NAME = "plugins";
export const PRIMARY_PROGRAM_DIR = "C:\\Program Files\\DZBuild POS";
export const PRIMARY_PLUGINS_DIR = `${PRIMARY_PROGRAM_DIR}\\${PLUGINS_FOLDER_NAME}`;
export const FALLBACK_PLUGINS_DIR = "%LOCALAPPDATA%\\DZBuild POS\\plugins";

const RUNTIME_STATE_KEY = "dzbuild_plugins_runtime_state_v1";
const FOLDER_FILES_KEY = "dzbuild_plugins_folder_files_v1";
const SEEDED_INITIAL_SAMPLE_KEY = "dzbuild_plugins_initial_sample_seeded_v1";
const EXTERNAL_MANIFESTS_KEY = "dzbuild_external_plugins_registry_v1";

interface ExternalPluginFileDescriptor {
  fileName: string;
  pluginId: string;
  manifest?: Partial<PluginDefinition>;
}

interface DzbuildDesktopFsBridge {
  canWriteProgramDir?: boolean;
  ensurePluginsFolder?: () => { folderPath: string; usingFallback: boolean; files?: string[] };
  listPluginFiles?: () => string[];
  writePluginFile?: (fileName: string, content: string) => boolean;
  deletePluginFile?: (fileName: string) => boolean;
}

declare global {
  interface Window {
    __DZBUILD_PLUGINS__?: PluginDefinition[];
    __DZBUILD_REGISTER_PLUGIN__?: (plugin: PluginDefinition) => void;
    dzbuildFs?: DzbuildDesktopFsBridge;
  }
}

function getDesktopFs(): DzbuildDesktopFsBridge | undefined {
  return (window as unknown as { dzbuildFs?: DzbuildDesktopFsBridge }).dzbuildFs;
}

function readStoredFolderFiles(): string[] {
  try {
    const raw = window.localStorage.getItem(FOLDER_FILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeStoredFolderFiles(files: string[]): void {
  try {
    const unique = Array.from(new Set(files.map((f) => f.trim()).filter(Boolean)));
    window.localStorage.setItem(FOLDER_FILES_KEY, JSON.stringify(unique));
  } catch {
    // ignore storage errors
  }
}

export function ensurePluginsFolderAndInitialSample(): {
  folderPath: string;
  usingFallback: boolean;
  files: string[];
} {
  const fsBridge = getDesktopFs();
  const baseInfo = detectPluginsFolderInfo();

  if (fsBridge?.ensurePluginsFolder) {
    try {
      const res = fsBridge.ensurePluginsFolder();
      const seededBefore = window.localStorage.getItem(SEEDED_INITIAL_SAMPLE_KEY) === "1";
      let files = Array.isArray(res.files)
        ? res.files
        : fsBridge.listPluginFiles
          ? fsBridge.listPluginFiles()
          : [];

      if (!seededBefore) {
        window.localStorage.setItem(SEEDED_INITIAL_SAMPLE_KEY, "1");
        if (!files.includes(STORE_LOGO_PLUGIN_FILE_NAME) && fsBridge.writePluginFile) {
          const sampleManifest = JSON.stringify(
            {
              id: storeLogoPlugin.id,
              name: storeLogoPlugin.name,
              version: storeLogoPlugin.version,
              author: storeLogoPlugin.author,
              description: storeLogoPlugin.description,
              defaultEnabled: false,
              slots: storeLogoPlugin.slots,
              defaultSettings: storeLogoPlugin.defaultSettings,
            },
            null,
            2,
          );
          fsBridge.writePluginFile(STORE_LOGO_PLUGIN_FILE_NAME, sampleManifest);
          files = fsBridge.listPluginFiles
            ? fsBridge.listPluginFiles()
            : [...files, STORE_LOGO_PLUGIN_FILE_NAME];
        }
      }

      writeStoredFolderFiles(files);
      return {
        folderPath: res.folderPath || baseInfo.activePluginsFolderPath,
        usingFallback: Boolean(res.usingFallback),
        files,
      };
    } catch {
      // fall through to browser/local state simulation
    }
  }

  let files = readStoredFolderFiles();
  const seededBefore = window.localStorage.getItem(SEEDED_INITIAL_SAMPLE_KEY) === "1";

  if (!seededBefore) {
    window.localStorage.setItem(SEEDED_INITIAL_SAMPLE_KEY, "1");
    if (!files.includes(STORE_LOGO_PLUGIN_FILE_NAME)) {
      files = [...files, STORE_LOGO_PLUGIN_FILE_NAME];
      writeStoredFolderFiles(files);
    }
  }

  return {
    folderPath: baseInfo.activePluginsFolderPath,
    usingFallback: baseInfo.usingFallbackFolder,
    files,
  };
}

export function detectPluginsFolderInfo(): {
  activePluginsFolderPath: string;
  usingFallbackFolder: boolean;
  note: string;
} {
  const fsBridge = getDesktopFs();
  const canWrite = typeof fsBridge?.canWriteProgramDir === "boolean" ? fsBridge.canWriteProgramDir : false;

  if (canWrite) {
    return {
      activePluginsFolderPath: PRIMARY_PLUGINS_DIR,
      usingFallbackFolder: false,
      note: `يتم القراءة مباشرة من مجلد الإضافات بجوار البرنامج: ${PRIMARY_PLUGINS_DIR}`,
    };
  }

  return {
    activePluginsFolderPath: PRIMARY_PLUGINS_DIR,
    usingFallbackFolder: true,
    note: `المسار بجوار البرنامج هو ${PRIMARY_PLUGINS_DIR} (وفي حال قيود صلاحيات Program Files يُستخدم المسار القابل للكتابة: ${FALLBACK_PLUGINS_DIR}).`,
  };
}

function readRuntimeStateMap(): Record<string, PluginRuntimeState> {
  try {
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
    window.localStorage.setItem(RUNTIME_STATE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function removePluginRuntimeState(pluginId: string): void {
  const map = readRuntimeStateMap();
  if (pluginId in map) {
    delete map[pluginId];
    writeRuntimeStateMap(map);
  }
}

function readExternalDefinitions(): ExternalPluginFileDescriptor[] {
  const results: ExternalPluginFileDescriptor[] = [];
  const seenIds = new Set<string>();

  const pushSafe = (item: unknown, defaultFileName?: string) => {
    if (!item || typeof item !== "object") return;
    const def = item as Partial<PluginDefinition> & { fileName?: string };
    if (typeof def.id !== "string" || !def.id.trim()) return;
    if (typeof def.name !== "string" || !def.name.trim()) return;
    const cleanId = def.id.trim();
    if (seenIds.has(cleanId)) return;
    seenIds.add(cleanId);

    const normalized: PluginDefinition = {
      id: cleanId,
      name: def.name.trim(),
      version: typeof def.version === "string" && def.version.trim() ? def.version.trim() : "1.0.0",
      author: typeof def.author === "string" ? def.author : undefined,
      description:
        typeof def.description === "string" && def.description.trim()
          ? def.description.trim()
          : "إضافة خارجية مسجلة في مجلد الإضافات.",
      defaultEnabled: false,
      requiredPermission: def.requiredPermission,
      slots: Array.isArray(def.slots) && def.slots.length > 0 ? def.slots : ["pos.entry.top"],
      defaultSettings:
        def.defaultSettings && typeof def.defaultSettings === "object"
          ? def.defaultSettings
          : {},
      SettingsComponent: def.SettingsComponent,
      slotRenderers: def.slotRenderers,
    };

    results.push({
      fileName:
        typeof def.fileName === "string" && def.fileName.trim()
          ? def.fileName.trim()
          : defaultFileName || `${cleanId}.plugin.json`,
      pluginId: cleanId,
      manifest: normalized,
    });
  };

  if (Array.isArray(window.__DZBUILD_PLUGINS__)) {
    for (const p of window.__DZBUILD_PLUGINS__) pushSafe(p);
  }

  try {
    const raw = window.localStorage.getItem(EXTERNAL_MANIFESTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const p of parsed) pushSafe(p);
      }
    }
  } catch {
    // ignore storage errors
  }

  return results;
}

export function getAllRegisteredPlugins(): RegisteredPlugin[] {
  const ensured = ensurePluginsFolderAndInitialSample();
  const folderFilesSet = new Set(ensured.files.map((f) => f.toLowerCase()));
  const stateMap = readRuntimeStateMap();

  const candidates: Array<{
    def: PluginDefinition;
    fileName: string;
    presentInFolder: boolean;
  }> = [];

  if (folderFilesSet.has(STORE_LOGO_PLUGIN_FILE_NAME.toLowerCase())) {
    candidates.push({
      def: storeLogoPlugin,
      fileName: STORE_LOGO_PLUGIN_FILE_NAME,
      presentInFolder: true,
    });
  }

  const externalDefs = readExternalDefinitions();
  for (const ext of externalDefs) {
    if (!ext.manifest || !ext.manifest.id) continue;
    const isInFolder =
      folderFilesSet.size === 0 ? true : folderFilesSet.has(ext.fileName.toLowerCase());
    if (!isInFolder) continue;

    candidates.push({
      def: ext.manifest as PluginDefinition,
      fileName: ext.fileName,
      presentInFolder: true,
    });
  }

  return candidates.map(({ def, fileName, presentInFolder }) => {
    const saved = stateMap[def.id];
    const baseDefault =
      def.id === storeLogoPlugin.id
        ? { ...DEFAULT_STORE_LOGO_SETTINGS, ...(def.defaultSettings ?? {}) }
        : { ...(def.defaultSettings ?? {}) };

    const enabled = saved ? Boolean(saved.enabled) : Boolean(def.defaultEnabled ?? false);

    return {
      definition: def,
      source: "external-folder",
      fileName,
      presentInFolder,
      state: {
        enabled,
        settings: saved?.settings ? { ...baseDefault, ...saved.settings } : baseDefault,
        lastError: saved?.lastError ?? null,
        updatedAt: saved?.updatedAt ?? 0,
      },
    };
  });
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
  return getAllRegisteredPlugins();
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
}

export function removePluginFileFromFolder(fileName: string): void {
  const fsBridge = getDesktopFs();
  if (fsBridge?.deletePluginFile) {
    try {
      fsBridge.deletePluginFile(fileName);
    } catch {
      // ignore fs errors
    }
  }
  const current = readStoredFolderFiles();
  const next = current.filter((f) => f.toLowerCase() !== fileName.toLowerCase());
  writeStoredFolderFiles(next);
}

export function deletePluginById(pluginId: string): {
  deletedPlugin: RegisteredPlugin | null;
  plugins: RegisteredPlugin[];
  result: PluginRefreshResult;
} {
  const currentPlugins = getAllRegisteredPlugins();
  const target = currentPlugins.find((p) => p.definition.id === pluginId) ?? null;

  if (target) {
    removePluginFileFromFolder(target.fileName);
  }
  removePluginRuntimeState(pluginId);

  const refreshed = refreshPluginsRegistry();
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
  const ensured = ensurePluginsFolderAndInitialSample();
  const plugins = getAllRegisteredPlugins();
  const enabledCount = plugins.filter((p) => p.state.enabled).length;
  const now = Date.now();

  const result: PluginRefreshResult = {
    totalDiscovered: plugins.length,
    enabledCount,
    folderPath: ensured.folderPath,
    usingFallback: ensured.usingFallback,
    scannedAt: now,
    message: `تم تحديث الإضافات — تم العثور على ${plugins.length} إضافة (${enabledCount} مفعّلة).`,
  };

  return { plugins, result };
}

export function createPluginHostContext(params: {
  session: PluginHostContextValue["session"];
  lang: string;
  notify: PluginHostContextValue["notify"];
  onPluginsUpdated?: (plugins: RegisteredPlugin[], result: PluginRefreshResult) => void;
}): PluginHostContextValue {
  const folderInfo = detectPluginsFolderInfo();

  return {
    session: params.session,
    lang: params.lang,
    programPathHint: `${PRIMARY_PROGRAM_DIR}\\dzbuild-pos.exe`,
    pluginsFolderName: PLUGINS_FOLDER_NAME,
    activePluginsFolderPath: folderInfo.activePluginsFolderPath,
    usingFallbackFolder: folderInfo.usingFallbackFolder,
    notify: params.notify,
    refreshPlugins: () => {
      const { plugins, result } = refreshPluginsRegistry();
      params.onPluginsUpdated?.(plugins, result);
      return result;
    },
  };
}
