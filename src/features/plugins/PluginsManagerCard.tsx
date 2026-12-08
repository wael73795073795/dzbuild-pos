import {
  FolderInput,
  FolderOpen,
  Info,
  Lock,
  Power,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  Unlock,
} from "lucide-react";
import { type ChangeEvent, useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { PluginErrorBoundary } from "@/components/plugins/PluginErrorBoundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useSession } from "@/lib/ipc/auth";
import {
  createPluginHostContext,
  deletePluginById,
  getAllRegisteredPlugins,
  importPluginsFromFileList,
  refreshPluginsRegistry,
  setPluginEnabled,
} from "@/lib/plugins/host";
import type { PluginRefreshResult, RegisteredPlugin } from "@/lib/plugins/types";
import { useLang } from "@/lib/use-language";

export function PluginsManagerCard({ compactTitle = false }: { compactTitle?: boolean }) {
  const session = useSession().data ?? null;
  const lang = useLang();
  const [plugins, setPlugins] = useState<RegisteredPlugin[]>(() => getAllRegisteredPlugins());
  const [refreshInfo, setRefreshInfo] = useState<PluginRefreshResult | null>(null);
  const [openSettingsId, setOpenSettingsId] = useState<string | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const syncFromStorage = useCallback(() => {
    setPlugins(getAllRegisteredPlugins());
    window.dispatchEvent(new Event("dzbuild:plugins-changed"));
  }, []);

  const host = createPluginHostContext({
    session,
    lang,
    notify: (message, kind = "info") => {
      if (kind === "error") toast.error(message);
      else if (kind === "success") toast.success(message);
      else toast.info(message);
    },
    onPluginsUpdated: (nextPlugins, result) => {
      setPlugins(nextPlugins);
      setRefreshInfo(result);
      window.dispatchEvent(new Event("dzbuild:plugins-changed"));
    },
  });

  const handleRefreshAll = () => {
    const { plugins: nextPlugins, result } = refreshPluginsRegistry();
    setPlugins(nextPlugins);
    setRefreshInfo(result);
    setPendingDeleteId(null);
    window.dispatchEvent(new Event("dzbuild:plugins-changed"));
    toast.success(result.message);
  };

  const handleImportSelection = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    e.target.value = "";
    if (!files || files.length === 0) return;

    setImporting(true);
    try {
      const res = await importPluginsFromFileList(files);
      setPlugins(res.plugins);
      setRefreshInfo(res.result);
      setPendingDeleteId(null);
      window.dispatchEvent(new Event("dzbuild:plugins-changed"));
      toast.success(
        `تم استيراد وتخزين ${res.importedCount} ملف/إضافة داخلياً بنجاح (${res.plugins.length} إجمالي الإضافات)`,
      );
    } catch {
      toast.error("حدث خطأ أثناء استيراد الإضافات المختارة");
    } finally {
      setImporting(false);
    }
  };

  const handleToggleEnabled = (plugin: RegisteredPlugin) => {
    const nextEnabled = !plugin.state.enabled;
    const nextList = setPluginEnabled(plugin.definition.id, nextEnabled);
    setPlugins(nextList);
    window.dispatchEvent(new Event("dzbuild:plugins-changed"));
    toast.success(
      nextEnabled
        ? `تم تشغيل إضافة «${plugin.definition.name}»`
        : `تم إيقاف إضافة «${plugin.definition.name}»`,
    );
  };

  const handleRefreshSinglePlugin = (plugin: RegisteredPlugin) => {
    const nextList = getAllRegisteredPlugins();
    setPlugins(nextList);
    window.dispatchEvent(new Event("dzbuild:plugins-changed"));
    toast.success(`تم تحديث حالة وإعدادات إضافة «${plugin.definition.name}»`);
  };

  const handleDeletePlugin = (plugin: RegisteredPlugin) => {
    const { deletedPlugin, plugins: nextPlugins, result } = deletePluginById(plugin.definition.id);
    setPlugins(nextPlugins);
    setRefreshInfo(result);
    setPendingDeleteId(null);
    if (openSettingsId === plugin.definition.id) {
      setOpenSettingsId(null);
    }
    window.dispatchEvent(new Event("dzbuild:plugins-changed"));
    toast.success(
      `تم حذف إضافة «${deletedPlugin?.definition.name ?? plugin.definition.name}» من البرنامج ومجلد الإضافات`,
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className={compactTitle ? "text-lg font-bold" : "text-2xl font-bold"}>
              إدارة الإضافات الخارجية (Plugins)
            </h2>
            <p className="mt-1 text-sm text-ink-2">
              يمكنك استيراد ملف أو فولدر كامل يحتوي على الإضافات ليتم تخزينها ومحاكاتها كإضافات داخلية، أو تشغيلها وتعطيلها وضبط إعداداتها مباشرة من هنا.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".json,.js,.mjs,.cjs,.ts,.tsx,.jsx,.css,.png,.jpg,.jpeg,.webp,.svg"
              className="hidden"
              onChange={(e) => void handleImportSelection(e)}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              // @ts-expect-error webkitdirectory is supported for folder selection in Chromium/WebView
              webkitdirectory=""
              directory=""
              className="hidden"
              onChange={(e) => void handleImportSelection(e)}
            />

            <Button
              type="button"
              variant="outline"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
            >
              <FolderInput aria-hidden className="size-4" />
              اختيار ملف إضافة
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={importing}
              onClick={() => folderInputRef.current?.click()}
            >
              <FolderOpen aria-hidden className="size-4" />
              اختيار فولدر إضافات
            </Button>

            <Button type="button" variant="primary" disabled={importing} onClick={handleRefreshAll}>
              <RefreshCw aria-hidden className="size-4" />
              تحديث الإضافات
            </Button>
          </div>
        </div>

        <div className="mt-4 rounded-control border border-line bg-surface-2 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-bold text-ink">
            <FolderOpen aria-hidden className="size-4 text-brand" />
            <span>مجلد الإضافات:</span>
            <bdi dir="ltr" className="rounded bg-surface px-2 py-0.5 font-mono text-ink">
              {host.activePluginsFolderPath}
            </bdi>
          </div>
          <p className="mt-1.5 text-ink-2">
            المسار بجوار ملف التشغيل: <bdi dir="ltr">{host.programPathHint}</bdi> — وفي حال قيود صلاحيات{" "}
            <bdi dir="ltr">Program Files</bdi> يتم الاعتماد على المسار القابل للكتابة والمحاكاة الداخلية تلقائياً.
          </p>
          {refreshInfo ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 font-bold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck aria-hidden className="size-4 shrink-0" />
              <span>{refreshInfo.message}</span>
            </div>
          ) : null}
        </div>
      </Card>

      {plugins.length === 0 ? (
        <Card className="text-center">
          <p className="text-sm font-bold text-ink">لا توجد إضافات حالياً داخل مجلد الإضافات</p>
          <p className="mt-1 text-xs text-ink-2">
            استخدم «اختيار ملف إضافة» أو «اختيار فولدر إضافات» لسحب الإضافات وتخزينها، أو اضغط «تحديث الإضافات».
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {plugins.map((plugin) => {
            const isEnabled = plugin.state.enabled;
            const isSettingsOpen = openSettingsId === plugin.definition.id;
            const isConfirmingDelete = pendingDeleteId === plugin.definition.id;
            const SettingsComp = plugin.definition.SettingsComponent;

            return (
              <Card key={plugin.definition.id} className="flex flex-col gap-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-ink">{plugin.definition.name}</h3>
                      <Badge>v{plugin.definition.version}</Badge>
                      {isEnabled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-600">
                          <Unlock aria-hidden className="size-3.5" />
                          مفعّلة
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                          <Lock aria-hidden className="size-3.5" />
                          مقفولة (معطّلة)
                        </span>
                      )}
                      {plugin.state.lastError ? (
                        <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-bold text-danger">
                          تنبيه خطأ معزول
                        </span>
                      ) : null}
                    </div>

                    <p className="text-sm text-ink-2">{plugin.definition.description}</p>

                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-ink-2">
                      <span>
                        المعرف: <bdi dir="ltr">{plugin.definition.id}</bdi>
                      </span>
                      <span>
                        ملف الإضافة: <bdi dir="ltr">{plugin.fileName}</bdi>
                      </span>
                      <span>
                        أماكن الظهور: <bdi dir="ltr">{plugin.definition.slots.join(" ، ")}</bdi>
                      </span>
                    </div>

                    {plugin.state.lastError ? (
                      <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-danger">
                        <Info aria-hidden className="size-4 shrink-0" />
                        <span>آخر خطأ تم عزله: {plugin.state.lastError}</span>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant={isEnabled ? "outline" : "primary"}
                      onClick={() => handleToggleEnabled(plugin)}
                    >
                      <Power aria-hidden className="size-4" />
                      {isEnabled ? "تعطيل" : "تشغيل"}
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      disabled={!SettingsComp}
                      onClick={() =>
                        setOpenSettingsId((prev) =>
                          prev === plugin.definition.id ? null : plugin.definition.id,
                        )
                      }
                    >
                      <SettingsIcon aria-hidden className="size-4" />
                      إعدادات الإضافة
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => handleRefreshSinglePlugin(plugin)}
                    >
                      <RefreshCw aria-hidden className="size-4" />
                      تحديث الإضافة
                    </Button>

                    {isConfirmingDelete ? (
                      <>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => handleDeletePlugin(plugin)}
                        >
                          <Trash2 aria-hidden className="size-4" />
                          تأكيد الحذف
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setPendingDeleteId(null)}
                        >
                          إلغاء
                        </Button>
                      </>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setPendingDeleteId(plugin.definition.id)}
                      >
                        <Trash2 aria-hidden className="size-4 text-danger" />
                        حذف الإضافة
                      </Button>
                    )}
                  </div>
                </div>

                {isSettingsOpen && SettingsComp ? (
                  <PluginErrorBoundary
                    pluginId={plugin.definition.id}
                    pluginName={plugin.definition.name}
                  >
                    <SettingsComp
                      plugin={plugin}
                      host={host}
                      onClose={() => setOpenSettingsId(null)}
                      onSaved={syncFromStorage}
                    />
                  </PluginErrorBoundary>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
