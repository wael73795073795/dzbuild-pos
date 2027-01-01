import {
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { visibleItems } from "@/app/nav";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useLogout } from "@/lib/ipc/auth";
import { usePriceLevels } from "@/lib/ipc/catalog";
import { useCloudStatus } from "@/lib/ipc/cloud";
import { usePackState } from "@/lib/ipc/pack-state";
import type { Permission, Session } from "@/lib/ipc/types";
import { ariaKey, keyLabel } from "@/lib/key-map";
import { localizedName } from "@/lib/names";
import { PluginSlot } from "@/components/plugins/PluginSlot";
import { useLang } from "@/lib/use-language";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

interface CardPalette {
  iconBg: string;
  iconColor: string;
  cardStyle: string;
}

const CARD_PALETTES: readonly CardPalette[] = [
  { iconBg: "rgba(56, 189, 248, 0.22)", iconColor: "#38bdf8", cardStyle: "linear-gradient(135deg, rgba(14, 165, 233, 0.16), rgba(14, 165, 233, 0.04))" },
  { iconBg: "rgba(52, 211, 153, 0.22)", iconColor: "#34d399", cardStyle: "linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(16, 185, 129, 0.04))" },
  { iconBg: "rgba(251, 191, 36, 0.22)", iconColor: "#fbbf24", cardStyle: "linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(245, 158, 11, 0.04))" },
  { iconBg: "rgba(167, 139, 250, 0.22)", iconColor: "#a78bfa", cardStyle: "linear-gradient(135deg, rgba(139, 92, 246, 0.16), rgba(139, 92, 246, 0.04))" },
  { iconBg: "rgba(251, 113, 133, 0.22)", iconColor: "#fb7185", cardStyle: "linear-gradient(135deg, rgba(244, 63, 94, 0.16), rgba(244, 63, 94, 0.04))" },
  { iconBg: "rgba(34, 211, 238, 0.22)", iconColor: "#22d3ee", cardStyle: "linear-gradient(135deg, rgba(6, 182, 212, 0.16), rgba(6, 182, 212, 0.04))" },
  { iconBg: "rgba(163, 230, 53, 0.22)", iconColor: "#a3e635", cardStyle: "linear-gradient(135deg, rgba(132, 204, 22, 0.16), rgba(132, 204, 22, 0.04))" },
  { iconBg: "rgba(232, 121, 249, 0.22)", iconColor: "#e879f9", cardStyle: "linear-gradient(135deg, rgba(217, 70, 239, 0.16), rgba(217, 70, 239, 0.04))" },
  { iconBg: "rgba(251, 146, 60, 0.22)", iconColor: "#fb923c", cardStyle: "linear-gradient(135deg, rgba(249, 115, 22, 0.16), rgba(249, 115, 22, 0.04))" },
  { iconBg: "rgba(45, 212, 191, 0.22)", iconColor: "#2dd4bf", cardStyle: "linear-gradient(135deg, rgba(20, 184, 166, 0.16), rgba(20, 184, 166, 0.04))" },
  { iconBg: "rgba(129, 140, 248, 0.22)", iconColor: "#818cf8", cardStyle: "linear-gradient(135deg, rgba(99, 102, 241, 0.16), rgba(99, 102, 241, 0.04))" },
  { iconBg: "rgba(244, 114, 182, 0.22)", iconColor: "#f472b6", cardStyle: "linear-gradient(135deg, rgba(236, 72, 153, 0.16), rgba(236, 72, 153, 0.04))" },
];

const FALLBACK_PALETTE: CardPalette = CARD_PALETTES[0]!;
const PLUGINS_CARD_PALETTE: CardPalette = {
  iconBg: "rgba(45, 212, 191, 0.22)",
  iconColor: "#2dd4bf",
  cardStyle: "linear-gradient(135deg, rgba(20, 184, 166, 0.18), rgba(20, 184, 166, 0.05))",
};

export function PosMenu({
  ctx,
  sessionProp,
  onClose,
}: {
  ctx?: PosContext;
  sessionProp?: Session;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const logout = useLogout();
  const levels = usePriceLevels();
  const cloudStatus = useCloudStatus().data;
  const packStateModules = usePackState().data?.modules;
  const priceLevelId = useCart((s) => s.priceLevelId);
  const docLang = useCart((s) => s.lang);
  const hasLines = useCart((s) => s.lines.length > 0);
  const exchanging = useCart((s) => s.exchange !== null);

  const activeSession = ctx?.session ?? sessionProp;
  const can = (permission: Permission) =>
    Boolean(activeSession?.permissions.includes(permission));
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [onClose]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  const item = "justify-start";
  const baseModules = ctx?.modules ?? [];
  const on = (moduleName: string) =>
    baseModules.includes(moduleName as (typeof baseModules)[number]);
  const activeModules =
    packStateModules && packStateModules.length > 0 ? packStateModules : baseModules;
  const railShortcuts = activeSession
    ? visibleItems(activeSession, activeModules, cloudStatus?.linked === true)
    : [];
  const unseenOrders = cloudStatus?.unseenOrders ?? 0;
  const pluginsLabel = "الإضافات";

  const orderedShortcuts = useMemo(
    () => railShortcuts.filter((entry) => entry.path !== "/pos"),
    [railShortcuts],
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pos:menu.title")}
      style={{ direction: "ltr" }}
      className="fixed inset-0 z-50 flex h-dvh w-screen overflow-hidden bg-bg/95 text-ink backdrop-blur-sm"
    >
      <section
        dir={lang === "ar" ? "rtl" : "ltr"}
        aria-label={t("nav:mainMenu")}
        className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-bg p-6"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h2 className="text-lg font-bold text-ink">{t("nav:mainMenu")}</h2>
          <div className="relative flex flex-wrap items-center gap-2">
            <PluginSlot slot="pos.topbar" />
            <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
              ✕
            </Button>
          </div>
        </div>

        <div
          data-pos-menu-cards-grid="true"
          className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5"
        >
          {orderedShortcuts.map((entry, idx) => {
            const label = t(entry.labelKey);
            const palette = CARD_PALETTES[idx % CARD_PALETTES.length] ?? FALLBACK_PALETTE;
            const badge = entry.path === "/orders" && unseenOrders > 0;

            return (
              <div key={entry.path} data-pos-card-key={entry.path} className="flex flex-col">
                <button
                  type="button"
                  onClick={() => go(entry.path)}
                  title={label}
                  style={{
                    backgroundImage: palette.cardStyle,
                    borderColor: `${palette.iconColor}55`,
                  }}
                  className="group relative flex min-h-32 w-full flex-col items-center justify-center gap-3 rounded-control border bg-surface p-4 text-center shadow-sm transition-colors hover:bg-surface-2/80"
                >
                  <span
                    style={{
                      backgroundColor: palette.iconBg,
                      color: palette.iconColor,
                    }}
                    className="flex size-14 shrink-0 items-center justify-center rounded-2xl transition-transform group-hover:scale-105"
                  >
                    <Suspense fallback={<span aria-hidden className="size-8" />}>
                      <entry.icon
                        aria-hidden
                        style={{ color: palette.iconColor }}
                        className="size-8"
                      />
                    </Suspense>
                  </span>
                  <span className="text-sm font-bold leading-snug text-ink">{label}</span>
                  {badge ? (
                    <span className="absolute end-2.5 top-2.5 min-w-6 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-surface tabular-nums">
                      <bdi dir="ltr">{unseenOrders}</bdi>
                    </span>
                  ) : null}
                </button>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => go("/plugins")}
            title={pluginsLabel}
            style={{
              backgroundImage: PLUGINS_CARD_PALETTE.cardStyle,
              borderColor: `${PLUGINS_CARD_PALETTE.iconColor}55`,
            }}
            className="group relative flex min-h-32 flex-col items-center justify-center gap-3 rounded-control border bg-surface p-4 text-center shadow-sm transition-transform hover:scale-[1.03]"
          >
            <span
              style={{
                backgroundColor: PLUGINS_CARD_PALETTE.iconBg,
                color: PLUGINS_CARD_PALETTE.iconColor,
              }}
              className="flex size-14 items-center justify-center rounded-2xl transition-transform group-hover:scale-110"
            >
              <Puzzle
                aria-hidden
                style={{ color: PLUGINS_CARD_PALETTE.iconColor }}
                className="size-8"
              />
            </span>
            <span className="text-sm font-bold leading-snug text-ink">{pluginsLabel}</span>
          </button>
        </div>
      </section>

      <div
        aria-hidden="true"
        className="w-1 shrink-0 bg-gradient-to-b from-brand/50 via-line to-brand/50"
      />

      <aside
        dir={lang === "ar" ? "rtl" : "ltr"}
        className="flex w-96 max-w-[42vw] shrink-0 flex-col overflow-y-auto bg-surface p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
          <h1 className="text-lg font-bold text-ink">{t("pos:menu.title")}</h1>
          <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
            ✕
          </Button>
        </div>

        <div className="flex flex-col gap-3">
          {ctx ? (
            <>
              <Button className={item} onClick={() => ctx.open({ kind: "openItem" })}>
                {t("pos:menu.openItem")}
              </Button>
              {can("sales.create") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "quote" })}
                  shortcut="Control+D"
                  shortcutLabel={t("common:keys.ctrlD")}
                >
                  {t("billing:offer.menu")}
                </Button>
              ) : null}
              {on("instalments") && can("sales.create") ? (
                <Button className={item} disabled={exchanging} onClick={() => ctx.open({ kind: "instalment" })}>
                  {t("pos:menu.instalment")}
                </Button>
              ) : null}
              {on("orders") && can("documents.quote") ? (
                <Button
                  className={item}
                  disabled={!hasLines || exchanging}
                  onClick={() => ctx.open({ kind: "order" })}
                >
                  {t("pos:menu.order")}
                </Button>
              ) : null}
              {on("gift_vouchers") && can("sales.create") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "giftVoucher" })}
                  shortcut={ariaKey(ctx.keys.gift_voucher)}
                  shortcutLabel={keyLabel(ctx.keys.gift_voucher, t)}
                >
                  {t("pos:menu.giftVoucher")}
                </Button>
              ) : null}
              {on("flexy") ? (
                <Button
                  className={item}
                  onClick={() => ctx.open({ kind: "pack", view: { kind: "flexy" } })}
                  shortcut={ariaKey(ctx.keys.flexy)}
                  shortcutLabel={keyLabel(ctx.keys.flexy, t)}
                >
                  {t("pos:menu.flexy")}
                </Button>
              ) : null}
              {on("department_keys") ? (
                <Button
                  className={item}
                  onClick={() => {
                    ctx.toggleDepartments();
                    onClose();
                  }}
                  shortcut={ariaKey(ctx.keys.department_keys)}
                  shortcutLabel={keyLabel(ctx.keys.department_keys, t)}
                >
                  {t("pos:menu.departments")}
                </Button>
              ) : null}
              {on("delivery_rounds") ? (
                <Button className={item} onClick={() => ctx.open({ kind: "pack", view: { kind: "van" } })}>
                  {t("pos:menu.van")}
                </Button>
              ) : null}
              <Button
                className={item}
                onClick={() => ctx.open({ kind: "price" })}
                shortcut={ariaKey(ctx.keys.price_check)}
                shortcutLabel={keyLabel(ctx.keys.price_check, t)}
              >
                {t("pos:menu.priceCheck")}
              </Button>
              <Button
                className={item}
                onClick={() => ctx.open({ kind: "held" })}
                shortcut={ariaKey(ctx.keys.held)}
                shortcutLabel={keyLabel(ctx.keys.held, t)}
              >
                {t("pos:menu.held")}
              </Button>
              <Button
                className={item}
                onClick={() => {
                  useCart.getState().repeatLast();
                  onClose();
                }}
                shortcut={ariaKey(ctx.keys.repeat_last)}
                shortcutLabel={keyLabel(ctx.keys.repeat_last, t)}
              >
                {t("pos:menu.repeat")}
              </Button>
            </>
          ) : null}
          <label htmlFor="pos-level" className="font-semibold">
            {t("pos:menu.priceLevel")}
          </label>
          <NativeSelect
            id="pos-level"
            value={priceLevelId ?? ""}
            onChange={(e) => useCart.getState().setPriceLevel(e.target.value || null)}
          >
            {(levels.data ?? [])
              .filter((l) => !l.archived)
              .map((l) => (
                <option key={l.id} value={l.isDefault ? "" : l.id}>
                  {localizedName(l, lang)}
                </option>
              ))}
          </NativeSelect>
          <p className="font-semibold">{t("pos:menu.docLang")}</p>
          <LanguageToggle value={docLang} onChange={(l) => useCart.getState().setLang(l)} />
          {ctx && hasLines ? (
            confirmCancel ? (
              <Button variant="danger" className={item} onClick={() => void ctx.cancelSale().then(onClose)}>
                {t("pos:menu.confirmCancel")}
              </Button>
            ) : (
              <Button variant="danger" className={item} onClick={() => setConfirmCancel(true)}>
                {t("pos:menu.cancelSale")}
              </Button>
            )
          ) : null}
          <hr className="border-line" />
          <Button variant="outline" className={item} onClick={() => go("/sales")}>
            {t("pos:menu.history")}
          </Button>
          <Button variant="outline" className={item} onClick={() => go("/cash")}>
            {t("pos:menu.cash")}
          </Button>
          <Button variant="ghost" className={item} onClick={() => logout.mutate()}>
            {t("pos:menu.lock")}
          </Button>
        </div>
      </aside>
    </div>
  );
}
