import { useQueryClient } from "@tanstack/react-query";
import { Eraser, History, Trash2 } from "lucide-react";
import { Suspense, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { NumericInput } from "@/components/numeric-input";
import { ScanInput } from "@/components/scan-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { JewelTab } from "@/features/jewellery/JewelTab";
import { MedicineTab, VariantGrid } from "@/features/packs/pack-screens";
import { EntityHistoryDialog } from "@/features/settings/EntityHistoryDialog";
import { ProductWholesale } from "@/features/wholesale/ProductWholesale";
import { formatAmountInput } from "@/lib/format";
import { useCategories, usePriceLevels, useTaxRates, useUnits } from "@/lib/ipc/catalog";
import { toAppError } from "@/lib/ipc/client";
import { useScaleItems, useSetScaleItem } from "@/lib/ipc/labels";
import { useTillLink } from "@/lib/ipc/lan";
import { usePackState } from "@/lib/ipc/pack-state";
import {
  useArchiveProduct,
  useCreateProduct,
  useDuplicateProduct,
  useRestoreProduct,
  useUpdateProduct,
} from "@/lib/ipc/products";
import { useAdjustStock, useStockLevels } from "@/lib/ipc/stock";
import type { Category, PriceLevel, Product, Session, TaxRate, Unit } from "@/lib/ipc/types";
import { localizedName } from "@/lib/names";
import { parseAmount } from "@/lib/numeric";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { cn } from "@/lib/utils";
import {
  EDITABLE_KINDS,
  type ProductForm,
  canEditKind,
  emptyForm,
  productResolver,
  toForm,
  toInput,
} from "./product-form";
import { PriceBreaksEditor } from "./PriceBreaksEditor";
import { PriceHelper } from "./PriceHelper";
import { ProductExtrasPanel } from "./ProductExtrasPanel";
import { ProductPhoto } from "./ProductPhoto";
import { SCALE_FIELDS, ScaleFields, type ScaleDraft, scaleDraft, scaleInput } from "./ScaleFields";
import { StockPanel } from "./StockPanel";
import { VariantsDialog, VariantsPanel } from "./VariantsDialog";

type Tab = "product" | "stock" | "extras" | "breaks" | "variants" | "jewel" | "medicine" | "grid";

const POS_AVAILABILITY_STORAGE_KEY = "dzpos.products.pos_availability.v1";
const EXACT_COST_STORAGE_KEY = "dzpos.products.exact_cost.v1";

function normalizeCostInput(raw: string): string {
  const cleaned = raw.replace(/،/g, ".").replace(/,/g, ".").replace(/[^0-9.]/g, "");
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
  if (!productId) return;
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

function syncPosAvailabilityLocal(productId: string, availableAtTill: boolean): void {
  if (!productId) return;
  try {
    const raw = window.localStorage?.getItem(POS_AVAILABILITY_STORAGE_KEY);
    const current = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const next: Record<string, boolean> = {};
    if (current && typeof current === "object") {
      for (const [k, v] of Object.entries(current)) {
        if (typeof v === "boolean") next[k] = v;
      }
    }
    next[productId] = availableAtTill;
    window.localStorage?.setItem(POS_AVAILABILITY_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("dzpos:pos-availability-updated", { detail: next }));
  } catch {
    // ignore storage errors
  }
}

function parseExactDecimalForHelper(raw: string): number | null {
  const cleaned = normalizeCostInput(raw).trim();
  if (!cleaned || cleaned === ".") return null;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : parseAmount(raw);
}

/** Loads the lists the form needs first, so its default unit and VAT rate are real ones. */
export function ProductDialog({
  product,
  session,
  onClose,
}: {
  product: Product | null;
  session: Session;
  onClose: () => void;
}) {
  const units = useUnits();
  const rates = useTaxRates();
  const categories = useCategories();
  const levels = usePriceLevels();
  if (!units.data || !rates.data || !categories.data || !levels.data) return null;
  return (
    <ProductEditor
      product={product}
      session={session}
      onClose={onClose}
      units={units.data.filter((u) => !u.archived)}
      rates={rates.data.filter((r) => r.active)}
      categories={categories.data.filter((c) => !c.archived)}
      levels={levels.data.filter((l) => !l.isDefault && !l.archived)}
    />
  );
}

function ProductEditor({
  product,
  session,
  onClose,
  units,
  rates,
  categories,
  levels,
}: {
  product: Product | null;
  session: Session;
  onClose: () => void;
  units: Unit[];
  rates: TaxRate[];
  categories: Category[];
  levels: PriceLevel[];
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const archive = useArchiveProduct();
  const deleteCurrent = useArchiveProduct();
  const restore = useRestoreProduct();
  const duplicate = useDuplicateProduct();
  const setScale = useSetScaleItem();
  const adjustStock = useAdjustStock();
  const stockLevels = useStockLevels(product?.id ?? null);
  const till = useTillLink();
  const [tab, setTab] = useState<Tab>("product");
  const [scale, setScaleEdit] = useState<ScaleDraft | null>(null);
  const [history, setHistory] = useState(false);
  const [matrix, setMatrix] = useState(false);
  const [zeroingStock, setZeroingStock] = useState(false);
  const can = (p: Session["permissions"][number]) => session.permissions.includes(p);
  const seesCosts = can("reports.profit");
  const editable = can("products.edit");
  const canAdjustStock = can("stock.adjust");
  const pricesLocked = product !== null && !can("products.price");
  const defaultRate = rates.find((r) => r.rateBp === 1_900)?.id ?? rates[0]?.id ?? "";
  const initialValues: ProductForm = product
    ? (() => {
        const base = toForm(product, lang);
        const exactCost = readExactCost(product.id, product.barcodes, product.reference);
        return exactCost !== null ? { ...base, costPrice: exactCost } : base;
      })()
    : emptyForm(units[0]?.id ?? "", defaultRate);
  const { register, control, handleSubmit, formState, setValue } = useForm<ProductForm>({
    resolver: productResolver,
    defaultValues: initialValues,
  });
  const [typedPrice, typedCost, taxRateId, typedPlu] = useWatch({
    control,
    name: ["sellPrice", "costPrice", "taxRateId", "plu"],
  });
  const scaleItems = useScaleItems(product !== null && product.plu !== null);
  const scaleValue = scale ?? scaleDraft(scaleItems.data?.find((item) => item.productId === product?.id));
  const helperCost =
    typedCost.trim() === "" ? (product?.costPrice ?? null) : parseExactDecimalForHelper(typedCost);
  const err = (name: keyof ProductForm) => {
    const message = formState.errors[name]?.message;
    return typeof message === "string" ? t(message) : undefined;
  };
  const levelErr = (levelId: string) => {
    const message = formState.errors.levelPrices?.[levelId]?.message;
    return typeof message === "string" ? t(message) : undefined;
  };
  const submit = handleSubmit((values) => {
    const cleanedCost = normalizeCostInput(values.costPrice ?? "");
    const input = toInput({ ...values, costPrice: cleanedCost }, product);
    if (product) {
      update.mutate(
        { id: product.id, input },
        {
          onSuccess: () => {
            syncPosAvailabilityLocal(product.id, Boolean(values.availableAtTill));
            syncExactCostLocal(product.id, cleanedCost);
            void queryClient.invalidateQueries({ queryKey: ["products"] });
            if (scale !== null && input.plu !== null) {
              setScale.mutate({ productId: product.id, input: scaleInput(scale) }, { onSuccess: onClose });
            } else onClose();
          },
        },
      );
    } else {
      create.mutate(input, {
        onSuccess: (created) => {
          const createdId =
            created && typeof created === "object" && "id" in created && typeof created.id === "string"
              ? created.id
              : "";
          if (createdId) {
            syncPosAvailabilityLocal(createdId, Boolean(values.availableAtTill));
            syncExactCostLocal(createdId, cleanedCost);
          }
          void queryClient.invalidateQueries({ queryKey: ["products"] });
          onClose();
        },
      });
    }
  });
  const title = product ? localizedName(product, lang) : t("products:dialog.new");

  const handleZeroCurrentStock = async () => {
    if (!product || zeroingStock || adjustStock.isPending) return;
    const confirmed = window.confirm(`هل أنت متأكد من تصفير رصيد المخزون للصنف "${title}"؟`);
    if (!confirmed) return;

    setZeroingStock(true);
    try {
      const levelsList = stockLevels.data ?? [];
      const nonZero = levelsList.filter((l) => l.qty !== 0);

      if (nonZero.length > 0) {
        for (const lvl of nonZero) {
          await new Promise<void>((resolve, reject) => {
            adjustStock.mutate(
              {
                productId: product.id,
                locationId: lvl.locationId,
                qtyDelta: -lvl.qty,
                reason: "correction",
                unitCost: null,
                note: "تصفير رصيد المنتج",
              },
              {
                onSuccess: () => resolve(),
                onError: (e) => reject(e),
              },
            );
          });
        }
      } else if (typeof (product as unknown as { stock?: number }).stock === "number") {
        const fallbackStock = (product as unknown as { stock: number }).stock;
        if (fallbackStock !== 0) {
          await new Promise<void>((resolve, reject) => {
            adjustStock.mutate(
              {
                productId: product.id,
                locationId: null,
                qtyDelta: -fallbackStock,
                reason: "correction",
                unitCost: null,
                note: "تصفير رصيد المنتج",
              },
              {
                onSuccess: () => resolve(),
                onError: (e) => reject(e),
              },
            );
          });
        }
      }

      deleteCurrent.reset();
      archive.reset();
      toast.success(`تم تصفير رصيد الصنف "${title}" بنجاح`);
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setZeroingStock(false);
    }
  };

  const handleDeleteProduct = () => {
    if (!product || deleteCurrent.isPending) return;
    const confirmed = window.confirm(`هل أنت متأكد من حذف الصنف "${title}"؟`);
    if (!confirmed) return;
    deleteCurrent.mutate(product.id, {
      onSuccess: () => {
        queryClient.setQueriesData({ queryKey: ["products"] }, (oldData: unknown) => {
          if (!oldData) return oldData;
          if (Array.isArray(oldData)) {
            return oldData.filter((item) => (item as { id?: string })?.id !== product.id);
          }
          if (typeof oldData === "object" && "pages" in oldData && Array.isArray((oldData as { pages?: unknown[] }).pages)) {
            const paged = oldData as { pages: unknown[]; pageParams?: unknown[] };
            return {
              ...paged,
              pages: paged.pages.map((page) =>
                Array.isArray(page)
                  ? page.filter((item) => (item as { id?: string })?.id !== product.id)
                  : page,
              ),
            };
          }
          return oldData;
        });
        toast.success(`تم حذف الصنف "${title}"`);
        onClose();
      },
    });
  };

  const modules = usePackState().data?.modules ?? [];
  const jewellery = modules.includes("jewellery");
  const tabs: Tab[] =
    product === null
      ? []
      : [
          "product",
          "stock",
          "extras",
          "breaks",
          ...(product.kind === "variant_parent" ? ["variants" as const] : []),
          ...(jewellery && (product.kind === "simple" || product.kind === "variant")
            ? ["jewel" as const]
            : []),
          ...(modules.includes("pharmacy") ? ["medicine" as const] : []),
          ...(product.kind === "variant_parent" && modules.includes("variant_grid") ? ["grid" as const] : []),
        ];
  const tabLabel = (k: Tab) =>
    k === "jewel"
      ? t("jewellery:tab.title")
      : k === "medicine"
        ? t("pharmacy:tab")
        : k === "grid"
          ? t("products:variantGrid.tab")
          : t(`products:dialog.tabs.${k}`);
  const scaleField = SCALE_FIELDS.some((f) => f === toAppError(setScale.error).field);
  const error =
    create.error ??
    update.error ??
    archive.error ??
    deleteCurrent.error ??
    restore.error ??
    duplicate.error ??
    adjustStock.error ??
    (scaleField ? null : setScale.error);
  return (
    <>
      <Dialog
        open={!history && !matrix}
        size="lg"
        onOpenChange={(open) => (open ? undefined : onClose())}
        title={title}
        footer={
          editable && tab === "product" ? (
            <>
              {product && can("audit.view") ? (
                <Button variant="ghost" onClick={() => setHistory(true)}>
                  <History aria-hidden />
                  {t("products:dialog.history")}
                </Button>
              ) : null}
              {product && canAdjustStock ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={zeroingStock || adjustStock.isPending}
                  onClick={() => void handleZeroCurrentStock()}
                >
                  <Eraser aria-hidden />
                  تصفير رصيد هذا المنتج
                </Button>
              ) : null}
              {product ? (
                product.archived ? (
                  <Button
                    variant="outline"
                    onClick={() => restore.mutate(product.id, { onSuccess: onClose })}
                  >
                    {t("products:dialog.restore")}
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      onClick={() => duplicate.mutate(product.id, { onSuccess: onClose })}
                    >
                      {t("products:dialog.duplicate")}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => archive.mutate(product.id, { onSuccess: onClose })}
                    >
                      {t("products:dialog.archive")}
                    </Button>
                    <Button
                      variant="danger"
                      disabled={deleteCurrent.isPending}
                      onClick={handleDeleteProduct}
                    >
                      <Trash2 aria-hidden />
                      حذف
                    </Button>
                  </>
                )
              ) : null}
              <Button
                type="submit"
                form="product-form"
                variant="primary"
                disabled={create.isPending || update.isPending || setScale.isPending}
              >
                {t("products:dialog.save")}
              </Button>
            </>
          ) : undefined
        }
      >
        {product ? (
          <div role="tablist" className="flex flex-wrap gap-2">
            {tabs.map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={cn(
                  "min-h-11 rounded-control px-4 font-semibold",
                  tab === k ? "bg-brand-soft" : "text-ink-2",
                )}
              >
                {tabLabel(k)}
              </button>
            ))}
          </div>
        ) : null}
        {product && tab !== "product" ? (
          <OtherTab
            tab={tab}
            product={product}
            session={session}
            editable={editable}
            onMatrix={() => setMatrix(true)}
          />
        ) : (
          <form
            id="product-form"
            noValidate
            onSubmit={(e) => void submit(e)}
            className="grid gap-4 sm:grid-cols-2"
          >
            <fieldset disabled={!editable} className="contents">
              <Field id="p-nameFr" label={t("products:fields.nameFr")} error={err("nameFr")}>
                <Input id="p-nameFr" lang="fr" {...register("nameFr")} />
              </Field>
              <Field id="p-nameAr" label={t("products:fields.nameAr")} error={err("nameAr")}>
                <Input id="p-nameAr" dir="rtl" lang="ar" {...register("nameAr")} />
              </Field>
              <Field id="p-nameEn" label={t("products:fields.nameEn")} error={err("nameEn")}>
                <Input id="p-nameEn" lang="en" {...register("nameEn")} />
              </Field>
              <Field id="p-reference" label={t("products:fields.reference")} error={err("reference")}>
                <Input id="p-reference" dir="ltr" {...register("reference")} />
              </Field>
              <Field id="p-barcode" label={t("products:fields.barcode")} error={err("barcode")}>
                <ScanInput
                  id="p-barcode"
                  dir="ltr"
                  {...register("barcode")}
                  onScan={(code) => setValue("barcode", code, { shouldDirty: true, shouldValidate: true })}
                />
              </Field>
              <Field id="p-category" label={t("products:fields.category")}>
                <NativeSelect id="p-category" {...register("categoryId")}>
                  <option value="">{t("products:fields.noCategory")}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {localizedName(c, lang)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="p-unit" label={t("products:fields.unit")} error={err("unitId")}>
                <NativeSelect id="p-unit" {...register("unitId")}>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {localizedName(u, lang)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="p-rate" label={t("products:fields.taxRate")} error={err("taxRateId")}>
                <NativeSelect id="p-rate" {...register("taxRateId")}>
                  {rates.map((r) => (
                    <option key={r.id} value={r.id}>
                      {localizedName(r, lang)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field id="p-price" label={t("products:fields.sellPrice")} error={err("sellPrice")}>
                <Controller
                  name="sellPrice"
                  control={control}
                  render={({ field }) => (
                    <NumericInput
                      id="p-price"
                      disabled={pricesLocked}
                      value={field.value}
                      onValueChange={field.onChange}
                    />
                  )}
                />
              </Field>
              {seesCosts ? (
                <Field id="p-cost" label={t("products:fields.costPrice")} error={err("costPrice")}>
                  <Controller
                    name="costPrice"
                    control={control}
                    render={({ field }) => (
                      <Input
                        id="p-cost"
                        type="text"
                        inputMode="decimal"
                        dir="ltr"
                        className="font-mono tabular-nums"
                        value={field.value}
                        onChange={(e) => field.onChange(normalizeCostInput(e.target.value))}
                        onBlur={field.onBlur}
                        name={field.name}
                        ref={field.ref}
                      />
                    )}
                  />
                </Field>
              ) : null}
              {seesCosts && helperCost !== null && helperCost > 0 ? (
                <div className="sm:col-span-2">
                  <PriceHelper
                    cost={helperCost}
                    price={parseAmount(typedPrice)}
                    taxRateId={taxRateId}
                    onUsePrice={
                      pricesLocked
                        ? undefined
                        : (price) =>
                            setValue("sellPrice", formatAmountInput(price, lang), {
                              shouldDirty: true,
                              shouldValidate: true,
                            })
                    }
                  />
                </div>
              ) : null}
              {levels.map((level) => (
                <Field
                  key={level.id}
                  id={`p-level-${level.id}`}
                  label={t("products:fields.levelPrice", { level: localizedName(level, lang) })}
                  optional={t("setup:shop.optional")}
                  error={levelErr(level.id)}
                >
                  <Controller
                    name={`levelPrices.${level.id}`}
                    control={control}
                    defaultValue=""
                    render={({ field }) => (
                      <NumericInput
                        id={`p-level-${level.id}`}
                        disabled={pricesLocked}
                        value={field.value}
                        onValueChange={field.onChange}
                      />
                    )}
                  />
                </Field>
              ))}
              <Field id="p-min" label={t("products:fields.minStock")} error={err("minStock")}>
                <Controller
                  name="minStock"
                  control={control}
                  render={({ field }) => (
                    <NumericInput id="p-min" kind="qty" value={field.value} onValueChange={field.onChange} />
                  )}
                />
              </Field>
              <Field
                id="p-plu"
                label={t("products:fields.plu")}
                error={err("plu")}
                optional={t("setup:shop.optional")}
              >
                <Controller
                  name="plu"
                  control={control}
                  render={({ field }) => (
                    <NumericInput
                      id="p-plu"
                      kind="integer"
                      value={field.value}
                      onValueChange={field.onChange}
                    />
                  )}
                />
              </Field>
              {typedPlu.trim() === "" ? null : product ? (
                <ScaleFields
                  value={scaleValue}
                  onChange={setScaleEdit}
                  error={setScale.error}
                  readOnly={till.isTill}
                />
              ) : (
                <p className="text-sm text-ink-2 sm:col-span-2">{t("products:scale.afterSave")}</p>
              )}
              <Field id="p-kind" label={t("products:fields.kind")}>
                {canEditKind(product) ? (
                  <NativeSelect id="p-kind" {...register("kind")}>
                    {EDITABLE_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`products:kinds.${kind}`)}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  <Input id="p-kind" readOnly value={t(`products:kinds.${product?.kind ?? "simple"}`)} />
                )}
              </Field>
              {(["trackStock", "allowNegativeStock", "isWeighed", "availableAtTill"] as const).map((name) => (
                <Controller
                  key={name}
                  name={name}
                  control={control}
                  render={({ field }) => (
                    <label className="flex items-center gap-3 font-semibold">
                      <Checkbox checked={field.value} onCheckedChange={(v) => field.onChange(v === true)} />
                      {t(`products:fields.${name}`)}
                    </label>
                  )}
                />
              ))}
            </fieldset>
          </form>
        )}
        {product && tab === "product" ? <ProductWholesale product={product} session={session} /> : null}
        {error ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/30 bg-danger-soft px-3 py-2 text-danger"
          >
            <span>{errorText(error)}</span>
            {product && canAdjustStock ? (
              <Button
                type="button"
                variant="outline"
                disabled={zeroingStock || adjustStock.isPending}
                onClick={() => void handleZeroCurrentStock()}
              >
                <Eraser aria-hidden />
                تصفير رصيد هذا المنتج
              </Button>
            ) : null}
          </div>
        ) : null}
      </Dialog>
      {matrix && product ? <VariantsDialog product={product} onClose={() => setMatrix(false)} /> : null}
      {history && product ? (
        <EntityHistoryDialog
          entityType="product"
          entityId={product.id}
          title={title}
          onClose={() => setHistory(false)}
        />
      ) : null}
    </>
  );
}

/** The tabs of an existing product besides its form. */
function OtherTab({
  tab,
  product,
  session,
  editable,
  onMatrix,
}: {
  tab: Exclude<Tab, "product">;
  product: Product;
  session: Session;
  editable: boolean;
  onMatrix: () => void;
}) {
  switch (tab) {
    case "stock":
      return <StockPanel product={product} session={session} />;
    case "extras":
      return (
        <div className="flex flex-col gap-6">
          <ProductPhoto product={product} editable={editable} />
          <ProductExtrasPanel product={product} editable={editable} />
        </div>
      );
    case "breaks":
      return <PriceBreaksEditor product={product} />;
    case "variants":
      return <VariantsPanel product={product} editable={editable} onGenerate={onMatrix} />;
    case "jewel":
      return <JewelTab product={product} editable={editable} />;
    case "medicine":
      return (
        <Suspense fallback={null}>
          <MedicineTab product={product} editable={editable} />
        </Suspense>
      );
    case "grid":
      return (
        <Suspense fallback={null}>
          <VariantGrid parentId={product.id} />
        </Suspense>
      );
  }
}
