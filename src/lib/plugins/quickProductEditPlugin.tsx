import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Barcode,
  Check,
  Edit3,
  Loader2,
  Package,
  Receipt,
  Save,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCart } from "@/features/pos/cart-store";
import { formatAmountInput } from "@/lib/format";
import { commands } from "@/lib/ipc/client";
import type { Product, ProductInput, Session } from "@/lib/ipc/types";
import { useUsers } from "@/lib/ipc/users";
import { localizedName } from "@/lib/names";
import { parseAmount } from "@/lib/numeric";
import { cn } from "@/lib/utils";
import {
  getAllRegisteredPlugins,
  PLUGINS_CHANGED_EVENT,
  RUNTIME_STATE_KEY,
} from "./host";
import type { PluginDefinition, PluginSettingsProps, PluginSlotViewProps } from "./types";

export const QUICK_PRODUCT_EDIT_PLUGIN_ID = "internal.pos.quick_product_edit";
export const QUICK_PRODUCT_EDIT_PERMS_STORAGE_KEY =
  "dzbuild_quick_product_edit_user_perms_v1";
export const QUICK_PRODUCT_EDIT_PERMS_EVENT =
  "dzbuild:quick-product-edit-perms-changed";

export const QUICK_PRODUCT_EDIT_PERMISSION_LABEL =
  "تغيير سريع في المنتج (خاص بالإضافة)";

type EditSourceMode = "cart" | "barcode";

interface LoadedProductTarget {
  source: EditSourceMode;
  cartIndex: number | null;
  product: Product;
  displayBarcode: string;
}

interface PendingConfirmData {
  target: LoadedProductTarget;
  newSellPrice: number;
  newCostPrice: number;
}

export function isQuickProductEditPluginEnabled(): boolean {
  try {
    const registered = getAllRegisteredPlugins();
    const found = registered.find((p) => p.definition.id === QUICK_PRODUCT_EDIT_PLUGIN_ID);
    if (found) return Boolean(found.state.enabled);
  } catch {
    // تجاهل والرجوع للتخزين المحلي
  }
  try {
    if (typeof window === "undefined") return false;
    const raw = window.localStorage.getItem(RUNTIME_STATE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Record<string, { enabled?: unknown }>;
    return Boolean(parsed?.[QUICK_PRODUCT_EDIT_PLUGIN_ID]?.enabled);
  } catch {
    return false;
  }
}

export function readQuickProductEditUserPermissions(): Record<string, boolean> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(QUICK_PRODUCT_EDIT_PERMS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, boolean> = {};
    for (const [userId, allowed] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof allowed === "boolean") {
        out[userId] = allowed;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeQuickProductEditUserPermissions(perms: Record<string, boolean>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      QUICK_PRODUCT_EDIT_PERMS_STORAGE_KEY,
      JSON.stringify(perms),
    );
    window.dispatchEvent(new Event(QUICK_PRODUCT_EDIT_PERMS_EVENT));
  } catch {
    // تجاهل أخطاء التخزين
  }
}

export function canUserUseQuickProductEdit(session: Session | null | undefined): boolean {
  if (!session) return false;
  if (session.isOwner) return true;
  const map = readQuickProductEditUserPermissions();
  return Boolean(map[session.userId]);
}

function useQuickProductEditPluginActive(): boolean {
  const [enabled, setEnabled] = useState<boolean>(() =>
    isQuickProductEditPluginEnabled(),
  );

  useEffect(() => {
    const sync = () => setEnabled(isQuickProductEditPluginEnabled());
    sync();

    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === RUNTIME_STATE_KEY) {
        sync();
      }
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener(PLUGINS_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(PLUGINS_CHANGED_EVENT, sync);
    };
  }, []);

  return enabled;
}

/**
 * بطاقة صلاحية الإضافة في شاشة إعدادات الموظفين — تظهر للمدير فقط طالما الإضافة مفعّلة
 */
export function QuickProductEditPermissionsCard({
  isOwner,
}: {
  isOwner: boolean;
}) {
  const pluginEnabled = useQuickProductEditPluginActive();
  const usersQuery = useUsers();
  const [perms, setPerms] = useState<Record<string, boolean>>(() =>
    readQuickProductEditUserPermissions(),
  );

  useEffect(() => {
    const syncPerms = () => setPerms(readQuickProductEditUserPermissions());
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === QUICK_PRODUCT_EDIT_PERMS_STORAGE_KEY) {
        syncPerms();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(QUICK_PRODUCT_EDIT_PERMS_EVENT, syncPerms);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(QUICK_PRODUCT_EDIT_PERMS_EVENT, syncPerms);
    };
  }, []);

  if (!isOwner || !pluginEnabled) {
    return null;
  }

  const staffList = usersQuery.data ?? [];

  const handleToggleUserPermission = (userId: string, checked: boolean) => {
    const next: Record<string, boolean> = {
      ...perms,
      [userId]: checked,
    };
    setPerms(next);
    writeQuickProductEditUserPermissions(next);
    toast.success(
      checked
        ? `تم تفعيل صلاحية «${QUICK_PRODUCT_EDIT_PERMISSION_LABEL}»`
        : `تم إلغاء صلاحية «${QUICK_PRODUCT_EDIT_PERMISSION_LABEL}»`,
    );
  };

  return (
    <Card dir="rtl" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
        <div className="flex items-center gap-2">
          <ShieldCheck aria-hidden className="size-5 text-brand" />
          <div>
            <h2 className="text-lg font-bold text-ink">
              صلاحية تغيير سريع في المنتج (خاص بالإضافة)
            </h2>
            <p className="text-xs text-ink-2">
              تظهر هذه الصلاحية للمدير فقط طالما إضافة «تعديل سريع للمنتج» مفعّلة.
            </p>
          </div>
        </div>
      </div>

      {staffList.length === 0 ? (
        <p className="text-xs text-ink-2">لا يوجد موظفون مسجلون حالياً.</p>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {staffList.map((u) => {
            const allowed = u.isOwner ? true : Boolean(perms[u.id]);
            return (
              <div
                key={u.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-ink">{u.displayName}</span>
                  {u.isOwner ? (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-600">
                      مدير النظام (مفعلة تلقائياً)
                    </span>
                  ) : null}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-1.5 text-xs font-bold text-ink hover:border-brand">
                  <input
                    type="checkbox"
                    checked={allowed}
                    disabled={u.isOwner}
                    onChange={(e) =>
                      handleToggleUserPermission(u.id, e.target.checked)
                    }
                    className="size-4 accent-brand"
                  />
                  <span>{QUICK_PRODUCT_EDIT_PERMISSION_LABEL}</span>
                </label>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function buildProductUpdateInput(
  product: Product,
  sellPrice: number,
  costPrice: number,
): ProductInput {
  const raw = product as unknown as Record<string, unknown>;
  const existingBarcodes = Array.isArray(raw.barcodes)
    ? (raw.barcodes as Array<Record<string, unknown>>)
    : typeof raw.barcode === "string" && raw.barcode.trim()
      ? [
          {
            code: raw.barcode.trim(),
            barcode: raw.barcode.trim(),
            label: raw.barcode.trim(),
            packQty: 1_000,
            primary: true,
          },
        ]
      : [];

  const barcodes = existingBarcodes.map((b, idx) => {
    const rawCode =
      typeof b.code === "string"
        ? b.code
        : typeof b.barcode === "string"
          ? b.barcode
          : "";
    const labelStr: string =
      typeof b.label === "string" && b.label.trim() ? b.label.trim() : rawCode;
    return {
      ...b,
      code: rawCode,
      barcode: rawCode,
      label: labelStr,
      packQty: typeof b.packQty === "number" && b.packQty > 0 ? b.packQty : 1_000,
      primary: typeof b.primary === "boolean" ? b.primary : idx === 0,
    };
  }) as unknown as ProductInput["barcodes"];

  return {
    ...(raw as unknown as Partial<ProductInput>),
    kind: (raw.kind as ProductInput["kind"]) ?? "standard",
    sku: typeof raw.sku === "string" ? raw.sku : null,
    nameFr: typeof raw.nameFr === "string" ? raw.nameFr : "",
    nameAr: typeof raw.nameAr === "string" ? raw.nameAr : "",
    nameEn: typeof raw.nameEn === "string" ? raw.nameEn : "",
    categoryId: typeof raw.categoryId === "string" ? raw.categoryId : null,
    brandId: typeof raw.brandId === "string" ? raw.brandId : null,
    unitCode: typeof raw.unitCode === "string" && raw.unitCode ? raw.unitCode : "PCS",
    taxRateId: typeof raw.taxRateId === "string" ? raw.taxRateId : null,
    costPrice,
    sellPrice,
    wholesalePrice: typeof raw.wholesalePrice === "number" ? raw.wholesalePrice : null,
    minStock: typeof raw.minStock === "number" ? raw.minStock : 0,
    trackStock: typeof raw.trackStock === "boolean" ? raw.trackStock : true,
    trackExpiry: typeof raw.trackExpiry === "boolean" ? raw.trackExpiry : false,
    trackSerials: typeof raw.trackSerials === "boolean" ? raw.trackSerials : false,
    allowDecimalQty:
      typeof raw.allowDecimalQty === "boolean" ? raw.allowDecimalQty : false,
    availableAtTill:
      typeof raw.availableAtTill === "boolean" ? raw.availableAtTill : true,
    imagePath: typeof raw.imagePath === "string" ? raw.imagePath : null,
    barcodes,
    prices: Array.isArray(raw.prices) ? (raw.prices as ProductInput["prices"]) : [],
  } as ProductInput;
}

function extractPrimaryBarcode(product: Product): string {
  const raw = product as unknown as Record<string, unknown>;
  if (Array.isArray(raw.barcodes) && raw.barcodes.length > 0) {
    const primary = raw.barcodes.find(
      (b) => b && typeof b === "object" && (b as { primary?: boolean }).primary,
    ) as { code?: string; barcode?: string } | undefined;
    const first = raw.barcodes[0] as { code?: string; barcode?: string } | undefined;
    return String(primary?.code ?? primary?.barcode ?? first?.code ?? first?.barcode ?? "");
  }
  if (typeof raw.barcode === "string") return raw.barcode;
  if (typeof raw.sku === "string") return raw.sku;
  return "";
}

function normalizeLang(lang: string): "ar" | "fr" | "en" {
  const lower = (lang || "").toLowerCase();
  if (lower.startsWith("fr")) return "fr";
  if (lower.startsWith("en")) return "en";
  return "ar";
}

function QuickProductEditSlotRenderer({ plugin, host }: PluginSlotViewProps) {
  const queryClient = useQueryClient();
  const lines = useCart((s) => s.lines);
  const selectedIndex = useCart((s) => s.selected);
  const uiLang = normalizeLang(host.lang);

  const [hasPermission, setHasPermission] = useState<boolean>(() =>
    canUserUseQuickProductEdit(host.session),
  );

  useEffect(() => {
    const syncPerm = () => setHasPermission(canUserUseQuickProductEdit(host.session));
    syncPerm();

    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === QUICK_PRODUCT_EDIT_PERMS_STORAGE_KEY) {
        syncPerm();
      }
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener(QUICK_PRODUCT_EDIT_PERMS_EVENT, syncPerm);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(QUICK_PRODUCT_EDIT_PERMS_EVENT, syncPerm);
    };
  }, [host.session]);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [target, setTarget] = useState<LoadedProductTarget | null>(null);
  const [sellPriceText, setSellPriceText] = useState("");
  const [costPriceText, setCostPriceText] = useState("");
  const [barcodeText, setBarcodeText] = useState("");
  const [statusError, setStatusError] = useState<string | null>(null);

  const [manualBarcodeLock, setManualBarcodeLock] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmData | null>(null);

  const sellInputRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  const requireConfirmation =
    typeof plugin.state.settings?.requireConfirmation === "boolean"
      ? plugin.state.settings.requireConfirmation
      : true;

  const populateFieldsFromProduct = useCallback(
    (
      product: Product,
      source: EditSourceMode,
      cartIndex: number | null,
      overrideBarcode?: string,
    ) => {
      const code = overrideBarcode ?? extractPrimaryBarcode(product);
      const raw = product as unknown as Record<string, unknown>;
      const rawCost = typeof raw.costPrice === "number" ? raw.costPrice : 0;

      const cartLine =
        source === "cart" && cartIndex !== null
          ? useCart.getState().lines[cartIndex]
          : undefined;
      const effectiveSell =
        cartLine && cartLine.line.unitPrice !== null
          ? cartLine.line.unitPrice
          : product.sellPrice;

      setTarget({
        source,
        cartIndex,
        product,
        displayBarcode: code,
      });
      setSellPriceText(formatAmountInput(effectiveSell, uiLang));
      setCostPriceText(formatAmountInput(rawCost, uiLang));
      setBarcodeText(code);
      setStatusError(null);
      setPendingConfirm(null);
    },
    [uiLang],
  );

  const loadSelectedCartProduct = useCallback(
    async (index: number | null) => {
      const currentLines = useCart.getState().lines;
      const draft = index !== null ? currentLines[index] : undefined;
      const productId = draft?.line.productId ?? null;

      if (!draft || !productId) {
        setTarget(null);
        setSellPriceText("");
        setCostPriceText("");
        setBarcodeText("");
        setStatusError(
          draft && !productId
            ? "هذا الصنف مفتوح (بدون بطاقة مخزن) — يمكنك إدخال باركود منتج بالأسفل."
            : null,
        );
        window.setTimeout(() => {
          barcodeInputRef.current?.focus();
          barcodeInputRef.current?.select();
        }, 20);
        return;
      }

      setLoading(true);
      setStatusError(null);
      try {
        const product = await commands.productsGet(productId);
        populateFieldsFromProduct(product, "cart", index);
        window.setTimeout(() => {
          sellInputRef.current?.focus();
          sellInputRef.current?.select();
        }, 20);
      } catch {
        setStatusError("تعذر تحميل بيانات المنتج من المخزن.");
      } finally {
        setLoading(false);
      }
    },
    [populateFieldsFromProduct],
  );

  useEffect(() => {
    if (!open || !hasPermission || manualBarcodeLock) return;
    void loadSelectedCartProduct(selectedIndex);
  }, [open, hasPermission, selectedIndex, lines.length, manualBarcodeLock, loadSelectedCartProduct]);

  useEffect(() => {
    if (!hasPermission) return;
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && !e.metaKey && e.code === "KeyE") {
        e.preventDefault();
        e.stopPropagation();
        setManualBarcodeLock(false);
        setPendingConfirm(null);
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown, true);
    return () => window.removeEventListener("keydown", onGlobalKeyDown, true);
  }, [hasPermission]);

  useEffect(() => {
    if (!open) return;
    const onModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (pendingConfirm) {
          setPendingConfirm(null);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onModalKeyDown, true);
    return () => window.removeEventListener("keydown", onModalKeyDown, true);
  }, [open, pendingConfirm]);

  useEffect(() => {
    if (pendingConfirm) {
      window.setTimeout(() => confirmBtnRef.current?.focus(), 15);
    }
  }, [pendingConfirm]);

  if (!hasPermission) {
    return null;
  }

  const handleBarcodeLookup = async (rawCode?: string) => {
    const code = (rawCode ?? barcodeText).trim();
    if (!code) {
      setStatusError("أدخل أو امسح باركود المنتج أولاً.");
      barcodeInputRef.current?.focus();
      return;
    }

    setLoading(true);
    setStatusError(null);
    setPendingConfirm(null);
    try {
      const hit = await commands.productsFindByCode(code);
      if (!hit) {
        setStatusError(`لم يتم العثور على منتج بالباركود: ${code}`);
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
        return;
      }
      const fullProduct = await commands.productsGet(hit.product.id);
      setManualBarcodeLock(true);
      populateFieldsFromProduct(fullProduct, "barcode", null, code);
      window.setTimeout(() => {
        sellInputRef.current?.focus();
        sellInputRef.current?.select();
      }, 20);
    } catch {
      setStatusError("حدث خطأ أثناء البحث عن الباركود في المخزن.");
    } finally {
      setLoading(false);
    }
  };

  const executeSave = async (data: PendingConfirmData) => {
    if (saving) return;
    setSaving(true);
    setStatusError(null);
    try {
      const input = buildProductUpdateInput(
        data.target.product,
        data.newSellPrice,
        data.newCostPrice,
      );
      await commands.productsUpdate(data.target.product.id, input);
      await queryClient.invalidateQueries({ queryKey: ["products"] });

      if (data.target.source === "cart") {
        const cartState = useCart.getState();
        const targetIdx =
          data.target.cartIndex !== null &&
          cartState.lines[data.target.cartIndex]?.line.productId ===
            data.target.product.id
            ? data.target.cartIndex
            : cartState.lines.findIndex(
                (l) => l.line.productId === data.target.product.id,
              );

        if (targetIdx >= 0) {
          cartState.setUnitPrice(targetIdx, data.newSellPrice);
          useCart.setState((s) => ({
            lines: s.lines.map((item, idx) =>
              idx === targetIdx
                ? { ...item, display: { ...item.display, price: data.newSellPrice } }
                : item,
            ),
          }));
        }
      }

      const prodName = localizedName(data.target.product, uiLang) ?? "";
      host.notify(
        data.target.source === "cart"
          ? `تم تحديث «${prodName}» في شاشة البيع والمخزن بنجاح.`
          : `تم تحديث «${prodName}» في المخزن فقط بنجاح.`,
        "success",
      );

      setPendingConfirm(null);
      setOpen(false);
    } catch {
      setStatusError("فشل حفظ التعديلات في المخزن. تأكد من الصلاحيات أو البيانات.");
      setPendingConfirm(null);
    } finally {
      setSaving(false);
    }
  };

  const requestSave = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!target) {
      setStatusError(
        "لا يوجد منتج محدد للتعديل. ظلل صنفاً في الإيصال أو أدخل باركود.",
      );
      return;
    }

    const parsedSell = parseAmount(sellPriceText);
    const parsedCost = parseAmount(costPriceText);

    if (parsedSell === null || parsedSell < 0) {
      setStatusError("سعر البيع غير صحيح.");
      sellInputRef.current?.focus();
      sellInputRef.current?.select();
      return;
    }
    if (parsedCost === null || parsedCost < 0) {
      setStatusError("سعر التكلفة غير صحيح.");
      return;
    }

    const confirmPayload: PendingConfirmData = {
      target,
      newSellPrice: parsedSell,
      newCostPrice: parsedCost,
    };

    if (requireConfirmation) {
      setPendingConfirm(confirmPayload);
    } else {
      void executeSave(confirmPayload);
    }
  };

  const productTitle = target ? (localizedName(target.product, uiLang) ?? "") : null;
  const rawProduct = target?.product as unknown as Record<string, unknown> | undefined;
  const oldCostPrice =
    typeof rawProduct?.costPrice === "number" ? rawProduct.costPrice : 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setManualBarcodeLock(false);
          setPendingConfirm(null);
          setOpen(true);
        }}
        title="تعديل سريع للمنتج (Ctrl+E)"
        className={cn(
          "inline-flex h-6 items-center gap-1.5 rounded px-2 font-bold transition-colors",
          open
            ? "bg-amber-400 text-slate-950"
            : "bg-surface text-ink hover:bg-brand-soft hover:text-brand",
        )}
      >
        <Edit3 aria-hidden className="size-3.5" />
        <span>تعديل سريع للمنتج (Ctrl+E)</span>
      </button>

      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="تعديل سريع للمنتج"
          dir="rtl"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !saving) {
              setPendingConfirm(null);
              setOpen(false);
            }
          }}
        >
          <div className="w-full max-w-[430px] rounded-xl border border-line bg-surface p-4 text-ink shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-line pb-2.5">
              <div className="flex items-center gap-2">
                <Edit3 aria-hidden className="size-4 text-brand" />
                <span className="text-base font-bold">تعديل سريع للمنتج (Ctrl+E)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingConfirm(null);
                  setOpen(false);
                }}
                disabled={saving}
                aria-label="إغلاق"
                className="inline-flex size-7 items-center justify-center rounded-md border border-line bg-surface-2 text-ink-2 hover:text-ink"
              >
                <X aria-hidden className="size-4" />
              </button>
            </div>

            <div className="mb-3 rounded-lg border border-line bg-surface-2/80 px-3 py-2 text-xs">
              {loading ? (
                <div className="flex items-center gap-2 font-semibold text-ink-2">
                  <Loader2 aria-hidden className="size-4 animate-spin text-brand" />
                  <span>جاري جلب بيانات المنتج من المخزن...</span>
                </div>
              ) : target && productTitle ? (
                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-ink">
                      {productTitle}
                    </span>
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold",
                        target.source === "cart"
                          ? "bg-emerald-500/15 text-emerald-600"
                          : "bg-amber-500/15 text-amber-600",
                      )}
                    >
                      {target.source === "cart" ? (
                        <>
                          <Receipt aria-hidden className="size-3" />
                          <span>الإيصال + المخزن</span>
                        </>
                      ) : (
                        <>
                          <Package aria-hidden className="size-3" />
                          <span>المخزن فقط</span>
                        </>
                      )}
                    </span>
                  </div>
                  {manualBarcodeLock && selectedIndex !== null ? (
                    <div className="flex items-center justify-between pt-0.5 text-[11px] text-ink-2">
                      <span>تم البحث يدوياً بالباركود (لن ينزل للإيصال)</span>
                      <button
                        type="button"
                        onClick={() => setManualBarcodeLock(false)}
                        className="font-bold text-brand hover:underline"
                      >
                        العودة للصنف المظلل
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <span className="font-semibold text-ink-2">
                  لا يوجد صنف مظلل في الإيصال — امسح أو اكتب الباركود بالأسفل للتعديل في المخزن.
                </span>
              )}
            </div>

            <form onSubmit={requestSave} className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                  <span>سعر البيع</span>
                  <input
                    ref={sellInputRef}
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={sellPriceText}
                    disabled={!target || loading || saving}
                    onChange={(e) => {
                      setSellPriceText(e.target.value);
                      setPendingConfirm(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        requestSave();
                      }
                    }}
                    placeholder="0.00"
                    className="h-11 rounded-lg border border-line bg-surface-2 px-3 text-lg font-bold text-ink focus:border-brand focus:outline-none disabled:opacity-50"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                  <span>سعر التكلفة</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={costPriceText}
                    disabled={!target || loading || saving}
                    onChange={(e) => {
                      setCostPriceText(e.target.value);
                      setPendingConfirm(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        requestSave();
                      }
                    }}
                    placeholder="0.00"
                    className="h-11 rounded-lg border border-line bg-surface-2 px-3 text-lg font-bold text-ink focus:border-brand focus:outline-none disabled:opacity-50"
                  />
                </label>
              </div>

              <div className="flex flex-col gap-1">
                <label className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Barcode aria-hidden className="size-3.5 text-brand" />
                  <span>الباركود (بحث وتعديل في المخزن فقط)</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    ref={barcodeInputRef}
                    type="text"
                    dir="ltr"
                    value={barcodeText}
                    disabled={loading || saving}
                    onChange={(e) => setBarcodeText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.stopPropagation();
                        void handleBarcodeLookup();
                      }
                    }}
                    placeholder="امسح أو اكتب الباركود واضغط إدخال..."
                    className="h-10 flex-1 rounded-lg border border-line bg-surface-2 px-3 text-sm font-bold text-ink focus:border-brand focus:outline-none"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={loading || saving || !barcodeText.trim()}
                    onClick={() => void handleBarcodeLookup()}
                    title="بحث بالباركود"
                  >
                    <Search aria-hidden className="size-4" />
                  </Button>
                </div>
              </div>

              {statusError ? (
                <div
                  role="alert"
                  className="rounded-lg bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                >
                  {statusError}
                </div>
              ) : null}

              {pendingConfirm ? (
                <div className="flex flex-col gap-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-amber-600">
                    <AlertTriangle aria-hidden className="size-4 shrink-0" />
                    <span>
                      تأكيد حفظ التعديل على «
                      {localizedName(pendingConfirm.target.product, uiLang) ?? ""}»؟
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded bg-surface px-2.5 py-1.5 text-[11px]">
                    <div>
                      <span className="text-ink-2">سعر البيع: </span>
                      <bdi dir="ltr" className="font-bold text-ink">
                        {formatAmountInput(
                          pendingConfirm.target.product.sellPrice,
                          uiLang,
                        )}{" "}
                        →{" "}
                        {formatAmountInput(pendingConfirm.newSellPrice, uiLang)}
                      </bdi>
                    </div>
                    <div>
                      <span className="text-ink-2">سعر التكلفة: </span>
                      <bdi dir="ltr" className="font-bold text-ink">
                        {formatAmountInput(oldCostPrice, uiLang)} →{" "}
                        {formatAmountInput(pendingConfirm.newCostPrice, uiLang)}
                      </bdi>
                    </div>
                  </div>
                  <div className="text-[11px] font-semibold text-ink-2">
                    نطاق الحفظ:{" "}
                    <span className="font-bold text-ink">
                      {pendingConfirm.target.source === "cart"
                        ? "تحديث الإيصال الحالي + تحديث المنتج في المخزن"
                        : "تحديث المنتج في المخزن فقط (لن يُضاف للإيصال)"}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => setPendingConfirm(null)}
                    >
                      تراجع
                    </Button>
                    <Button
                      ref={confirmBtnRef}
                      type="button"
                      variant="primary"
                      disabled={saving}
                      onClick={() => void executeSave(pendingConfirm)}
                    >
                      {saving ? (
                        <Loader2 aria-hidden className="size-4 animate-spin" />
                      ) : (
                        <Check aria-hidden className="size-4" />
                      )}
                      تأكيد الحفظ
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-1 flex items-center justify-end gap-2 border-t border-line pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => setOpen(false)}
                  >
                    إغلاق
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={!target || loading || saving}
                  >
                    <Save aria-hidden className="size-4" />
                    حفظ التعديل
                  </Button>
                </div>
              )}
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}

function QuickProductEditSettingsComponent({
  plugin,
  host,
  onClose,
  onSaved,
}: PluginSettingsProps) {
  const [requireConfirmation, setRequireConfirmation] = useState<boolean>(
    typeof plugin.state.settings?.requireConfirmation === "boolean"
      ? plugin.state.settings.requireConfirmation
      : true,
  );

  useEffect(() => {
    setRequireConfirmation(
      typeof plugin.state.settings?.requireConfirmation === "boolean"
        ? plugin.state.settings.requireConfirmation
        : true,
    );
  }, [plugin.state.settings]);

  const handleSave = () => {
    host.updatePluginSettings(plugin.definition.id, {
      requireConfirmation,
    });
    onSaved();
    host.notify("تم حفظ إعدادات إضافة التعديل السريع للمنتج.", "success");
  };

  return (
    <div dir="rtl" className="mt-2 flex flex-col gap-3 rounded-control border border-line bg-surface-2 p-4 text-sm">
      <div className="flex items-center justify-between border-b border-line pb-2">
        <h4 className="font-bold text-ink">إعدادات التعديل السريع للمنتج</h4>
        <Button type="button" variant="ghost" onClick={onClose}>
          إغلاق
        </Button>
      </div>

      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-ink">
        <input
          type="checkbox"
          checked={requireConfirmation}
          onChange={(e) => setRequireConfirmation(e.target.checked)}
        />
        <span>إظهار رسالة تأكيد قبل حفظ تعديل الأسعار</span>
      </label>

      <div className="flex justify-end gap-2 border-t border-line pt-2">
        <Button type="button" variant="primary" onClick={handleSave}>
          <Save aria-hidden className="size-4" />
          حفظ الإعدادات
        </Button>
      </div>
    </div>
  );
}

export const quickProductEditPlugin: PluginDefinition = {
  id: QUICK_PRODUCT_EDIT_PLUGIN_ID,
  name: "تعديل سريع للمنتج (Ctrl+E)",
  version: "1.0.0",
  author: "إضافة داخلية",
  description:
    "إضافة داخلية لتعديل سعر البيع وسعر التكلفة بسرعة من شاشة البيع للصنف المظلل في الإيصال أو عبر مسح الباركود، مع صلاحية مخصصة للمدير.",
  defaultEnabled: false,
  slots: ["pos.entry.top"],
  defaultSettings: {
    requireConfirmation: true,
  },
  SettingsComponent: QuickProductEditSettingsComponent,
  slotRenderers: {
    "pos.entry.top": QuickProductEditSlotRenderer,
  },
};

export default quickProductEditPlugin;
