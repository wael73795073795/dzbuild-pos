import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useTillKeyMap } from "@/lib/ipc/privacy";

export interface CustomShortcutEntry {
  id: string;
  label: string;
  target: string;
  targetKind: "page" | "action" | "element";
  key: string;
  enabled: boolean;
}

const DEFAULT_TILL_ACTIONS: readonly string[] = [
  "new_sale",
  "hold_sale",
  "recall_held",
  "price_check",
  "open_item",
  "discount",
  "customer",
  "payment",
  "open_drawer",
  "menu",
  "help",
];

const CUSTOM_SHORTCUTS_STORAGE_KEY = "dzpos.custom.shortcuts.v1";
const CUSTOM_KEY_MAP_STORAGE_KEY = "dzpos.custom.keymap.v1";
const DISABLED_ACTIONS_STORAGE_KEY = "dzpos.disabled.actions.v1";

function formatKeyFromEvent(event: KeyboardEvent): string {
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  const k = event.key;
  if (!k || ["Control", "Alt", "Shift", "Meta"].includes(k)) return "";
  const normalized = k.length === 1 ? k.toUpperCase() : k;
  if (!parts.includes(normalized)) parts.push(normalized);
  return parts.join("+");
}

function loadSavedShortcuts(): CustomShortcutEntry[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_SHORTCUTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CustomShortcutEntry => {
      if (!item || typeof item !== "object") return false;
      const entry = item as Record<string, unknown>;
      return (
        typeof entry.id === "string" &&
        typeof entry.label === "string" &&
        typeof entry.target === "string" &&
        typeof entry.key === "string" &&
        entry.key.trim().length > 0
      );
    });
  } catch {
    return [];
  }
}

function loadSavedKeyMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(CUSTOM_KEY_MAP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

function loadDisabledActions(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISABLED_ACTIONS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function KeysSettings() {
  const { t } = useTranslation();
  const { data: tillMap } = useTillKeyMap();
  const [customKeyMap, setCustomKeyMap] = useState<Record<string, string>>(() => loadSavedKeyMap());
  const [disabledActions, setDisabledActions] = useState<Set<string>>(() => loadDisabledActions());
  const [shortcuts, setShortcuts] = useState<CustomShortcutEntry[]>(() => loadSavedShortcuts());
  const [recordingAction, setRecordingAction] = useState<string | null>(null);
  const [recordingNew, setRecordingNew] = useState(false);

  const [newLabel, setNewLabel] = useState("");
  const [newTarget, setNewTarget] = useState("");
  const [newTargetKind, setNewTargetKind] = useState<CustomShortcutEntry["targetKind"]>("page");
  const [newKey, setNewKey] = useState("");

  useEffect(() => {
    window.localStorage.setItem(CUSTOM_SHORTCUTS_STORAGE_KEY, JSON.stringify(shortcuts));
    window.dispatchEvent(new CustomEvent("dzpos:custom-shortcuts-updated"));
  }, [shortcuts]);

  useEffect(() => {
    window.localStorage.setItem(DISABLED_ACTIONS_STORAGE_KEY, JSON.stringify([...disabledActions]));
    window.dispatchEvent(new CustomEvent("dzpos:disabled-actions-updated"));
  }, [disabledActions]);

  useEffect(() => {
    window.localStorage.setItem(CUSTOM_KEY_MAP_STORAGE_KEY, JSON.stringify(customKeyMap));
    window.dispatchEvent(new CustomEvent("dzpos:key-map-updated"));
  }, [customKeyMap]);

  useEffect(() => {
    if (!recordingAction && !recordingNew) return;
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const captured = formatKeyFromEvent(event);
      if (!captured) return;
      if (recordingAction) {
        setCustomKeyMap((prev) => ({ ...prev, [recordingAction]: captured }));
        setRecordingAction(null);
      } else if (recordingNew) {
        setNewKey(captured);
        setRecordingNew(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingAction, recordingNew]);

  const actionsList: string[] = Array.from(
    new Set([
      ...DEFAULT_TILL_ACTIONS,
      ...((tillMap ?? []).map((entry) => String(entry[0]))),
      ...Object.keys(customKeyMap),
    ]),
  );

  const effectiveKeyFor = (action: string): string => {
    const custom = customKeyMap[action];
    if (custom) return custom;
    const backend = (tillMap ?? []).find((entry) => String(entry[0]) === action)?.[1];
    return backend ? String(backend) : "";
  };

  const toggleActionEnabled = (action: string) => {
    setDisabledActions((prev) => {
      const next = new Set(prev);
      if (next.has(action)) next.delete(action);
      else next.add(action);
      return next;
    });
  };

  const handleAddShortcut = () => {
    const label = newLabel.trim();
    const target = newTarget.trim();
    if (!label || !target || !newKey) return;
    const entry: CustomShortcutEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label,
      target,
      targetKind: newTargetKind,
      key: newKey,
      enabled: true,
    };
    setShortcuts((prev) => [...prev, entry]);
    setNewLabel("");
    setNewTarget("");
    setNewKey("");
  };

  const resetAllKeys = () => {
    setCustomKeyMap({});
    setDisabledActions(new Set());
    setRecordingAction(null);
    setRecordingNew(false);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-bold">{t("settings:keys.title")}</h2>
        <Button type="button" variant="outline" size="sm" className="gap-2" onClick={resetAllKeys}>
          <RotateCcw aria-hidden className="size-4" />
          <span>{t("common:actions.reset")}</span>
        </Button>
      </div>

      <div className="divide-y divide-line rounded-card border border-line bg-surface">
        {actionsList.map((action) => {
          const isDisabled = disabledActions.has(action);
          const isRecording = recordingAction === action;
          return (
            <div key={action} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{action}</p>
              </div>
              <span className="rounded bg-surface-2 px-2.5 py-1 font-mono text-xs">
                {isRecording ? "..." : effectiveKeyFor(action) || "-"}
              </span>
              <Button
                type="button"
                size="sm"
                variant={isRecording ? "secondary" : "outline"}
                onClick={() => {
                  setRecordingNew(false);
                  setRecordingAction(isRecording ? null : action);
                }}
              >
                {isRecording ? t("common:actions.cancel") : t("common:actions.edit")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant={isDisabled ? "ghost" : "outline"}
                onClick={() => toggleActionEnabled(action)}
              >
                {isDisabled ? t("common:status.disabled") : t("common:status.enabled")}
              </Button>
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4">
        <h3 className="text-base font-bold">{t("settings:keys.customShortcuts")}</h3>
        <div className="grid gap-3 sm:grid-cols-4">
          <Input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={t("common:fields.label")}
          />
          <Input
            value={newTarget}
            onChange={(e) => setNewTarget(e.target.value)}
            placeholder={t("common:fields.target")}
          />
          <select
            value={newTargetKind}
            onChange={(e) => setNewTargetKind(e.target.value as CustomShortcutEntry["targetKind"])}
            className="h-10 rounded-control border border-line bg-bg px-3 text-sm"
          >
            <option value="page">page</option>
            <option value="action">action</option>
            <option value="element">element</option>
          </select>
          <div className="flex gap-2">
            <Button
              type="button"
              variant={recordingNew ? "secondary" : "outline"}
              className="flex-1"
              onClick={() => {
                setRecordingAction(null);
                setRecordingNew((v) => !v);
              }}
            >
              {recordingNew ? "..." : newKey || t("common:actions.recordKey")}
            </Button>
            <Button type="button" onClick={handleAddShortcut} disabled={!newLabel.trim() || !newTarget.trim() || !newKey}>
              <Plus aria-hidden className="size-4" />
            </Button>
          </div>
        </div>

        {shortcuts.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-control border border-line bg-bg px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{item.label}</p>
              <p className="truncate text-xs text-ink-2">
                {item.targetKind}: {item.target}
              </p>
            </div>
            <span className="rounded bg-surface-2 px-2 py-0.5 font-mono text-xs">{item.key}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => setShortcuts((prev) => prev.filter((s) => s.id !== item.id))}
            >
              <Trash2 aria-hidden className="size-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
