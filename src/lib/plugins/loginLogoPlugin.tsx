import { type ChangeEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { Move, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  LogoFitMode,
  PluginDefinition,
  PluginSettingsProps,
  PluginSlotViewProps,
} from "./types";

export const LOGIN_LOGO_PLUGIN_ID = "internal.login.logo";

export type LoginLogoShape = "auto" | "square" | "circle" | "fullscreen";

export interface LoginLogoOffset {
  xPercent: number;
  yPercent: number;
  /** إحداثيات مطلقة بالبكسل على الشاشة بالكامل (اختياري لمرونة التحريك الحر) */
  xPx?: number;
  yPx?: number;
}

export interface LoginLogoPluginSettings {
  logoDataUrl: string | null;
  shape: LoginLogoShape;
  sizePreset: "sm" | "md" | "lg" | "xl" | "custom";
  fitMode: LogoFitMode;
  widthPx: number;
  heightPx: number;
  scalePercent: number;
  opacityPercent: number;
  showTitle: boolean;
  customTitle: string;
  offset: LoginLogoOffset;
}

export const DEFAULT_LOGIN_LOGO_SETTINGS: LoginLogoPluginSettings = {
  logoDataUrl: null,
  shape: "auto",
  sizePreset: "md",
  fitMode: "contain",
  widthPx: 140,
  heightPx: 140,
  scalePercent: 100,
  opacityPercent: 100,
  showTitle: false,
  customTitle: "",
  offset: { xPercent: 0, yPercent: 0 },
};

const MAX_OFFSET_PERCENT = 100;

export function normalizeLoginLogoSettings(
  raw: Record<string, unknown> | undefined,
): LoginLogoPluginSettings {
  const s = raw ?? {};
  const logoDataUrl =
    typeof s.logoDataUrl === "string" && s.logoDataUrl.trim() ? s.logoDataUrl.trim() : null;
  const shape: LoginLogoShape =
    s.shape === "square" || s.shape === "circle" || s.shape === "fullscreen" || s.shape === "auto"
      ? s.shape
      : "auto";
  const sizePreset: LoginLogoPluginSettings["sizePreset"] =
    s.sizePreset === "sm" ||
    s.sizePreset === "md" ||
    s.sizePreset === "lg" ||
    s.sizePreset === "xl" ||
    s.sizePreset === "custom"
      ? s.sizePreset
      : "md";
  const fitMode: LogoFitMode =
    s.fitMode === "contain" || s.fitMode === "cover" || s.fitMode === "custom" || s.fitMode === "auto"
      ? s.fitMode
      : "contain";
  const widthPx =
    typeof s.widthPx === "number" && Number.isFinite(s.widthPx) && s.widthPx >= 24 && s.widthPx <= 2400
      ? Math.round(s.widthPx)
      : 140;
  const heightPx =
    typeof s.heightPx === "number" && Number.isFinite(s.heightPx) && s.heightPx >= 24 && s.heightPx <= 1600
      ? Math.round(s.heightPx)
      : 140;
  const scalePercent =
    typeof s.scalePercent === "number" &&
    Number.isFinite(s.scalePercent) &&
    s.scalePercent >= 20 &&
    s.scalePercent <= 300
      ? Math.round(s.scalePercent)
      : 100;
  const opacityPercent =
    typeof s.opacityPercent === "number" &&
    Number.isFinite(s.opacityPercent) &&
    s.opacityPercent >= 5 &&
    s.opacityPercent <= 100
      ? Math.round(s.opacityPercent)
      : 100;
  const showTitle = typeof s.showTitle === "boolean" ? s.showTitle : false;
  const customTitle = typeof s.customTitle === "string" ? s.customTitle : "";
  const rawOffset =
    s.offset && typeof s.offset === "object" ? (s.offset as Record<string, unknown>) : {};
  const xPercent =
    typeof rawOffset.xPercent === "number" && Number.isFinite(rawOffset.xPercent)
      ? Math.max(-MAX_OFFSET_PERCENT, Math.min(MAX_OFFSET_PERCENT, Math.round(rawOffset.xPercent)))
      : 0;
  const yPercent =
    typeof rawOffset.yPercent === "number" && Number.isFinite(rawOffset.yPercent)
      ? Math.max(-MAX_OFFSET_PERCENT, Math.min(MAX_OFFSET_PERCENT, Math.round(rawOffset.yPercent)))
      : 0;
  const xPx =
    typeof rawOffset.xPx === "number" && Number.isFinite(rawOffset.xPx)
      ? Math.round(rawOffset.xPx)
      : undefined;
  const yPx =
    typeof rawOffset.yPx === "number" && Number.isFinite(rawOffset.yPx)
      ? Math.round(rawOffset.yPx)
      : undefined;

  return {
    logoDataUrl,
    shape,
    sizePreset,
    fitMode,
    widthPx,
    heightPx,
    scalePercent,
    opacityPercent,
    showTitle,
    customTitle,
    offset: { xPercent, yPercent, xPx, yPx },
  };
}

function getPresetDimensions(preset: LoginLogoPluginSettings["sizePreset"]): { w: number; h: number } {
  switch (preset) {
    case "sm":
      return { w: 72, h: 72 };
    case "md":
      return { w: 140, h: 140 };
    case "lg":
      return { w: 220, h: 220 };
    case "xl":
      return { w: 320, h: 320 };
    default:
      return { w: 140, h: 140 };
  }
}

function clampToViewport(
  left: number,
  top: number,
  width: number,
  height: number,
): { left: number; top: number } {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 720;
  const maxLeft = Math.max(0, vw - Math.min(width, vw));
  const maxTop = Math.max(0, vh - Math.min(height, vh));
  return {
    left: Math.max(0, Math.min(maxLeft, Math.round(left))),
    top: Math.max(0, Math.min(maxTop, Math.round(top))),
  };
}

function LoginLogoSlotRenderer({ plugin, host }: PluginSlotViewProps) {
  const cfg = normalizeLoginLogoSettings(plugin.state.settings);
  const [isDragging, setIsDragging] = useState(false);
  const [viewportPos, setViewportPos] = useState<{ left: number; top: number } | null>(() => {
    if (typeof cfg.offset.xPx === "number" && typeof cfg.offset.yPx === "number") {
      return { left: cfg.offset.xPx, top: cfg.offset.yPx };
    }
    return null;
  });

  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startLeft: number;
    startTop: number;
    width: number;
    height: number;
    latestLeft: number;
    latestTop: number;
  } | null>(null);

  useEffect(() => {
    if (typeof cfg.offset.xPx === "number" && typeof cfg.offset.yPx === "number") {
      setViewportPos({ left: cfg.offset.xPx, top: cfg.offset.yPx });
    } else if (cfg.offset.xPercent === 0 && cfg.offset.yPercent === 0) {
      setViewportPos(null);
    }
  }, [cfg.offset.xPx, cfg.offset.yPx, cfg.offset.xPercent, cfg.offset.yPercent]);

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      const dx = e.clientX - st.startClientX;
      const dy = e.clientY - st.startClientY;
      const clamped = clampToViewport(st.startLeft + dx, st.startTop + dy, st.width, st.height);
      st.latestLeft = clamped.left;
      st.latestTop = clamped.top;
      setViewportPos(clamped);
    };

    const finishWindowDrag = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      dragStateRef.current = null;
      setIsDragging(false);

      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const nextXPercent = Math.max(
        -MAX_OFFSET_PERCENT,
        Math.min(MAX_OFFSET_PERCENT, Math.round(((st.latestLeft - vw / 2) / vw) * 100)),
      );
      const nextYPercent = Math.max(
        -MAX_OFFSET_PERCENT,
        Math.min(MAX_OFFSET_PERCENT, Math.round(((st.latestTop - vh / 2) / vh) * 100)),
      );

      const nextOffset: LoginLogoOffset = {
        xPercent: nextXPercent,
        yPercent: nextYPercent,
        xPx: st.latestLeft,
        yPx: st.latestTop,
      };

      host.updatePluginSettings(plugin.definition.id, {
        ...cfg,
        offset: nextOffset,
      });
    };

    window.addEventListener("pointermove", handleWindowPointerMove);
    window.addEventListener("pointerup", finishWindowDrag);
    window.addEventListener("pointercancel", finishWindowDrag);

    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", finishWindowDrag);
      window.removeEventListener("pointercancel", finishWindowDrag);
    };
  }, [cfg, host, plugin.definition.id]);

  if (!cfg.logoDataUrl) {
    return null;
  }

  const opacity = Math.max(0.05, Math.min(1, cfg.opacityPercent / 100));

  if (cfg.shape === "fullscreen") {
    return (
      <div
        aria-hidden="true"
        data-plugin-id={plugin.definition.id}
        data-login-logo-mode="fullscreen"
        style={{ opacity }}
        className="pointer-events-none fixed inset-0 z-0 h-screen w-screen overflow-hidden"
      >
        <img
          src={cfg.logoDataUrl}
          alt={cfg.customTitle || plugin.definition.name}
          style={{
            objectFit: cfg.fitMode === "contain" ? "contain" : "cover",
            transform: cfg.scalePercent !== 100 ? `scale(${cfg.scalePercent / 100})` : undefined,
          }}
          className="h-full w-full max-w-none"
        />
      </div>
    );
  }

  const baseDim =
    cfg.sizePreset === "custom"
      ? { w: cfg.widthPx, h: cfg.heightPx }
      : getPresetDimensions(cfg.sizePreset);
  const finalW = Math.round((baseDim.w * cfg.scalePercent) / 100);
  const finalH = Math.round((baseDim.h * cfg.scalePercent) / 100);

  const shapeClass =
    cfg.shape === "circle"
      ? "rounded-full overflow-hidden"
      : cfg.shape === "square"
        ? "rounded-md overflow-hidden"
        : "rounded-lg overflow-hidden";

  const objectFitStyle =
    cfg.shape === "circle" || cfg.shape === "square"
      ? cfg.fitMode === "contain"
        ? "contain"
        : "cover"
      : cfg.fitMode === "cover"
        ? "cover"
        : cfg.fitMode === "contain"
          ? "contain"
          : "scale-down";

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();

    const rect = e.currentTarget.getBoundingClientRect();
    const startLeft = viewportPos ? viewportPos.left : rect.left;
    const startTop = viewportPos ? viewportPos.top : rect.top;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startLeft,
      startTop,
      width: rect.width || finalW,
      height: rect.height || finalH,
      latestLeft: startLeft,
      latestTop: startTop,
    };

    setViewportPos({ left: startLeft, top: startTop });
    setIsDragging(true);
  };

  const hasFreePosition = viewportPos !== null;

  return (
    <>
      {hasFreePosition ? (
        <div
          aria-hidden="true"
          ref={placeholderRef}
          style={{ width: `${finalW}px`, height: `${finalH}px` }}
          className="mb-2 opacity-0 pointer-events-none"
        />
      ) : null}

      <div
        ref={placeholderRef}
        data-plugin-id={plugin.definition.id}
        data-login-logo-mode={cfg.shape}
        onPointerDown={handlePointerDown}
        title="اسحب وأفلت اللوجو في أي مكان على الشاشة بالكامل"
        style={
          hasFreePosition
            ? {
                position: "fixed",
                left: `${viewportPos.left}px`,
                top: `${viewportPos.top}px`,
                zIndex: 60,
                touchAction: "none",
              }
            : {
                transform:
                  cfg.offset.xPercent !== 0 || cfg.offset.yPercent !== 0
                    ? `translate3d(${Math.round((cfg.offset.xPercent / 100) * window.innerWidth)}px, ${Math.round((cfg.offset.yPercent / 100) * window.innerHeight)}px, 0)`
                    : undefined,
                touchAction: "none",
              }
        }
        className={`group relative z-20 mb-2 flex flex-col items-center justify-center gap-2 select-none ${
          isDragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <img
          src={cfg.logoDataUrl}
          alt={cfg.customTitle || plugin.definition.name}
          draggable={false}
          style={{
            width: `${finalW}px`,
            height: `${finalH}px`,
            objectFit: objectFitStyle,
            opacity,
          }}
          className={shapeClass}
        />
        <span className="pointer-events-none inline-flex items-center gap-1 rounded-full bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-ink-2 opacity-0 shadow transition-opacity group-hover:opacity-100">
          <Move className="size-3" />
          سحب وإفلات (كامل الشاشة)
        </span>
        {cfg.showTitle && cfg.customTitle.trim() ? (
          <span className="text-sm font-bold text-ink">{cfg.customTitle.trim()}</span>
        ) : null}
      </div>
    </>
  );
}

function LoginLogoSettingsComponent({
  plugin,
  host,
  onClose,
  onSaved,
}: PluginSettingsProps) {
  const [form, setForm] = useState<LoginLogoPluginSettings>(() =>
    normalizeLoginLogoSettings(plugin.state.settings),
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setForm(normalizeLoginLogoSettings(plugin.state.settings));
  }, [plugin.state.settings]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        const dataUrl =
          file.type === "image/svg+xml" && !reader.result.startsWith("data:image/svg+xml")
            ? `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(reader.result)))}`
            : reader.result;
        setForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
        host.notify("تم اختيار صورة اللوجو — اضغط «حفظ الإعدادات» لتطبيقها.", "info");
      } else {
        host.notify("تعذر قراءة ملف الصورة المختار.", "error");
      }
    };
    reader.onerror = () => {
      host.notify("حدث خطأ أثناء قراءة الصورة.", "error");
    };
    reader.readAsDataURL(file);
  };

  const handlePresetChange = (preset: LoginLogoPluginSettings["sizePreset"]) => {
    if (preset === "custom") {
      setForm((prev) => ({ ...prev, sizePreset: "custom" }));
      return;
    }
    const dims = getPresetDimensions(preset);
    setForm((prev) => ({
      ...prev,
      sizePreset: preset,
      widthPx: dims.w,
      heightPx: dims.h,
    }));
  };

  const handleSave = () => {
    const normalized = normalizeLoginLogoSettings(form as unknown as Record<string, unknown>);
    host.updatePluginSettings(plugin.definition.id, {
      ...normalized,
    });
    setForm(normalized);
    onSaved();
    host.notify("تم حفظ إعدادات لوجو شاشة تسجيل الدخول.", "success");
  };

  const handleClearImage = () => {
    const next: LoginLogoPluginSettings = normalizeLoginLogoSettings({
      ...form,
      logoDataUrl: null,
      offset: { xPercent: 0, yPercent: 0 },
    } as unknown as Record<string, unknown>);
    setForm(next);
    host.updatePluginSettings(plugin.definition.id, { ...next });
    onSaved();
    host.notify("تمت إزالة الصورة وأصبحت شاشة الدخول بدون لوجو.", "info");
  };

  const handleResetDefault = () => {
    const defaults = normalizeLoginLogoSettings(
      DEFAULT_LOGIN_LOGO_SETTINGS as unknown as Record<string, unknown>,
    );
    setForm(defaults);
    host.resetPluginSettings(plugin.definition.id);
    onSaved();
    host.notify("تمت إعادة الإضافة للوضع الافتراضي.", "success");
  };

  return (
    <div className="mt-2 flex flex-col gap-4 rounded-control border border-line bg-surface-2 p-4 text-sm">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="font-bold text-ink">إعدادات شعار شاشة تسجيل الدخول</h4>
          <p className="text-xs text-ink-2">
            تحكم في شكل وحجم ومكان اللوجو (سحب وإفلات حر على كامل الشاشة بالماوس أو اللمس) أو جعله خلفية كاملة.
          </p>
        </div>
        <Button type="button" variant="ghost" onClick={onClose}>
          إغلاق
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
          <Upload aria-hidden className="size-4" />
          اختيار صورة
        </Button>

        <Button
          type="button"
          variant="outline"
          disabled={!form.logoDataUrl}
          onClick={handleClearImage}
        >
          <Trash2 aria-hidden className="size-4 text-danger" />
          إزالة الصورة
        </Button>

        <Button type="button" variant="outline" onClick={handleResetDefault}>
          <RotateCcw aria-hidden className="size-4" />
          رجوع للافتراضي
        </Button>
      </div>

      {form.logoDataUrl ? (
        <div className="flex items-center gap-4 rounded border border-line bg-surface p-3">
          <img
            src={form.logoDataUrl}
            alt="معاينة اللوجو"
            style={{
              width: "72px",
              height: "72px",
              objectFit: form.fitMode === "cover" ? "cover" : "contain",
              opacity: Math.max(0.05, Math.min(1, form.opacityPercent / 100)),
            }}
            className={
              form.shape === "circle"
                ? "rounded-full border border-line"
                : "rounded border border-line"
            }
          />
          <span className="text-xs text-ink-2">
            الموضع الحالي: أفقي ({form.offset.xPercent}%) / رأسي ({form.offset.yPercent}%)
            {typeof form.offset.xPx === "number" && typeof form.offset.yPx === "number"
              ? ` — (${form.offset.xPx}px, ${form.offset.yPx}px)`
              : ""}
          </span>
        </div>
      ) : (
        <p className="text-xs text-ink-2">لا توجد صورة حالياً — شاشة الدخول خالية من اللوجو.</p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الشكل / وضع العرض</span>
          <select
            value={form.shape}
            onChange={(e) => setForm((prev) => ({ ...prev, shape: e.target.value as LoginLogoShape }))}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          >
            <option value="auto">تلقائي</option>
            <option value="square">مربع</option>
            <option value="circle">دائري</option>
            <option value="fullscreen">ملء الشاشة / خلفية</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الحجم الجاهز</span>
          <select
            value={form.sizePreset}
            onChange={(e) =>
              handlePresetChange(e.target.value as LoginLogoPluginSettings["sizePreset"])
            }
            disabled={form.shape === "fullscreen"}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink disabled:opacity-50"
          >
            <option value="sm">صغير</option>
            <option value="md">متوسط</option>
            <option value="lg">كبير</option>
            <option value="xl">كبير جداً</option>
            <option value="custom">مخصص (أبعاد بالبكسل)</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>طريقة احتواء الصورة</span>
          <select
            value={form.fitMode}
            onChange={(e) => setForm((prev) => ({ ...prev, fitMode: e.target.value as LogoFitMode }))}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          >
            <option value="contain">احتواء كامل (بدون قص)</option>
            <option value="cover">تغطية كاملة</option>
            <option value="auto">تلقائي</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>العرض المخصص (px)</span>
          <input
            type="number"
            min={24}
            max={2400}
            value={form.widthPx}
            disabled={form.shape === "fullscreen"}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                sizePreset: "custom",
                widthPx: Number(e.target.value) || 140,
              }))
            }
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink disabled:opacity-50"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الارتفاع المخصص (px)</span>
          <input
            type="number"
            min={24}
            max={1600}
            value={form.heightPx}
            disabled={form.shape === "fullscreen"}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                sizePreset: "custom",
                heightPx: Number(e.target.value) || 140,
              }))
            }
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink disabled:opacity-50"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>نسبة التكبير (%)</span>
          <input
            type="number"
            min={20}
            max={300}
            value={form.scalePercent}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                scalePercent: Number(e.target.value) || 100,
              }))
            }
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>الشفافية (%)</span>
          <input
            type="number"
            min={5}
            max={100}
            value={form.opacityPercent}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                opacityPercent: Number(e.target.value) || 100,
              }))
            }
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>نص اختياري أسفل اللوجو</span>
          <input
            type="text"
            value={form.customTitle}
            onChange={(e) => setForm((prev) => ({ ...prev, customTitle: e.target.value }))}
            placeholder="اختياري"
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>

        <label className="mt-5 inline-flex items-center gap-2 text-xs font-bold text-ink">
          <input
            type="checkbox"
            checked={form.showTitle}
            onChange={(e) => setForm((prev) => ({ ...prev, showTitle: e.target.checked }))}
          />
          <span>إظهار النص أسفل اللوجو</span>
        </label>
      </div>

      <div className="flex justify-end gap-2 border-t border-line pt-3">
        <Button type="button" variant="primary" onClick={handleSave}>
          <Save aria-hidden className="size-4" />
          حفظ الإعدادات
        </Button>
      </div>
    </div>
  );
}

export const loginLogoPlugin: PluginDefinition = {
  id: LOGIN_LOGO_PLUGIN_ID,
  name: "لوجو شاشة تسجيل الدخول",
  version: "1.2.0",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لإظهار وتخصيص شعار/لوجو شاشة تسجيل الدخول مع سحب وإفلات حر على كامل الشاشة بالماوس أو اللمس.",
  defaultEnabled: false,
  slots: ["login.logo"],
  defaultSettings: { ...DEFAULT_LOGIN_LOGO_SETTINGS },
  SettingsComponent: LoginLogoSettingsComponent,
  slotRenderers: {
    "login.logo": LoginLogoSlotRenderer,
  },
};

export default loginLogoPlugin;
