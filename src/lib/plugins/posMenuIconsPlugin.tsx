import { useEffect, useState } from "react";
import { RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PluginDefinition, PluginSettingsProps } from "./types";

export const POS_MENU_ICONS_PLUGIN_ID = "internal.pos.menu.icons";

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

  useEffect(() => {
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
  }, [plugin.state.settings]);

  const handleSave = () => {
    host.updatePluginSettings(plugin.definition.id, {
      defaultShape,
      defaultScalePercent: Math.max(60, Math.min(180, Math.round(defaultScalePercent || 100))),
      pinned: true,
    });
    onSaved();
    host.notify("تم حفظ إعدادات تخصيص أيقونات وكروت البوص منيو.", "success");
  };

  const handleReset = () => {
    host.resetPluginSettings(plugin.definition.id);
    setDefaultShape("auto");
    setDefaultScalePercent(100);
    onSaved();
    host.notify("تمت إعادة كروت وأيقونات البوص منيو للوضع الافتراضي.", "success");
  };

  return (
    <div className="mt-2 flex flex-col gap-4 rounded-control border border-line bg-surface-2 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="font-bold text-ink">إعدادات إضافة أيقونات وترتيب البوص منيو</h4>
          <p className="text-xs text-ink-2">
            عند تشغيل الإضافة تظهر تحت كل كارت في البوص منيو أدوات تغيير الأيقونة والترتيب والحجم والشكل، مع زر «تثبيت الوضع الحالي» وزر «افتراضي» لإرجاع كل شيء كما كان.
          </p>
        </div>
        <Button type="button" variant="ghost" onClick={onClose}>
          إغلاق
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الشكل العام للكروت والأيقونات</span>
          <select
            value={defaultShape}
            onChange={(e) => setDefaultShape(e.target.value as "auto" | "square" | "circle")}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          >
            <option value="auto">تلقائي</option>
            <option value="square">مربع</option>
            <option value="circle">دائري</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الحجم العام للكروت (%)</span>
          <input
            type="number"
            min={60}
            max={180}
            value={defaultScalePercent}
            onChange={(e) => setDefaultScalePercent(Number(e.target.value) || 100)}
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
  version: "1.0.0",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لتغيير أيقونات كروت البوص منيو وتحريكها وترتيبها وتكبيرها أو تصغيرها وجعلها دائرية أو مربعة مع زر تثبيت الوضع الحالي والعودة للوضع الافتراضي.",
  defaultEnabled: false,
  slots: ["pos.menu.cards"],
  defaultSettings: {
    orderKeys: [],
    cardOverrides: {},
    defaultShape: "auto",
    defaultScalePercent: 100,
    pinned: false,
  },
  SettingsComponent: PosMenuIconsSettingsComponent,
};

export default posMenuIconsPlugin;
