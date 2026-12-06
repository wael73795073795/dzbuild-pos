import { useState } from "react";
import {
  FolderOpen,
  Puzzle,
  RefreshCw,
  Save,
  Sparkles,
} from "lucide-react";

interface AddonMock {
  id: string;
  name: string;
  version: string;
  description: string;
  folderPath: string;
  enabled: boolean;
  isNew: boolean;
  settings: Record<string, unknown>;
}

const INITIAL_ADDONS: AddonMock[] = [
  {
    id: "scale-smart-prefix",
    name: "إضافة الموازين والبادئات الذكية",
    version: "1.2.0",
    description: "قراءة أوزان الميزان وتطبيق بادئات الأقسام تلقائياً على شاشة الكاشير.",
    folderPath: "C:\\Users\\Demo\\AppData\\Roaming\\DZBuild POS\\addons\\scale-smart-prefix",
    enabled: true,
    isNew: false,
    settings: {
      prefixes: ["20", "21", "200"],
      autoWeight: true,
      decimalPlaces: 3,
    },
  },
  {
    id: "customer-display-pro",
    name: "شاشة العميل التفاعلية",
    version: "1.0.4",
    description: "عرض ملخص الفاتورة والمنتجات والخصومات على شاشة ثانية للعميل.",
    folderPath: "C:\\Users\\Demo\\AppData\\Roaming\\DZBuild POS\\addons\\customer-display-pro",
    enabled: true,
    isNew: true,
    settings: {
      showWelcomeBanner: true,
      theme: "auto",
    },
  },
  {
    id: "whatsapp-receipt-sender",
    name: "إرسال الإيصالات الفورية",
    version: "0.9.2",
    description: "تجهيز ومشاركة ملخص الفاتورة للعميل بعد إتمام عملية البيع.",
    folderPath: "C:\\Users\\Demo\\AppData\\Roaming\\DZBuild POS\\addons\\whatsapp-receipt-sender",
    enabled: false,
    isNew: false,
    settings: {
      autoPromptAfterSale: false,
      defaultCountryCode: "+20",
    },
  },
];

export function AddonsScreen() {
  const [addons, setAddons] = useState<AddonMock[]>(INITIAL_ADDONS);
  const [message, setMessage] = useState<string>(
    "تم تحميل قائمة الإضافات التجريبية لالتقاط السكرينات بنجاح."
  );
  const [selectedAddonId, setSelectedAddonId] = useState<string | null>(
    INITIAL_ADDONS[0].id
  );
  const [settingsText, setSettingsText] = useState<string>(
    JSON.stringify(INITIAL_ADDONS[0].settings, null, 2)
  );
  const [jsonError, setJsonError] = useState<string | null>(null);

  const selectedAddon =
    addons.find((item) => item.id === selectedAddonId) ?? null;

  const handleSelectAddon = (addon: AddonMock) => {
    setSelectedAddonId(addon.id);
    setSettingsText(JSON.stringify(addon.settings ?? {}, null, 2));
    setJsonError(null);
  };

  const handleToggleEnabled = (addonId: string) => {
    setAddons((prev) =>
      prev.map((item) => {
        if (item.id !== addonId) return item;
        const nextEnabled = !item.enabled;
        setMessage(
          nextEnabled
            ? `تم تفعيل الإضافة "${item.name}".`
            : `تم تعطيل الإضافة "${item.name}".`
        );
        return { ...item, enabled: nextEnabled };
      })
    );
  };

  const handleScan = () => {
    setMessage("تم فحص قائمة الإضافات التجريبية وتحديث حالتها.");
  };

  const handleOpenFolder = () => {
    setMessage(
      "مسار الإضافات التجريبي: C:\\Users\\Demo\\AppData\\Roaming\\DZBuild POS\\addons"
    );
  };

  const handleSaveSettings = () => {
    if (!selectedAddon) return;
    try {
      const parsed = JSON.parse(settingsText) as Record<string, unknown>;
      setJsonError(null);
      setAddons((prev) =>
        prev.map((item) =>
          item.id === selectedAddon.id ? { ...item, settings: parsed } : item
        )
      );
      setMessage(`تم حفظ إعدادات "${selectedAddon.name}" بنجاح.`);
    } catch {
      setJsonError("صيغة JSON غير صحيحة، راجع الأقواس والفواصل.");
    }
  };

  return (
    <div className="space-y-6 p-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Puzzle className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold">الإضافات (Add-ons)</h1>
              <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                وضع معاينة / سكرينات
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              مسار الإضافات: C:\Users\Demo\AppData\Roaming\DZBuild POS\addons
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenFolder}
            className="inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium hover:bg-muted"
          >
            <FolderOpen className="h-4 w-4" />
            فتح مجلد الإضافات
          </button>

          <button
            type="button"
            onClick={handleScan}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-95"
          >
            <RefreshCw className="h-4 w-4" />
            فحص وتحديث الإضافات
          </button>
        </div>
      </div>

      {message ? (
        <div className="flex items-center gap-2 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
          <Sparkles className="h-4 w-4 text-primary" />
          <span>{message}</span>
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {addons.map((addon) => {
          const isSelected = selectedAddon?.id === addon.id;
          return (
            <div
              key={addon.id}
              onClick={() => handleSelectAddon(addon)}
              className={`cursor-pointer rounded-xl border p-4 transition ${
                isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/30"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-semibold">{addon.name}</h2>
                    <span className="rounded bg-muted px-2 py-0.5 text-xs">
                      v{addon.version}
                    </span>
                    {addon.isNew ? (
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">
                        جديد
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {addon.description || "—"}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleEnabled(addon.id);
                  }}
                  className={`rounded-lg px-3 py-1 text-xs font-medium ${
                    addon.enabled
                      ? "bg-emerald-600 text-white"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {addon.enabled ? "مفعّلة" : "معطّلة"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {selectedAddon ? (
        <div className="rounded-xl border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">
              إعدادات الإضافة: {selectedAddon.name}
            </h3>
            <button
              type="button"
              onClick={handleSaveSettings}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground"
            >
              <Save className="h-3.5 w-3.5" />
              حفظ الإعدادات
            </button>
          </div>
          <textarea
            rows={8}
            dir="ltr"
            value={settingsText}
            onChange={(e) => setSettingsText(e.target.value)}
            className="w-full rounded-lg border bg-background p-3 font-mono text-xs"
          />
          {jsonError ? (
            <p className="text-xs text-destructive">{jsonError}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
