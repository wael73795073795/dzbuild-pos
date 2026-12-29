import {
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Move, RotateCcw, Save, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { hasPluginPermission } from "./host";
import type {
  LogoFitMode,
  PluginDefinition,
  PluginSettingsProps,
  PluginSlotViewProps,
} from "./types";

export const LOGIN_LOGO_PLUGIN_ID = "internal.login.logo";
export const LOGIN_LOGO_PERMISSION = "login.logo.customize";

export type LoginLogoShape = "auto" | "square" | "circle" | "fullscreen";

export interface LoginLogoOffset {
  xPercent: number;
  yPercent: number;
}

export interface LoginLogoPluginSettings {
  logoDataUrl: string | null;
  logoAssetId?: string | null;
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
  logoAssetId: null,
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

const LOGO_ACCEPT_ATTR =
  "image/*,.png,.jpg,.jpeg,.jpe,.jfif,.webp,.gif,.bmp,.dib,.svg,.ico,.cur,.tif,.tiff,.avif,.heic,.heif";

const IDB_NAME = "dzbuild_login_logo_assets_v1";
const IDB_STORE = "logos";
const IDB_KEY = "active_login_logo";

function openLogoDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function loadLogoFromIndexedDb(): Promise<string | null> {
  const db = await openLogoDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function clearLogoFromIndexedDb(): Promise<void> {
  const db = await openLogoDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(IDB_KEY);
  } catch {
    // ignore
  }
}

export function normalizeLoginLogoSettings(
  raw: Record<string, unknown> | undefined,
): LoginLogoPluginSettings {
  const s = raw ?? {};
  const logoDataUrl =
    typeof s.logoDataUrl === "string" && s.logoDataUrl.trim() ? s.logoDataUrl.trim() : null;
  const logoAssetId =
    typeof s.logoAssetId === "string" && s.logoAssetId.trim() ? s.logoAssetId.trim() : null;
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
      ? Math.max(-95, Math.min(95, Math.round(rawOffset.xPercent)))
      : 0;
  const yPercent =
    typeof rawOffset.yPercent === "number" && Number.isFinite(rawOffset.yPercent)
      ? Math.max(-95, Math.min(95, Math.round(rawOffset.yPercent)))
      : 0;

  return {
    logoDataUrl,
    logoAssetId,
    shape,
    sizePreset,
    fitMode,
    widthPx,
    heightPx,
    scalePercent,
    opacityPercent,
    showTitle,
    customTitle,
    offset: { xPercent, yPercent },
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

function guessMimeFromName(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const map = new Map<string, string>([
    ["png", "image/png"],
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["jpe", "image/jpeg"],
    ["jfif", "image/jpeg"],
    ["webp", "image/webp"],
    ["gif", "image/gif"],
    ["bmp", "image/bmp"],
    ["dib", "image/bmp"],
    ["svg", "image/svg+xml"],
    ["ico", "image/x-icon"],
    ["cur", "image/x-icon"],
    ["tif", "image/tiff"],
    ["tiff", "image/tiff"],
    ["avif", "image/avif"],
    ["heic", "image/heic"],
    ["heif", "image/heif"],
  ]);
  return map.get(ext) ?? "application/octet-stream";
}

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) {
    bin += String.fromCharCode(b);
  }
  return btoa(bin);
}

async function compressImageDataUrl(
  file: File,
  rawDataUrl: string,
  maxDim = 1280,
): Promise<string> {
  const mime = file.type || guessMimeFromName(file.name);
  if (
    mime === "image/svg+xml" ||
    mime === "image/gif" ||
    mime === "image/x-icon" ||
    rawDataUrl.startsWith("data:image/svg+xml") ||
    rawDataUrl.startsWith("data:image/gif")
  ) {
    return rawDataUrl;
  }
  if (typeof document === "undefined") return rawDataUrl;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        resolve(rawDataUrl);
        return;
      }
      const scale = Math.min(1, maxDim / Math.max(w, h));
      const targetW = Math.max(1, Math.round(w * scale));
      const targetH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = mime === "image/png" || mime === "image/webp" ? mime : "image/jpeg";
      try {
        const compressed =
          outMime === "image/jpeg"
            ? canvas.toDataURL("image/jpeg", 0.84)
            : canvas.toDataURL(outMime);
        resolve(compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function LoginLogoSlotRenderer({ plugin, host }: PluginSlotViewProps) {
  const cfg = normalizeLoginLogoSettings(plugin.state.settings);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(cfg.logoDataUrl);
  const [dragOffset, setDragOffset] = useState<LoginLogoOffset>(cfg.offset);
  const [isDragging, setIsDragging] = useState(false);

  const latestOffsetRef = useRef<LoginLogoOffset>(cfg.offset);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    latestOffsetRef.current = cfg.offset;
    setDragOffset(cfg.offset);
  }, [cfg.offset.xPercent, cfg.offset.yPercent]);

  useEffect(() => {
    let cancelled = false;
    if (cfg.logoDataUrl) {
      setResolvedSrc(cfg.logoDataUrl);
      return;
    }
    if (cfg.logoAssetId) {
      loadLogoFromIndexedDb().then((src) => {
        if (!cancelled) setResolvedSrc(src);
      });
    } else {
      setResolvedSrc(null);
    }
    return () => {
      cancelled = true;
    };
  }, [cfg.logoDataUrl, cfg.logoAssetId]);

  const canDrag = hasPluginPermission(host.session, LOGIN_LOGO_PERMISSION);
  const isCustomizeActive =
    Boolean(host.customizeMode?.active) && host.customizeMode?.pluginId === plugin.definition.id;

  // Global window drag listeners so dragging works smoothly even if the logo sits underneath
  // login form controls or fullscreen background mode.
  useEffect(() => {
    if (!isDragging || !canDrag) return;

    const handleWindowMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      const dxPct = ((e.clientX - st.startX) / Math.max(1, window.innerWidth)) * 100;
      const dyPct = ((e.clientY - st.startY) / Math.max(1, window.innerHeight)) * 100;
      const nextOffset: LoginLogoOffset = {
        xPercent: Math.max(-95, Math.min(95, Math.round(st.origX + dxPct))),
        yPercent: Math.max(-95, Math.min(95, Math.round(st.origY + dyPct))),
      };
      latestOffsetRef.current = nextOffset;
      setDragOffset(nextOffset);
    };

    const finishWindowDrag = () => {
      if (!dragStateRef.current) return;
      const finalOffset = { ...latestOffsetRef.current };
      dragStateRef.current = null;
      setIsDragging(false);
      if (
        finalOffset.xPercent === cfg.offset.xPercent &&
        finalOffset.yPercent === cfg.offset.yPercent
      ) {
        return;
      }
      try {
        host.updatePluginSettings(plugin.definition.id, {
          offset: finalOffset,
        });
      } catch {
        // ignore
      }
    };

    window.addEventListener("pointermove", handleWindowMove);
    window.addEventListener("pointerup", finishWindowDrag);
    window.addEventListener("pointercancel", finishWindowDrag);
    return () => {
      window.removeEventListener("pointermove", handleWindowMove);
      window.removeEventListener("pointerup", finishWindowDrag);
      window.removeEventListener("pointercancel", finishWindowDrag);
    };
  }, [isDragging, canDrag, cfg.offset.xPercent, cfg.offset.yPercent, host, plugin.definition.id]);

  if (!resolvedSrc) {
    return null;
  }

  const opacity = Math.max(0.05, Math.min(1, cfg.opacityPercent / 100));

  const startDragFromPointer = (clientX: number, clientY: number) => {
    if (!canDrag) return;
    setIsDragging(true);
    dragStateRef.current = {
      startX: clientX,
      startY: clientY,
      origX: latestOffsetRef.current.xPercent,
      origY: latestOffsetRef.current.yPercent,
    };
  };

  // Fullscreen background mode: always under login controls (z-index: 0).
  if (cfg.shape === "fullscreen") {
    const viewportW = typeof window !== "undefined" ? window.innerWidth : 1000;
    const viewportH = typeof window !== "undefined" ? window.innerHeight : 700;
    const translateX = (dragOffset.xPercent / 100) * viewportW;
    const translateY = (dragOffset.yPercent / 100) * viewportH;

    return (
      <div
        aria-hidden="true"
        data-plugin-id={plugin.definition.id}
        data-login-logo-mode="fullscreen"
        style={{
          opacity,
          position: "fixed",
          inset: 0,
          width: "100vw",
          height: "100vh",
          zIndex: 0,
          pointerEvents: "none",
        }}
        className="overflow-hidden"
      >
        <img
          src={resolvedSrc}
          alt={cfg.customTitle || plugin.definition.name}
          style={{
            width: "100%",
            height: "100%",
            objectFit: cfg.fitMode === "contain" ? "contain" : "cover",
            transform: `translate3d(${Math.round(translateX)}px, ${Math.round(translateY)}px, 0) scale(${cfg.scalePercent / 100})`,
          }}
          className="max-w-none"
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
    if (!canDrag) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    startDragFromPointer(e.clientX, e.clientY);
  };

  const viewportW = typeof window !== "undefined" ? window.innerWidth : 1000;
  const viewportH = typeof window !== "undefined" ? window.innerHeight : 700;
  const translateX = (dragOffset.xPercent / 100) * viewportW;
  const translateY = (dragOffset.yPercent / 100) * viewportH;

  // Always keep the logo under the login controls (z-index: 0), while allowing
  // pointer events when customize mode is active or on the logo itself.
  const layerZIndex = 0;

  return (
    <div
      data-plugin-id={plugin.definition.id}
      data-login-logo-mode={cfg.shape}
      onPointerDown={handlePointerDown}
      title={canDrag ? "اسحب وأفلت اللوجو في أي مكان على الشاشة" : undefined}
      style={{
        position: "fixed",
        top: "50%",
        left: "50%",
        zIndex: layerZIndex,
        transform: `translate3d(calc(-50% + ${Math.round(translateX)}px), calc(-50% + ${Math.round(translateY)}px), 0)`,
        touchAction: canDrag ? "none" : undefined,
        pointerEvents: canDrag ? "auto" : "none",
      }}
      className={
        canDrag
          ? "group flex cursor-grab flex-col items-center justify-center gap-2 select-none active:cursor-grabbing"
          : "flex flex-col items-center justify-center gap-2 select-none"
      }
    >
      <img
        src={resolvedSrc}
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
      {canDrag ? (
        <span
          className={`pointer-events-none inline-flex items-center gap-1 rounded-full bg-surface/95 px-2 py-0.5 text-[11px] font-semibold text-ink-2 shadow transition-opacity ${
            isDragging || isCustomizeActive ? "opacity-100" : "opacity-0 group-hover:opacity-100"
          }`}
        >
          <Move className="size-3" />
          سحب وإفلات
        </span>
      ) : null}
      {cfg.showTitle && cfg.customTitle.trim() ? (
        <span className="text-sm font-bold text-ink">{cfg.customTitle.trim()}</span>
      ) : null}
    </div>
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
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    const normalized = normalizeLoginLogoSettings(plugin.state.settings);
    setForm(normalized);
    if (!normalized.logoDataUrl && normalized.logoAssetId) {
      loadLogoFromIndexedDb().then((src) => {
        if (src && !dirtyRef.current) {
          setForm((prev) => ({ ...prev, logoDataUrl: src }));
        }
      });
    }
  }, [plugin.state.settings]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const mime = file.type || guessMimeFromName(file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result !== "string") {
        host.notify("تعذر قراءة ملف الصورة المختار.", "error");
        return;
      }
      const rawUrl =
        mime === "image/svg+xml" && !reader.result.startsWith("data:image/svg+xml")
          ? `data:image/svg+xml;base64,${encodeUtf8Base64(reader.result)}`
          : reader.result;
      const compressed = await compressImageDataUrl(file, rawUrl);
      dirtyRef.current = true;
      setForm((prev) => ({ ...prev, logoDataUrl: compressed, logoAssetId: null }));
      host.notify("تم اختيار صورة اللوجو — اضغط «حفظ الإعدادات» لتطبيقها.", "info");
    };
    reader.onerror = () => {
      host.notify("حدث خطأ أثناء قراءة الصورة.", "error");
    };
    if (mime === "image/svg+xml") {
      reader.readAsText(file);
    } else {
      reader.readAsDataURL(file);
    }
  };

  const handlePresetChange = (preset: LoginLogoPluginSettings["sizePreset"]) => {
    dirtyRef.current = true;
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

  const handleSave = async () => {
    const normalized = normalizeLoginLogoSettings(form as unknown as Record<string, unknown>);
    let payload: Record<string, unknown> = { ...normalized };

    if (normalized.logoDataUrl) {
      const fileStub = new File([], "logo.png", { type: "image/png" });
      let fitted = normalized.logoDataUrl;
      const dims = [960, 720, 540, 384];
      const qualities = [0.82, 0.72, 0.62];
      for (const maxDim of dims) {
        if (fitted.length <= 320_000) break;
        fitted = await compressImageDataUrl(fileStub, fitted, maxDim);
        if (fitted.length > 320_000 && typeof document !== "undefined") {
          for (const q of qualities) {
            const nextUrl = await new Promise<string>((resolve) => {
              const img = new Image();
              img.onload = () => {
                const w = img.naturalWidth || img.width;
                const h = img.naturalHeight || img.height;
                if (!w || !h) return resolve(fitted);
                const scale = Math.min(1, maxDim / Math.max(w, h));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(w * scale));
                canvas.height = Math.max(1, Math.round(h * scale));
                const ctx = canvas.getContext("2d");
                if (!ctx) return resolve(fitted);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                try {
                  resolve(canvas.toDataURL("image/jpeg", q));
                } catch {
                  resolve(fitted);
                }
              };
              img.onerror = () => resolve(fitted);
              img.src = fitted;
            });
            fitted = nextUrl;
            if (fitted.length <= 320_000) break;
          }
        }
      }
      payload = {
        ...normalized,
        logoDataUrl: fitted,
        logoAssetId: null,
      };
    }

    try {
      host.updatePluginSettings(plugin.definition.id, payload, { replace: true });
      dirtyRef.current = false;
      setForm(normalizeLoginLogoSettings(payload));
      onSaved();
      host.notify("تم حفظ إعدادات لوجو شاشة تسجيل الدخول.", "success");
    } catch {
      host.notify("تعذر حفظ الصورة — قد يكون حجمها كبيراً على مساحة التخزين.", "error");
    }
  };

  const handleClearImage = async () => {
    await clearLogoFromIndexedDb();
    const next: LoginLogoPluginSettings = normalizeLoginLogoSettings({
      ...form,
      logoDataUrl: null,
      logoAssetId: null,
      offset: { xPercent: 0, yPercent: 0 },
    } as unknown as Record<string, unknown>);
    dirtyRef.current = false;
    setForm(next);
    host.updatePluginSettings(plugin.definition.id, { ...next }, { replace: true });
    onSaved();
    host.notify("تمت إزالة الصورة وأصبحت شاشة الدخول بدون لوجو.", "info");
  };

  const handleResetDefault = async () => {
    await clearLogoFromIndexedDb();
    const defaults = normalizeLoginLogoSettings(
      DEFAULT_LOGIN_LOGO_SETTINGS as unknown as Record<string, unknown>,
    );
    dirtyRef.current = false;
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
        accept={LOGO_ACCEPT_ATTR}
        className="hidden"
        onChange={handleFileChange}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div>
          <h4 className="font-bold text-ink">إعدادات شعار شاشة تسجيل الدخول</h4>
          <p className="text-xs text-ink-2">
            تحكم في شكل وحجم ومكان اللوجو (سحب وإفلات حر على الشاشة كاملة بالماوس أو اللمس).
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
          disabled={!form.logoDataUrl && !form.logoAssetId}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({ ...prev, shape: e.target.value as LoginLogoShape }));
            }}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({ ...prev, fitMode: e.target.value as LogoFitMode }));
            }}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({
                ...prev,
                sizePreset: "custom",
                widthPx: Number(e.target.value) || 140,
              }));
            }}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({
                ...prev,
                sizePreset: "custom",
                heightPx: Number(e.target.value) || 140,
              }));
            }}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({
                ...prev,
                scalePercent: Number(e.target.value) || 100,
              }));
            }}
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
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({
                ...prev,
                opacityPercent: Number(e.target.value) || 100,
              }));
            }}
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs font-bold text-ink">
          <span>نص اختياري أسفل اللوجو</span>
          <input
            type="text"
            value={form.customTitle}
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({ ...prev, customTitle: e.target.value }));
            }}
            placeholder="اختياري"
            className="rounded-control border border-line bg-surface px-2.5 py-2 text-xs font-normal text-ink"
          />
        </label>

        <label className="mt-5 inline-flex items-center gap-2 text-xs font-bold text-ink">
          <input
            type="checkbox"
            checked={form.showTitle}
            onChange={(e) => {
              dirtyRef.current = true;
              setForm((prev) => ({ ...prev, showTitle: e.target.checked }));
            }}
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
  version: "1.2.1",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لإظهار وتخصيص شعار/لوجو شاشة تسجيل الدخول مع سحب وإفلات حر على الشاشة ووضع ملء الشاشة في الخلفية.",
  defaultEnabled: false,
  slots: ["login.logo"],
  defaultSettings: { ...DEFAULT_LOGIN_LOGO_SETTINGS },
  SettingsComponent: LoginLogoSettingsComponent,
  slotRenderers: {
    "login.logo": LoginLogoSlotRenderer,
  },
};

export default loginLogoPlugin;
