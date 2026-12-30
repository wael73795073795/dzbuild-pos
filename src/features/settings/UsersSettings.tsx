import {
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  Eye,
  EyeOff,
  ImageDown,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  UserCheck,
  UserX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Avatar, readUserAvatarsMap, writeUserAvatar } from "@/components/avatar";
import { PinInput } from "@/components/pin-pad";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDate, formatPercentInput, parsePercentBp } from "@/lib/format";
import { isLang, type Lang, LANGS } from "@/lib/i18n";
import { useDuplicateUser } from "@/lib/ipc/completion";
import { useAutoLockMinutes, useSetSetting } from "@/lib/ipc/settings";
import type { Role, Session, User } from "@/lib/ipc/types";
import {
  useCreateUser,
  useDeactivateUser,
  useDeleteRole,
  useRoles,
  useSetUserPin,
  useUpdateUser,
  useUsers,
} from "@/lib/ipc/users";
import { localizedName } from "@/lib/names";
import { pinErrors } from "@/lib/pin";
import { useErrorText, useFieldError } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { DuplicateRoleDialog, RoleDialog } from "./RoleDialog";

type Errors = Partial<Record<string, string>>;

const OWNER_BARCODE_STORAGE_KEY = "dzbuild_owner_barcode_v1";
const OWNER_BARCODE_SHOW_DIGITS_KEY = "dzbuild_owner_barcode_show_digits_v1";
const ARCHIVED_USERS_STORAGE_KEY = "dzbuild_archived_users_v1";

function readArchivedUserIds(): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(ARCHIVED_USERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.trim().length > 0);
  } catch {
    return [];
  }
}

const ARCHIVED_USERS_UPDATED_EVENT = "dzbuild:archived-users-updated";

function writeArchivedUserIds(ids: string[]): string[] {
  const unique = Array.from(new Set(ids.filter((id) => typeof id === "string" && id.trim().length > 0)));
  try {
    globalThis.localStorage?.setItem(ARCHIVED_USERS_STORAGE_KEY, JSON.stringify(unique));
  } catch {
    // Ignore storage errors
  }
  try {
    window.dispatchEvent(new Event(ARCHIVED_USERS_UPDATED_EVENT));
  } catch {
    // Ignore event dispatch errors
  }
  return unique;
}

const BARCODE_DIGIT_PATTERNS: Record<string, string> = {
  "0": "11121211",
  "1": "12111221",
  "2": "11211221",
  "3": "12211112",
  "4": "11122112",
  "5": "12122111",
  "6": "11222111",
  "7": "11111222",
  "8": "12111122",
  "9": "11211122",
};

interface BarcodeBar {
  x: number;
  width: number;
  dark: boolean;
}

function buildBarcodeGeometry(code: string): { bars: BarcodeBar[]; totalWidth: number; height: number } {
  const height = 112;
  const rawBars: { width: number; dark: boolean }[] = [
    { width: 3, dark: true },
    { width: 3, dark: false },
    { width: 3, dark: true },
  ];

  for (const ch of code) {
    const pattern = BARCODE_DIGIT_PATTERNS[ch] ?? BARCODE_DIGIT_PATTERNS["0"] ?? "11121211";
    for (let i = 0; i < pattern.length; i += 1) {
      const units = Number(pattern[i] ?? "1") || 1;
      rawBars.push({
        width: units * 2,
        dark: i % 2 === 0,
      });
    }
  }

  rawBars.push(
    { width: 3, dark: true },
    { width: 3, dark: false },
    { width: 3, dark: true },
  );

  let cursorX = 0;
  const bars: BarcodeBar[] = rawBars.map((b) => {
    const item = { x: cursorX, width: b.width, dark: b.dark };
    cursorX += b.width;
    return item;
  });

  return { bars, totalWidth: cursorX, height };
}

function generateNumericOwnerBarcode(length = 16): string {
  const safeLength = Math.max(12, Math.min(20, Math.floor(length)));
  const digits: string[] = [];

  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.getRandomValues === "function") {
    const buf = new Uint32Array(safeLength);
    globalThis.crypto.getRandomValues(buf);
    for (let i = 0; i < safeLength; i += 1) {
      digits.push(String((buf[i] ?? 0) % 10));
    }
  } else {
    for (let i = 0; i < safeLength; i += 1) {
      digits.push(String(Math.floor(Math.random() * 10)));
    }
  }

  const firstDigit = digits[0] ?? "0";
  if (digits.length > 0 && digits.every((d) => d === firstDigit)) {
    digits[digits.length - 1] = firstDigit === "9" ? "1" : String(Number(firstDigit) + 1);
  }

  return digits.join("");
}

function readOwnerBarcode(): string | null {
  try {
    const raw = globalThis.localStorage?.getItem(OWNER_BARCODE_STORAGE_KEY);
    if (!raw) return null;
    const cleaned = raw.replace(/\D+/g, "").trim();
    return cleaned.length >= 8 ? cleaned : null;
  } catch {
    return null;
  }
}

function writeOwnerBarcode(code: string): string {
  const cleaned = code.replace(/\D+/g, "").trim();
  try {
    globalThis.localStorage?.setItem(OWNER_BARCODE_STORAGE_KEY, cleaned);
  } catch {
    // Ignore storage errors
  }
  return cleaned;
}

function ensureOwnerBarcode(length = 16): string {
  const existing = readOwnerBarcode();
  if (existing) return existing;
  return writeOwnerBarcode(generateNumericOwnerBarcode(length));
}

function readShowBarcodeDigits(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(OWNER_BARCODE_SHOW_DIGITS_KEY);
    if (raw === null) return true;
    return raw === "true";
  } catch {
    return true;
  }
}

function writeShowBarcodeDigits(show: boolean): void {
  try {
    globalThis.localStorage?.setItem(OWNER_BARCODE_SHOW_DIGITS_KEY, String(show));
  } catch {
    // Ignore storage errors
  }
}

function renderOwnerBarcodePngDataUrl(code: string, showDigits: boolean): string {
  if (typeof document === "undefined") {
    throw new Error("Document unavailable");
  }
  const { bars, totalWidth, height } = buildBarcodeGeometry(code);
  const scale = 3;
  const quietZone = 48;
  const topPadding = 56;
  const bottomPadding = showDigits ? 64 : 36;
  const barHeight = height * scale;

  const canvasWidth = totalWidth * scale + quietZone * 2;
  const canvasHeight = topPadding + barHeight + bottomPadding;

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  ctx.fillStyle = "#111827";
  ctx.font = "bold 22px Tahoma, Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("باركود صلاحية المالك", canvasWidth / 2, 28);

  for (const bar of bars) {
    if (bar.dark) {
      ctx.fillStyle = "#000000";
      ctx.fillRect(quietZone + bar.x * scale, topPadding, bar.width * scale, barHeight);
    }
  }

  if (showDigits) {
    ctx.fillStyle = "#000000";
    ctx.font = "bold 24px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const spacedDigits = code.split("").join(" ");
    ctx.fillText(spacedDigits, canvasWidth / 2, topPadding + barHeight + 34);
  }

  return canvas.toDataURL("image/png");
}

function NumericScaleBarcode({ code, showDigits }: { code: string; showDigits: boolean }) {
  const { bars, totalWidth, height } = buildBarcodeGeometry(code);

  return (
    <div className="flex flex-col items-center gap-3 rounded-card border border-line bg-white px-6 py-5 text-black">
      <svg
        viewBox={`0 0 ${totalWidth} ${height}`}
        className="h-28 w-auto max-w-full bg-white"
        role="img"
        aria-label={showDigits ? `Owner barcode ${code}` : "Owner barcode"}
      >
        <rect x="0" y="0" width={totalWidth} height={height} fill="#ffffff" />
        {bars.map((bar, idx) => (
          <rect
            key={`${bar.x}-${idx}`}
            x={bar.x}
            y={0}
            width={bar.width}
            height={height}
            fill={bar.dark ? "#000000" : "#ffffff"}
          />
        ))}
      </svg>
      {showDigits ? (
        <div dir="ltr" className="select-all font-mono text-lg font-bold tracking-[0.25em] text-black">
          {code}
        </div>
      ) : null}
    </div>
  );
}

function OwnerBarcodeCard({ isOwner }: { isOwner: boolean }) {
  const [barcode, setBarcode] = useState<string>(() => ensureOwnerBarcode(16));
  const [showDigits, setShowDigits] = useState<boolean>(() => readShowBarcodeDigits());
  const [copied, setCopied] = useState(false);

  if (!isOwner) return null;

  const handleToggleDigits = () => {
    const next = !showDigits;
    setShowDigits(next);
    writeShowBarcodeDigits(next);
  };

  const handleRegenerate = () => {
    const next = writeOwnerBarcode(generateNumericOwnerBarcode(16));
    setBarcode(next);
    setCopied(false);
    toast.success("تم توليد باركود جديد للمالك وتم إيقاف الباركود السابق");
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(barcode);
      setCopied(true);
      toast.success("تم نسخ رقم الباركود");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("تعذر نسخ الرقم تلقائياً");
    }
  };

  const handleSaveAsImage = () => {
    try {
      const dataUrl = renderOwnerBarcodePngDataUrl(barcode, showDigits);
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `owner-barcode-${barcode.slice(-6)}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success("تم حفظ باركود المالك كصورة PNG");
    } catch {
      toast.error("تعذر حفظ صورة الباركود");
    }
  };

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">باركود صلاحية المالك</h2>
          <p className="text-sm text-ink-2">
            يُستخدم للموافقة لمرة واحدة على العملية الحالية فقط، وينتهي أثره فور انتهاء العملية.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={handleToggleDigits}>
            {showDigits ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            {showDigits ? "إخفاء الأرقام" : "إظهار الأرقام"}
          </Button>
          <Button type="button" variant="outline" onClick={handleCopy}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? "تم النسخ" : "نسخ الرقم"}
          </Button>
          <Button type="button" variant="outline" onClick={handleSaveAsImage}>
            <ImageDown aria-hidden />
            حفظ كصورة
          </Button>
          <Button type="button" variant="primary" onClick={handleRegenerate}>
            <RefreshCw aria-hidden />
            توليد باركود جديد
          </Button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
        <NumericScaleBarcode code={barcode} showDigits={showDigits} />
        <div className="max-w-md space-y-1.5 text-sm leading-relaxed text-ink-2">
          <p>
            • باركود رقمي فريد بطول <strong>16 رقماً عشوائياً</strong> يمكنك حفظه مباشرة كصورة PNG عالية الدقة لطباعتها أو استخدامها بسهولة.
          </p>
          <p>
            • يمكنك <strong>إخفاء أو إظهار الأرقام</strong> قبل حفظ الصورة أو عرضها في أي وقت.
          </p>
          <p>
            • عند الضغط على <strong>توليد باركود جديد</strong> يتوقف الباركود القديم فوراً.
          </p>
          <p>
            • يسري على <strong>العملية الحالية فقط</strong> وبعد انتهائها يتطلب أي طلب جديد إذناً من جديد.
          </p>
        </div>
      </div>
    </Card>
  );
}

function getSavedAvatar(userId: string): string | null {
  try {
    const map = readUserAvatarsMap();
    const val = map[userId];
    return typeof val === "string" && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Invalid data URL"));
    };
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function fileToAvatarDataUrl(file: File, maxSize = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode not supported"));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      return await readFileAsDataUrl(file);
    }

    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;

    const candidates = [
      { size: maxSize, quality: 0.84 },
      { size: 192, quality: 0.76 },
      { size: 144, quality: 0.68 },
    ];
    let best = "";
    for (const c of candidates) {
      const canvas = document.createElement("canvas");
      canvas.width = c.size;
      canvas.height = c.size;
      const ctx = canvas.getContext("2d");
      if (!ctx) break;
      ctx.drawImage(img, sx, sy, side, side, 0, 0, c.size, c.size);
      try {
        const url = canvas.toDataURL("image/jpeg", c.quality);
        best = url;
        if (url.length <= 90_000) return url;
      } catch {
        // try next candidate
      }
    }
    if (best) return best;
    return await readFileAsDataUrl(file);
  } catch {
    return await readFileAsDataUrl(file);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function UsersSettings({ session }: { session: Session }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const users = useUsers();
  const roles = useRoles();
  const update = useUpdateUser();
  const deactivate = useDeactivateUser();
  const removeRole = useDeleteRole();
  const [editingUser, setEditingUser] = useState<User | "new" | null>(null);
  const [pinUser, setPinUser] = useState<User | null>(null);
  const [archivingUser, setArchivingUser] = useState<User | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archivedIds, setArchivedIds] = useState<string[]>(() => readArchivedUserIds());
  const [editingRole, setEditingRole] = useState<Role | "new" | null>(null);
  const [copyingUser, setCopyingUser] = useState<User | null>(null);
  const [copyingRole, setCopyingRole] = useState<Role | null>(null);
  const canEditRoles = session.isOwner;
  const failure = update.error ?? deactivate.error ?? removeRole.error;

  const archivedSet = new Set(archivedIds);
  const visibleUsers = (users.data ?? []).filter((u) => !archivedSet.has(u.id));
  const archivedUsers = (users.data ?? []).filter((u) => archivedSet.has(u.id));

  const confirmArchiveUser = () => {
    if (!archivingUser) return;
    const target = archivingUser;
    const finishArchive = () => {
      const next = writeArchivedUserIds([...archivedIds, target.id]);
      setArchivedIds(next);
      toast.success(`تمت أرشفة المستخدم «${target.displayName}»`);
      setArchivingUser(null);
    };

    if (target.active) {
      deactivate.mutate(target.id, {
        onSuccess: finishArchive,
        onError: () => {
          finishArchive();
        },
      });
    } else {
      finishArchive();
    }
  };

  const handleRestoreUser = (target: User) => {
    const next = writeArchivedUserIds(archivedIds.filter((id) => id !== target.id));
    setArchivedIds(next);
    update.mutate(
      {
        id: target.id,
        input: {
          displayName: target.displayName,
          roleId: target.roleId,
          lang: target.lang,
          discountLimitBp: target.discountLimitBp,
          active: true,
        },
      },
      {
        onSuccess: () => {
          toast.success(`تمت استعادة المستخدم «${target.displayName}»`);
        },
        onError: () => {
          toast.success(`تمت استعادة المستخدم «${target.displayName}» إلى القائمة`);
        },
      },
    );
  };

  const handleRestoreAll = () => {
    if (archivedUsers.length === 0) return;
    const toRestore = [...archivedUsers];
    const next = writeArchivedUserIds([]);
    setArchivedIds(next);
    for (const target of toRestore) {
      update.mutate({
        id: target.id,
        input: {
          displayName: target.displayName,
          roleId: target.roleId,
          lang: target.lang,
          discountLimitBp: target.discountLimitBp,
          active: true,
        },
      });
    }
    toast.success(`تمت استعادة جميع المستخدمين المؤرشفين (${toRestore.length})`);
    setArchiveOpen(false);
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{t("settings:users.title")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={() => setArchiveOpen(true)}>
              <Archive aria-hidden />
              الأرشيف
              {archivedUsers.length > 0 ? (
                <Badge tone="neutral">{archivedUsers.length}</Badge>
              ) : null}
            </Button>
            <Button variant="primary" onClick={() => setEditingUser("new")}>
              <Plus aria-hidden />
              {t("settings:users.add")}
            </Button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-surface text-sm text-ink-2">
              <tr className="h-10">
                <th className="text-start font-semibold">{t("settings:users.columns.name")}</th>
                <th className="text-start font-semibold">{t("settings:users.columns.role")}</th>
                <th className="text-start font-semibold max-xl:hidden">
                  {t("settings:users.columns.language")}
                </th>
                <th className="text-start font-semibold">{t("settings:users.columns.status")}</th>
                <th className="text-start font-semibold">{t("settings:users.columns.lastLogin")}</th>
                <th className="text-end font-semibold">{t("settings:users.columns.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleUsers.map((u) => (
                <tr key={u.id} className="h-12 border-t border-line even:bg-surface-2">
                  <td>
                    <span className="flex items-center gap-2">
                      <Avatar name={u.displayName} userId={u.id} />
                      <span className="font-semibold">{u.displayName}</span>
                      {u.id === session.userId ? (
                        <span className="text-ink-2">{t("common:status.you")}</span>
                      ) : null}
                    </span>
                  </td>
                  <td>
                    {localizedName(
                      { nameAr: u.roleNameAr, nameFr: u.roleNameFr, nameEn: u.roleNameEn },
                      lang,
                    )}
                  </td>
                  <td className="max-xl:hidden">{t(`common:languages.${u.lang}`)}</td>
                  <td>
                    <Badge tone={u.active ? "ok" : "neutral"}>
                      {t(u.active ? "common:status.active" : "common:status.inactive")}
                    </Badge>
                  </td>
                  <td>
                    {u.lastLoginAt === null ? (
                      t("common:status.never")
                    ) : (
                      <bdi dir="ltr">{formatDate(u.lastLoginAt, lang, { withTime: true })}</bdi>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("common:actions.edit")}
                        title={t("common:actions.edit")}
                        onClick={() => setEditingUser(u)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("settings:users.changePin")}
                        title={t("settings:users.changePin")}
                        onClick={() => setPinUser(u)}
                      >
                        <KeyRound aria-hidden />
                      </Button>
                      {u.isOwner ? null : (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={t("config:users.duplicate")}
                          title={t("config:users.duplicate")}
                          onClick={() => setCopyingUser(u)}
                        >
                          <Copy aria-hidden />
                        </Button>
                      )}
                      {u.active ? (
                        <Button
                          variant="danger"
                          size="icon"
                          aria-label={t("settings:users.deactivate")}
                          title={t("settings:users.deactivate")}
                          disabled={u.id === session.userId}
                          onClick={() => deactivate.mutate(u.id)}
                        >
                          <UserX aria-hidden />
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="icon"
                          aria-label={t("settings:users.reactivate")}
                          title={t("settings:users.reactivate")}
                          onClick={() =>
                            update.mutate({
                              id: u.id,
                              input: {
                                displayName: u.displayName,
                                roleId: u.roleId,
                                lang: u.lang,
                                discountLimitBp: u.discountLimitBp,
                                active: true,
                              },
                            })
                          }
                        >
                          <UserCheck aria-hidden />
                        </Button>
                      )}
                      {u.isOwner || u.id === session.userId ? null : (
                        <Button
                          variant="danger"
                          size="icon"
                          aria-label="أرشفة المستخدم"
                          title="أرشفة المستخدم"
                          disabled={deactivate.isPending}
                          onClick={() => setArchivingUser(u)}
                        >
                          <Archive aria-hidden />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <AutoLockCard />
      <OwnerBarcodeCard isOwner={session.isOwner} />

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{t("settings:roles.title")}</h2>
          {canEditRoles ? (
            <Button variant="outline" onClick={() => setEditingRole("new")}>
              <Plus aria-hidden />
              {t("settings:roles.add")}
            </Button>
          ) : null}
        </div>
        <ul className="flex flex-col divide-y divide-line">
          {roles.data?.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className="font-semibold">{localizedName(r, lang)}</span>
              {r.isSystem ? <Badge>{t("settings:roles.system")}</Badge> : null}
              <span className="text-ink-2">
                {t("settings:roles.usersSummary", {
                  users: t("settings:roles.usersCount", { count: r.userCount }),
                  active: t("settings:roles.activeCount", { count: r.activeUserCount }),
                })}
              </span>
              {canEditRoles ? (
                <div className="ms-auto flex gap-1">
                  <Button variant="ghost" onClick={() => setEditingRole(r)}>
                    <Pencil aria-hidden />
                    {t("common:actions.edit")}
                  </Button>
                  {r.isOwner ? null : (
                    <Button variant="ghost" onClick={() => setCopyingRole(r)}>
                      <Copy aria-hidden />
                      {t("config:roles.duplicate")}
                    </Button>
                  )}
                  {r.isSystem ? null : (
                    <Button
                      variant="danger"
                      onClick={() =>
                        removeRole.mutate(r.id, {
                          onSuccess: () => toast.success(t("settings:roles.removed")),
                        })
                      }
                    >
                      {t("settings:roles.remove")}
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      {failure ? (
        <p role="alert" className="rounded-control bg-danger-soft p-3 text-danger">
          {errorText(failure)}
        </p>
      ) : null}
      {archivingUser ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !deactivate.isPending) setArchivingUser(null);
          }}
          title="تأكيد الأرشفة"
          description={`هل أنت متأكد من أرشفة المستخدم «${archivingUser.displayName}»؟`}
          footer={
            <>
              <Button
                variant="outline"
                disabled={deactivate.isPending}
                onClick={() => setArchivingUser(null)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                variant="danger"
                disabled={deactivate.isPending}
                onClick={confirmArchiveUser}
              >
                <Archive aria-hidden />
                تأكيد الأرشفة
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-2">
            سيتم إخفاء المستخدم من شاشة المستخدمين الرئيسية ومن شاشة تسجيل الدخول ومنع أي حركة جديدة عليه، ويمكنك استعادته في أي وقت من قائمة الأرشيف.
          </p>
        </Dialog>
      ) : null}
      {archiveOpen ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setArchiveOpen(false);
          }}
          title={`أرشيف المستخدمين (${archivedUsers.length})`}
          description="المستخدمون المؤرشفون مخفيون من القائمة الرئيسية ولا يمكن تنفيذ أي حركة عليهم حتى تتم استعادتهم."
          footer={
            <>
              <Button variant="outline" onClick={() => setArchiveOpen(false)}>
                إغلاق
              </Button>
              {archivedUsers.length > 0 ? (
                <Button variant="primary" onClick={handleRestoreAll} disabled={update.isPending}>
                  <RotateCcw aria-hidden />
                  استعادة الكل ({archivedUsers.length})
                </Button>
              ) : null}
            </>
          }
        >
          {archivedUsers.length === 0 ? (
            <div className="rounded-control border border-dashed border-line bg-surface-2 px-4 py-8 text-center text-sm text-ink-2">
              لا يوجد مستخدمون مؤرشفون حالياً.
            </div>
          ) : (
            <ul className="flex max-h-80 flex-col divide-y divide-line overflow-y-auto">
              {archivedUsers.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span className="flex items-center gap-2">
                    <Avatar name={u.displayName} userId={u.id} />
                    <span className="flex flex-col">
                      <span className="font-semibold">{u.displayName}</span>
                      <span className="text-xs text-ink-2">
                        {localizedName(
                          { nameAr: u.roleNameAr, nameFr: u.roleNameFr, nameEn: u.roleNameEn },
                          lang,
                        )}
                      </span>
                    </span>
                  </span>
                  <Button
                    variant="outline"
                    disabled={update.isPending}
                    onClick={() => handleRestoreUser(u)}
                  >
                    <ArchiveRestore aria-hidden />
                    استعادة
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      ) : null}
      {editingUser ? (
        <UserDialog
          key={editingUser === "new" ? "new" : editingUser.id}
          user={editingUser === "new" ? null : editingUser}
          roles={roles.data ?? []}
          onClose={() => setEditingUser(null)}
        />
      ) : null}
      {pinUser ? <PinDialog key={pinUser.id} user={pinUser} onClose={() => setPinUser(null)} /> : null}
      {editingRole ? (
        <RoleDialog
          key={editingRole === "new" ? "new" : editingRole.id}
          role={editingRole === "new" ? null : editingRole}
          onClose={() => setEditingRole(null)}
        />
      ) : null}
      {copyingUser ? (
        <DuplicateUserDialog key={copyingUser.id} user={copyingUser} onClose={() => setCopyingUser(null)} />
      ) : null}
      {copyingRole ? (
        <DuplicateRoleDialog key={copyingRole.id} role={copyingRole} onClose={() => setCopyingRole(null)} />
      ) : null}
    </div>
  );
}

function UserDialog({ user, roles, onClose }: { user: User | null; roles: Role[]; onClose: () => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const create = useCreateUser();
  const update = useUpdateUser();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [username, setUsername] = useState("");
  const [roleId, setRoleId] = useState(
    user?.roleId ?? roles.find((r) => r.code === "cashier")?.id ?? roles[0]?.id ?? "",
  );
  const [userLang, setUserLang] = useState<Lang>(user?.lang ?? lang);
  const [discount, setDiscount] = useState(formatPercentInput(user?.discountLimitBp ?? 0, lang));
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [avatarDraft, setAvatarDraft] = useState<string | null>(() =>
    user ? getSavedAvatar(user.id) : null,
  );
  const [errors, setErrors] = useState<Errors>({});
  const mutation = user ? update : create;
  const errorOf = useFieldError(errors);

  useEffect(() => {
    setDisplayName(user?.displayName ?? "");
    setUsername("");
    setRoleId(user?.roleId ?? roles.find((r) => r.code === "cashier")?.id ?? roles[0]?.id ?? "");
    setUserLang(user?.lang ?? lang);
    setDiscount(formatPercentInput(user?.discountLimitBp ?? 0, lang));
    setPin("");
    setPinConfirm("");
    setAvatarDraft(user ? getSavedAvatar(user.id) : null);
    setErrors({});
  }, [user, roles, lang]);

  const handleAvatarPick = async (file?: File) => {
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      setAvatarDraft(dataUrl);
    } catch {
      toast.error("تعذر تحميل الصورة");
    }
  };

  const handleAvatarRemove = () => {
    setAvatarDraft(null);
  };

  const save = () => {
    const bp = parsePercentBp(discount);
    const found: Errors = user ? {} : { ...pinErrors(pin, pinConfirm) };
    if (!displayName.trim()) found.displayName = "validation:required";
    if (bp === null) found.discount = "validation:percentRange";
    setErrors(found);
    if (Object.keys(found).length > 0 || bp === null) return;
    const base = { displayName: displayName.trim(), roleId, lang: userLang, discountLimitBp: bp };
    if (user) {
      update.mutate(
        { id: user.id, input: { ...base, active: user.active } },
        {
          onSuccess: () => {
            writeUserAvatar(user.id, avatarDraft);
            toast.success(t("settings:users.updated"));
            onClose();
          },
        },
      );
    } else {
      create.mutate(
        { ...base, username: username.trim() === "" ? null : username.trim(), pin },
        {
          onSuccess: (created) => {
            const createdId =
              created && typeof created === "object" && "id" in created && typeof created.id === "string"
                ? created.id
                : null;
            if (createdId && avatarDraft) {
              writeUserAvatar(createdId, avatarDraft);
            }
            toast.success(t("settings:users.created"));
            onClose();
          },
        },
      );
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t(user ? "settings:users.edit" : "settings:users.add")}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={mutation.isPending}>
            {t("settings:users.save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-4 rounded-control border border-line bg-surface-2 p-3">
        <Avatar name={displayName.trim() || "?"} src={avatarDraft} size="lg" />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.heic,.heif,.avif,.webp,.bmp,.ico,.tif,.tiff,.svg"
            className="hidden"
            onChange={(event) => {
              void handleAvatarPick(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
            اختيار صورة للمستخدم
          </Button>
          {avatarDraft ? (
            <Button type="button" variant="ghost" onClick={handleAvatarRemove}>
              إزالة الصورة
            </Button>
          ) : null}
        </div>
      </div>
      <Field id="user-name" label={t("settings:users.displayName")} error={errorOf("displayName")}>
        <Input
          id="user-name"
          dir="auto"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </Field>
      {user ? null : (
        <Field id="user-username" label={t("settings:users.username")} optional={t("setup:shop.optional")}>
          <Input
            id="user-username"
            dir="ltr"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="user-role" label={t("settings:users.role")}>
          <NativeSelect id="user-role" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {localizedName(r, lang)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="user-lang" label={t("common:languages.label")}>
          <NativeSelect
            id="user-lang"
            value={userLang}
            onChange={(e) => {
              if (isLang(e.target.value)) setUserLang(e.target.value);
            }}
          >
            {LANGS.map((l) => (
              <option key={l} value={l}>
                {t(`common:languages.${l}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field id="user-discount" label={t("settings:users.discountLimit")} error={errorOf("discount")}>
        <Input
          id="user-discount"
          dir="ltr"
          inputMode="decimal"
          value={discount}
          onChange={(e) => setDiscount(e.target.value)}
        />
      </Field>
      {user ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="user-pin" label={t("settings:users.pin")} error={errorOf("pin")}>
            <PinInput id="user-pin" value={pin} onChange={setPin} />
          </Field>
          <Field id="user-pin-confirm" label={t("settings:users.pinConfirm")} error={errorOf("pinConfirm")}>
            <PinInput id="user-pin-confirm" value={pinConfirm} onChange={setPinConfirm} />
          </Field>
        </div>
      )}
      {mutation.error ? (
        <p role="alert" className="text-danger">
          {errorText(mutation.error)}
        </p>
      ) : null}
    </Dialog>
  );
}

function DuplicateUserDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const duplicate = useDuplicateUser();
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const errorOf = useFieldError(errors);
  const save = () => {
    const found: Errors = { ...pinErrors(pin, confirm) };
    if (!displayName.trim()) found.displayName = "validation:required";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    duplicate.mutate(
      { templateId: user.id, displayName: displayName.trim(), pin },
      {
        onSuccess: () => {
          toast.success(t("settings:users.created"));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("config:users.duplicateTitle", { name: user.displayName })}
      description={t("config:users.duplicateHint", { name: user.displayName })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={duplicate.isPending}>
            {t("config:users.duplicateSave")}
          </Button>
        </>
      }
    >
      <Field id="user-copy-name" label={t("settings:users.displayName")} error={errorOf("displayName")}>
        <Input
          id="user-copy-name"
          dir="auto"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="user-copy-pin" label={t("settings:users.pin")} error={errorOf("pin")}>
          <PinInput id="user-copy-pin" value={pin} onChange={setPin} />
        </Field>
        <Field
          id="user-copy-pin-confirm"
          label={t("settings:users.pinConfirm")}
          error={errorOf("pinConfirm")}
        >
          <PinInput id="user-copy-pin-confirm" value={confirm} onChange={setConfirm} />
        </Field>
      </div>
      {duplicate.error ? (
        <p role="alert" className="text-danger">
          {errorText(duplicate.error)}
        </p>
      ) : null}
    </Dialog>
  );
}

function PinDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const setUserPin = useSetUserPin();
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const errorOf = useFieldError(errors);
  const save = () => {
    const found = pinErrors(pin, confirm);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setUserPin.mutate(
      { id: user.id, pin },
      {
        onSuccess: () => {
          toast.success(t("settings:users.pinChanged"));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("settings:users.changePin")}
      description={user.displayName}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t("common:actions.cancel")}
          </Button>
          <Button variant="primary" onClick={save} disabled={setUserPin.isPending}>
            {t("settings:users.changePin")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="change-pin" label={t("settings:users.pin")} error={errorOf("pin")}>
          <PinInput id="change-pin" value={pin} onChange={setPin} />
        </Field>
        <Field id="change-pin-confirm" label={t("settings:users.pinConfirm")} error={errorOf("pinConfirm")}>
          <PinInput id="change-pin-confirm" value={confirm} onChange={setConfirm} />
        </Field>
      </div>
      {setUserPin.error ? (
        <p role="alert" className="text-danger">
          {errorText(setUserPin.error)}
        </p>
      ) : null}
    </Dialog>
  );
}

function AutoLockCard() {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const current = useAutoLockMinutes(true);
  const set = useSetSetting();
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? String(current);
  const minutes = Number(shown);
  const valid = /^\d{1,3}$/.test(shown) && minutes <= 240;
  return (
    <Card>
      <Field
        id="auto-lock"
        label={t("settings:users.autoLock")}
        error={valid ? undefined : t("validation:minutesRange")}
      >
        <Input
          id="auto-lock"
          dir="ltr"
          inputMode="numeric"
          className="max-w-40"
          value={shown}
          onChange={(e) => setTyped(e.target.value)}
        />
      </Field>
      {set.error ? (
        <p role="alert" className="text-danger">
          {errorText(set.error)}
        </p>
      ) : null}
      <div>
        <Button
          variant="outline"
          disabled={!valid || set.isPending}
          onClick={() =>
            set.mutate(
              { key: "security.auto_lock_minutes", value: minutes },
              { onSuccess: () => toast.success(t("settings:users.autoLockSaved")) },
            )
          }
        >
          {t("settings:users.saveAutoLock")}
        </Button>
      </div>
    </Card>
  );
}
