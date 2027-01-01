import {
  type CSSProperties,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Play,
  RefreshCw,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { hasPluginPermission } from "./host";
import type { Permission } from "@/lib/ipc/types";
import type {
  LogoFitMode,
  PluginDefinition,
  PluginSlotViewProps,
} from "./types";

export const LOGIN_LOGO_PLUGIN_ID = "internal.login.logo";
export const LOGIN_LOGO_PERMISSION = "login.logo.customize" as Permission;

export type LoginSceneId =
  | "tnt_box"
  | "theater_curtain"
  | "basketball_hoop"
  | "card_deck"
  | "football_goal"
  | "soda_shake"
  | "door_bell"
  | "barcode_scanner"
  | "rocket_launch"
  | "magician_hat"
  | "puzzle_blocks"
  | "elevator_doors"
  | "fireworks_show"
  | "domino_chain"
  | "snack_gift"
  | "artist_canvas"
  | "code_builder"
  | "printer_tray"
  | "mobile_camera"
  | "smart_magnet";

export interface LoginSceneMeta {
  id: LoginSceneId;
  number: number;
  titleAr: string;
  accent: string;
  secondary: string;
  durationMs: number;
  usesStaffCount: boolean;
}

export const LOGIN_SCENES: ReadonlyArray<LoginSceneMeta> = [
  { id: "tnt_box", number: 1, titleAr: "TNT والصندوق", accent: "#ef4444", secondary: "#f59e0b", durationMs: 2600, usesStaffCount: true },
  { id: "theater_curtain", number: 2, titleAr: "المسرح والستارة", accent: "#e11d48", secondary: "#fbbf24", durationMs: 2500, usesStaffCount: true },
  { id: "basketball_hoop", number: 3, titleAr: "كرة السلة", accent: "#f97316", secondary: "#38bdf8", durationMs: 2500, usesStaffCount: false },
  { id: "card_deck", number: 4, titleAr: "الكوتشينة", accent: "#10b981", secondary: "#6366f1", durationMs: 2400, usesStaffCount: true },
  { id: "football_goal", number: 5, titleAr: "كرة القدم", accent: "#22c55e", secondary: "#facc15", durationMs: 2500, usesStaffCount: false },
  { id: "soda_shake", number: 6, titleAr: "المشروب الغازي والرجّة", accent: "#06b6d4", secondary: "#ec4899", durationMs: 2500, usesStaffCount: true },
  { id: "door_bell", number: 7, titleAr: "جرس الباب", accent: "#8b5cf6", secondary: "#f59e0b", durationMs: 2400, usesStaffCount: true },
  { id: "barcode_scanner", number: 8, titleAr: "الباركود والكاشير", accent: "#ec4899", secondary: "#38bdf8", durationMs: 2300, usesStaffCount: true },
  { id: "rocket_launch", number: 9, titleAr: "الصاروخ", accent: "#6366f1", secondary: "#fb7185", durationMs: 2500, usesStaffCount: false },
  { id: "magician_hat", number: 10, titleAr: "الساحر والقبعة", accent: "#a855f7", secondary: "#facc15", durationMs: 2500, usesStaffCount: true },
  { id: "puzzle_blocks", number: 11, titleAr: "البازل والمكعبات", accent: "#14b8a6", secondary: "#f97316", durationMs: 2400, usesStaffCount: true },
  { id: "elevator_doors", number: 12, titleAr: "المصعد", accent: "#0ea5e9", secondary: "#f59e0b", durationMs: 2400, usesStaffCount: true },
  { id: "fireworks_show", number: 13, titleAr: "الألعاب النارية", accent: "#f43f5e", secondary: "#34d399", durationMs: 2600, usesStaffCount: true },
  { id: "domino_chain", number: 14, titleAr: "الدومينو", accent: "#f59e0b", secondary: "#3b82f6", durationMs: 2500, usesStaffCount: true },
  { id: "snack_gift", number: 15, titleAr: "هدية جوه الكيس", accent: "#eab308", secondary: "#ef4444", durationMs: 2500, usesStaffCount: true },
  { id: "artist_canvas", number: 16, titleAr: "رسام اللوحة", accent: "#ec4899", secondary: "#38bdf8", durationMs: 2700, usesStaffCount: true },
  { id: "code_builder", number: 17, titleAr: "كتابة الكود على الكمبيوتر", accent: "#10b981", secondary: "#3b82f6", durationMs: 2500, usesStaffCount: true },
  { id: "printer_tray", number: 18, titleAr: "الطباعة والتصوير", accent: "#0284c7", secondary: "#a855f7", durationMs: 2500, usesStaffCount: true },
  { id: "mobile_camera", number: 19, titleAr: "تصوير بالموبايل", accent: "#f97316", secondary: "#22d3ee", durationMs: 2600, usesStaffCount: true },
  { id: "smart_magnet", number: 20, titleAr: "المغناطيس الذكي", accent: "#ef4444", secondary: "#3b82f6", durationMs: 2400, usesStaffCount: true },
];

export interface LoginLogoPluginSettings {
  sceneIndex: number;
  rotateOnSession: boolean;
  autoPlay: boolean;
  enableSoundHints: boolean;
  maxPreviewCards: number;
  customTitle: string;
  bannerText: string;
  bannerSubtext: string;
  logoDataUrl: string | null;
  fitMode: LogoFitMode;
  widthPx: number;
  heightPx: number;
  scalePercent: number;
  showTitleBesideLogo: boolean;
}

export const DEFAULT_LOGIN_LOGO_SETTINGS: LoginLogoPluginSettings = {
  sceneIndex: 0,
  rotateOnSession: true,
  autoPlay: true,
  enableSoundHints: false,
  maxPreviewCards: 6,
  customTitle: "",
  bannerText: "",
  bannerSubtext: "",
  logoDataUrl: null,
  fitMode: "auto",
  widthPx: 96,
  heightPx: 96,
  scalePercent: 100,
  showTitleBesideLogo: false,
};

function getSceneAt(index: number): LoginSceneMeta {
  const normalized = ((index % LOGIN_SCENES.length) + LOGIN_SCENES.length) % LOGIN_SCENES.length;
  return (
    LOGIN_SCENES[normalized] ?? {
      id: "tnt_box",
      number: 1,
      titleAr: "TNT والصندوق",
      accent: "#ef4444",
      secondary: "#f59e0b",
      durationMs: 2600,
      usesStaffCount: true,
    }
  );
}

const STYLE_ID = "dzbuild-login-scenes-style-v2";
const SESSION_COUNTER_KEY = "dzbuild_login_scene_session_counter_v1";
const LAST_SESSION_MARK_KEY = "dzbuild_login_scene_last_mark_v1";

const SCENE_CSS = `
@keyframes dzSceneCardReveal {
  0% {
    opacity: 0;
    transform: translateY(28px) scale(0.84) rotate(-2deg);
    filter: blur(4px);
  }
  65% {
    opacity: 1;
    transform: translateY(-6px) scale(1.03) rotate(0.5deg);
    filter: blur(0);
  }
  100% {
    opacity: 1;
    transform: translateY(0) scale(1) rotate(0deg);
    filter: blur(0);
  }
}

@keyframes dzSceneFloat {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-5px); }
}

@keyframes dzSceneFlashPop {
  0% { opacity: 0; transform: scale(0.75); }
  25% { opacity: 0.95; transform: scale(1.08); }
  100% { opacity: 0; transform: scale(1.25); }
}

.dz-login-stage-banner {
  position: relative;
  overflow: hidden;
  border-radius: 18px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 48%, #0f172a 100%);
  box-shadow: 0 18px 42px rgba(2, 6, 23, 0.45);
  direction: rtl;
}

.dz-login-card-enter {
  animation: dzSceneCardReveal 0.62s cubic-bezier(0.22, 1, 0.36, 1) both !important;
}

.dz-login-flash {
  animation: dzSceneFlashPop 0.7s ease-out forwards;
}
`;

function ensureSceneStyle(): void {
  if (typeof document === "undefined") return;
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  if (el.textContent !== SCENE_CSS) {
    el.textContent = SCENE_CSS;
  }
}

function normalizeLoginSettings(
  raw: Record<string, unknown> | undefined,
): LoginLogoPluginSettings {
  const s = raw ?? {};
  const sceneIndex =
    typeof s.sceneIndex === "number" && Number.isFinite(s.sceneIndex)
      ? Math.abs(Math.round(s.sceneIndex)) % LOGIN_SCENES.length
      : 0;
  const maxPreviewCards =
    typeof s.maxPreviewCards === "number" && Number.isFinite(s.maxPreviewCards)
      ? Math.max(1, Math.min(8, Math.round(s.maxPreviewCards)))
      : 6;

  const fitMode: LogoFitMode =
    s.fitMode === "contain" || s.fitMode === "cover" || s.fitMode === "custom"
      ? s.fitMode
      : "auto";

  return {
    sceneIndex,
    rotateOnSession: s.rotateOnSession !== false,
    autoPlay: s.autoPlay !== false,
    enableSoundHints: Boolean(s.enableSoundHints),
    maxPreviewCards,
    customTitle: typeof s.customTitle === "string" ? s.customTitle : "",
    bannerText: typeof s.bannerText === "string" ? s.bannerText : "",
    bannerSubtext: typeof s.bannerSubtext === "string" ? s.bannerSubtext : "",
    logoDataUrl: typeof s.logoDataUrl === "string" ? s.logoDataUrl : null,
    fitMode,
    widthPx:
      typeof s.widthPx === "number" && Number.isFinite(s.widthPx)
        ? Math.max(32, Math.min(320, Math.round(s.widthPx)))
        : 96,
    heightPx:
      typeof s.heightPx === "number" && Number.isFinite(s.heightPx)
        ? Math.max(32, Math.min(320, Math.round(s.heightPx)))
        : 96,
    scalePercent:
      typeof s.scalePercent === "number" && Number.isFinite(s.scalePercent)
        ? Math.max(40, Math.min(200, Math.round(s.scalePercent)))
        : 100,
    showTitleBesideLogo: Boolean(s.showTitleBesideLogo),
  };
}

function resolveNextSessionSceneIndex(fallbackIndex: number): number {
  try {
    if (typeof window === "undefined") return fallbackIndex;
    const currentMark = window.sessionStorage.getItem(LAST_SESSION_MARK_KEY);
    const rawCount = Number(window.localStorage.getItem(SESSION_COUNTER_KEY) || "0");
    const safeCount = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;

    if (!currentMark) {
      const nextCount = safeCount + 1;
      window.sessionStorage.setItem(LAST_SESSION_MARK_KEY, String(Date.now()));
      window.localStorage.setItem(SESSION_COUNTER_KEY, String(nextCount));
      return nextCount % LOGIN_SCENES.length;
    }
    return safeCount % LOGIN_SCENES.length;
  } catch {
    return fallbackIndex;
  }
}

/**
 * يطابق البنية الفعلية في LoginScreen.tsx:
 * <section> ... <ul className="grid ..."> <li><button type="button">...</button></li> </ul> </section>
 */
function findStaffCardElements(): HTMLElement[] {
  if (typeof document === "undefined") return [];

  const exactItems = Array.from(
    document.querySelectorAll("main section ul > li"),
  ).filter((el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.querySelector("button")));

  if (exactItems.length > 0) return exactItems;

  const selectors = [
    "[data-staff-card]",
    "[data-login-staff-card]",
    "[data-employee-card]",
    "[data-login-cards] > *",
    "[data-staff-cards] > *",
  ];

  for (const sel of selectors) {
    const nodes = Array.from(document.querySelectorAll(sel)).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    );
    if (nodes.length > 0) return nodes;
  }

  return [];
}

function playSoftHintTone(enabled: boolean, kind: "pop" | "chime"): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "chime" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(kind === "chime" ? 660 : 320, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(kind === "chime" ? 990 : 140, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.03, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 240);
  } catch {
    // تجاهل أي قيود صوتية من المتصفح
  }
}

function SceneArtwork({
  scene,
  cardCount,
  phase,
  logoDataUrl,
}: {
  scene: LoginSceneMeta;
  cardCount: number;
  phase: "intro" | "action" | "done";
  logoDataUrl: string | null;
}) {
  const effectiveCount = Math.max(1, Math.min(8, cardCount));
  const isCollective = effectiveCount > 1;
  const badgeSlots = Array.from({ length: Math.min(effectiveCount, 5) }, (_, i) => i);
  const palette = ["#38bdf8", "#f43f5e", "#facc15", "#34d399", "#a855f7", "#fb923c"];

  return (
    <div className="relative h-28 w-full overflow-hidden rounded-xl border border-white/10 bg-slate-950/75">
      <svg
        viewBox="0 0 640 130"
        className="h-full w-full"
        role="img"
        aria-label={scene.titleAr}
      >
        <defs>
          <linearGradient id="dzStageBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={scene.accent} stopOpacity="0.28" />
            <stop offset="55%" stopColor="#0f172a" stopOpacity="0.92" />
            <stop offset="100%" stopColor={scene.secondary} stopOpacity="0.28" />
          </linearGradient>
        </defs>

        <rect x="0" y="0" width="640" height="130" fill="url(#dzStageBg)" />
        <line x1="16" y1="108" x2="624" y2="108" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />

        {/* مشهد 16: رسام اللوحة — يقرأ عدد الكروت ويرسم لوحة مجمعة أو فردية */}
        {scene.id === "artist_canvas" && (
          <g>
            <g transform={phase === "intro" ? "translate(42,38)" : "translate(95,38)"}>
              <circle cx="24" cy="18" r="11" fill="#fde68a" />
              <rect x="11" y="30" width="26" height="30" rx="8" fill="#ec4899" />
              <line x1="36" y1="40" x2="62" y2="28" stroke="#facc15" strokeWidth="5" strokeLinecap="round" />
            </g>
            <rect x="195" y="18" width="250" height="82" rx="10" fill="#fef3c7" stroke="#f59e0b" strokeWidth="3" />
            {badgeSlots.map((idx) => {
              const slotW = Math.floor(210 / badgeSlots.length);
              const x = 215 + idx * slotW;
              return (
                <g key={idx}>
                  <rect
                    x={x}
                    y="32"
                    width={Math.max(20, slotW - 8)}
                    height="54"
                    rx="6"
                    fill={palette[idx % palette.length]}
                    opacity={phase === "intro" ? 0.35 : 0.95}
                  />
                  <circle cx={x + Math.max(10, (slotW - 8) / 2)} cy="49" r="7" fill="#ffffff" opacity="0.85" />
                </g>
              );
            })}
            <text x="532" y="65" textAnchor="middle" fill="#f8fafc" fontSize="14" fontWeight="700">
              {isCollective ? `لوحة مجمعة (${effectiveCount})` : "لوحة فردية (1)"}
            </text>
          </g>
        )}

        {/* مشهد 19: تصوير بالموبايل — يصور شخصاً واحداً أو مجموعة حسب عدد الكروت */}
        {scene.id === "mobile_camera" && (
          <g>
            <rect x="46" y="24" width="56" height="78" rx="10" fill="#1e293b" stroke="#38bdf8" strokeWidth="3" />
            <circle cx="74" cy="63" r="14" fill="#22d3ee" opacity="0.35" />
            <circle cx="74" cy="63" r="6" fill="#f8fafc" />
            {phase === "action" && (
              <polygon points="106,63 230,22 230,104" fill="#fef08a" opacity="0.28" />
            )}
            {badgeSlots.map((idx) => {
              const x = 235 + idx * 54;
              return (
                <g key={idx}>
                  <circle cx={x + 20} cy="45" r="10" fill="#fde68a" />
                  <rect x={x + 6} y="57" width="28" height="36" rx="7" fill={palette[idx % palette.length]} />
                </g>
              );
            })}
            <text x="565" y="65" textAnchor="middle" fill="#f8fafc" fontSize="13" fontWeight="700">
              {isCollective ? `لقطة جماعية (${effectiveCount})` : "لقطة فردية (1)"}
            </text>
          </g>
        )}

        {/* مشهد 1: TNT والصندوق */}
        {scene.id === "tnt_box" && (
          <g>
            <rect x="52" y="54" width="66" height="54" rx="8" fill="#ef4444" stroke="#fecaca" strokeWidth="2" />
            <text x="85" y="87" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="800">TNT</text>
            <rect x="132" y="88" width="26" height="20" rx="4" fill="#f59e0b" />
            <path d="M158 98 L280 98 L280 76" fill="none" stroke="#fbbf24" strokeWidth="3" strokeDasharray="6 4" />
            <rect x="255" y="48" width="62" height="60" rx="8" fill="#b45309" stroke="#fde68a" strokeWidth="2" />
            {phase !== "intro" &&
              badgeSlots.map((idx) => (
                <rect
                  key={idx}
                  x={350 + idx * 46}
                  y={phase === "done" ? 34 : 56}
                  width="36"
                  height="46"
                  rx="6"
                  fill={palette[idx % palette.length]}
                />
              ))}
          </g>
        )}

        {/* باقي المشاهد (17 مشهداً إضافياً) بأسلوب ملوّن موحد وسريع */}
        {scene.id !== "artist_canvas" &&
          scene.id !== "mobile_camera" &&
          scene.id !== "tnt_box" && (
            <g>
              <circle cx="96" cy="65" r="34" fill={scene.accent} opacity="0.28" />
              <circle cx="96" cy="65" r="18" fill={scene.secondary} opacity="0.85" />
              {logoDataUrl ? (
                <image href={logoDataUrl} x="74" y="43" width="44" height="44" preserveAspectRatio="xMidYMid meet" />
              ) : (
                <text x="96" y="71" textAnchor="middle" fill="#0f172a" fontSize="15" fontWeight="800">
                  #{scene.number}
                </text>
              )}

              <path
                d="M148 65 L230 65"
                stroke={scene.secondary}
                strokeWidth="3"
                strokeDasharray="8 6"
              />

              {badgeSlots.map((idx) => (
                <g key={idx}>
                  <rect
                    x={252 + idx * 54}
                    y={phase === "done" ? 28 : 44}
                    width="44"
                    height="62"
                    rx="8"
                    fill={palette[idx % palette.length]}
                    opacity={phase === "intro" ? 0.3 : 0.94}
                  />
                  <circle cx={274 + idx * 54} cy={phase === "done" ? 48 : 64} r="8" fill="#ffffff" opacity="0.85" />
                  <rect x={260 + idx * 54} y={phase === "done" ? 62 : 78} width="28" height="6" rx="3" fill="#0f172a" opacity="0.45" />
                </g>
              ))}
            </g>
          )}
      </svg>

      {phase === "action" && (
        <div
          className="dz-login-flash pointer-events-none absolute inset-0"
          style={{
            background: `radial-gradient(circle at 55% 50%, ${scene.secondary}55, transparent 70%)`,
          }}
        />
      )}
    </div>
  );
}

function LoginLogoBackgroundSlotRenderer({ plugin }: PluginSlotViewProps) {
  const cfg = useMemo(
    () => normalizeLoginSettings(plugin.state.settings),
    [plugin.state.settings],
  );
  if (!cfg.logoDataUrl) return null;

  const objectFit: CSSProperties["objectFit"] =
    cfg.fitMode === "cover" ? "cover" : cfg.fitMode === "contain" ? "contain" : "cover";

  return (
    <div className="pointer-events-none h-full w-full overflow-hidden opacity-15">
      <img
        src={cfg.logoDataUrl}
        alt=""
        style={{
          width: "100%",
          height: "100%",
          objectFit,
          transform: `scale(${cfg.scalePercent / 100})`,
        }}
      />
    </div>
  );
}

function LoginLogoBannerSlotRenderer({ plugin, host }: PluginSlotViewProps) {
  const cfg = useMemo(
    () => normalizeLoginSettings(plugin.state.settings),
    [plugin.state.settings],
  );

  const [activeSceneIndex, setActiveSceneIndex] = useState<number>(() =>
    cfg.rotateOnSession ? resolveNextSessionSceneIndex(cfg.sceneIndex) : cfg.sceneIndex,
  );
  const [phase, setPhase] = useState<"intro" | "action" | "done">(
    cfg.autoPlay ? "intro" : "done",
  );
  const [cardCount, setCardCount] = useState<number>(1);
  const timersRef = useRef<number[]>([]);
  const disconnectObserverRef = useRef<(() => void) | null>(null);

  const scene: LoginSceneMeta = getSceneAt(activeSceneIndex);

  const clearTimers = useCallback(() => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  }, []);

  const revealCardsImmediately = useCallback(() => {
    clearTimers();
    disconnectObserverRef.current?.();
    disconnectObserverRef.current = null;
    setPhase("done");
    const cards = findStaffCardElements();
    cards.forEach((el, idx) => {
      el.style.display = "";
      el.style.visibility = "visible";
      el.style.opacity = "1";
      el.style.pointerEvents = "auto";
      el.style.transform = "";
      el.setAttribute("aria-hidden", "false");
      el.classList.remove("dz-login-card-enter");
      void el.offsetWidth;
      el.style.animationDelay = `${Math.min(idx * 45, 240)}ms`;
      el.classList.add("dz-login-card-enter");
    });
  }, [clearTimers]);

  const runSceneSequence = useCallback(
    (targetScene: LoginSceneMeta) => {
      clearTimers();
      const cards = findStaffCardElements();
      const count = cards.length > 0 ? cards.length : 1;
      setCardCount(count);
      setPhase("intro");

      cards.forEach((el) => {
        el.style.opacity = "0";
        el.style.visibility = "hidden";
        el.style.pointerEvents = "none";
        el.style.transform = "scale(0.94)";
        el.setAttribute("aria-hidden", "true");
        el.classList.remove("dz-login-card-enter");
      });

      const t1 = window.setTimeout(() => {
        setPhase("action");
        playSoftHintTone(cfg.enableSoundHints, "pop");
      }, Math.round(targetScene.durationMs * 0.42));

      const t2 = window.setTimeout(() => {
        playSoftHintTone(cfg.enableSoundHints, "chime");
        revealCardsImmediately();
      }, targetScene.durationMs);

      timersRef.current = [t1, t2];
    },
    [cfg.enableSoundHints, clearTimers, revealCardsImmediately],
  );

  useEffect(() => {
    ensureSceneStyle();
    return () => {
      clearTimers();
      const cards = findStaffCardElements();
      cards.forEach((el) => {
        el.style.display = "";
        el.style.opacity = "";
        el.style.visibility = "";
        el.style.pointerEvents = "";
        el.style.transform = "";
        el.style.animationDelay = "";
        el.removeAttribute("aria-hidden");
        el.classList.remove("dz-login-card-enter");
      });
    };
  }, [clearTimers]);

  useEffect(() => {
    setActiveSceneIndex(
      cfg.rotateOnSession ? resolveNextSessionSceneIndex(cfg.sceneIndex) : cfg.sceneIndex,
    );
  }, [cfg.rotateOnSession, cfg.sceneIndex]);

  useEffect(() => {
    if (!cfg.autoPlay) {
      revealCardsImmediately();
      return;
    }
    runSceneSequence(scene);

    if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
      return;
    }
    const target = document.querySelector("main") ?? document.body;
    const observer = new MutationObserver(() => {
      const cards = findStaffCardElements();
      if (cards.length === 0) return;
      setCardCount((prev) => (prev === cards.length ? prev : cards.length));
      cards.forEach((el) => {
        el.style.opacity = "0";
        el.style.visibility = "hidden";
        el.style.pointerEvents = "none";
        el.style.transform = "scale(0.94)";
        el.setAttribute("aria-hidden", "true");
      });
    });
    observer.observe(target, { childList: true, subtree: true });

    const stopObserverTimer = window.setTimeout(() => {
      observer.disconnect();
    }, scene.durationMs + 200);

    const disconnect = () => {
      window.clearTimeout(stopObserverTimer);
      observer.disconnect();
    };
    disconnectObserverRef.current = disconnect;

    return () => {
      if (disconnectObserverRef.current === disconnect) {
        disconnectObserverRef.current = null;
      }
      disconnect();
    };
  }, [cfg.autoPlay, runSceneSequence, scene]);

  const canCustomize = hasPluginPermission(host.session, LOGIN_LOGO_PERMISSION);
  if (!canCustomize && host.session !== null) {
    return null;
  }

  const updateScene = (nextIdx: number) => {
    const normalized = ((nextIdx % LOGIN_SCENES.length) + LOGIN_SCENES.length) % LOGIN_SCENES.length;
    setActiveSceneIndex(normalized);
    try {
      window.localStorage.setItem(SESSION_COUNTER_KEY, String(normalized));
      host.updatePluginSettings(plugin.definition.id, { sceneIndex: normalized });
    } catch {
      // ignore
    }
    runSceneSequence(getSceneAt(normalized));
  };

  const rootStyle: CSSProperties = { direction: "rtl" };

  return (
    <div style={{ ...rootStyle, width: "100%", flex: "1 1 100%" }} className="dz-login-stage-banner w-full p-3.5 text-slate-100">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-black text-slate-950"
            style={{ backgroundColor: scene.secondary }}
          >
            {scene.number}
          </span>
          <div>
            <div className="flex items-center gap-1.5 text-sm font-bold text-white">
              <Sparkles className="size-4 text-amber-300" />
              <span>{cfg.bannerText || cfg.customTitle || scene.titleAr}</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-sky-200">
                {cardCount > 1 ? `مجموعة (${cardCount} كروت)` : "كارت فردي (1)"}
              </span>
            </div>
            <p className="text-[11px] text-slate-300">
              {cfg.bannerSubtext ||
                (scene.usesStaffCount
                  ? "يتكيّف تلقائياً مع عدد كروت الموظفين في الشاشة"
                  : "مشهد دخول ملوّن يتبدّل مع كل جلسة")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={activeSceneIndex}
            onChange={(e) => updateScene(Number(e.target.value))}
            aria-label="اختيار مشهد الدخول"
            style={{ backgroundColor: "#0f172a", color: "#f8fafc", colorScheme: "dark" }}
            className="rounded-lg border border-slate-600 px-2.5 py-1 text-xs font-semibold"
          >
            {LOGIN_SCENES.map((item, idx) => (
              <option key={item.id} value={idx}>
                {item.number}. {item.titleAr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => runSceneSequence(scene)}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2.5 py-1 text-xs font-bold text-sky-200 ring-1 ring-sky-400/40 hover:bg-sky-500/30"
            title="إعادة تشغيل المشهد"
          >
            <RefreshCw className="size-3.5" />
            <span>إعادة</span>
          </button>

          <button
            type="button"
            onClick={() => updateScene(activeSceneIndex + 1)}
            className="inline-flex items-center gap-1 rounded-lg bg-violet-500/20 px-2.5 py-1 text-xs font-bold text-violet-200 ring-1 ring-violet-400/40 hover:bg-violet-500/30"
            title="المشهد التالي"
          >
            <Play className="size-3.5" />
            <span>التالي</span>
          </button>

          <button
            type="button"
            onClick={() => {
              playSoftHintTone(cfg.enableSoundHints, "chime");
              revealCardsImmediately();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
            title="تخطي وإظهار الكروت فوراً"
          >
            <SkipForward className="size-3.5" />
            <span>تخطي فوري</span>
          </button>

          <button
            type="button"
            onClick={() =>
              host.updatePluginSettings(plugin.definition.id, {
                enableSoundHints: !cfg.enableSoundHints,
              })
            }
            className="inline-flex items-center rounded-lg border border-slate-600 bg-slate-900/70 p-1.5 text-slate-200 hover:bg-slate-800"
            title={cfg.enableSoundHints ? "إيقاف الصوت الخفيف" : "تفعيل الصوت الخفيف"}
          >
            {cfg.enableSoundHints ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
          </button>
        </div>
      </div>

      <SceneArtwork
        scene={scene}
        cardCount={cardCount}
        phase={phase}
        logoDataUrl={cfg.logoDataUrl}
      />
    </div>
  );
}

export const loginLogoPlugin: PluginDefinition = {
  id: LOGIN_LOGO_PLUGIN_ID,
  name: "مشاهد شاشة تسجيل الدخول التفاعلية (20 مشهد)",
  version: "6.2.2",
  author: "Internal POS Plugin",
  description:
    "إضافة متكاملة لـ login.banner و login.logo تضم 20 مشهداً ملوّناً تتبدّل تلقائياً مع كل دخول/خروج، مع تكيّف عدد العناصر في اللوحة والتصوير حسب عدد كروت الموظفين وتخطي فوري.",
  defaultEnabled: true,
  requiredPermission: LOGIN_LOGO_PERMISSION,
  slots: ["login.banner", "login.logo"],
  defaultSettings: { ...DEFAULT_LOGIN_LOGO_SETTINGS },
  slotRenderers: {
    "login.banner": LoginLogoBannerSlotRenderer,
    "login.logo": LoginLogoBackgroundSlotRenderer,
  },
};

export default loginLogoPlugin;
