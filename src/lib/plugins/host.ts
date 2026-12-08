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

export const PLUGINS_FOLDER_NAME = "plugins";
export const PRIMARY_PROGRAM_DIR = "C:\\Program Files\\DZBuild POS";
export const PRIMARY_PLUGINS_DIR = `${PRIMARY_PROGRAM_DIR}\\${PLUGINS_FOLDER_NAME}`;
export const FALLBACK_PLUGINS_DIR = "%APPDATA%\\dev.dzbuild.pos\\plugins";

export const RUNTIME_STATE_KEY = "dzbuild_plugins_runtime_state_v1";
export const FOLDER_FILES_KEY = "dzbuild_plugins_folder_files_v1";
export const EXTERNAL_MANIFESTS_KEY = "dzbuild_external_plugins_registry_v1";
export const CUSTOMIZE_MODE_KEY = "dzbuild_plugins_customize_mode_v1";
export const PLUGINS_CHANGED_EVENT = "dzbuild:plugins-changed";
export const CUSTOMIZE_MODE_EVENT = "dzbuild:plugin-customize-mode";

interface DzbuildDesktopFsBridge {
  canWriteProgramDir?: boolean;
  ensurePluginsFolder?: () => { folderPath: string; usingFallback: boolean; files?: string[] };
  listPluginFiles?: () => string[];
  readPluginFile?: (fileName: string) => string | Uint8Array | null;
  writePluginFile?: (fileName: string, content: string | Uint8Array) => boolean;
  deletePluginFile?: (fileName: string) => boolean;
}

declare global {
  interface Window {
    __DZBUILD_PLUGINS__?: Array<Partial<PluginDefinition> & ExternalPluginManifest & { fileName?: string }>;
    __DZBUILD_REGISTER_PLUGIN__?: (plugin: Partial<PluginDefinition> & ExternalPluginManifest) => void;
    dzbuildFs?: DzbuildDesktopFsBridge;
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

function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

function getDesktopFs(): DzbuildDesktopFsBridge | undefined {
  if (typeof window === "undefined") return undefined;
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

function readSavedExternalRegistry(): Array<Record<string, unknown>> {
  try {
    const raw = window.localStorage.getItem(EXTERNAL_MANIFESTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
      : [];
  } catch {
    return [];
  }
}

function writeSavedExternalRegistry(items: Array<Record<string, unknown>>): void {
  try {
    window.localStorage.setItem(EXTERNAL_MANIFESTS_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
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
      note: `يتم القراءة مباشرة من مجلد الإضافات الخارجي: ${PRIMARY_PLUGINS_DIR}`,
    };
  }

  return {
    activePluginsFolderPath: PRIMARY_PLUGINS_DIR,
    usingFallbackFolder: true,
    note: `البرنامج التنفيذي في ${PRIMARY_PROGRAM_DIR} ويتم حفظ البيانات والإعدادات بشكل دائم في تخزين التطبيق (${FALLBACK_PLUGINS_DIR} / EBWebView).`,
  };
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
      const files = Array.isArray(res.files)
        ? res.files
        : fsBridge.listPluginFiles
          ? fsBridge.listPluginFiles()
          : [];
      writeStoredFolderFiles(files);
      return {
        folderPath: res.folderPath || baseInfo.activePluginsFolderPath,
        usingFallback: Boolean(res.usingFallback),
        files,
      };
    } catch {
      // fall through
    }
  }

  const files = readStoredFolderFiles();
  return {
    folderPath: baseInfo.activePluginsFolderPath,
    usingFallback: baseInfo.usingFallbackFolder,
    files,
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

export function getPluginCustomizeMode(): PluginCustomizeModeState {
  const empty: PluginCustomizeModeState = {
    active: false,
    pluginId: null,
    pluginName: null,
    targetSlots: [],
    startedAt: null,
  };
  try {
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

/**
 * Parses any external plugin source text or object (JSON manifest, JS/TS/TSX declaration block,
 * or metadata comments inside a .tsx/.ts/.js/.json file) into a normalized PluginDefinition.
 */
export function parseExternalPluginPayload(
  rawContent: string,
  fileName: string,
  extraAssets?: Record<string, string>,
): PluginDefinition | null {
  const cleanFile = fileName.trim();
  const baseName = cleanFile.replace(/(\.plugin)?\.(json|tsx|ts|jsx|js|mjs|css|html)$/i, "") || "external-addon";

  // 1) Try JSON first
  try {
    const parsed = JSON.parse(rawContent) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      const id =
        typeof parsed.id === "string" && parsed.id.trim()
          ? parsed.id.trim()
          : `ext.${baseName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`;
      const name =
        typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : baseName;
      const version =
        typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "1.0.0";
      const description =
        typeof parsed.description === "string" && parsed.description.trim()
          ? parsed.description.trim()
          : `إضافة خارجية مستوردة من الملف ${cleanFile}`;

      const defaultSettings: Record<string, unknown> = {
        ...(parsed.defaultSettings && typeof parsed.defaultSettings === "object"
          ? (parsed.defaultSettings as Record<string, unknown>)
          : {}),
        ...(typeof parsed.customTitle === "string" ? { customTitle: parsed.customTitle } : {}),
        ...(typeof parsed.bannerText === "string" ? { bannerText: parsed.bannerText } : {}),
        ...(typeof parsed.bannerSubtext === "string" ? { bannerSubtext: parsed.bannerSubtext } : {}),
        ...(typeof parsed.logoDataUrl === "string" ? { logoDataUrl: parsed.logoDataUrl } : {}),
        ...(typeof parsed.fitMode === "string" ? { fitMode: parsed.fitMode } : {}),
        ...(typeof parsed.widthPx === "number" ? { widthPx: parsed.widthPx } : {}),
        ...(typeof parsed.heightPx === "number" ? { heightPx: parsed.heightPx } : {}),
        ...(typeof parsed.scalePercent === "number" ? { scalePercent: parsed.scalePercent } : {}),
        ...(typeof parsed.showTitleBesideLogo === "boolean"
          ? { showTitleBesideLogo: parsed.showTitleBesideLogo }
          : {}),
      };

      if (typeof parsed.logoFile === "string" && extraAssets?.[parsed.logoFile] && !defaultSettings.logoDataUrl) {
        defaultSettings.logoDataUrl = extraAssets[parsed.logoFile];
      }

      return {
        id,
        name,
        version,
        author: typeof parsed.author === "string" ? parsed.author : "External Add-on",
        description,
        defaultEnabled: false,
        requiredPermission:
          typeof parsed.requiredPermission === "string"
            ? (parsed.requiredPermission as PluginDefinition["requiredPermission"])
            : undefined,
        slots: normalizeSlots(parsed.slots),
        defaultSettings,
      };
    }
  } catch {
    // Not raw JSON — parse .tsx / .ts / .js / text metadata & fields
  }

  // 2) Extract fields from .tsx / .ts / .js / text using regex/heuristic extraction
  const extractString = (keys: string[]): string | undefined => {
    for (const k of keys) {
      const re = new RegExp(`["']?${k}["']?\s*[:=]\s*["'\`]([^"'\`\r\n]+)["'\`]`, "i");
      const m = rawContent.match(re);
      if (m && m[1]?.trim()) return m[1].trim();
    }
    return undefined;
  };

  const extractNumber = (keys: string[]): number | undefined => {
    for (const k of keys) {
      const re = new RegExp(`["']?${k}["']?\s*[:=]\s*(\d+(?:\.\d+)?)`, "i");
      const m = rawContent.match(re);
      if (m && m[1]) {
        const num = Number(m[1]);
        if (Number.isFinite(num)) return num;
      }
    }
    return undefined;
  };

  const id =
    extractString(["id", "pluginId", "addonId"]) ||
    `ext.${baseName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")}`;
  const name = extractString(["name", "title", "pluginName", "addonName"]) || baseName;
  const version = extractString(["version"]) || "1.0.0";
  const author = extractString(["author"]) || "External TSX/TS Add-on";
  const description =
    extractString(["description", "desc"]) ||
    `إضافة خارجية بصيغة ${cleanFile.split(".").pop()?.toUpperCase() || "FILE"} (${cleanFile})`;

  const slotMatches = Array.from(
    rawContent.matchAll(
      /["'](pos\.menu\.cards|pos\.entry\.top|settings\.sections|login\.banner|login\.logo)["']/g,
    ),
  ).map((m) => m[1] as PluginSlotId);

  const slots: PluginSlotId[] =
    slotMatches.length > 0 ? Array.from(new Set(slotMatches)) : ["login.banner", "pos.entry.top"];

  const dataUrlMatch = rawContent.match(/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+/);
  const logoFileRef = extractString(["logoFile", "logo", "image"]);
  const resolvedLogo =
    dataUrlMatch?.[0] ||
    (logoFileRef && extraAssets?.[logoFileRef]) ||
    extraAssets?.["logo.png"] ||
    extraAssets?.["logo.jpg"] ||
    extraAssets?.["logo.webp"] ||
    null;

  const customTitle = extractString(["customTitle", "storeName", "brandTitle"]) || "";
  const bannerText = extractString(["bannerText", "noticeText", "welcomeText"]) || "";
  const bannerSubtext = extractString(["bannerSubtext", "noticeSubtext", "subtitle"]) || "";
  const widthPx = extractNumber(["widthPx", "width"]);
  const heightPx = extractNumber(["heightPx", "height"]);
  const scalePercent = extractNumber(["scalePercent", "scale"]);

  const defaultSettings: Record<string, unknown> = {
    logoDataUrl: resolvedLogo,
    customTitle,
    bannerText,
    bannerSubtext,
    showTitleBesideLogo: true,
    ...(widthPx ? { widthPx } : {}),
    ...(heightPx ? { heightPx } : {}),
    ...(scalePercent ? { scalePercent } : {}),
  };

  return {
    id,
    name,
    version,
    author,
    description,
    defaultEnabled: false,
    slots,
    defaultSettings,
  };
}

function readExternalDefinitions(): Array<{
  fileName: string;
  folderName?: string;
  definition: PluginDefinition;
}> {
  const results: Array<{
    fileName: string;
    folderName?: string;
    definition: PluginDefinition;
  }> = [];
  const seenIds = new Set<string>();

  const registerFromRaw = (
    rawContent: string,
    fileName: string,
    folderName?: string,
    extraAssets?: Record<string, string>,
  ) => {
    const def = parseExternalPluginPayload(rawContent, fileName, extraAssets);
    if (!def || seenIds.has(def.id)) return;
    seenIds.add(def.id);
    results.push({ fileName, folderName, definition: def });
  };

  // 1) Runtime global hook if an external script registers a plugin at runtime
  if (typeof window !== "undefined" && Array.isArray(window.__DZBUILD_PLUGINS__)) {
    for (const item of window.__DZBUILD_PLUGINS__) {
      if (!item || typeof item !== "object") continue;
      const fname = typeof item.fileName === "string" && item.fileName ? item.fileName : `${item.id || "addon"}.json`;
      registerFromRaw(JSON.stringify(item), fname);
    }
  }

  // 2) Persisted imported external plugin files/manifests from any path on disk
  const savedRegistry = readSavedExternalRegistry();
  for (const entry of savedRegistry) {
    const fileName =
      typeof entry.fileName === "string" && entry.fileName.trim()
        ? entry.fileName.trim()
        : "external-addon.json";
    const folderName =
      typeof entry.folderName === "string" && entry.folderName.trim()
        ? entry.folderName.trim()
        : undefined;
    const rawContent =
      typeof entry.rawContent === "string"
        ? entry.rawContent
        : JSON.stringify(entry.definition ?? entry);
    const extraAssets =
      entry.assets && typeof entry.assets === "object"
        ? (entry.assets as Record<string, string>)
        : undefined;

    registerFromRaw(rawContent, fileName, folderName, extraAssets);
  }

  // 3) Direct Tauri filesystem scan if running inside Tauri with fs bridge
  const fsBridge = getDesktopFs();
  if (isTauriRuntime() && fsBridge?.listPluginFiles && fsBridge?.readPluginFile) {
    try {
      const diskFiles = fsBridge.listPluginFiles();
      for (const fname of diskFiles) {
        const content = fsBridge.readPluginFile(fname);
        if (typeof content === "string") {
          registerFromRaw(content, fname);
        }
      }
    } catch {
      // ignore disk scan errors
    }
  }

  return results;
}

export function getAllRegisteredPlugins(): RegisteredPlugin[] {
  const ensured = ensurePluginsFolderAndInitialSample();
  const folderFilesSet = new Set(ensured.files.map((f) => f.toLowerCase()));
  const stateMap = readRuntimeStateMap();
  const externalItems = readExternalDefinitions();

  return externalItems.map(({ fileName, folderName, definition }) => {
    const presentInFolder =
      folderFilesSet.size === 0 ? true : folderFilesSet.has(fileName.toLowerCase());
    const saved = stateMap[definition.id];
    const baseDefault = { ...(definition.defaultSettings ?? {}) };
    const enabled = saved ? Boolean(saved.enabled) : Boolean(definition.defaultEnabled ?? false);

    return {
      definition,
      source: "external-folder",
      fileName,
      folderName,
      presentInFolder: true || presentInFolder,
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

  const savedRegistry = readSavedExternalRegistry().filter(
    (item) => String(item.fileName ?? "").toLowerCase() !== fileName.toLowerCase(),
  );
  writeSavedExternalRegistry(savedRegistry);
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
  const savedRegistry = readSavedExternalRegistry().filter((item) => {
    const defObj =
      item.definition && typeof item.definition === "object"
        ? (item.definition as Record<string, unknown>)
        : item;
    return String(defObj.id ?? "") !== pluginId;
  });
  writeSavedExternalRegistry(savedRegistry);
  removePluginRuntimeState(pluginId);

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

function fileContentToText(content: Uint8Array | string): string {
  if (typeof content === "string") return content;
  try {
    return new TextDecoder("utf-8").decode(content);
  } catch {
    return "";
  }
}

function fileContentToDataUrl(content: Uint8Array | string, fileName: string): string | null {
  const lower = fileName.toLowerCase();
  const mime = lower.endsWith(".png")
    ? "image/png"
    : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
      ? "image/jpeg"
      : lower.endsWith(".webp")
        ? "image/webp"
        : lower.endsWith(".svg")
          ? "image/svg+xml"
          : lower.endsWith(".gif")
            ? "image/gif"
            : null;
  if (!mime) return null;

  try {
    let bytes: Uint8Array;
    if (typeof content === "string") {
      bytes = new TextEncoder().encode(content);
    } else {
      bytes = content;
    }
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]!);
    }
    return `data:${mime};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

/**
 * Imports a single file or a full folder of files from anywhere on the machine
 * into the external plugins registry/folder so the app picks it up immediately
 * without modifying core app code or rebuilding.
 */
export async function importExternalAddonFiles(
  files: ImportedAddonFile[],
  folderName?: string,
): Promise<PluginRefreshResult> {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("لم يتم اختيار أي ملفات للاستيراد.");
  }

  const assetsMap: Record<string, string> = {};
  let primaryFileName = "";
  let primaryText = "";

  for (const f of files) {
    const cleanRel = f.relativePath.replace(/^[/\\]+/, "");
    const baseName = cleanRel.split(/[/\\]+/).pop() || cleanRel;

    const imgDataUrl = fileContentToDataUrl(f.content, baseName);
    if (imgDataUrl) {
      assetsMap[baseName] = imgDataUrl;
      assetsMap[cleanRel] = imgDataUrl;
    }

    const text = fileContentToText(f.content);
    if (
      !primaryFileName &&
      /\.(plugin\.json|json|tsx|ts|jsx|js|mjs)$/i.test(baseName)
    ) {
      primaryFileName = cleanRel;
      primaryText = text;
    }

    const fsBridge = getDesktopFs();
    if (fsBridge?.writePluginFile) {
      try {
        fsBridge.writePluginFile(cleanRel, f.content);
      } catch {
        // ignore fs write error
      }
    }
  }

  if (!primaryFileName) {
    const first = files[0]!;
    primaryFileName = first.relativePath.replace(/^[/\\]+/, "") || "imported-addon.json";
    primaryText = fileContentToText(first.content);
  }

  const parsedDef = parseExternalPluginPayload(primaryText, primaryFileName, assetsMap);
  const currentRegistry = readSavedExternalRegistry();
  const filteredRegistry = currentRegistry.filter((item) => {
    const sameFile = String(item.fileName ?? "").toLowerCase() === primaryFileName.toLowerCase();
    const defObj =
      item.definition && typeof item.definition === "object"
        ? (item.definition as Record<string, unknown>)
        : null;
    const sameId = parsedDef && defObj ? String(defObj.id ?? "") === parsedDef.id : false;
    return !sameFile && !sameId;
  });

  filteredRegistry.push({
    fileName: primaryFileName,
    folderName: folderName?.trim() || undefined,
    rawContent: primaryText,
    assets: assetsMap,
    definition: parsedDef,
    importedAt: Date.now(),
  });
  writeSavedExternalRegistry(filteredRegistry);

  const currentFolderFiles = readStoredFolderFiles();
  writeStoredFolderFiles([...currentFolderFiles, primaryFileName]);

  const refreshed = refreshPluginsRegistry();
  emitPluginsChanged();
  return refreshed.result;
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
  const customizeMode = getPluginCustomizeMode();

  return {
    session: params.session,
    lang: params.lang,
    programPathHint: `${PRIMARY_PROGRAM_DIR}\\dzbuild-pos.exe`,
    pluginsFolderName: PLUGINS_FOLDER_NAME,
    activePluginsFolderPath: folderInfo.activePluginsFolderPath,
    usingFallbackFolder: folderInfo.usingFallbackFolder,
    customizeMode,
    notify: params.notify,
    refreshPlugins: () => {
      const { plugins, result } = refreshPluginsRegistry();
      params.onPluginsUpdated?.(plugins, result);
      return result;
    },
    importExternalAddon: async (files, folderName) => {
      const result = await importExternalAddonFiles(files, folderName);
      const { plugins } = refreshPluginsRegistry();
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
