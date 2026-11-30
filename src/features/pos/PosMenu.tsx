import { Suspense, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import {
  Ban,
  Boxes,
  Clock,
  Coins,
  Copy,
  FileText,
  Gift,
  Grid2x2,
  History,
  LayoutGrid,
  Lock,
  LogOut,
  PackagePlus,
  Search,
  Smartphone,
  Tags,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { visibleItems } from "@/app/nav";
import { Avatar } from "@/components/avatar";
import { LanguageToggle } from "@/components/language-toggle";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useLogout } from "@/lib/ipc/auth";
import { usePriceLevels } from "@/lib/ipc/catalog";
import { useCloudStatus } from "@/lib/ipc/cloud";
import { usePackState } from "@/lib/ipc/pack-state";
import type { Permission } from "@/lib/ipc/types";
import { localizedName } from "@/lib/names";
import { useLang } from "@/lib/use-language";
import { cn } from "@/lib/utils";
import { useCart } from "./cart-store";
import type { PosContext } from "./PosDialogs";

/** Full-screen unified Escape menu:
 * - Top bar: user avatar, name, role, and logout button.
 * - Right column: till menu actions (excluding cancel sale and back office).
 * - Left area (after divider): large grid icons from the navigation rail (`visibleItems`). */
export function PosMenu({ ctx, onClose }: { ctx: PosContext; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const logout = useLogout();
  const levels = usePriceLevels();
  const cloudStatus = useCloudStatus().data;
  const packModules = usePackState().data?.modules ?? [];

  const priceLevelId = useCart((s) => s.priceLevelId);
  const docLang = useCart((s) => s.lang);
  const hasLines = useCart((s) => s.lines.length > 0);
  const exchanging = useCart((s) => s.exchange !== null);

  const can = (permission: Permission) => ctx.session.permissions.includes(permission);
  const on = (module: (typeof ctx.modules)[number]) => ctx.modules.includes(module);

  const go = (path: string) => {
    onClose();
    void navigate(path);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const roleName = localizedName(
    {
      nameAr: ctx.session.roleNameAr,
      nameFr: ctx.session.roleNameFr,
      nameEn: ctx.session.roleNameEn,
    },
    lang,
  );

  const sessionRecord = ctx.session as unknown as Record<string, unknown>;
  const currentUserId =
    (typeof sessionRecord.userId === "string" && sessionRecord.userId) ||
    (typeof sessionRecord.user_id === "string" && sessionRecord.user_id) ||
    null;

  const railItems = visibleItems(ctx.session, packModules, cloudStatus?.linked === true);
  const unseenOrders = cloudStatus?.unseenOrders ?? 0;
  const actionBtnClass = "h-11 w-full justify-start gap-2.5 text-start font-semibold";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("pos:menu.title")}
      className="fixed inset-0 z-50 flex flex-col bg-bg text-ink"
    >
      {/* Top Bar: User Avatar, Name, Role, Logout & Close */}
      <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-5">
        <div className="flex items-center gap-3">
          <Avatar name={ctx.session.displayName} userId={currentUserId} />
          <div className="flex flex-col leading-tight">
            <span className="text-base font-bold text-ink">{ctx.session.displayName}</span>
            <span className="text-xs text-ink-2">{roleName}</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <LogOut aria-hidden className="size-4 rtl:-scale-x-100" />
            <span>{t("common:actions.logout")}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("common:actions.close")}
            title={t("common:actions.close")}
            onClick={onClose}
          >
            <X aria-hidden className="size-5" />
          </Button>
        </div>
      </header>

      {/* Main Split Content: Right Till Menu | Divider | Left Large Rail Icons */}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {/* Right Column: Till Menu Items (without Cancel Sale & Back Office) */}
        <aside
          aria-label={t("pos:menu.title")}
          className="flex w-full shrink-0 flex-col gap-2.5 overflow-y-auto border-b border-line bg-surface p-4 md:w-80 md:border-b-0 md:border-s lg:w-96"
        >
          <h2 className="mb-1 text-base font-bold text-ink">{t("pos:menu.title")}</h2>

          <Button
            className={actionBtnClass}
            onClick={() => {
              onClose();
              ctx.open({ kind: "openItem" });
            }}
          >
            <PackagePlus aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.openItem")}</span>
          </Button>

          {can("sales.create") ? (
            <Button
              className={actionBtnClass}
              shortcut="Control+D"
              shortcutLabel={t("common:keys.ctrlD")}
              onClick={() => {
                onClose();
                ctx.open({ kind: "quote" });
              }}
            >
              <FileText aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("billing:offer.menu")}</span>
            </Button>
          ) : null}

          {on("instalments") && can("sales.create") ? (
            <Button
              className={actionBtnClass}
              disabled={exchanging}
              onClick={() => {
                onClose();
                ctx.open({ kind: "instalment" });
              }}
            >
              <Coins aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.instalment")}</span>
            </Button>
          ) : null}

          {on("orders") && can("documents.quote") ? (
            <Button
              className={actionBtnClass}
              disabled={!hasLines || exchanging}
              onClick={() => {
                onClose();
                ctx.open({ kind: "order" });
              }}
            >
              <Boxes aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.order")}</span>
            </Button>
          ) : null}

          {on("gift_vouchers") && can("sales.create") ? (
            <Button
              className={actionBtnClass}
              onClick={() => {
                onClose();
                ctx.open({ kind: "giftVoucher" });
              }}
            >
              <Gift aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.giftVoucher")}</span>
            </Button>
          ) : null}

          {on("flexy") ? (
            <Button
              className={actionBtnClass}
              onClick={() => {
                onClose();
                ctx.open({ kind: "pack", view: { kind: "flexy" } });
              }}
            >
              <Smartphone aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.flexy")}</span>
            </Button>
          ) : null}

          {on("department_keys") ? (
            <Button
              className={actionBtnClass}
              onClick={() => {
                ctx.toggleDepartments();
                onClose();
              }}
            >
              <Grid2x2 aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.departments")}</span>
            </Button>
          ) : null}

          {on("delivery_rounds") ? (
            <Button
              className={actionBtnClass}
              onClick={() => {
                onClose();
                ctx.open({ kind: "pack", view: { kind: "van" } });
              }}
            >
              <Truck aria-hidden className="size-4 shrink-0" />
              <span className="flex-1 truncate">{t("pos:menu.van")}</span>
            </Button>
          ) : null}

          <Button
            className={actionBtnClass}
            onClick={() => {
              onClose();
              ctx.open({ kind: "price" });
            }}
          >
            <Search aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.priceCheck")}</span>
          </Button>

          <Button
            className={actionBtnClass}
            onClick={() => {
              onClose();
              ctx.open({ kind: "held" });
            }}
          >
            <Clock aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.held")}</span>
          </Button>

          <Button
            className={actionBtnClass}
            onClick={() => {
              useCart.getState().repeatLast();
              onClose();
            }}
          >
            <Copy aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.repeat")}</span>
          </Button>

          <div className="mt-1 flex flex-col gap-1.5">
            <label htmlFor="pos-menu-price-level" className="flex items-center gap-2 text-sm font-semibold">
              <Tags aria-hidden className="size-4 shrink-0 text-ink-2" />
              <span>{t("pos:menu.priceLevel")}</span>
            </label>
            <NativeSelect
              id="pos-menu-price-level"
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
          </div>

          <div className="mt-1 flex flex-col gap-1.5">
            <p className="text-sm font-semibold">{t("pos:menu.docLang")}</p>
            <LanguageToggle value={docLang} onChange={(l) => useCart.getState().setLang(l)} />
          </div>

          <hr className="my-1 border-line" />

          <Button variant="outline" className={actionBtnClass} onClick={() => go("/sales")}>
            <History aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.history")}</span>
          </Button>

          <Button variant="outline" className={actionBtnClass} onClick={() => go("/cash")}>
            <Wallet aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.cash")}</span>
          </Button>

          <Button
            variant="ghost"
            className={actionBtnClass}
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
          >
            <Lock aria-hidden className="size-4 shrink-0" />
            <span className="flex-1 truncate">{t("pos:menu.lock")}</span>
          </Button>
        </aside>

        {/* Left Workspace: Large Grid Icons from Navigation Rail */}
        <section
          aria-label={t("nav:mainMenu")}
          className="min-h-0 flex-1 overflow-y-auto bg-bg p-6"
        >
          <div className="mx-auto max-w-6xl">
            <div className="mb-5 flex items-center gap-2.5">
              <LayoutGrid aria-hidden className="size-5 text-brand" />
              <h2 className="text-lg font-bold text-ink">{t("nav:mainMenu")}</h2>
            </div>

            {railItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-card border border-line bg-surface p-10 text-center text-ink-2">
                <Ban aria-hidden className="mb-2 size-8 opacity-60" />
                <p className="font-semibold">{t("common:empty")}</p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {railItems.map((item) => {
                  const label = t(item.labelKey);
                  const badge = item.path === "/orders" && unseenOrders > 0;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => go(item.path)}
                      className={cn(
                        "group relative flex min-h-32 flex-col items-center justify-center gap-3 rounded-card border border-line bg-surface p-5 text-center transition",
                        "hover:border-brand hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand",
                      )}
                    >
                      <Suspense fallback={<span aria-hidden className="size-10" />}>
                        <item.icon
                          aria-hidden
                          className="size-10 text-ink transition-transform group-hover:scale-105"
                        />
                      </Suspense>
                      <span className="text-base font-bold leading-snug text-ink">{label}</span>

                      {badge ? (
                        <span
                          aria-hidden
                          className="absolute end-3 top-3 min-w-6 rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-surface tabular-nums"
                        >
                          <bdi dir="ltr">{unseenOrders}</bdi>
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
