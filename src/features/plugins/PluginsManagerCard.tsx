import {
  Check,
  Info,
  Lock,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PluginErrorBoundary } from "@/components/plugins/PluginErrorBoundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  CUSTOMIZE_MODE_EVENT,
  deletePluginById,
  getAllRegisteredPlugins,
  getPluginCustomizeMode,
  PLUGINS_CHANGED_EVENT,
  refreshPluginsRegistry,
  resetPluginSettings,
  setPluginEnabled,
  startPluginCustomizeMode,
  stopPluginCustomizeMode,
  updatePluginSettings,
} from "@/lib/plugins/host";
import type {
  LogoFitMode,
  PluginCustomizeModeState,
  PluginRefreshResult,
  RegisteredPlugin,
} from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";

function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("تعذر قراءة ملف الصورة."));
    };
    reader.onerror = () => reject(new Error("حدث خطأ أثناء تحميل الصورة."));
    reader.readAsDataURL(file);
  });
}

function BuiltinInternalPluginSettingsEditor({
  plugin,
  customizeMode,
  onClose,
  onSaved,
}: {
  plugin: RegisteredPlugin;
  customizeMode: PluginCustomizeModeState;
  onClose: () => void;
  onSaved: () => void;
}) {
  const settings = plugin.state.settings ?? {};
  const [customTitle, setCustomTitle] = useState<string>(
    typeof settings.customTitle === "string" ? settings.customTitle : "",
  );
  const [bannerText, setBannerText] = useState<string>(
    typeof settings.bannerText === "string" ? settings.bannerText : "",
  );
  const [bannerSubtext, setBannerSubtext] = useState<string>(
    typeof settings.bannerSubtext === "string" ? settings.bannerSubtext : "",
  );
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(
    typeof settings.logoDataUrl === "string" && settings.logoDataUrl.trim()
      ? settings.logoDataUrl.trim()
      : null,
  );
  const [fitMode, setFitMode] = useState<LogoFitMode>(
    settings.fitMode === "contain" ||
      settings.fitMode === "cover" ||
      settings.fitMode === "custom" ||
      settings.fitMode === "auto"
      ? settings.fitMode
      : "auto",
  );
  const [widthPx, setWidthPx] = useState<number>(
    typeof settings.widthPx === "number" && Number.isFinite(settings.widthPx)
      ? settings.widthPx
      : 160,
  );
  const [heightPx, setHeightPx] = useState<number>(
    typeof settings.heightPx === "number" && Number.isFinite(settings.heightPx)
      ? settings.heightPx
      : 56,
  );
  const [scalePercent, setScalePercent] = useState<number>(
    typeof settings.scalePercent === "number" && Number.isFinite(settings.scalePercent)
      ? settings.scalePercent
      : 100,
  );
  const [showTitleBesideLogo, setShowTitleBesideLogo] = useState<boolean>(
    typeof settings.showTitleBesideLogo === "boolean" ? settings.showTitleBesideLogo : true,
  );

  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const s = plugin.state.settings ?? {};
    setCustomTitle(typeof s.customTitle === "string" ? s.customTitle : "");
    setBannerText(typeof s.bannerText === "string" ? s.bannerText : "");
    setBannerSubtext(typeof s.bannerSubtext === "string" ? s.bannerSubtext : "");
    setLogoDataUrl(
      typeof s.logoDataUrl === "string" && s.logoDataUrl.trim() ? s.logoDataUrl.trim() : null,
    );
    setFitMode(
      s.fitMode === "contain" || s.fitMode === "cover" || s.fitMode === "custom" || s.fitMode === "auto"
        ? s.fitMode
        : "auto",
    );
    setWidthPx(typeof s.widthPx === "number" && Number.isFinite(s.widthPx) ? s.widthPx : 160);
    setHeightPx(typeof s.heightPx === "number" && Number.isFinite(s.heightPx) ? s.heightPx : 56);
    setScalePercent(
      typeof s.scalePercent === "number" && Number.isFinite(s.scalePercent) ? s.scalePercent : 100,
    );
    setShowTitleBesideLogo(
      typeof s.showTitleBesideLogo === "boolean" ? s.showTitleBesideLogo : true,
    );
  }, [plugin.state.settings]);

  const handlePickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setLogoDataUrl(dataUrl);
      toast.success("تم اختيار الصورة — اضغط «حفظ الإعدادات» لتثبيتها بشكل دائم.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذر تحميل الصورة");
    }
  };

  const handleSave = () => {
    updatePluginSettings(plugin.definition.id, {
      customTitle,
      bannerText,
      bannerSubtext,
      logoDataUrl,
      fitMode,
      widthPx: Math.max(24, Math.min(1200, Math.round(widthPx || 160))),
      heightPx: Math.max(24, Math.min(800, Math.round(heightPx || 56))),
      scalePercent: Math.max(25, Math.min(250, Math.round(scalePercent || 100))),
      showTitleBesideLogo,
    });
    onSaved();
    toast.success(`تم حفظ إعدادات وتخصيصات إضافة «${plugin.definition.name}» بشكل دائم`);
  };

  const handleResetDefaults = () => {
    resetPluginSettings(plugin.definition.id);
    onSaved();
    toast.success(`تمت إعادة إعدادات إضافة «${plugin.definition.name}» للوضع الافتراضي`);
  };

  const isCustomizingThis = customizeMode.active && customizeMode.pluginId === plugin.definition.id;

  return (
    <div className="mt-2 rounded-control border border-line bg-surface-2 p-4 text-sm">
      <input
        ref={logoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handlePickImage(e)}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="font-bold text-ink">إعدادات وتخصيص إضافة: {plugin.definition.name}</h4>
          <p className="text-xs text-ink-2">
            يتم حفظ التعديلات والصور والأحجام بشكل دائم داخل التطبيق وتظهر فوراً في أماكن العرض المحددة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isCustomizingThis ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                stopPluginCustomizeMode(plugin.definition.id);
                onSaved();
              }}
            >
              <X aria-hidden className="size-4" />
              إيقاف وضع التخصيص المباشر
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                startPluginCustomizeMode(plugin.definition.id);
                onSaved();
                toast.info(`تم تفعيل وضع التخصيص المباشر لإضافة «${plugin.definition.name}»`);
              }}
            >
              <SlidersHorizontal aria-hidden className="size-4" />
              تخصيص مباشر في الشاشة
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            إغلاق
          </Button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>العنوان / الاسم المخصص</span>
          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="مثال: ماركت الأمل"
            className="rounded-control border border-line bg-surface px-3 py-2 text-sm font-normal text-ink"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>نص البنر أو العنوان الرئيسي</span>
          <input
            type="text"
            value={bannerText}
            onChange={(e) => setBannerText(e.target.value)}
            placeholder="مثال: أهلاً بك في شاشة الدخول"
            className="rounded-control border border-line bg-surface px-3 py-2 text-sm font-normal text-ink"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink md:col-span-2">
          <span>النص الفرعي / الوصف</span>
          <input
            type="text"
            value={bannerSubtext}
            onChange={(e) => setBannerSubtext(e.target.value)}
            placeholder="مثال: سجل الدخول لبدء وردية المبيعات"
            className="rounded-control border border-line bg-surface px-3 py-2 text-sm font-normal text-ink"
          />
        </label>

        <div className="flex flex-col gap-2 rounded-control border border-line bg-surface p-3 md:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">صورة / شعار الإضافة (Logo / Icon)</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => logoInputRef.current?.click()}
              >
                اختيار صورة
              </Button>
              {logoDataUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setLogoDataUrl(null)}
                >
                  <Trash2 aria-hidden className="size-4 text-danger" />
                  إزالة الصورة
                </Button>
              ) : null}
            </div>
          </div>

          {logoDataUrl ? (
            <div className="mt-2 flex flex-wrap items-center gap-4 rounded border border-line bg-surface-2 p-3">
              <img
                src={logoDataUrl}
                alt="معاينة الصورة"
                style={{
                  width: fitMode === "custom" ? `${Math.round((widthPx * scalePercent) / 100)}px` : undefined,
                  height: fitMode === "custom" ? `${Math.round((heightPx * scalePercent) / 100)}px` : undefined,
                  maxWidth: fitMode !== "custom" ? `${Math.round((widthPx * scalePercent) / 100)}px` : undefined,
                  maxHeight: fitMode !== "custom" ? `${Math.round((heightPx * scalePercent) / 100)}px` : undefined,
                  objectFit:
                    fitMode === "cover" ? "cover" : fitMode === "contain" ? "contain" : "scale-down",
                }}
                className="rounded border border-line bg-surface"
              />
              <span className="text-xs text-ink-2">معاينة مباشرة للصورة والحجم والتكبير</span>
            </div>
          ) : (
            <p className="text-xs text-ink-2">لم يتم اختيار صورة بعد.</p>
          )}

          <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              <span>طريقة الاحتواء</span>
              <select
                value={fitMode}
                onChange={(e) => setFitMode(e.target.value as LogoFitMode)}
                className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
              >
                <option value="auto">تلقائي (Auto)</option>
                <option value="contain">احتواء كامل (Contain)</option>
                <option value="cover">تغطية (Cover)</option>
                <option value="custom">أبعاد مخصصة (Custom)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              <span>العرض (px)</span>
              <input
                type="number"
                min={24}
                max={1200}
                value={widthPx}
                onChange={(e) => setWidthPx(Number(e.target.value))}
                className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              <span>الارتفاع (px)</span>
              <input
                type="number"
                min={24}
                max={800}
                value={heightPx}
                onChange={(e) => setHeightPx(Number(e.target.value))}
                className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-bold text-ink">
              <span>نسبة التكبير (%)</span>
              <input
                type="number"
                min={25}
                max={250}
                value={scalePercent}
                onChange={(e) => setScalePercent(Number(e.target.value))}
                className="rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs font-normal text-ink"
              />
            </label>
          </div>

          <label className="mt-2 inline-flex items-center gap-2 text-xs font-bold text-ink">
            <input
              type="checkbox"
              checked={showTitleBesideLogo}
              onChange={(e) => setShowTitleBesideLogo(e.target.checked)}
            />
            <span>إظهار العنوان بجوار الصورة / البنر</span>
          </label>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <Button type="button" variant="outline" onClick={handleResetDefaults}>
          <RotateCcw aria-hidden className="size-4" />
          رجوع للوضع الافتراضي
        </Button>

        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            إلغاء
          </Button>
          <Button type="button" variant="primary" onClick={handleSave}>
            <Save aria-hidden className="size-4" />
            حفظ الإعدادات
          </Button>
        </div>
      </div>
    </div>
  );
}

export function PluginsManagerCard({ compactTitle = false }: { compactTitle?: boolean }) {
  const session = useSession().data ?? null;
  const lang = useLang();
  const [plugins, setPlugins] = useState<RegisteredPlugin[]>(() => getAllRegisteredPlugins());
  const [refreshInfo, setRefreshInfo] = useState<PluginRefreshResult | null>(null);
  const [openSettingsId, setOpenSettingsId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [customizeMode, setCustomizeMode] = useState<PluginCustomizeModeState>(() =>
    getPluginCustomizeMode(),
  );

  const syncFromStorage = useCallback(() => {
    setPlugins(getAllRegisteredPlugins());
    setCustomizeMode(getPluginCustomizeMode());
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === "dzbuild_plugins_runtime_state_v1" ||
        e.key === "dzbuild_plugins_registry_v1" ||
        e.key === "dzbuild_plugins_customize_mode_v1"
      ) {
        setPlugins(getAllRegisteredPlugins());
        setCustomizeMode(getPluginCustomizeMode());
      }
    };
    const onCustom = () => {
      setPlugins(getAllRegisteredPlugins());
      setCustomizeMode(getPluginCustomizeMode());
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(PLUGINS_CHANGED_EVENT, onCustom);
    window.addEventListener(CUSTOMIZE_MODE_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, onCustom);
      window.removeEventListener(CUSTOMIZE_MODE_EVENT, onCustom);
    };
  }, []);

  const host = createPluginHostContext({
    session,
    lang,
    notify: (message, kind = "info") => {
      if (kind === "error") toast.error(message);
      else if (kind === "success") toast.success(message);
      else toast.info(message);
    },
    onPluginsUpdated: (nextPlugins: RegisteredPlugin[], result?: PluginRefreshResult) => {
      setPlugins(nextPlugins);
      if (result) setRefreshInfo(result);
      setCustomizeMode(getPluginCustomizeMode());
      window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    },
  });

  const handleRefreshAll = () => {
    const { plugins: nextPlugins, result } = refreshPluginsRegistry();
    setPlugins(nextPlugins);
    setRefreshInfo(result);
    setPendingDeleteId(null);
    toast.success(result.message);
  };

  const handleToggleEnabled = (plugin: RegisteredPlugin) => {
    const nextEnabled = !plugin.state.enabled;
    const nextList = setPluginEnabled(plugin.definition.id, nextEnabled);
    setPlugins(nextList);
    toast.success(
      nextEnabled
        ? `تم تشغيل إضافة «${plugin.definition.name}»`
        : `تم إيقاف إضافة «${plugin.definition.name}»`,
    );
  };

  const handleRefreshSinglePlugin = (plugin: RegisteredPlugin) => {
    const nextList = getAllRegisteredPlugins();
    setPlugins(nextList);
    window.dispatchEvent(new Event(PLUGINS_CHANGED_EVENT));
    toast.success(`تم تحديث حالة وإعدادات إضافة «${plugin.definition.name}»`);
  };

  const handleDeletePlugin = (plugin: RegisteredPlugin) => {
    const { deletedPlugin, plugins: nextPlugins, result } = deletePluginById(plugin.definition.id);
    setPlugins(nextPlugins);
    setRefreshInfo(result);
    setPendingDeleteId(null);
    setCustomizeMode(getPluginCustomizeMode());
    if (openSettingsId === plugin.definition.id) {
      setOpenSettingsId(null);
    }
    toast.success(
      `تم حذف إضافة «${deletedPlugin?.definition.name ?? plugin.definition.name}» من الإضافات`,
    );
  };

  if (plugins.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={compactTitle ? "text-lg font-bold" : "text-2xl font-bold"}>
              الإضافات الداخلية (Plugins)
            </h2>
            <p className="mt-1 text-sm text-ink-2">
              تشغيل وإيقاف وتخصيص الإضافات المدمجة محلياً من المسار الداخلي <bdi dir="ltr">src/lib/plugins</bdi>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="primary" onClick={handleRefreshAll}>
              <RefreshCw aria-hidden className="size-4" />
              تحديث الإضافات
            </Button>
          </div>
        </div>

        {refreshInfo ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-line bg-surface-2 px-3 py-2 text-xs font-bold text-ink">
            <span>{refreshInfo.message}</span>
            {customizeMode.active && customizeMode.pluginId ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  stopPluginCustomizeMode(customizeMode.pluginId ?? undefined);
                  syncFromStorage();
                }}
              >
                <Check aria-hidden className="size-3.5" />
                إنهاء التخصيص
              </Button>
            ) : null}
          </div>
        ) : null}
      </Card>

      <div className="flex flex-col gap-3">
        {plugins.map((plugin) => {
          const isEnabled = plugin.state.enabled;
          const isSettingsOpen = openSettingsId === plugin.definition.id;
          const isConfirmingDelete = pendingDeleteId === plugin.definition.id;
          const SettingsComp = plugin.definition.SettingsComponent;

          return (
            <Card key={plugin.definition.id} className="flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-ink">{plugin.definition.name}</h3>
                    <Badge>v{plugin.definition.version}</Badge>
                    {isEnabled ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-600">
                        <Unlock aria-hidden className="size-3.5" />
                        مفعّلة
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                        <Lock aria-hidden className="size-3.5" />
                        مقفولة (معطّلة)
                      </span>
                    )}
                    {plugin.state.lastError ? (
                      <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-bold text-danger">
                        تنبيه خطأ معزول
                      </span>
                    ) : null}
                  </div>

                  <p className="text-sm text-ink-2">{plugin.definition.description}</p>

                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-ink-2">
                    <span>
                      المعرف: <bdi dir="ltr">{plugin.definition.id}</bdi>
                    </span>
                    <span>
                      ملف الإضافة: <bdi dir="ltr">{plugin.fileName}</bdi>
                    </span>
                    <span>
                      أماكن الظهور: <bdi dir="ltr">{plugin.definition.slots.join(" ، ")}</bdi>
                    </span>
                  </div>

                  {plugin.state.lastError ? (
                    <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-danger">
                      <Info aria-hidden className="size-4 shrink-0" />
                      <span>آخر خطأ تم عزله: {plugin.state.lastError}</span>
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={isEnabled ? "outline" : "primary"}
                    onClick={() => handleToggleEnabled(plugin)}
                  >
                    <Power aria-hidden className="size-4" />
                    {isEnabled ? "تعطيل" : "تشغيل"}
                  </Button>

                  {plugin.definition.id !== "internal.pos.menu.icons" &&
                  plugin.definition.id !== "internal.login.screen_animation" &&
                  plugin.definition.id !== "internal.theme.studio" ? (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setOpenSettingsId((prev) =>
                            prev === plugin.definition.id ? null : plugin.definition.id,
                          )
                        }
                      >
                        <SettingsIcon aria-hidden className="size-4" />
                        إعدادات الإضافة
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => handleRefreshSinglePlugin(plugin)}
                      >
                        <RefreshCw aria-hidden className="size-4" />
                        تحديث الإضافة
                      </Button>

                      {isConfirmingDelete ? (
                        <>
                          <Button
                            type="button"
                            variant="danger"
                            onClick={() => handleDeletePlugin(plugin)}
                          >
                            <Trash2 aria-hidden className="size-4" />
                            تأكيد الحذف
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setPendingDeleteId(null)}
                          >
                            إلغاء
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setPendingDeleteId(plugin.definition.id)}
                        >
                          <Trash2 aria-hidden className="size-4 text-danger" />
                          حذف الإضافة
                        </Button>
                      )}
                    </>
                  ) : null}
                </div>
              </div>

              {isSettingsOpen &&
              plugin.definition.id !== "internal.pos.menu.icons" &&
              plugin.definition.id !== "internal.login.screen_animation" &&
              plugin.definition.id !== "internal.theme.studio" ? (
                <PluginErrorBoundary
                  pluginId={plugin.definition.id}
                  pluginName={plugin.definition.name}
                >
                  {SettingsComp ? (
                    <SettingsComp
                      plugin={plugin}
                      host={host}
                      onClose={() => setOpenSettingsId(null)}
                      onSaved={syncFromStorage}
                    />
                  ) : (
                    <BuiltinInternalPluginSettingsEditor
                      plugin={plugin}
                      customizeMode={customizeMode}
                      onClose={() => setOpenSettingsId(null)}
                      onSaved={syncFromStorage}
                    />
                  )}
                </PluginErrorBoundary>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
                    }
