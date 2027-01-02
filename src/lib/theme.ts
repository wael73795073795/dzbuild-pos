export type ThemePreference = "system" | "light" | "dark";

export type CustomThemeId =
  | "default"
  | "emerald"
  | "indigo"
  | "amber"
  | "nord"
  | "rose";

export interface ThemePalettePreset {
  id: CustomThemeId;
  nameAr: string;
  nameEn: string;
  mode: "light" | "dark";
  swatch: string;
  vars: Record<string, string>;
}

export const THEME_PRESETS: readonly ThemePalettePreset[] = [
  {
    id: "default",
    nameAr: "الافتراضي (DZBuild)",
    nameEn: "Default (DZBuild)",
    mode: "light",
    swatch: "#ffc300",
    vars: {},
  },
  {
    id: "emerald",
    nameAr: "زمردي (نهاري)",
    nameEn: "Emerald Retail",
    mode: "light",
    swatch: "#0f766e",
    vars: {
      "--bg": "#f3faf7",
      "--surface": "#ffffff",
      "--surface-2": "#e3f3ec",
      "--line": "#c6e2d6",
      "--ink": "#0f2922",
      "--ink-2": "#3f6258",
      "--brand": "#0f766e",
      "--brand-ink": "#ffffff",
      "--brand-soft": "#d4f0e8",
      "--focus": "#0d9488",
      "--chart-1": "#0f766e",
    },
  },
  {
    id: "indigo",
    nameAr: "نيلي ملكي (نهاري)",
    nameEn: "Royal Indigo",
    mode: "light",
    swatch: "#3730a3",
    vars: {
      "--bg": "#f5f6fc",
      "--surface": "#ffffff",
      "--surface-2": "#eaecfa",
      "--line": "#cfd4f2",
      "--ink": "#161936",
      "--ink-2": "#4b517a",
      "--brand": "#3730a3",
      "--brand-ink": "#ffffff",
      "--brand-soft": "#e0e3ff",
      "--focus": "#4338ca",
      "--chart-1": "#4338ca",
    },
  },
  {
    id: "amber",
    nameAr: "كهرماني دافئ (ليلي)",
    nameEn: "Warm Amber Night",
    mode: "dark",
    swatch: "#f59e0b",
    vars: {
      "--bg": "#15110d",
      "--surface": "#211a14",
      "--surface-2": "#2d241b",
      "--line": "#443628",
      "--ink": "#fbf3e6",
      "--ink-2": "#cbb89c",
      "--brand": "#f59e0b",
      "--brand-ink": "#1b1309",
      "--brand-soft": "#422f0e",
      "--focus": "#fbbf24",
      "--chart-1": "#f59e0b",
    },
  },
  {
    id: "nord",
    nameAr: "نورد أزرق (ليلي)",
    nameEn: "Nord Slate",
    mode: "dark",
    swatch: "#5e81ac",
    vars: {
      "--bg": "#101622",
      "--surface": "#182132",
      "--surface-2": "#222e44",
      "--line": "#324361",
      "--ink": "#eceff4",
      "--ink-2": "#b4c0d4",
      "--brand": "#88c0d0",
      "--brand-ink": "#0f1722",
      "--brand-soft": "#1f3a4a",
      "--focus": "#81a1c1",
      "--chart-1": "#88c0d0",
    },
  },
  {
    id: "rose",
    nameAr: "عنابي عصري (نهاري)",
    nameEn: "Crimson Modern",
    mode: "light",
    swatch: "#be123c",
    vars: {
      "--bg": "#fdf6f8",
      "--surface": "#ffffff",
      "--surface-2": "#f9e7ec",
      "--line": "#edd0d8",
      "--ink": "#2b1118",
      "--ink-2": "#6b3e4a",
      "--brand": "#be123c",
      "--brand-ink": "#ffffff",
      "--brand-soft": "#ffe0e8",
      "--focus": "#e11d48",
      "--chart-1": "#e11d48",
    },
  },
];

export const CUSTOM_THEME_STORAGE_KEY = "dzbuild_theme_extension_preset_v1";
export const CUSTOM_THEME_EVENT = "dzbuild:theme-preset-changed";

export function isCustomThemeId(value: unknown): value is CustomThemeId {
  return (
    value === "default" ||
    value === "emerald" ||
    value === "indigo" ||
    value === "amber" ||
    value === "nord" ||
    value === "rose"
  );
}

export function getCustomThemePreset(id: unknown): ThemePalettePreset {
  const fallback: ThemePalettePreset = THEME_PRESETS[0] ?? {
    id: "default",
    nameAr: "الافتراضي (DZBuild)",
    nameEn: "Default (DZBuild)",
    mode: "light",
    swatch: "#ffc300",
    vars: {},
  };
  if (!isCustomThemeId(id)) return fallback;
  return THEME_PRESETS.find((p) => p.id === id) ?? fallback;
}

export function readStoredCustomThemeId(): CustomThemeId {
  try {
    const raw = window.localStorage.getItem(CUSTOM_THEME_STORAGE_KEY);
    return isCustomThemeId(raw) ? raw : "default";
  } catch {
    return "default";
  }
}

export function applyCustomThemePreset(presetId: CustomThemeId, enabled = true): void {
  const root = document.documentElement;
  const preset = enabled ? getCustomThemePreset(presetId) : getCustomThemePreset("default");

  const prevKeys = (root.dataset.dzCustomThemeVars ?? "").split(",").filter(Boolean);
  for (const key of prevKeys) {
    if (key) root.style.removeProperty(key);
  }

  if (!enabled || preset.id === "default") {
    root.removeAttribute("data-custom-theme");
    delete root.dataset.dzCustomThemeVars;
    return;
  }

  root.setAttribute("data-custom-theme", preset.id);
  const appliedKeys: string[] = [];
  for (const [varName, value] of Object.entries(preset.vars)) {
    if (typeof value === "string") {
      root.style.setProperty(varName, value);
      appliedKeys.push(varName);
    }
  }
  root.dataset.dzCustomThemeVars = appliedKeys.join(",");
}

export function setStoredCustomThemeId(presetId: CustomThemeId): void {
  try {
    window.localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, presetId);
  } catch {
    // Ignore storage errors in restricted contexts
  }
  applyCustomThemePreset(presetId, true);
  window.dispatchEvent(new CustomEvent(CUSTOM_THEME_EVENT, { detail: { presetId } }));
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

/** "system" removes data-theme so tokens.css follows prefers-color-scheme. */
export function applyTheme(preference: ThemePreference): void {
  const root = document.documentElement;
  if (preference === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", preference);
}

export function nextTheme(preference: ThemePreference): ThemePreference {
  if (preference === "system") return "light";
  if (preference === "light") return "dark";
  return "system";
}
