import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { NumericInput } from "@/components/numeric-input";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { useCategories, useTaxRates } from "@/lib/ipc/catalog";
import { useBulkEdit } from "@/lib/ipc/product-extras";
import { useRestoreProduct } from "@/lib/ipc/products";
import type { BulkEdit } from "@/lib/ipc/types";
import { localizedName } from "@/lib/names";
import { parseQtyOrZero } from "@/lib/numeric";
import { useErrorText } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";

type TillChoice = "" | "yes" | "no";

const POS_AVAILABILITY_STORAGE_KEY = "dzpos.products.pos_availability.v1";

function syncBulkPosAvailability(productIds: readonly string[], availableAtTill: boolean): void {
  if (productIds.length === 0) return;
  try {
    const raw = window.localStorage?.getItem(POS_AVAILABILITY_STORAGE_KEY);
    const current = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const next: Record<string, boolean> = {};
    if (current && typeof current === "object") {
      for (const [k, v] of Object.entries(current)) {
        if (typeof v === "boolean") next[k] = v;
      }
    }
    for (const id of productIds) {
      if (id) next[id] = availableAtTill;
    }
    window.localStorage?.setItem(POS_AVAILABILITY_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent("dzpos:pos-availability-updated", { detail: next }));
  } catch {
    // ignore storage errors
  }
}

/**
 * PRD-066/070: one change on every selected product — the category, the VAT rate, whether it is
 * shown in the POS grid, the minimum stock. When changing POS visibility ("yes" / "no"), we only
 * update the POS grid visibility store (`dzpos.products.pos_availability.v1`) and keep
 * `availableAtTill: null` in `BulkEdit` so products remain sellable at the till without being
 * blocked or showing the "not available at POS" warning.
 */
export function BulkEditDialog({ productIds, onClose }: { productIds: string[]; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const categories = (useCategories().data ?? []).filter((c) => !c.archived);
  const rates = (useTaxRates().data ?? []).filter((r) => r.active);
  const edit = useBulkEdit();
  const restore = useRestoreProduct();
  const [restoring, setRestoring] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [taxRateId, setTaxRateId] = useState("");
  const [till, setTill] = useState<TillChoice>("");
  const [minStock, setMinStock] = useState("");
  const [invalidMin, setInvalidMin] = useState(false);
  const nothing = categoryId === "" && taxRateId === "" && till === "" && minStock.trim() === "";

  const restoreSelected = async () => {
    if (productIds.length === 0 || restoring) return;
    setRestoring(true);
    try {
      for (const productId of productIds) {
        await restore.mutateAsync(productId);
      }
      syncBulkPosAvailability(productIds, true);
      toast.success(
        t("products:bulkEdit.restored", {
          defaultValue: "تمت إعادة تفعيل البيع لـ {{count}} صنف",
          count: productIds.length,
        }),
      );
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setRestoring(false);
    }
  };

  const save = () => {
    const min = minStock.trim() === "" ? null : parseQtyOrZero(minStock, 3);
    setInvalidMin(minStock.trim() !== "" && min === null);
    if (minStock.trim() !== "" && min === null) return;

    const hasBackendChanges = categoryId !== "" || taxRateId !== "" || min !== null;
    const applyGridVisibility = () => {
      if (till === "yes" || till === "no") {
        syncBulkPosAvailability(productIds, till === "yes");
      }
      toast.success(t("products:bulkEdit.saved", { count: productIds.length }));
      onClose();
    };

    if (!hasBackendChanges) {
      applyGridVisibility();
      return;
    }

    const edits: BulkEdit[] = productIds.map((productId) => ({
      productId,
      sellPrice: null,
      costPrice: null,
      minStock: min,
      categoryId: categoryId === "" ? null : categoryId,
      taxRateId: taxRateId === "" ? null : taxRateId,
      availableAtTill: null,
    }));
    edit.mutate(edits, {
      onSuccess: () => {
        applyGridVisibility();
      },
    });
  };

  const unchanged = <option value="">{t("products:bulkEdit.unchanged")}</option>;
  return (
    <Dialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t("products:bulkEdit.title")}
      description={t("products:bulkEdit.hint")}
      footer={
        <>
          <Button
            variant="outline"
            disabled={productIds.length === 0 || restoring || edit.isPending}
            onClick={() => void restoreSelected()}
          >
            {t("products:bulkEdit.restoreSelected", {
              defaultValue: "إعادة تفعيل البيع للمحدد",
            })}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" disabled={nothing || edit.isPending || restoring} onClick={save}>
            {t("products:bulkEdit.save")}
          </Button>
        </>
      }
    >
      <p className="font-semibold">{t("products:bulkPrice.selected", { count: productIds.length })}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="bulk-edit-category" label={t("products:fields.category")}>
          <NativeSelect
            id="bulk-edit-category"
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            {unchanged}
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {localizedName(c, lang)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="bulk-edit-rate" label={t("products:fields.taxRate")}>
          <NativeSelect id="bulk-edit-rate" value={taxRateId} onChange={(e) => setTaxRateId(e.target.value)}>
            {unchanged}
            {rates.map((r) => (
              <option key={r.id} value={r.id}>
                {localizedName(r, lang)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="bulk-edit-till" label={t("products:fields.availableAtTill")}>
          <NativeSelect
            id="bulk-edit-till"
            value={till}
            onChange={(e) => setTill(e.target.value as TillChoice)}
          >
            {unchanged}
            <option value="yes">{t("products:bulkEdit.yes")}</option>
            <option value="no">{t("products:bulkEdit.no")}</option>
          </NativeSelect>
        </Field>
        <Field
          id="bulk-edit-min"
          label={t("products:fields.minStock")}
          hint={t("products:bulkEdit.minStockHint")}
          error={invalidMin ? t("validation:qtyFormat") : undefined}
        >
          <NumericInput
            id="bulk-edit-min"
            kind="qty"
            aria-invalid={invalidMin}
            value={minStock}
            onValueChange={setMinStock}
          />
        </Field>
      </div>
      {edit.error ? (
        <p role="alert" className="text-danger">
          {errorText(edit.error)}
        </p>
      ) : null}
    </Dialog>
  );
}
