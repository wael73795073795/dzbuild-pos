import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronDown,
  Columns3,
  LayoutGrid,
  List,
  Move,
  RotateCcw,
  Square,
  Table2,
  X,
} from "lucide-react";
import { hasPluginPermission } from "./host";
import type {
  PluginDefinition,
  PluginSlotViewProps,
} from "./types";

export const POS_MENU_ICONS_PLUGIN_ID = "internal.pos.menu.icons";
export const POS_MENU_ICONS_PERMISSION = "pos.menu.icons.customize";

export type PosMenuViewMode =
  | "grid_md"
  | "grid_lg"
  | "grid_xl"
  | "list"
  | "details"
  | "columns"
  | "photos"
  | "free";

export type PosMenuHoverMotion =
  | "none"
  | "bounceBall"
  | "spin360"
  | "orbitSquare"
  | "flipSide"
  | "swingLR"
  | "pulseFade";

export interface PosCardPosition {
  x: number;
  y: number;
}

export interface PosMenuIconsPluginSettings {
  orderKeys: string[];
  cardOverrides: Record<string, Record<string, unknown>>;
  defaultShape: "auto" | "square" | "circle";
  defaultScalePercent: number;
  viewMode: PosMenuViewMode;
  freeMode: boolean;
  hoverMotion: PosMenuHoverMotion;
  cardMotions: Record<string, PosMenuHoverMotion>;
  spacingPx: number;
  selectedCardKeys: string[];
  freePositions: Record<string, PosCardPosition>;
  pinned: boolean;
}

export const DEFAULT_POS_MENU_ICONS_SETTINGS: PosMenuIconsPluginSettings = {
  orderKeys: [],
  cardOverrides: {},
  defaultShape: "auto",
  defaultScalePercent: 100,
  viewMode: "grid_md",
  freeMode: false,
  hoverMotion: "bounceBall",
  cardMotions: {},
  spacingPx: 16,
  selectedCardKeys: [],
  freePositions: {},
  pinned: false,
};

const STYLE_ID = "dzbuild-pos-menu-explorer-style";
const TOAST_SESSION_KEY = "dzbuild_pos_menu_icons_activated_toast";

const EXPLORER_CSS = `
@keyframes dzPosHoverBounce {
  0%, 100% { transform: translateY(0) scaleY(1) scaleX(1); }
  25% { transform: translateY(-12px) scaleY(1.05) scaleX(0.96); }
  55% { transform: translateY(2px) scaleY(0.94) scaleX(1.05); }
  80% { transform: translateY(-5px) scaleY(1.02) scaleX(0.98); }
}
@keyframes dzPosHoverSpin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}
@keyframes dzPosHoverSquare {
  0% { transform: translate3d(0, 0, 0); }
  25% { transform: translate3d(8px, 0, 0); }
  50% { transform: translate3d(8px, -8px, 0); }
  75% { transform: translate3d(0, -8px, 0); }
  100% { transform: translate3d(0, 0, 0); }
}
@keyframes dzPosHoverFlip {
  0% { transform: perspective(700px) rotateY(0deg); }
  50% { transform: perspective(700px) rotateY(180deg); }
  100% { transform: perspective(700px) rotateY(360deg); }
}
@keyframes dzPosHoverSwing {
  0% { transform: translateX(0); }
  25% { transform: translateX(-9px); }
  75% { transform: translateX(9px); }
  100% { transform: translateX(0); }
}
@keyframes dzPosHoverFade {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}

[data-pos-hover="bounceBall"]:hover { animation: dzPosHoverBounce 0.72s cubic-bezier(0.34, 1.56, 0.64, 1) both; }
[data-pos-hover="spin360"]:hover { animation: dzPosHoverSpin 0.75s cubic-bezier(0.22, 1, 0.36, 1) both; }
[data-pos-hover="orbitSquare"]:hover { animation: dzPosHoverSquare 0.9s ease-in-out infinite; }
[data-pos-hover="flipSide"]:hover { animation: dzPosHoverFlip 0.8s ease-in-out both; }
[data-pos-hover="swingLR"]:hover { animation: dzPosHoverSwing 0.7s ease-in-out infinite; }
[data-pos-hover="pulseFade"]:hover { animation: dzPosHoverFade 0.85s ease-in-out infinite; }

html[data-pos-menu-layout="list"] [data-pos-menu-cards-grid] {
  display: flex !important;
  flex-direction: column !important;
  gap: var(--pos-menu-gap, 16px) !important;
}
html[data-pos-menu-layout="details"] [data-pos-menu-cards-grid] {
  display: flex !important;
  flex-direction: column !important;
  gap: var(--pos-menu-gap, 16px) !important;
}
html[data-pos-menu-layout="details"] [data-pos-menu-cards-grid] > div > button {
  flex-direction: row !important;
  justify-content: flex-start !important;
  min-height: 68px !important;
  padding-inline: 20px !important;
}
html[data-pos-menu-layout="columns"] [data-pos-menu-cards-grid] {
  display: grid !important;
  grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
  gap: var(--pos-menu-gap, 16px) !important;
}
html[data-pos-menu-layout="photos"] [data-pos-menu-cards-grid] {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)) !important;
  gap: var(--pos-menu-gap, 16px) !important;
}
html[data-pos-menu-free="true"] [data-pos-menu-cards-grid] {
  position: relative !important;
  min-height: 580px !important;
  display: block !important;
}

.dz-pos-free-check {
  position: relative;
  align-self: flex-start;
  z-index: 35;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid rgba(148, 163, 184, 0.55);
  background: rgba(15, 23, 42, 0.9);
  color: #f8fafc;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
.dz-pos-free-check[data-checked="true"] {
  background: #2563eb;
  border-color: #60a5fa;
  color: #ffffff;
}

.dz-pos-modes-popover {
  position: fixed;
  top: 64px;
  inset-inline-end: 28px;
  z-index: 95;
  width: 340px;
  max-width: calc(100vw - 24px);
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: #1b2230;
  color: #f8fafc;
  padding: 14px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.55);
  direction: rtl;
}
`;

export function normalizePosMenuSettings(
  raw: Record<string, unknown> | undefined,
): PosMenuIconsPluginSettings {
  const s = raw ?? {};
  const viewMode: PosMenuViewMode =
    s.viewMode === "grid_lg" ||
    s.viewMode === "grid_xl" ||
    s.viewMode === "list" ||
    s.viewMode === "details" ||
    s.viewMode === "columns" ||
    s.viewMode === "photos" ||
    s.viewMode === "free"
      ? s.viewMode
      : "grid_md";

  const hoverMotion: PosMenuHoverMotion =
    s.hoverMotion === "none" ||
    s.hoverMotion === "bounceBall" ||
    s.hoverMotion === "spin360" ||
    s.hoverMotion === "orbitSquare" ||
    s.hoverMotion === "flipSide" ||
    s.hoverMotion === "swingLR" ||
    s.hoverMotion === "pulseFade"
      ? s.hoverMotion
      : "bounceBall";

  const cardMotions: Record<string, PosMenuHoverMotion> = {};
  if (s.cardMotions && typeof s.cardMotions === "object") {
    for (const [k, v] of Object.entries(s.cardMotions as Record<string, unknown>)) {
      if (
        v === "none" ||
        v === "bounceBall" ||
        v === "spin360" ||
        v === "orbitSquare" ||
        v === "flipSide" ||
        v === "swingLR" ||
        v === "pulseFade"
      ) {
        cardMotions[k] = v;
      }
    }
  }

  const freePositions: Record<string, PosCardPosition> = {};
  if (s.freePositions && typeof s.freePositions === "object") {
    for (const [k, v] of Object.entries(s.freePositions as Record<string, unknown>)) {
      if (v && typeof v === "object") {
        const obj = v as Record<string, unknown>;
        if (typeof obj.x === "number" && typeof obj.y === "number") {
          freePositions[k] = { x: Math.round(obj.x), y: Math.round(obj.y) };
        }
      }
    }
  }

  return {
    orderKeys: Array.isArray(s.orderKeys)
      ? s.orderKeys.filter((k): k is string => typeof k === "string")
      : [],
    cardOverrides:
      s.cardOverrides && typeof s.cardOverrides === "object"
        ? (s.cardOverrides as Record<string, Record<string, unknown>>)
        : {},
    defaultShape:
      s.defaultShape === "square" || s.defaultShape === "circle" ? s.defaultShape : "auto",
    defaultScalePercent:
      typeof s.defaultScalePercent === "number" && Number.isFinite(s.defaultScalePercent)
        ? Math.max(60, Math.min(180, Math.round(s.defaultScalePercent)))
        : 100,
    viewMode,
    freeMode: Boolean(s.freeMode) || viewMode === "free",
    hoverMotion,
    cardMotions,
    spacingPx:
      typeof s.spacingPx === "number" && Number.isFinite(s.spacingPx)
        ? Math.max(0, Math.min(64, Math.round(s.spacingPx)))
        : 16,
    selectedCardKeys: Array.isArray(s.selectedCardKeys)
      ? s.selectedCardKeys.filter((k): k is string => typeof k === "string")
      : [],
    freePositions,
    pinned: Boolean(s.pinned),
  };
}

function ensureExplorerStyle(): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  if (el.textContent !== EXPLORER_CSS) {
    el.textContent = EXPLORER_CSS;
  }
}

function PosMenuIconsSlotRenderer({ plugin, host }: PluginSlotViewProps) {
  const cfg = useMemo(
    () => normalizePosMenuSettings(plugin.state.settings),
    [plugin.state.settings],
  );
  const [liveCfg, setLiveCfg] = useState<PosMenuIconsPluginSettings>(cfg);
  const [open, setOpen] = useState(false);
  const toastDoneRef = useRef(false);

  useEffect(() => {
    setLiveCfg(cfg);
  }, [cfg]);

  useEffect(() => {
    if (toastDoneRef.current) return;
    toastDoneRef.current = true;
    try {
      if (sessionStorage.getItem(TOAST_SESSION_KEY) !== plugin.definition.id) {
        sessionStorage.setItem(TOAST_SESSION_KEY, plugin.definition.id);
        host.notify("تم التعديل على البوص منيو", "success");
      }
    } catch {
      host.notify("تم التعديل على البوص منيو", "success");
    }
  }, [host, plugin.definition.id]);

  const persist = (next: PosMenuIconsPluginSettings) => {
    setLiveCfg(next);
    try {
      host.updatePluginSettings(plugin.definition.id, { ...next }, { replace: true });
    } catch {
      // ignore
    }
  };

  const patch = (partial: Partial<PosMenuIconsPluginSettings>) => {
    const next = normalizePosMenuSettings({
      ...liveCfg,
      ...partial,
    } as unknown as Record<string, unknown>);
    persist(next);
  };

  useEffect(() => {
    ensureExplorerStyle();
    const html = document.documentElement;
    html.setAttribute("data-pos-menu-layout", liveCfg.viewMode);
    html.setAttribute("data-pos-menu-free", liveCfg.freeMode ? "true" : "false");
    html.style.setProperty("--pos-menu-gap", `${liveCfg.spacingPx}px`);

    const grid = document.querySelector("[data-pos-menu-cards-grid]") as HTMLElement | null;
    if (!grid) return;

    const wrappers = Array.from(grid.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.dataset.posCardKey !== undefined,
    );

    const cleanups: Array<() => void> = [];

    wrappers.forEach((wrap, idx) => {
      const cardKey = wrap.dataset.posCardKey || `card-${idx}`;
      const isChecked = liveCfg.selectedCardKeys.includes(cardKey);
      const motion = liveCfg.cardMotions[cardKey] ?? liveCfg.hoverMotion;

      if (motion === "none") {
        wrap.removeAttribute("data-pos-hover");
      } else {
        wrap.setAttribute("data-pos-hover", motion);
      }

      if (liveCfg.freeMode) {
        const pos = liveCfg.freePositions[cardKey] ?? {
          x: (idx % 4) * 210 + 12,
          y: Math.floor(idx / 4) * 180 + 12,
        };
        wrap.style.position = "absolute";
        wrap.style.left = `${pos.x}px`;
        wrap.style.top = `${pos.y}px`;
        wrap.style.zIndex = isChecked ? "30" : "10";
      } else {
        wrap.style.position = "";
        wrap.style.left = "";
        wrap.style.top = "";
        wrap.style.zIndex = "";
      }

      let checkEl = wrap.querySelector(":scope > button.dz-pos-free-check") as HTMLButtonElement | null;
      if (liveCfg.freeMode) {
        if (!checkEl) {
          checkEl = document.createElement("button");
          checkEl.type = "button";
          checkEl.className = "dz-pos-free-check";
          wrap.insertBefore(checkEl, wrap.firstChild);
        }
        checkEl.setAttribute("data-checked", isChecked ? "true" : "false");
        checkEl.textContent = isChecked ? "✓ محدد" : "☐ تحديد";

        const onToggle = (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          const nextSelected = isChecked
            ? liveCfg.selectedCardKeys.filter((k) => k !== cardKey)
            : [...liveCfg.selectedCardKeys, cardKey];
          patch({ selectedCardKeys: nextSelected });
        };
        checkEl.addEventListener("click", onToggle, true);
        cleanups.push(() => checkEl?.removeEventListener("click", onToggle, true));
      } else if (checkEl) {
        checkEl.remove();
      }
    });

    return () => cleanups.forEach((fn) => fn());
  }, [liveCfg]);

  const canCustomize = hasPluginPermission(host.session, POS_MENU_ICONS_PERMISSION);
  if (!canCustomize) return null;

  const handleSizeSlider = (val: number) => {
    const clamped = Math.max(60, Math.min(180, Math.round(val)));
    if (liveCfg.freeMode && liveCfg.selectedCardKeys.length > 0) {
      const nextOverrides = { ...liveCfg.cardOverrides };
      for (const k of liveCfg.selectedCardKeys) {
        nextOverrides[k] = {
          ...(nextOverrides[k] ?? {}),
          scalePercent: clamped,
          minHeightPx: Math.max(128, Math.round((136 * clamped) / 100)),
        };
      }
      patch({ cardOverrides: nextOverrides, pinned: false });
    } else {
      patch({ defaultScalePercent: clamped, pinned: false });
    }
  };

  const handleMotionSelect = (motion: PosMenuHoverMotion) => {
    if (liveCfg.freeMode && liveCfg.selectedCardKeys.length > 0) {
      const nextMotions = { ...liveCfg.cardMotions };
      for (const k of liveCfg.selectedCardKeys) {
        nextMotions[k] = motion;
      }
      patch({ cardMotions: nextMotions });
    } else {
      patch({ hoverMotion: motion });
    }
  };

  const activeScale =
    liveCfg.freeMode && liveCfg.selectedCardKeys.length > 0
      ? Number(liveCfg.cardOverrides[liveCfg.selectedCardKeys[0]]?.scalePercent) ||
        liveCfg.defaultScalePercent
      : liveCfg.defaultScalePercent;

  const activeMotion: PosMenuHoverMotion =
    liveCfg.freeMode && liveCfg.selectedCardKeys.length > 0
      ? liveCfg.cardMotions[liveCfg.selectedCardKeys[0]] ?? liveCfg.hoverMotion
      : liveCfg.hoverMotion;

  const layouts: Array<{
    id: PosMenuViewMode;
    label: string;
    Icon: typeof LayoutGrid;
  }> = [
    { id: "details", label: "Details", Icon: Table2 },
    { id: "list", label: "List", Icon: List },
    { id: "grid_md", label: "Icons", Icon: LayoutGrid },
    { id: "columns", label: "Columns", Icon: Columns3 },
    { id: "photos", label: "Photos", Icon: Square },
  ];

  const motions: Array<{ id: PosMenuHoverMotion; label: string }> = [
    { id: "bounceBall", label: "تنطيط كرة" },
    { id: "spin360", label: "لف 360°" },
    { id: "orbitSquare", label: "حركة مربعة" },
    { id: "flipSide", label: "لفة جانبية" },
    { id: "swingLR", label: "يمين × شمال" },
    { id: "pulseFade", label: "ظهور واختفاء" },
    { id: "none", label: "بدون حركة" },
  ];

  const rootStyle: CSSProperties = { direction: "rtl" };

  return (
    <div style={rootStyle} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-control border border-line bg-surface-2 px-3 py-1.5 text-xs font-bold text-ink hover:bg-surface"
      >
        <LayoutGrid className="size-3.5" />
        <span>أوضاع الكروت</span>
        <ChevronDown className="size-3.5" />
      </button>

      {open ? (
        <div className="dz-pos-modes-popover">
          <div className="mb-2.5 flex items-center justify-between border-b border-slate-600/60 pb-2">
            <span className="text-xs font-bold">Layout (أوضاع الكروت)</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded p-1 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="mb-3 grid grid-cols-5 gap-1 rounded-lg bg-slate-900/70 p-1">
            {layouts.map(({ id, label, Icon }) => {
              const active = !liveCfg.freeMode && liveCfg.viewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => patch({ viewMode: id, freeMode: false, pinned: false })}
                  className={`flex flex-col items-center gap-1 rounded-md py-1.5 text-[10px] font-semibold ${
                    active
                      ? "bg-slate-700 text-sky-300 ring-1 ring-sky-400/50"
                      : "text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  <Icon className="size-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          <div className="mb-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span>
                حجم الأيقونات ({liveCfg.freeMode && liveCfg.selectedCardKeys.length > 0 ? "المحدد" : "الكل"})
              </span>
              <span className="font-bold text-sky-300">{activeScale}%</span>
            </div>
            <input
              type="range"
              min={60}
              max={180}
              step={2}
              value={activeScale}
              onChange={(e) => handleSizeSlider(Number(e.target.value))}
              className="w-full cursor-pointer accent-sky-400"
            />
          </div>

          <div className="mb-3">
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span>المسافات بين الكروت</span>
              <span className="font-bold text-sky-300">{liveCfg.spacingPx}px</span>
            </div>
            <input
              type="range"
              min={0}
              max={64}
              step={2}
              value={liveCfg.spacingPx}
              onChange={(e) => patch({ spacingPx: Number(e.target.value) })}
              className="w-full cursor-pointer accent-sky-400"
            />
          </div>

          <div className="mb-3">
            <label className="mb-1 block text-[11px] text-slate-300">
              خانة الحركات (Hover)
            </label>
            <select
              value={activeMotion}
              onChange={(e) => handleMotionSelect(e.target.value as PosMenuHoverMotion)}
              className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-xs text-white"
            >
              {motions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-slate-600/60 pt-2.5">
            <button
              type="button"
              onClick={() =>
                patch({
                  freeMode: !liveCfg.freeMode,
                  viewMode: !liveCfg.freeMode ? "free" : "grid_md",
                  selectedCardKeys: liveCfg.freeMode ? [] : liveCfg.selectedCardKeys,
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold ${
                liveCfg.freeMode
                  ? "bg-sky-500 text-slate-950"
                  : "bg-slate-700 text-white hover:bg-slate-600"
              }`}
            >
              <Move className="size-3.5" />
              <span>الوضع الحر</span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => persist({ ...DEFAULT_POS_MENU_ICONS_SETTINGS })}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                title="إعادة ضبط"
              >
                <RotateCcw className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  patch({ freeMode: false, selectedCardKeys: [], pinned: true });
                  setOpen(false);
                }}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                <Check className="size-3.5" />
                <span>موافق</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export const posMenuIconsPlugin: PluginDefinition = {
  id: POS_MENU_ICONS_PLUGIN_ID,
  name: "تخصيص أيقونات وترتيب البوص منيو",
  version: "5.0.0",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لأوضاع كروت البوص منيو (Layout)، سلايدر الحجم، سلايدر المسافات، خانة الحركات (Hover)، والوضع الحر مع فصل التشيك وإخفاؤه بعد موافق.",
  defaultEnabled: false,
  slots: ["pos.topbar"],
  defaultSettings: { ...DEFAULT_POS_MENU_ICONS_SETTINGS },
  slotRenderers: {
    "pos.topbar": PosMenuIconsSlotRenderer,
  },
};

export default posMenuIconsPlugin;
