import { Check, Moon, Palette, Sun, Monitor, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSetTheme, useThemePreference } from "@/lib/ipc/settings";
import {
  applyCustomThemePreset,
  CUSTOM_THEME_EVENT,
  type CustomThemeId,
  getCustomThemePreset,
  readStoredCustomThemeId,
  setStoredCustomThemeId,
  THEME_PRESETS,
  type ThemePreference,
} from "@/lib/theme";
import type { PluginDefinition, PluginSlotViewProps } from "./types";

export const THEME_STUDIO_PLUGIN_ID = "internal.theme.studio";
export const THEME_STUDIO_PERMISSION = "theme.studio.customize";

function useActiveCustomTheme(plugin: PluginSlotViewProps["plugin"]) {
  const [selectedId, setSelectedId] = useState<CustomThemeId>(() => {
    const fromSettings = plugin.state.settings?.presetId;
    if (typeof fromSettings === "string") {
      const preset = getCustomThemePreset(fromSettings);
      if (preset.id !== "default") return preset.id;
    }
    return readStoredCustomThemeId();
  });

  useEffect(() => {
    if (!plugin.state.enabled) {
      applyCustomThemePreset("default", false);
      return;
    }
    applyCustomThemePreset(selectedId, true);
  }, [plugin.state.enabled, selectedId]);

  useEffect(() => {
    const onCustomEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<{ presetId?: CustomThemeId }>).detail;
      if (detail?.presetId) setSelectedId(detail.presetId);
    };
    window.addEventListener(CUSTOM_THEME_EVENT, onCustomEvent);
    return () => window.removeEventListener(CUSTOM_THEME_EVENT, onCustomEvent);
  }, []);

  const selectTheme = (id: CustomThemeId) => {
    setSelectedId(id);
    setStoredCustomThemeId(id);
  };

  return { selectedId, selectTheme };
}

function ThemePickerBody({
  selectedId,
  onSelect,
  mode,
  onModeChange,
}: {
  selectedId: CustomThemeId;
  onSelect: (id: CustomThemeId) => void;
  mode: ThemePreference;
  onModeChange: (mode: ThemePreference) => void;
}) {
  const activePreset = getCustomThemePreset(selectedId);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Palette className="size-4 text-brand" />
          <span className="text-sm font-bold text-ink">الوضع والثيمات</span>
        </div>
        <Badge variant="secondary">{activePreset.nameAr}</Badge>
      </div>

      <div className="flex items-center gap-1.5 rounded-control border border-line bg-surface-2/60 p-1">
        {(
          [
            { id: "light", label: "نهاري", Icon: Sun },
            { id: "dark", label: "ليلي", Icon: Moon },
            { id: "system", label: "النظام", Icon: Monitor },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => onModeChange(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-control px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              mode === id
                ? "bg-surface text-ink shadow-xs"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            <Icon className="size-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {THEME_PRESETS.map((preset) => {
          const active = preset.id === selectedId;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelect(preset.id)}
              className={`flex items-center justify-between gap-2 rounded-card border px-3 py-2 text-start transition-colors ${
                active
                  ? "border-brand bg-brand-soft/60 text-ink"
                  : "border-line bg-surface-2/50 text-ink hover:bg-surface-2"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="size-5 shrink-0 rounded-full border border-line"
                  style={{ backgroundColor: preset.swatch }}
                  aria-hidden="true"
                />
                <div className="flex flex-col min-w-0">
                  <span className="truncate text-xs font-semibold">{preset.nameAr}</span>
                  <span className="text-[11px] text-ink-2">
                    {preset.mode === "dark" ? "داكن" : "فاتح"}
                  </span>
                </div>
              </div>
              {active ? <Check className="size-4 shrink-0 text-brand" aria-hidden /> : null}
            </button>
          );
        })}
      </div>

      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" onClick={() => onSelect("default")}>
          استعادة الثيم الافتراضي
        </Button>
      </div>
    </div>
  );
}

function ThemeStudioTopbarRenderer({ plugin }: PluginSlotViewProps) {
  const { selectedId, selectTheme } = useActiveCustomTheme(plugin);
  const mode = useThemePreference();
  const setMode = useSetTheme();
  const [open, setOpen] = useState(false);

  if (!plugin.state.enabled) return null;

  const activePreset = getCustomThemePreset(selectedId);

  return (
    <div className="relative inline-flex items-center">
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen((prev) => !prev)}
        className="gap-1.5"
        title="تغيير الثيم والوضع"
      >
        <span
          className="size-3 rounded-full border border-line"
          style={{ backgroundColor: activePreset.swatch }}
          aria-hidden="true"
        />
        <span>الثيمات</span>
      </Button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 p-4 pt-20"
          onClick={() => setOpen(false)}
        >
          <Card
            className="w-full max-w-lg border-line bg-surface p-4 shadow-overlay"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-2">شاشة المبيعات · الثيمات</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="إغلاق"
                onClick={() => setOpen(false)}
              >
                <X className="size-4" aria-hidden />
              </Button>
            </div>
            <ThemePickerBody
              selectedId={selectedId}
              onSelect={selectTheme}
              mode={mode}
              onModeChange={setMode}
            />
          </Card>
        </div>
      ) : null}
    </div>
  );
}

export const themeStudioPlugin: PluginDefinition = {
  id: THEME_STUDIO_PLUGIN_ID,
  name: "Theme Studio (ثيمات وألوان إضافية)",
  version: "1.1.0",
  author: "DZBuild",
  description:
    "إضافة ثيمات وألوان إضافية للبرنامج فوق الوضع الليلي والنهاري مع زر سريع في شريط المبيعات.",
  defaultEnabled: true,
  requiredPermission: THEME_STUDIO_PERMISSION as never,
  slots: ["pos.topbar"],
  defaultSettings: {
    presetId: "default",
  },
  slotRenderers: {
    "pos.topbar": ThemeStudioTopbarRenderer,
  },
};
