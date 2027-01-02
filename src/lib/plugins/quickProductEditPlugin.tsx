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

const EXACT_COST_STORAGE_KEY = "dzpos.products.exact_cost.v1";
const WESTERN_DIGITS = "0123456789";

function isSaleScreenRoute(): boolean {
  if (typeof window === "undefined") return false;
  const hash = (window.location.hash || "").toLowerCase();
  const pathname = (window.location.pathname || "").toLowerCase();
  const route = hash.startsWith("#") ? hash.slice(1) : pathname;
  const clean = route.split("?")[0] || "/";
  return clean === "/pos" || clean.startsWith("/pos/");
}

function normalizeDigitsAndDecimal(raw: string): string {
  return String(raw ?? "")
    .replace(/[٠-٩]/g, (ch) => WESTERN_DIGITS[ch.charCodeAt(0) - 0x0660] ?? ch)
    .replace(/[۰-۹]/g, (ch) => WESTERN_DIGITS[ch.charCodeAt(0) - 0x06f0] ?? ch)
    .replace(/[٫،,]/g, ".")
    .trim();
}

function normalizeCostInput(raw: string): string {
  const normalized = normalizeDigitsAndDecimal(raw);
  const cleaned = normalized.replace(/[^0-9.]/g, "");
  const dot = cleaned.indexOf(".");
  if (dot === -1) return cleaned;
  return cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, "");
}

function readExactCost(
  productId: string | undefined,
  barcodes?: readonly { barcode?: string | null }[],
  reference?: string | null,
): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage?.getItem(EXACT_COST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const store = parsed as Record<string, unknown>;
    const keys: string[] = [];
    if (productId && productId.trim() !== "") keys.push(productId.trim());
    if (Array.isArray(barcodes)) {
      for (const b of barcodes) {
        const code = b?.barcode?.trim();
        if (code) keys.push(`barcode:${code}`);
      }
    }
    if (reference && reference.trim() !== "") keys.push(`ref:${reference.trim()}`);
    for (const k of keys) {
      const val = store[k];
      if (typeof val === "string" && val.trim() !== "") {
        return normalizeCostInput(val.trim());
      }
    }
    return null;
  } catch {
    return null;
  }
}

function syncExactCostLocal(productId: string, rawCost: string): void {
  if (!productId || typeof window === "undefined") return;
  try {
    const raw = window.localStorage?.getItem(EXACT_COST_STORAGE_KEY);
    const current = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const next: Record<string, string> = {};
    if (current && typeof current === "object") {
      for (const [k, v] of Object.entries(current)) {
        if (typeof v === "string" && v.trim() !== "") next[k] = v.trim();
      }
    }
    const cleaned = normalizeCostInput(rawCost).trim();
    if (cleaned === "" || cleaned === ".") {
      delete next[productId];
    } else {
      next[productId] = cleaned;
    }
    window.localStorage?.setItem(EXACT_COST_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("dzpos:exact-cost-updated", { detail: next }));
  } catch {
    // ignore storage errors
  }
}

function parseWholeOrDecimalPrice(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (raw === null || raw === undefined) return null;
  const normalized = normalizeCostInput(String(raw)).trim();
  if (!normalized || normalized === ".") return null;

  const parsed = Number.parseFloat(normalized);
  if (Number.isFinite(parsed)) {
    return parsed;
  }

  const fallback = parseAmount(normalized);
  return typeof fallback === "number" && Number.isFinite(fallback) ? fallback : null;
}

function majorToMinorUnits(majorAmount: number): number {
  return Math.round(majorAmount * 100);
}

function minorToMajorUnits(minorAmount: number): number {
  return Number((minorAmount / 100).toFixed(2));
}

function formatSellPriceForInput(raw: unknown, fallbackUnitPriceMinor?: number): string {
  if (raw === null || raw === undefined || String(raw).trim() === "") return "";
  const num = parseWholeOrDecimalPrice(raw);
  if (num !== null) {
    return minorToMajorUnits(num).toFixed(2);
  }
  if (typeof fallbackUnitPriceMinor === "number" && Number.isFinite(fallbackUnitPriceMinor)) {
    return minorToMajorUnits(fallbackUnitPriceMinor).toFixed(2);
  }
  return normalizeDigitsAndDecimal(String(raw));
}

function getSellPriceValue(p: Product, fallbackUnitPrice?: number): string {
  const rec = p as unknown as Record<string, unknown>;
  const val = rec.sellPrice ?? rec.sell_price ?? rec.price ?? "";
  return formatSellPriceForInput(val, fallbackUnitPrice);
}

function getCostPriceValue(p: Product): string {
  const exact = readExactCost(p.id, p.barcodes, p.reference);
  if (exact !== null) {
    return exact;
  }
  const rec = p as unknown as Record<string, unknown>;
  const val = rec.costPrice ?? rec.cost_price ?? rec.purchasePrice ?? rec.purchase_price ?? "";
  if (val === null || val === undefined || String(val).trim() === "") return "";
  const num = parseWholeOrDecimalPrice(val);
  if (num === null) return normalizeCostInput(String(val));
  return String(num / 100);
}

function isPhysicalCtrlE(e: KeyboardEvent): boolean {
  if (!e.ctrlKey || e.altKey || e.metaKey) return false;
  if (e.code === "KeyE" || e.keyCode === 69) return true;
  const k = e.key;
  return k === "e" || k === "E" || k === "ث";
}

function QuickEditRenderer({ host, slot }: PluginSlotViewProps) {
  const queryClient = useQueryClient();
  const lines = useCart((s) => s.lines);
  const selected = useCart((s) => s.selected);
  const findByCode = useFindByCode();

  const [inSaleScreen, setInSaleScreen] = useState<boolean>(() => isSaleScreenRoute());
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
  const openRef = useRef(open);
  openRef.current = open;

  const isAllowedSlot = slot === "pos.topbar" && inSaleScreen;

  useEffect(() => {
    const syncRoute = () => {
      const next = isSaleScreenRoute();
      setInSaleScreen(next);
      if (!next) {
        setOpen(false);
        setConfirmOpen(false);
        setPickerOpen(false);
      }
    };

    syncRoute();
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  const hasSelectedCartProduct =
    selected !== null &&
    selected >= 0 &&
    Boolean(lines[selected]?.line.productId);

  const focusBarcodeSoon = useCallback(() => {
    window.setTimeout(() => {
      barcodeRef.current?.focus();
      barcodeRef.current?.select();
    }, 45);
  }, []);

  const focusSellSoon = useCallback(() => {
    window.setTimeout(() => {
      sellRef.current?.focus();
      sellRef.current?.select();
    }, 45);
  }, []);

  const applyLoadedProduct = useCallback(
    (
      full: Product,
      linkedCartIndex: number | null,
      focusTarget: "barcode" | "sell" = "sell",
      fallbackUnitPrice?: number,
    ) => {
      setProduct(full);
      setCartIndex(linkedCartIndex);
      setSell(getSellPriceValue(full, fallbackUnitPrice));
      setCost(getCostPriceValue(full));
      setConfirmOpen(false);
      setPickerOpen(false);
      if (focusTarget === "barcode") {
        focusBarcodeSoon();
      } else {
        focusSellSoon();
      }
    },
    [focusBarcodeSoon, focusSellSoon],
  );

  const loadProductById = useCallback(
    async (
      productId: string,
      linkedCartIndex: number | null,
      focusTarget: "barcode" | "sell" = "sell",
      fallbackUnitPrice?: number,
    ) => {
      setLoading(true);
      try {
        const full = await commands.productsGet(productId);
        applyLoadedProduct(full, linkedCartIndex, focusTarget, fallbackUnitPrice);
      } catch (err) {
        host.notify(err instanceof Error ? err.message : "تعذر جلب بيانات المنتج", "error");
        focusBarcodeSoon();
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedProduct, focusBarcodeSoon, host],
  );

  const openDialog = useCallback(() => {
    if (!isAllowedSlot) return;
    setConfirmOpen(false);
    setPickerOpen(false);
    setBarcode("");
    setSearchQuery("");
    setSearchResults([]);
    setProduct(null);
    setCartIndex(null);

    const cartState = useCart.getState();
    const idx = cartState.selected ?? -1;
    const line = idx >= 0 ? cartState.lines[idx] : undefined;
    setOpen(true);
    focusBarcodeSoon();

    if (line?.line.productId) {
      const unitPrice =
        typeof line.line.unitPrice === "number" && Number.isFinite(line.line.unitPrice)
          ? line.line.unitPrice
          : undefined;
      void loadProductById(line.line.productId, idx, "barcode", unitPrice);
    }
  }, [focusBarcodeSoon, isAllowedSlot, loadProductById]);

  const openDialogRef = useRef(openDialog);
  openDialogRef.current = openDialog;

  // Global physical shortcut: Ctrl+E only works inside SaleScreen
  useEffect(() => {
    if (!isAllowedSlot) return;

    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (!isSaleScreenRoute()) return;
      if (!isPhysicalCtrlE(e)) return;
      if (e.repeat) return;

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      if (openRef.current) {
        focusBarcodeSoon();
        return;
      }

      openDialogRef.current();
    };

    window.addEventListener("keydown", onGlobalKeyDown, { capture: true });
    document.addEventListener("keydown", onGlobalKeyDown, { capture: true });
    return () => {
      window.removeEventListener("keydown", onGlobalKeyDown, { capture: true });
      document.removeEventListener("keydown", onGlobalKeyDown, { capture: true });
    };
  }, [focusBarcodeSoon, isAllowedSlot]);

  const loadByBarcode = useCallback(
    async (overrideCode?: string) => {
      const code = normalizeDigitsAndDecimal(overrideCode ?? barcode).trim();
      if (!code || loading) return;
      setLoading(true);
      try {
        const hit = await findByCode.mutateAsync(code);
        if (!hit) {
          host.notify(`لم يتم العثور على منتج بالباركود: ${code}`, "error");
          focusBarcodeSoon();
          return;
        }
        const matchingCartIdx = lines.findIndex((l) => l.line.productId === hit.product.id);
        const full = await commands.productsGet(hit.product.id);
        applyLoadedProduct(full, matchingCartIdx >= 0 ? matchingCartIdx : null, "sell");
      } catch (err) {
        host.notify(err instanceof Error ? err.message : "حدث خطأ أثناء البحث بالباركود", "error");
        focusBarcodeSoon();
      } finally {
        setLoading(false);
      }
    },
    [applyLoadedProduct, barcode, findByCode, focusBarcodeSoon, host, lines, loading],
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
    const newSellMajor = parseWholeOrDecimalPrice(sell);
    const cleanedCost = normalizeCostInput(cost);
    const newCostMajor = parseWholeOrDecimalPrice(cleanedCost);

    if (newSellMajor === null || newSellMajor < 0) {
      host.notify("أدخل سعر بيع صحيحاً", "error");
      sellRef.current?.focus();
      return;
    }
    if (newCostMajor === null || newCostMajor < 0) {
      host.notify("أدخل سعر شراء/تكلفة صحيحاً", "error");
      costRef.current?.focus();
      return;
    }

    const sellMinor = majorToMinorUnits(newSellMajor);
    const costMinor = majorToMinorUnits(newCostMajor);

    setSaving(true);
    try {
      syncExactCostLocal(product.id, cleanedCost);

      const currentLines = useCart.getState().lines;
      if (cartIndex !== null && currentLines[cartIndex]?.line.productId === product.id) {
        useCart.getState().setUnitPrice(cartIndex, sellMinor);
      } else {
        currentLines.forEach((item, idx) => {
          if (item.line.productId === product.id) {
            useCart.getState().setUnitPrice(idx, sellMinor);
          }
        });
      }

      const rec = product as unknown as Record<string, unknown>;
      const input = {
        ...(product as unknown as ProductInput),
        sellPrice: sellMinor,
        costPrice: costMinor,
        ...(typeof rec.purchasePrice === "number" ? { purchasePrice: costMinor } : {}),
      } as ProductInput;

      await commands.productsUpdate(product.id, input);
      void queryClient.invalidateQueries({ queryKey: ["products"] });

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
      const newSell = parseWholeOrDecimalPrice(sell);
      const newCost = parseWholeOrDecimalPrice(cost);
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

  const handleCycleTab = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Tab") return;
    e.preventDefault();
    e.stopPropagation();

    const ring: HTMLInputElement[] = [];
    if (barcodeRef.current && !barcodeRef.current.disabled) ring.push(barcodeRef.current);
    if (sellRef.current && !sellRef.current.disabled) ring.push(sellRef.current);
    if (costRef.current && !costRef.current.disabled) ring.push(costRef.current);

    if (ring.length === 0) return;

    const currentIdx = ring.indexOf(e.currentTarget);
    if (currentIdx === -1) {
      const first = ring[0];
      if (!first) return;
      first.focus();
      first.select();
      return;
    }

    const step = e.shiftKey ? -1 : 1;
    const nextIdx = (currentIdx + step + ring.length) % ring.length;
    const target = ring[nextIdx];
    if (!target) return;
    target.focus();
    target.select();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (confirmOpen) {
          setConfirmOpen(false);
          focusBarcodeSoon();
        } else if (pickerOpen) {
          setPickerOpen(false);
          focusBarcodeSoon();
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmOpen, focusBarcodeSoon, open, pickerOpen]);

  if (!isAllowedSlot) return null;

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        title="تغيير منتج سريع (Ctrl+E)"
        className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded bg-amber-400 px-2.5 text-xs font-bold text-slate-950 shadow-xs hover:bg-amber-300"
      >
        <Edit3 aria-hidden className="size-3.5" />
        <span>تغيير منتج سريع</span>
        <kbd
          dir="ltr"
          className="rounded bg-slate-950/15 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-slate-950"
        >
          Ctrl+E
        </kbd>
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
                    autoFocus
                    value={barcode}
                    onChange={(e) => {
                      setBarcode(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Tab") {
                        handleCycleTab(e);
                        return;
                      }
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
                  tabIndex={-1}
                  disabled={loading || saving}
                  onClick={() => void loadByBarcode()}
                  className="h-9 shrink-0 gap-1.5 px-3 text-xs font-bold"
                >
                  <Search aria-hidden className="size-3.5" />
                  <span>بحث</span>
                </Button>
              </div>
            </div>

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
                    setSell(normalizeCostInput(e.target.value));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      handleCycleTab(e);
                      return;
                    }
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
                    setCost(normalizeCostInput(e.target.value));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      handleCycleTab(e);
                      return;
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveTrigger();
                    }
                  }}
                  placeholder="0.00"
                  className={cn(
                    "h-10 rounded-lg border border-line bg-surface-2 px-3 font-mono text-sm font-bold tabular-nums text-ink focus:border-brand focus:outline-none",
                    !product && "opacity-60",
                  )}
                />
              </label>
            </div>

            {!hasSelectedCartProduct ? (
              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  tabIndex={-1}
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
                        tabIndex={-1}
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
                              tabIndex={-1}
                              onClick={() =>
                                void loadProductById(
                                  hit.id,
                                  matchingCartIdx >= 0 ? matchingCartIdx : null,
                                  "sell",
                                )
                              }
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-xs hover:bg-surface-2"
                            >
                              <span className="truncate font-bold text-ink">
                                {localizedName(hit, "ar")}
                              </span>
                              <span className="shrink-0 font-semibold text-ink-2" dir="ltr">
                                {formatSellPriceForInput(hit.sellPrice)}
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
                tabIndex={-1}
                disabled={saving}
                onClick={() => setOpen(false)}
                className="h-9 px-3 text-xs font-bold"
              >
                إغلاق
              </Button>
              <Button
                type="submit"
                tabIndex={-1}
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
  version: "1.6.4",
  author: "إضافة داخلية",
  description: "تعديل سريع لسعر البيع والتكلفة والمنتج في شاشة البيع",
  defaultEnabled: false,
  requiredPermission: QUICK_PRODUCT_EDIT_PERMISSION as any,
  slots: ["pos.topbar"],
  defaultSettings: {},
  slotRenderers: { "pos.topbar": QuickEditRenderer },
};

export default quickProductEditPlugin;
