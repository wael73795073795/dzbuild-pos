import { useQueryClient } from "@tanstack/react-query";
import { Barcode, Check, Edit3, PackageSearch, Search, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useCart } from "@/features/pos/cart-store";
import { commands } from "@/lib/ipc/client";
import { useFindByCode } from "@/lib/ipc/products";
import type { Product, ProductHit, ProductInput } from "@/lib/ipc/types";
import { localizedName } from "@/lib/names";
import { parseAmount } from "@/lib/numeric";
import { cn } from "@/lib/utils";
import type { PluginDefinition, PluginSlotViewProps } from "./types";

export const QUICK_PRODUCT_EDIT_PLUGIN_ID = "internal.pos.quick_product_edit";
export const QUICK_PRODUCT_EDIT_PERMISSION = "pos.quick_product_edit";

function getSellPriceValue(p: Product): string {
  const rec = p as unknown as Record<string, unknown>;
  const val = rec.sellPrice ?? rec.sell_price ?? rec.price ?? "";
  return val === null || val === undefined ? "" : String(val);
}

function getCostPriceValue(p: Product): string {
  const rec = p as unknown as Record<string, unknown>;
  const val = rec.costPrice ?? rec.cost_price ?? rec.purchasePrice ?? rec.purchase_price ?? "";
  return val === null || val === undefined ? "" : String(val);
}

function QuickEditRenderer({ host }: PluginSlotViewProps) {
  const queryClient = useQueryClient();
  const lines = useCart((s) => s.lines);
  const selected = useCart((s) => s.selected);
  const findByCode = useFindByCode();

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [barcode, setBarcode] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ProductHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [product, setProduct] = useState<Product | null>(null);
  const [cartIndex, setCartIndex] = useState<number | null>(null);
  const [sell, setSell] = useState("");
  const [cost, setCost] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const barcodeRef = useRef<HTMLInputElement>(null);
  const sellRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  const hasSelectedCartProduct =
    selected !== null &&
    selected >= 0 &&
    Boolean(lines[selected]?.line.productId);

  const focusSellSoon = useCallback(() => {
    window.setTimeout(() => {
      sellRef.current?.focus();
      sellRef.current?.select();
    }, 40);
  }, []);

  const applyLoadedProduct = useCallback(
    (full: Product, linkedCartIndex: number | null) => {
      setProduct(full);
      setCartIndex(linkedCartIndex);
      setSell(getSellPriceValue(full));
      setCost(getCostPriceValue(full));
      setConfirmOpen(false);
      setPickerOpen(false);
      focusSellSoon();
    },
    [focusSellSoon],
  );

  const loadProductById = useCallback(
    async (productId: string, linkedCartIndex: number | null) => {
      setLoading(true);
      try {
        const full = await commands.productsGet(productId);
        applyLoadedProduct(full, linkedCartIndex);
      } catch (err) {
        host.notify(err instanceof Error ? err.message : "تعذر جلب بيانات المنتج", "error");
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedProduct, host],
  );

  const openDialog = useCallback(() => {
    setConfirmOpen(false);
    setPickerOpen(false);
    setBarcode("");
    setSearchQuery("");
    setSearchResults([]);
    setProduct(null);
    setCartIndex(null);

    const idx = selected ?? -1;
    const line = idx >= 0 ? lines[idx] : undefined;
    if (line?.line.productId) {
      setOpen(true);
      void loadProductById(line.line.productId, idx);
      return;
    }

    setOpen(true);
    window.setTimeout(() => barcodeRef.current?.focus(), 40);
  }, [lines, loadProductById, selected]);

  const loadByBarcode = useCallback(
    async (overrideCode?: string) => {
      const code = (overrideCode ?? barcode).trim();
      if (!code || loading) return;
      setLoading(true);
      try {
        const hit = await findByCode.mutateAsync(code);
        if (!hit) {
          host.notify(`لم يتم العثور على منتج بالباركود: ${code}`, "error");
          barcodeRef.current?.focus();
          barcodeRef.current?.select();
          return;
        }
        const matchingCartIdx = lines.findIndex((l) => l.line.productId === hit.product.id);
        const full = await commands.productsGet(hit.product.id);
        applyLoadedProduct(full, matchingCartIdx >= 0 ? matchingCartIdx : null);
      } catch (err) {
        host.notify(err instanceof Error ? err.message : "حدث خطأ أثناء البحث بالباركود", "error");
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedProduct, barcode, findByCode, host, lines, loading],
  );

  const runProductSearch = useCallback(
    async (q: string) => {
      const trimmed = q.trim();
      setSearching(true);
      try {
        const hits = await commands.productsSearch({
          text: trimmed,
          limit: 30,
          categoryId: null,
          includeArchived: false,
        });
        setSearchResults(Array.isArray(hits) ? hits : []);
      } catch (err) {
        host.notify(err instanceof Error ? err.message : "تعذر البحث في المنتجات", "error");
      } finally {
        setSearching(false);
      }
    },
    [host],
  );

  const openAddProductFromReceipt = useCallback(() => {
    setPickerOpen((prev) => {
      const next = !prev;
      if (next) void runProductSearch(searchQuery);
      return next;
    });
  }, [runProductSearch, searchQuery]);

  const commitSave = useCallback(async () => {
    if (!product || saving) return;
    const newSell = parseAmount(sell);
    const newCost = parseAmount(cost);

    if (newSell === null || newSell < 0) {
      host.notify("أدخل سعر بيع صحيحاً", "error");
      sellRef.current?.focus();
      return;
    }
    if (newCost === null || newCost < 0) {
      host.notify("أدخل سعر شراء/تكلفة صحيحاً", "error");
      costRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      const rec = product as unknown as Record<string, unknown>;
      const input = {
        ...(product as unknown as ProductInput),
        sellPrice: newSell,
        costPrice: newCost,
        ...(typeof rec.purchasePrice === "number" ? { purchasePrice: newCost } : {}),
      } as ProductInput;

      await commands.productsUpdate(product.id, input);
      await queryClient.invalidateQueries({ queryKey: ["products"] });

      const currentLines = useCart.getState().lines;
      if (cartIndex !== null && currentLines[cartIndex]?.line.productId === product.id) {
        useCart.getState().setUnitPrice(cartIndex, newSell);
      } else {
        currentLines.forEach((item, idx) => {
          if (item.line.productId === product.id) {
            useCart.getState().setUnitPrice(idx, newSell);
          }
        });
      }

      host.notify(`تم الحفظ وتحديث «${localizedName(product, "ar")}» في الإيصال والمنتجات`, "success");
      setConfirmOpen(false);
      setOpen(false);
    } catch (err) {
      host.notify(err instanceof Error ? err.message : "فشل حفظ تعديل السعر", "error");
    } finally {
      setSaving(false);
    }
  }, [cartIndex, cost, host, product, queryClient, saving, sell]);

  const handleSaveTrigger = useCallback(
    (e?: FormEvent) => {
      if (e) e.preventDefault();
      if (!product || saving) return;
      const newSell = parseAmount(sell);
      const newCost = parseAmount(cost);
      if (newSell === null || newSell < 0) {
        host.notify("أدخل سعر بيع صحيحاً", "error");
        sellRef.current?.focus();
        return;
      }
      if (newCost === null || newCost < 0) {
        host.notify("أدخل سعر شراء/تكلفة صحيحاً", "error");
        costRef.current?.focus();
        return;
      }
      if (!confirmOpen) {
        setConfirmOpen(true);
        window.setTimeout(() => {
          yesRef.current?.focus();
        }, 25);
        return;
      }
      void commitSave();
    },
    [commitSave, confirmOpen, cost, host, product, saving, sell],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (confirmOpen) {
          setConfirmOpen(false);
        } else if (pickerOpen) {
          setPickerOpen(false);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmOpen, open, pickerOpen]);

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        className="inline-flex h-6 shrink-0 items-center gap-1 rounded bg-amber-400 px-2.5 text-xs font-bold text-slate-950 shadow-xs hover:bg-amber-300"
      >
        <Edit3 aria-hidden className="size-3.5" />
        <span>تغيير منتج سريع</span>
      </button>

      {open ? (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !saving) {
              setConfirmOpen(false);
              setPickerOpen(false);
              setOpen(false);
            }
          }}
          title="تغيير منتج سريع"
          description={
            product
              ? `${localizedName(product, "ar")} — يتم التحديث في الإيصال والمنتجات`
              : "امسح أو اكتب الباركود أو اختر منتجاً"
          }
        >
          <form onSubmit={handleSaveTrigger} className="flex flex-col gap-3.5" dir="rtl">
            {/* خانة الباركود الأساسية */}
            <div className="flex flex-col gap-1">
              <label className="text-xs font-bold text-ink-2">الباركود</label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Barcode
                    aria-hidden
                    className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-2"
                  />
                  <input
                    ref={barcodeRef}
                    type="text"
                    dir="ltr"
                    value={barcode}
                    onChange={(e) => {
                      const val = e.target.value;
                      setBarcode(val);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void loadByBarcode(e.currentTarget.value);
                      }
                    }}
                    placeholder="باركود المنتج (سكانر أو يدوي + Enter)"
                    className="h-9 w-full rounded-lg border border-line bg-surface-2 ps-8 pe-2.5 text-sm font-bold text-ink focus:border-brand focus:outline-none"
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={loading || saving}
                  onClick={() => void loadByBarcode()}
                  className="h-9 shrink-0 gap-1.5 px-3 text-xs font-bold"
                >
                  <Search aria-hidden className="size-3.5" />
                  <span>بحث</span>
                </Button>
              </div>
            </div>

            {/* خانتان جنب بعض: تغيير سعر البيع وتغيير سعر التكلفة */}
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                <span>تغيير سعر البيع</span>
                <input
                  ref={sellRef}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  disabled={!product || loading || saving}
                  value={sell}
                  onChange={(e) => {
                    setConfirmOpen(false);
                    setSell(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveTrigger();
                    }
                  }}
                  placeholder="0.00"
                  className={cn(
                    "h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm font-bold text-ink focus:border-brand focus:outline-none",
                    !product && "opacity-60",
                  )}
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-bold text-ink">
                <span>تغيير سعر التكلفة</span>
                <input
                  ref={costRef}
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  disabled={!product || loading || saving}
                  value={cost}
                  onChange={(e) => {
                    setConfirmOpen(false);
                    setCost(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveTrigger();
                    }
                  }}
                  placeholder="0.00"
                  className={cn(
                    "h-10 rounded-lg border border-line bg-surface-2 px-3 text-sm font-bold text-ink focus:border-brand focus:outline-none",
                    !product && "opacity-60",
                  )}
                />
              </label>
            </div>

            {/* زر إضافة منتج في حال عدم وجود منتج محدد في الإيصال */}
            {!hasSelectedCartProduct ? (
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={loading || saving}
                  onClick={openAddProductFromReceipt}
                  className="h-9 w-full justify-center gap-1.5 text-xs font-bold"
                >
                  <PackageSearch aria-hidden className="size-4" />
                  <span>إضافة منتج</span>
                </Button>

                {pickerOpen ? (
                  <div className="rounded-lg border border-line bg-surface-2 p-2.5">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSearchQuery(val);
                          void runProductSearch(val);
                        }}
                        placeholder="ابحث باسم المنتج أو الكود..."
                        className="h-8 flex-1 rounded border border-line bg-surface px-2.5 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setPickerOpen(false)}
                        aria-label="إغلاق قائمة المنتجات"
                        className="inline-flex size-8 items-center justify-center rounded border border-line bg-surface text-ink-2 hover:text-ink"
                      >
                        <X aria-hidden className="size-4" />
                      </button>
                    </div>

                    <div className="max-h-44 overflow-y-auto divide-y divide-line rounded border border-line bg-surface">
                      {searching ? (
                        <div className="p-3 text-center text-xs text-ink-2">جاري البحث...</div>
                      ) : searchResults.length === 0 ? (
                        <div className="p-3 text-center text-xs text-ink-2">لا توجد منتجات مطابقة</div>
                      ) : (
                        searchResults.map((hit) => {
                          const matchingCartIdx = lines.findIndex((l) => l.line.productId === hit.id);
                          return (
                            <button
                              key={hit.id}
                              type="button"
                              onClick={() =>
                                void loadProductById(
                                  hit.id,
                                  matchingCartIdx >= 0 ? matchingCartIdx : null,
                                )
                              }
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-xs hover:bg-surface-2"
                            >
                              <span className="truncate font-bold text-ink">
                                {localizedName(hit, "ar")}
                              </span>
                              <span className="shrink-0 font-semibold text-ink-2" dir="ltr">
                                {hit.sellPrice}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* تأكيد الحفظ مع تركيز دائم على زر نعم لضغط Enter مباشرة */}
            {confirmOpen && product ? (
              <div
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    void commitSave();
                  }
                }}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-bold text-ink"
              >
                <span>هل تريد تغيير السعر في الإيصال والمنتجات؟</span>
                <div className="flex items-center gap-2">
                  <Button
                    ref={yesRef}
                    type="button"
                    autoFocus
                    disabled={saving}
                    onClick={() => void commitSave()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.stopPropagation();
                        void commitSave();
                      }
                    }}
                    className="h-8 gap-1 bg-amber-400 px-3 text-xs font-bold text-slate-950 ring-2 ring-amber-500 hover:bg-amber-300"
                  >
                    <Check aria-hidden className="size-3.5" />
                    <span>نعم</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={saving}
                    onClick={() => setConfirmOpen(false)}
                    className="h-8 gap-1 px-3 text-xs font-bold"
                  >
                    <X aria-hidden className="size-3.5" />
                    <span>لا</span>
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => setOpen(false)}
                className="h-9 px-3 text-xs font-bold"
              >
                إغلاق
              </Button>
              <Button
                type="submit"
                disabled={!product || loading || saving}
                className="h-9 px-4 text-xs font-bold"
              >
                {saving ? "جاري الحفظ..." : "حفظ (Enter)"}
              </Button>
            </div>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}

export const quickProductEditPlugin: PluginDefinition = {
  id: QUICK_PRODUCT_EDIT_PLUGIN_ID,
  name: "تغيير منتج سريع",
  version: "1.4.0",
  author: "إضافة داخلية",
  description: "تعديل سريع لسعر البيع والتكلفة والمنتج في شاشة البيع",
  defaultEnabled: true,
  requiredPermission: QUICK_PRODUCT_EDIT_PERMISSION as any,
  slots: ["pos.topbar"],
  defaultSettings: {},
  slotRenderers: { "pos.topbar": QuickEditRenderer },
};

export default quickProductEditPlugin;
