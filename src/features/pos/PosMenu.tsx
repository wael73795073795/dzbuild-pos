import { Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { visibleItems } from "@/app/nav";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useCloudStatus } from "@/lib/ipc/cloud";
import { usePriceLevels } from "@/lib/ipc/catalog";
import { useLogout } from "@/lib/ipc/auth";
import { usePackState } from "@/lib/ipc/pack-state";
import type { Permission } from "@/lib/ipc/types";
import { ariaKey, keyLabel } from "@/lib/key-map";
import { localizedName } from "@/lib/names";
import { useLang } from "@/lib/use-language";
import { cn } from "@/lib/utils";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

const ICON_COLOR_CLASSES: readonly string[] = [
  "text-sky-400 group-hover:text-sky-300",
  "text-emerald-400 group-hover:text-emerald-300",
  "text-amber-400 group-hover:text-amber-300",
  "text-violet-400 group-hover:text-violet-300",
  "text-rose-400 group-hover:text-rose-300",
  "text-cyan-400 group-hover:text-cyan-300",
  "text-lime-400 group-hover:text-lime-300",
  "text-fuchsia-400 group-hover:text-fuchsia-300",
  "text-orange-400 group-hover:text-orange-300",
  "text-teal-400 group-hover:text-teal-300",
  "text-indigo-400 group-hover:text-indigo-300",
  "text-pink-400 group-hover:text-pink-300",
];

const CARD_ACCENT_CLASSES: readonly string[] = [
  "hover:border-sky-400/50 hover:bg-sky-500/10",
  "hover:border-emerald-400/50 hover:bg-emerald-500/10",
  "hover:border-amber-400/50 hover:bg-amber-500/10",
  "hover:border-violet-400/50 hover:bg-violet-500/10",
  "hover:border-rose-400/50 hover:bg-rose-500/10",
  "hover:border-cyan-400/50 hover:bg-cyan-500/10",
  "hover:border-lime-400/50 hover:bg-lime-500/10",
  "hover:border-fuchsia-400/50 hover:bg-fuchsia-500/10",
  "hover:border-orange-400/50 hover:bg-orange-500/10",
  "hover:border-teal-400/50 hover:bg-teal-500/10",
  "hover:border-indigo-400/50 hover:bg-indigo-500/10",
  "hover:border-pink-400/50 hover:bg-pink-500/10",
];

/** Esc: everything the F-keys do not cover (SAL-018, SAL-041, PRC-005, UX-004 document language,
 * SAL-046 a quote loaded at the till). */
export function PosMenu({ ctx, onClose }: { ctx: PosContext; onClose: () => void }) {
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
  const can = (permission: Permission) => ctx.session.permissions.includes(permission);
  const [confirmCancel, setConfirmCancel] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  const item = "justify-start";
  // M8 packs on (the till's pack state): an instalment contract from the cart (TMP-001), the cart
  // put on order (ORD-002/003), a gift voucher (LOY-001), a top-up, the department keys, the van
  const on = (module: (typeof ctx.modules)[number]) => ctx.modules.includes(module);
  const activeModules = packStateModules && packStateModules.length > 0 ? packStateModules : ctx.modules;
  const railShortcuts = visibleItems(ctx.session, activeModules, cloudStatus?.linked === true).filter(
    (entry) => entry.path !== "/pos",
  );
  const unseenOrders = cloudStatus?.unseenOrders ?? 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pos:menu.title")}
      className="fixed inset-0 z-50 flex h-dvh w-screen overflow-hidden bg-bg/95 text-ink backdrop-blur-sm"
    >
      {/* Left/remaining area: enlarged colored control/management icons for direct navigation */}
      <section
        aria-label={t("nav:mainMenu")}
        className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-bg p-6"
      >
        <div className="mb-5 flex items-center justify-between border-b border-line pb-3">
          <div>
            <h2 className="text-lg font-bold text-ink">{t("nav:mainMenu")}</h2>
          </div>
          <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
            ✕
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {railShortcuts.map((entry, idx) => {
            const label = t(entry.labelKey);
            const iconColor = ICON_COLOR_CLASSES[idx % ICON_COLOR_CLASSES.length];
            const cardAccent = CARD_ACCENT_CLASSES[idx % CARD_ACCENT_CLASSES.length];
            const badge = entry.path === "/orders" && unseenOrders > 0;
            return (
              <button
                key={entry.path}
                type="button"
                onClick={() => go(entry.path)}
                title={label}
                className={cn(
                  "group relative flex min-h-28 flex-col items-center justify-center gap-3 rounded-control border border-line bg-surface p-4 text-center shadow-sm transition",
                  cardAccent,
                )}
              >
                <Suspense fallback={<span aria-hidden className="size-10" />}>
                  <entry.icon
                    aria-hidden
                    className={cn("size-10 transition-transform group-hover:scale-110", iconColor)}
                  />
                </Suspense>
                <span className="text-sm font-bold leading-snug text-ink">{label}</span>
                {badge ? (
                  <span className="absolute end-2.5 top-2.5 min-w-6 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-surface tabular-nums">
                    <bdi dir="ltr">{unseenOrders}</bdi>
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Clear separator between the left control icons area and the right menu options column */}
      <div
        aria-hidden="true"
        className="w-1 shrink-0 bg-gradient-to-b from-brand/50 via-line to-brand/50"
      />

      {/* Right column: POS menu options */}
      <aside className="flex w-96 max-w-[42vw] shrink-0 flex-col overflow-y-auto bg-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-line pb-3">
          <h1 className="text-lg font-bold text-ink">{t("pos:menu.title")}</h1>
          <Button variant="ghost" onClick={onClose} aria-label={t("common:close")}>
            ✕
          </Button>
        </div>

        <div className="flex flex-col gap-3">
          <Button className={item} onClick={() => ctx.open({ kind: "openItem" })}>
            {t("pos:menu.openItem")}
          </Button>
          {ctx.session.permissions.includes("sales.create") ? (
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
          {/* M8 (LOY-001): the gift voucher, on the till's key map's `gift_voucher` key (Ctrl+3) */}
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
          {/* M8: the packs' till actions (VRT-002 top-up, VRT-001 department keys, VRT-101 van) */}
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
          {hasLines ? (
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
