import { useQueryClient } from "@tanstack/react-query";
import { Edit3 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useCart } from "@/features/pos/cart-store";
import { commands } from "@/lib/ipc/client";
import type { Product, ProductInput } from "@/lib/ipc/types";
import { useFindByCode } from "@/lib/ipc/products";
import { localizedName } from "@/lib/names";
import { parseAmount } from "@/lib/numeric";
import type { PluginDefinition, PluginSlotViewProps } from "./types";

export const QUICK_PRODUCT_EDIT_PLUGIN_ID = "internal.pos.quick_product_edit";

function QuickEditRenderer({ host }: PluginSlotViewProps) {
  const queryClient = useQueryClient();
  const lines = useCart((s) => s.lines);
  const selected = useCart((s) => s.selected);
  const findByCode = useFindByCode();
  const [open, setOpen] = useState(false);
  const [barcode, setBarcode] = useState("");
  const [product, setProduct] = useState<Product | null>(null);
  const [cartIndex, setCartIndex] = useState<number | null>(null);
  const [sell, setSell] = useState("");
  const [cost, setCost] = useState("");
  const [confirm, setConfirm] = useState(false);
  const sellRef = useRef<HTMLInputElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  const loadFromCart = () => {
    const idx = selected ?? -1;
    const line = idx >= 0 ? lines[idx] : undefined;
    if (!line?.line.productId) return false;
    void commands.productsGet(line.line.productId).then((p) => {
      setProduct(p);
      setCartIndex(idx);
      setSell(String((p as any).sellPrice ?? ""));
      setCost(String((p as any).costPrice ?? (p as any).purchasePrice ?? ""));
      setOpen(true);
    });
    return true;
  };

  const openDialog = () => {
    setConfirm(false);
    setBarcode("");
    setProduct(null);
    setCartIndex(null);
    if (!loadFromCart()) setOpen(true);
  };

  const loadByBarcode = async () => {
    const hit = await findByCode.mutateAsync(barcode.trim());
    if (!hit) {
      host.notify("لم يتم العثور على منتج بهذا الباركود", "error");
      return;
    }
    const full = await commands.productsGet(hit.product.id);
    setProduct(full);
    setCartIndex(null);
    setSell(String((full as any).sellPrice ?? ""));
    setCost(String((full as any).costPrice ?? (full as any).purchasePrice ?? ""));
    setTimeout(() => sellRef.current?.select(), 30);
  };

  const save = async () => {
    if (!product) return;
    const newSell = parseAmount(sell);
    const newCost = parseAmount(cost);
    if (newSell === null || newCost === null) {
      host.notify("اكتب سعر بيع وتكلفة صح", "error");
      return;
    }
    if (!confirm) {
      setConfirm(true);
      setTimeout(() => yesRef.current?.focus(), 30);
      return;
    }
    const input = {
      ...(product as unknown as ProductInput),
      sellPrice: newSell,
      costPrice: newCost,
    } as ProductInput;
    await commands.productsUpdate(product.id, input);
    await queryClient.invalidateQueries({ queryKey: ["products"] });
    if (cartIndex !== null) {
      useCart.getState().setUnitPrice(cartIndex, newSell);
    }
    host.notify(`تم تعديل ${localizedName(product, "ar")}`, "success");
    setOpen(false);
    setConfirm(false);
  };

  return (
    <>
      <Button
        type="button"
        onClick={openDialog}
        className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-bold"
      >
        <Edit3 className="size-4" />
        تعديل سريع للمنتج
      </Button>
      {open ? (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setOpen(false);
          }}
          title="تعديل سريع للمنتج"
          description={product ? localizedName(product, "ar") : "اختر منتج من الإيصال أو بالباركود"}
        >
          <div className="flex flex-col gap-3">
            {!product ? (
              <div className="flex gap-2">
                <input
                  autoFocus
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void loadByBarcode();
                  }}
                  placeholder="امسح باركود أو اكتب يدوي + Enter"
                  className="h-9 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-sm font-bold"
                />
                <Button onClick={() => void loadByBarcode()}>اختيار منتج</Button>
              </div>
            ) : (
              <>
                <label className="flex flex-col gap-1 text-sm font-bold">
                  سعر البيع
                  <input
                    ref={sellRef}
                    value={sell}
                    onChange={(e) => setSell(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void save();
                    }}
                    className="h-9 rounded-lg border border-line bg-surface-2 px-2"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm font-bold">
                  سعر التكلفة
                  <input
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void save();
                    }}
                    className="h-9 rounded-lg border border-line bg-surface-2 px-2"
                  />
                </label>
                {!confirm ? (
                  <Button onClick={() => void save()}>حفظ (Enter)</Button>
                ) : (
                  <div className="flex items-center justify-between rounded-lg bg-surface-2 p-2 text-sm font-bold">
                    <span>هل تريد تغيير السعر؟</span>
                    <div className="flex gap-2">
                      <Button ref={yesRef} onClick={() => void save()}>
                        نعم
                      </Button>
                      <Button variant="outline" onClick={() => setConfirm(false)}>
                        لا
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </Dialog>
      ) : null}
    </>
  );
}

export const quickProductEditPlugin: PluginDefinition = {
  id: QUICK_PRODUCT_EDIT_PLUGIN_ID,
  name: "تعديل سريع للمنتج",
  version: "1.1.0",
  author: "إضافة داخلية",
  description: "تعديل سعر البيع والتكلفة من شاشة البيع للمنتج المظلل أو بالباركود، ويتعدل في الإيصال وفي المخزن.",
  defaultEnabled: false,
  requiredPermission: "products.update" as any,
  slots: ["pos.topbar"],
  defaultSettings: { requireConfirmation: true },
  slotRenderers: { "pos.topbar": QuickEditRenderer },
};

export default quickProductEditPlugin;
