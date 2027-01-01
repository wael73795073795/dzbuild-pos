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
  0%, 100% { transform: translateY(0) scale(1); }
  25% { transform: translateY(-12px) scale(1.03); }
  55% { transform: translateY(2px) scale(0.98); }
  80% { transform: translateY(-5px) scale(1.01); }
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

[data-pos-hover="bounceBall"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="bounceBall"]:hover > button {
  animation: dzPosHoverBounce 0.72s cubic-bezier(0.34, 1.56, 0.64, 1) both !important;
}
[data-pos-hover="spin360"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="spin360"]:hover > button {
  animation: dzPosHoverSpin 0.75s cubic-bezier(0.22, 1, 0.36, 1) both !important;
}
[data-pos-hover="orbitSquare"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="orbitSquare"]:hover > button {
  animation: dzPosHoverSquare 0.9s ease-in-out infinite !important;
}
[data-pos-hover="flipSide"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="flipSide"]:hover > button {
  animation: dzPosHoverFlip 0.8s ease-in-out both !important;
}
[data-pos-hover="swingLR"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="swingLR"]:hover > button {
  animation: dzPosHoverSwing 0.7s ease-in-out infinite !important;
}
[data-pos-hover="pulseFade"]:hover,
[data-pos-menu-cards-grid] > div[data-pos-hover="pulseFade"]:hover > button {
  animation: dzPosHoverFade 0.85s ease-in-out infinite !important;
}

html[data-pos-menu-layout="grid_md"] [data-pos-menu-cards-grid],
html[data-pos-menu-layout="grid_lg"] [data-pos-menu-cards-grid],
html[data-pos-menu-layout="grid_xl"] [data-pos-menu-cards-grid] {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(calc(180px * var(--pos-card-scale, 1)), 1fr)) !important;
  gap: var(--pos-menu-gap, 16px) !important;
  align-items: start !important;
}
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
  min-height: calc(68px * var(--pos-card-scale, 1)) !important;
  padding-inline: 20px !important;
}
html[data-pos-menu-layout="columns"] [data-pos-menu-cards-grid] {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(calc(240px * var(--pos-card-scale, 1)), 1fr)) !important;
  gap: var(--pos-menu-gap, 16px) !important;
  align-items: start !important;
}
html[data-pos-menu-layout="photos"] [data-pos-menu-cards-grid] {
  display: grid !important;
  grid-template-columns: repeat(auto-fill, minmax(calc(220px * var(--pos-card-scale, 1)), 1fr)) !important;
  gap: var(--pos-menu-gap, 16px) !important;
  align-items: start !important;
}
html[data-pos-menu-free="true"] [data-pos-menu-cards-grid] {
  position: relative !important;
  min-height: 580px !important;
  display: block !important;
}

[data-pos-menu-cards-grid] > div > button {
  width: 100% !important;
  min-height: calc(136px * var(--pos-card-scale, 1)) !important;
  padding: calc(14px * var(--pos-card-scale, 1)) !important;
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
  z-index: 120;
  width: 340px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 24px);
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.4);
  background: #1b2230;
  color: #f8fafc;
  padding: 14px;
  box-shadow: 0 20px 48px rgba(0, 0, 0, 0.6);
  direction: rtl;
  overflow-y: auto;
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
        ? Math.max(4, Math.min(64, Math.round(s.spacingPx)))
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
  const [inPosMenu, setInPosMenu] = useState<boolean>(false);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== "undefined" ? Math.max(16, window.innerWidth - 364) : 24,
    y: 64,
  }));
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const toastDoneRef = useRef(false);

  // إظهار أوضاع الكروت فقط داخل نافذة PosMenu وليس في SaleScreen
  useEffect(() => {
    if (typeof document === "undefined") return;
    const check = () => {
      const el = rootRef.current;
      const insideMenuDialog = Boolean(el?.closest('[role="dialog"]'));
      const hasMenuGrid = Boolean(document.querySelector('[data-pos-menu-cards-grid="true"]'));
      setInPosMenu(insideMenuDialog && hasMenuGrid);
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  const onPanelHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: panelPos.x,
      origY: panelPos.y,
    };
  };

  const onPanelHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current;
    if (!st) return;
    const nextX = Math.max(8, Math.min(window.innerWidth - 350, st.origX + (e.clientX - st.startX)));
    const nextY = Math.max(8, Math.min(window.innerHeight - 120, st.origY + (e.clientY - st.startY)));
    setPanelPos({ x: Math.round(nextX), y: Math.round(nextY) });
  };

  const onPanelHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  };

  useEffect(() => {
    setLiveCfg(cfg);
  }, [cfg]);

  useEffect(() => {
    if (!inPosMenu) {
      setOpen(false);
    }
  }, [inPosMenu]);

  useEffect(() => {
    if (toastDoneRef.current || !inPosMenu) return;
    toastDoneRef.current = true;
    try {
      if (sessionStorage.getItem(TOAST_SESSION_KEY) !== plugin.definition.id) {
        sessionStorage.setItem(TOAST_SESSION_KEY, plugin.definition.id);
        host.notify("تم التعديل على البوص منيو", "success");
      }
    } catch {
      host.notify("تم التعديل على البوص منيو", "success");
    }
  }, [host, inPosMenu, plugin.definition.id]);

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
    html.style.setProperty("--pos-card-scale", String(liveCfg.defaultScalePercent / 100));

    const grid = document.querySelector("[data-pos-menu-cards-grid]") as HTMLElement | null;
    if (!grid) return;

    const wrappers = Array.from(grid.children).filter(
      (c): c is HTMLElement => c instanceof HTMLElement && c.dataset.posCardKey !== undefined,
    );

    const cleanups: Array<() => void> = [];
    const pad = Math.max(2, Math.round(liveCfg.spacingPx / 2));

    wrappers.forEach((wrap, idx) => {
      const cardKey = wrap.dataset.posCardKey || `card-${idx}`;
      const isChecked = liveCfg.selectedCardKeys.includes(cardKey);
      const motion = liveCfg.cardMotions[cardKey] ?? liveCfg.hoverMotion;

      wrap.style.padding = `${pad}px`;
      wrap.style.boxSizing = "border-box";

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
  }, [liveCfg, inPosMenu]);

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

  const firstSelectedKey = liveCfg.selectedCardKeys[0];

  const activeScale =
    liveCfg.freeMode && firstSelectedKey
      ? Number(liveCfg.cardOverrides[firstSelectedKey]?.scalePercent) ||
        liveCfg.defaultScalePercent
      : liveCfg.defaultScalePercent;

  const activeMotion: PosMenuHoverMotion =
    liveCfg.freeMode && firstSelectedKey
      ? liveCfg.cardMotions[firstSelectedKey] ?? liveCfg.hoverMotion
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
    <div
      ref={rootRef}
      style={inPosMenu ? rootStyle : { display: "none" }}
      className="relative inline-flex items-center"
    >
      {inPosMenu ? (
        <>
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
            <div
              className="dz-pos-modes-popover"
              style={{ left: `${panelPos.x}px`, top: `${panelPos.y}px` }}
            >
              <div
                onPointerDown={onPanelHeaderPointerDown}
                onPointerMove={onPanelHeaderPointerMove}
                onPointerUp={onPanelHeaderPointerUp}
                onPointerCancel={onPanelHeaderPointerUp}
                title="اسحب لنقل النافذة لأي مكان"
                className="mb-2.5 flex cursor-grab items-center justify-between border-b border-slate-600/60 pb-2 select-none active:cursor-grabbing"
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Move className="size-3.5 text-sky-300" />
                  Layout (أوضاع الكروت)
                </span>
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
                  min={4}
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
                  style={{ backgroundColor: "#0f172a", color: "#f8fafc", colorScheme: "dark" }}
                  className="w-full rounded-md border border-slate-600 bg-slate-900 px-2 py-1.5 text-xs text-white"
                >
                  {motions.map((m) => (
                    <option
                      key={m.id}
                      value={m.id}
                      style={{ backgroundColor: "#0f172a", color: "#f8fafc" }}
                    >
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
        </>
      ) : null}
    </div>
  );
}

export const posMenuIconsPlugin: PluginDefinition = {
  id: POS_MENU_ICONS_PLUGIN_ID,
  name: "تخصيص أيقونات وترتيب البوص منيو",
  version: "5.2.0",
  author: "Internal POS Plugin",
  description:
    "إضافة داخلية لأوضاع كروت البوص منيو (Layout) مع تحجيم حقيقي للأبعاد، مسافات من الجوانب الأربعة، وحركات Hover.",
  defaultEnabled: false,
  slots: ["pos.topbar"],
  defaultSettings: { ...DEFAULT_POS_MENU_ICONS_SETTINGS },
  slotRenderers: {
    "pos.topbar": PosMenuIconsSlotRenderer,
  },
};

export default posMenuIconsPlugin;
