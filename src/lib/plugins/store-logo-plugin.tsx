import { Image as ImageIcon, MapPin, RotateCcw, Save, Upload } from "lucide-react";
import { type ChangeEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type {
  LogoFitMode,
  PluginDefinition,
  PluginSettingsProps,
  PluginSlotId,
  PluginSlotViewProps,
  StoreLogoPluginSettings,
} from "./types";

export const STORE_LOGO_PLUGIN_FILE_NAME = "store-logo.plugin.json";

export type LogoDisplayTarget = "top-banner" | "menu-card" | "both";

export interface ExtendedStoreLogoSettings extends StoreLogoPluginSettings {
  displayTarget?: LogoDisplayTarget;
}

export const DEFAULT_STORE_LOGO_SETTINGS: ExtendedStoreLogoSettings = {
  logoDataUrl: null,
  fitMode: "auto",
  widthPx: 180,
  heightPx: 64,
  scalePercent: 100,
  showTitleBesideLogo: true,
  customTitle: "",
  displayTarget: "top-banner",
};

export const LOGO_TARGET_LABELS: Record<LogoDisplayTarget, string> = {
  "top-banner": "شريط علوي أعلى القائمة الرئيسية (pos.entry.top)",
  "menu-card": "كارت مستقل داخل شبكة القائمة الرئيسية (pos.menu.cards)",
  both: "في كلا المكانين (شريط علوي + كارت في القائمة الرئيسية)",
};

export function normalizeLogoSettings(
  raw: Record<string, unknown> | undefined,
): ExtendedStoreLogoSettings {
  const s = (raw ?? {}) as Partial<ExtendedStoreLogoSettings>;
  const fitMode: LogoFitMode =
    s.fitMode === "contain" || s.fitMode === "cover" || s.fitMode === "custom" || s.fitMode === "auto"
      ? s.fitMode
      : "auto";
  const widthPx =
    typeof s.widthPx === "number" && Number.isFinite(s.widthPx) && s.widthPx >= 24 && s.widthPx <= 1200
      ? Math.round(s.widthPx)
      : DEFAULT_STORE_LOGO_SETTINGS.widthPx;
  const heightPx =
    typeof s.heightPx === "number" && Number.isFinite(s.heightPx) && s.heightPx >= 24 && s.heightPx <= 800
      ? Math.round(s.heightPx)
      : DEFAULT_STORE_LOGO_SETTINGS.heightPx;
  const scalePercent =
    typeof s.scalePercent === "number" &&
    Number.isFinite(s.scalePercent) &&
    s.scalePercent >= 25 &&
    s.scalePercent <= 250
      ? Math.round(s.scalePercent)
      : DEFAULT_STORE_LOGO_SETTINGS.scalePercent;

  const displayTarget: LogoDisplayTarget =
    s.displayTarget === "menu-card" || s.displayTarget === "both" || s.displayTarget === "top-banner"
      ? s.displayTarget
      : "top-banner";

  return {
    logoDataUrl:
      typeof s.logoDataUrl === "string" && s.logoDataUrl.startsWith("data:image/")
        ? s.logoDataUrl
        : null,
    fitMode,
    widthPx,
    heightPx,
    scalePercent,
    showTitleBesideLogo: typeof s.showTitleBesideLogo === "boolean" ? s.showTitleBesideLogo : true,
    customTitle: typeof s.customTitle === "string" ? s.customTitle : "",
    displayTarget,
  };
}

function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("تعذر قراءة ملف الصورة"));
    };
    reader.onerror = () => reject(new Error("حدث خطأ أثناء تحميل الصورة"));
    reader.readAsDataURL(file);
  });
}

function StoreLogoSettingsPanel({ plugin, host, onClose, onSaved }: PluginSettingsProps) {
  const [form, setForm] = useState<ExtendedStoreLogoSettings>(() =>
    normalizeLogoSettings(plugin.state.settings),
  );

  useEffect(() => {
    setForm(normalizeLogoSettings(plugin.state.settings));
  }, [plugin.state.settings]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
      host.notify("تم اختيار صورة اللوجو — اضغط «حفظ إعدادات الإضافة» لتثبيتها", "info");
    } catch (err) {
      host.notify(err instanceof Error ? err.message : "فشل تحميل الصورة", "error");
    }
  };

  const handleSave = () => {
    try {
      const raw = window.localStorage.getItem("dzbuild_plugins_runtime_state_v1");
      const map = raw
        ? (JSON.parse(raw) as Record<
            string,
            { enabled?: boolean; settings?: Record<string, unknown>; updatedAt?: number }
          >)
        : {};
      const prevEntry = map[plugin.definition.id] ?? { enabled: plugin.state.enabled };
      map[plugin.definition.id] = {
        ...prevEntry,
        enabled: prevEntry.enabled ?? plugin.state.enabled,
        settings: { ...form },
        updatedAt: Date.now(),
      };
      window.localStorage.setItem("dzbuild_plugins_runtime_state_v1", JSON.stringify(map));
      onSaved();
      host.notify("تم حفظ إعدادات لوجو المتجر ومكان الظهور والمقاسات بنجاح", "success");
    } catch {
      host.notify("تعذر حفظ إعدادات الإضافة", "error");
    }
  };

  const handleReset = () => {
    setForm({ ...DEFAULT_STORE_LOGO_SETTINGS });
  };

  const computedW = Math.round((form.widthPx * form.scalePercent) / 100);
  const computedH = Math.round((form.heightPx * form.scalePercent) / 100);
  const activeTarget = form.displayTarget ?? "top-banner";

  return (
    <Card className="border-brand/40 bg-surface-2/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="text-base font-bold text-ink">إعدادات إضافة: {plugin.definition.name}</h4>
          <p className="text-xs text-ink-2">
            تتحكم من هنا في صورة اللوجو، طريقة تحجيمها، ومكان استعراضها بوضوح داخل واجهة البرنامج.
          </p>
        </div>
        <Button type="button" variant="ghost" onClick={onClose}>
          إغلاق الإعدادات
        </Button>
      </div>

      <div className="mt-3 rounded-control border border-brand/30 bg-surface p-3 text-xs">
        <div className="flex items-center gap-1.5 font-bold text-brand">
          <MapPin aria-hidden className="size-4 shrink-0" />
          <span>أين يستعرض البرنامج هذا اللوجو؟</span>
        </div>
        <p className="mt-1 text-ink-2">
          المكان المحدد حالياً:{" "}
          <strong className="text-ink">{LOGO_TARGET_LABELS[activeTarget]}</strong>.
        </p>
        <ul className="mt-1.5 list-inside list-disc space-y-0.5 text-ink-2">
          <li>
            <strong>شريط علوي أعلى القائمة الرئيسية:</strong> يظهر كشريط شعار أعلى شبكة أزرار القائمة الرئيسية.
          </li>
          <li>
            <strong>كارت مستقل داخل شبكة القائمة الرئيسية:</strong> يظهر كبطاقة شعار بجانب كروت (لوحة التحكم، الإيصالات، الإعدادات، إلخ).
          </li>
        </ul>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <Field id="plugin-logo-target" label="مكان استعراض اللوجو في البرنامج">
            <NativeSelect
              id="plugin-logo-target"
              value={activeTarget}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, displayTarget: e.target.value as LogoDisplayTarget }))
              }
            >
              <option value="top-banner">شريط علوي أعلى القائمة الرئيسية</option>
              <option value="menu-card">كارت مستقل داخل شبكة القائمة الرئيسية</option>
              <option value="both">كلا المكانين معاً (شريط علوي + كارت في القائمة)</option>
            </NativeSelect>
          </Field>

          <Field id="plugin-logo-file" label="اختيار صورة اللوجو">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-line bg-surface px-3 py-2 text-sm font-semibold hover:bg-surface-2">
                <Upload aria-hidden className="size-4 text-brand" />
                <span>اختيار صورة من الجهاز</span>
                <input
                  id="plugin-logo-file"
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleFileChange(e)}
                />
              </label>
              {form.logoDataUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setForm((prev) => ({ ...prev, logoDataUrl: null }))}
                >
                  إزالة الصورة
                </Button>
              ) : null}
            </div>
          </Field>

          <Field id="plugin-logo-fit" label="طريقة تحجيم الصورة">
            <NativeSelect
              id="plugin-logo-fit"
              value={form.fitMode}
              onChange={(e) => setForm((prev) => ({ ...prev, fitMode: e.target.value as LogoFitMode }))}
            >
              <option value="auto">تحجيم تلقائي متناسق (يضبط أي مقاس كبير أو صغير)</option>
              <option value="contain">احتواء كامل داخل الإطار بدون قص</option>
              <option value="cover">ملء الإطار بالكامل</option>
              <option value="custom">مقاس حر (عرض × ارتفاع + نسبة تكبير/تصغير)</option>
            </NativeSelect>
          </Field>

          <div className="grid grid-cols-3 gap-2">
            <Field id="plugin-logo-w" label="العرض (px)">
              <Input
                id="plugin-logo-w"
                dir="ltr"
                type="number"
                min={24}
                max={1200}
                value={form.widthPx}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, widthPx: Math.max(24, Number(e.target.value) || 180) }))
                }
              />
            </Field>
            <Field id="plugin-logo-h" label="الارتفاع (px)">
              <Input
                id="plugin-logo-h"
                dir="ltr"
                type="number"
                min={24}
                max={800}
                value={form.heightPx}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, heightPx: Math.max(24, Number(e.target.value) || 64) }))
                }
              />
            </Field>
            <Field id="plugin-logo-scale" label="التحجيم (%)">
              <Input
                id="plugin-logo-scale"
                dir="ltr"
                type="number"
                min={25}
                max={250}
                value={form.scalePercent}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    scalePercent: Math.min(250, Math.max(25, Number(e.target.value) || 100)),
                  }))
                }
              />
            </Field>
          </div>

          <Field id="plugin-logo-title" label="اسم أو عبارة بجوار اللوجو (اختياري)">
            <Input
              id="plugin-logo-title"
              dir="auto"
              placeholder="مثال: ماركت البركة"
              value={form.customTitle}
              onChange={(e) => setForm((prev) => ({ ...prev, customTitle: e.target.value }))}
            />
          </Field>

          <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={form.showTitleBesideLogo}
              onChange={(e) => setForm((prev) => ({ ...prev, showTitleBesideLogo: e.target.checked }))}
            />
            <span>إظهار العنوان بجوار اللوجو</span>
          </label>
        </div>

        <div className="flex flex-col justify-between rounded-control border border-line bg-surface p-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink-2">معاينة مباشرة للظهور</span>
              <span className="rounded bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-ink-2">
                {activeTarget === "menu-card"
                  ? "كارت في القائمة"
                  : activeTarget === "both"
                    ? "شريط + كارت"
                    : "شريط علوي"}
              </span>
            </div>
            <div className="mt-3 flex min-h-36 items-center justify-center rounded-control border border-dashed border-line bg-surface-2/50 p-3">
              {form.logoDataUrl || form.customTitle.trim() ? (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {form.logoDataUrl ? (
                    <img
                      src={form.logoDataUrl}
                      alt={form.customTitle || "لوجو المتجر"}
                      style={{
                        width: form.fitMode === "custom" ? `${computedW}px` : undefined,
                        height: form.fitMode === "custom" ? `${computedH}px` : undefined,
                        maxWidth: form.fitMode !== "custom" ? `${computedW}px` : undefined,
                        maxHeight: form.fitMode !== "custom" ? `${computedH}px` : undefined,
                        objectFit:
                          form.fitMode === "cover"
                            ? "cover"
                            : form.fitMode === "contain"
                              ? "contain"
                              : "scale-down",
                      }}
                      className="rounded"
                    />
                  ) : null}
                  {form.showTitleBesideLogo && form.customTitle.trim() ? (
                    <span className="text-base font-bold text-ink">{form.customTitle.trim()}</span>
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-center text-xs text-ink-2">
                  <ImageIcon aria-hidden className="size-7 text-brand" />
                  <span>لم يتم اختيار صورة بعد — اختر صورة أو اكتب اسم المتجر لترى المعاينة</span>
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="ghost" onClick={handleReset}>
              <RotateCcw aria-hidden className="size-4" />
              افتراضي
            </Button>
            <Button type="button" variant="primary" onClick={handleSave}>
              <Save aria-hidden className="size-4" />
              حفظ إعدادات الإضافة
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function StoreLogoTopBanner({ plugin }: PluginSlotViewProps) {
  const settings = normalizeLogoSettings(plugin.state.settings);
  const target = settings.displayTarget ?? "top-banner";
  if (target !== "top-banner" && target !== "both") return null;
  if (!settings.logoDataUrl && !settings.customTitle.trim()) return null;

  const computedW = Math.round((settings.widthPx * settings.scalePercent) / 100);
  const computedH = Math.round((settings.heightPx * settings.scalePercent) / 100);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3 rounded-control border border-line bg-surface px-3 py-2 shadow-sm">
      {settings.logoDataUrl ? (
        <img
          src={settings.logoDataUrl}
          alt={settings.customTitle || plugin.definition.name}
          style={{
            width: settings.fitMode === "custom" ? `${computedW}px` : undefined,
            height: settings.fitMode === "custom" ? `${computedH}px` : undefined,
            maxWidth: settings.fitMode !== "custom" ? `${computedW}px` : undefined,
            maxHeight: settings.fitMode !== "custom" ? `${computedH}px` : undefined,
            objectFit:
              settings.fitMode === "cover"
                ? "cover"
                : settings.fitMode === "contain"
                  ? "contain"
                  : "scale-down",
          }}
          className="shrink-0 rounded"
        />
      ) : null}
      {settings.showTitleBesideLogo && settings.customTitle.trim() ? (
        <span className="text-sm font-bold text-ink">{settings.customTitle.trim()}</span>
      ) : null}
    </div>
  );
}

function StoreLogoMenuCard({ plugin }: PluginSlotViewProps) {
  const settings = normalizeLogoSettings(plugin.state.settings);
  const target = settings.displayTarget ?? "top-banner";
  if (target !== "menu-card" && target !== "both") return null;
  if (!settings.logoDataUrl && !settings.customTitle.trim()) return null;

  const computedW = Math.min(140, Math.round((settings.widthPx * settings.scalePercent) / 100));
  const computedH = Math.min(72, Math.round((settings.heightPx * settings.scalePercent) / 100));

  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-control border border-brand/40 bg-surface p-4 text-center shadow-sm">
      {settings.logoDataUrl ? (
        <img
          src={settings.logoDataUrl}
          alt={settings.customTitle || plugin.definition.name}
          style={{
            width: settings.fitMode === "custom" ? `${computedW}px` : undefined,
            height: settings.fitMode === "custom" ? `${computedH}px` : undefined,
            maxWidth: settings.fitMode !== "custom" ? `${computedW}px` : undefined,
            maxHeight: settings.fitMode !== "custom" ? `${computedH}px` : undefined,
            objectFit:
              settings.fitMode === "cover"
                ? "cover"
                : settings.fitMode === "contain"
                  ? "contain"
                  : "scale-down",
          }}
          className="rounded"
        />
      ) : null}
      {settings.showTitleBesideLogo && settings.customTitle.trim() ? (
        <span className="text-sm font-bold text-ink">{settings.customTitle.trim()}</span>
      ) : (
        <span className="text-xs font-semibold text-ink-2">{plugin.definition.name}</span>
      )}
    </div>
  );
}

export const STORE_SLOT_DESCRIPTIONS: Record<PluginSlotId, string> = {
  "pos.entry.top": "شريط علوي أعلى شبكة القائمة الرئيسية",
  "pos.menu.cards": "كارت داخل شبكة القائمة الرئيسية",
  "settings.sections": "قسم إعدادات الإضافة",
};

export const storeLogoPlugin: PluginDefinition = {
  id: "dzbuild.store-logo",
  name: "لوجو المتجر عند الدخول (إضافة اختبارية)",
  version: "1.0.0",
  author: "DZBuild Plugin SDK",
  description:
    "إضافة اختبارية خارجية تعرض لوجو المتجر واسمه في المكان الذي تحدده (شريط علوي أعلى القائمة الرئيسية، أو كارت داخل شبكة القائمة، أو كلاهما) مع تحكم كامل في المقاس والتحجيم.",
  defaultEnabled: false,
  slots: ["pos.entry.top", "pos.menu.cards", "settings.sections"],
  defaultSettings: { ...DEFAULT_STORE_LOGO_SETTINGS },
  SettingsComponent: StoreLogoSettingsPanel,
  slotRenderers: {
    "pos.entry.top": StoreLogoTopBanner,
    "pos.menu.cards": StoreLogoMenuCard,
  },
};
