import { useEffect, useRef, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  removeCustomMedia,
  resolveCustomMediaSrc,
  saveCustomMedia,
} from "./customMedia";
import type { PluginDefinition, PluginSettingsProps } from "./types";

export const POS_MENU_ICONS_PLUGIN_ID = "internal.pos.menu.icons";

export type PosMenuViewMode = "grid_md" | "grid_lg" | "grid_xl" | "list";

export interface PosMenuCardOverride {
  iconPath?: string | null;
  label?: string;
  shape?: "auto" | "square" | "circle";
}

export async function savePosMenuCardImage(cardId: string, file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return saveCustomMedia("pos_menu_card", bytes, cardId);
}

export async function removePosMenuCardImage(relPath: string | null | undefined): Promise<void> {
  await removeCustomMedia(relPath);
}

export function useResolvedPosMenuCardSrc(
  relPath: string | null | undefined,
  version = 0,
): string | null {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!relPath) {
      setSrc(null);
      return;
    }
    void resolveCustomMediaSrc(relPath, version).then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [relPath, version]);
  return src;
}

function PosMenuIconsSettingsComponent({
  plugin,
  host,
  onClose,
  onSaved,
}: PluginSettingsProps) {
  const s = plugin.state.settings ?? {};
  const [defaultShape, setDefaultShape] = useState<"auto" | "square" | "circle">(
    s.defaultShape === "square" || s.defaultShape === "circle" ? s.defaultShape : "auto",
  );
  const [defaultScalePercent, setDefaultScalePercent] = useState<number>(
    typeof s.defaultScalePercent === "number" && Number.isFinite(s.defaultScalePercent)
      ? s.defaultScalePercent
      : 100,
  );
  const [viewMode, setViewMode] = useState<PosMenuViewMode>(
    s.viewMode === "grid_lg" || s.viewMode === "grid_xl" || s.viewMode === "list"
      ? s.viewMode
      : "grid_md",
  );
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    const curr = plugin.state.settings ?? {};
    setDefaultShape(
      curr.defaultShape === "square" || curr.defaultShape === "circle"
        ? curr.defaultShape
        : "auto",
    );
    setDefaultScalePercent(
      typeof curr.defaultScalePercent === "number" && Number.isFinite(curr.defaultScalePercent)
        ? curr.defaultScalePercent
        : 100,
    );
    setViewMode(
      curr.viewMode === "grid_lg" || curr.viewMode === "grid_xl" || curr.viewMode === "list"
        ? curr.viewMode
        : "grid_md",
    );
  }, [plugin.state.settings]);

  const handleSave = () => {
    const base = plugin.state.settings ?? {};
    host.updatePluginSettings(plugin.definition.id, {
      ...base,
      defaultShape,
      defaultScalePercent: Math.max(60, Math.min(220, Math.round(defaultScalePercent || 100))),
      viewMode,
      pinned: true,
    });
    dirtyRef.current = false;
    onSaved();
    host.notify("تم حفظ إعدادات تخصيص أيقونات وكروت البوص منيو.", "success");
  };

  const handleReset = async () => {
    const base = plugin.state.settings ?? {};
    const overrides =
      base.cardOverrides && typeof base.cardOverrides === "object"
        ? (base.cardOverrides as Record<string, PosMenuCardOverride>)
        : {};
    for (const entry of Object.values(overrides)) {
      if (entry?.iconPath) {
        try {
          await removePosMenuCardImage(entry.iconPath);
        } catch {
          // Ignore cleanup errors during reset
        }
      }
    }
    host.resetPluginSettings(plugin.definition.id);
    dirtyRef.current = false;
    setDefaultShape("auto");
    setDefaultScalePercent(100);
    setViewMode("grid_md");
    onSaved();
    host.notify("تمت إعادة كروت وأيقونات البوص منيو للوضع الافتراضي.", "success");
  };

  return (
    <div className="mt-2 flex flex-col gap-4 rounded-control border border-line bg-surface-2 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="font-bold text-ink">إعدادات إضافة أيقونات وترتيب البوص منيو</h4>
          <p className="text-xs text-ink-2">
            تحكم في شكل وأحجام الكروت والأيقونات، السحب والإفلات الحر، التكبير والتصغير، قائمة العرض العلوية، وإضافة كروت جديدة بزر (+).
          </p>
        </div>
        <Button type="button" variant="ghost" onClick={onClose}>
          إغلاق
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الشكل العام للكروت والأيقونات</span>
          <select
            value={defaultShape}
            onChange={(e) => {
              dirtyRef.current = true;
              setDefaultShape(e.target.value as "auto" | "square" | "circle");
            }}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          >
            <option value="auto">تلقائي</option>
            <option value="square">مربع</option>
            <option value="circle">دائري</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>وضع العرض الافتراضي</span>
          <select
            value={viewMode}
            onChange={(e) => {
              dirtyRef.current = true;
              setViewMode(e.target.value as PosMenuViewMode);
            }}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          >
            <option value="grid_md">متوسط (شبكة)</option>
            <option value="grid_lg">كبير (Large)</option>
            <option value="grid_xl">كبير جداً (Extra Large)</option>
            <option value="list">قائمة (List)</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الحجم العام للكروت (%)</span>
          <input
            type="number"
            min={60}
            max={220}
            value={defaultScalePercent}
            onChange={(e) => {
              dirtyRef.current = true;
              setDefaultScalePercent(Number(e.target.value) || 100);
            }}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <Button type="button" variant="outline" onClick={handleReset}>
          <RotateCcw aria-hidden className="size-4" />
          افتراضي (إرجاع الكروت والأيقونات)
        </Button>
        <Button type="button" variant="primary" onClick={handleSave}>
          <Save aria-hidden className="size-4" />
          حفظ الإعدادات
        </Button>
      </div>
    </div>
  );
}

export const posMenuIconsPlugin: PluginDefinition = {
  id: POS_MENU_ICONS_PLUGIN_ID,
  name: "تخصيص أيقونات وترتيب البوص منيو",
  version: "1.1.0",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لتغيير أيقونات كروت البوص منيو وتمديدها لملء الكارت، السحب والإفلات الحر، التكبير والتصغير، قائمة العرض العلوية، وإضافة أقسام متسلسلة بزر (+).",
  defaultEnabled: false,
  slots: ["pos.menu.cards"],
  defaultSettings: {
    orderKeys: [],
    cardOverrides: {},
    defaultShape: "auto",
    defaultScalePercent: 100,
    viewMode: "grid_md",
    pinned: false,
  },
  SettingsComponent: PosMenuIconsSettingsComponent,
};

export default posMenuIconsPlugin;
