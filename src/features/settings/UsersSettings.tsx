import {
  Check,
  Copy,
  Eye,
  EyeOff,
  ImageDown,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { useQueryClient } from "@tanstack/react-query";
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
import { isInlineImageSrc, removeCustomMedia, saveCustomMedia } from "@/lib/plugins/customMedia";
import { useErrorText, useFieldError } from "@/lib/use-error-text";
import { useLang } from "@/lib/use-language";
import { DuplicateRoleDialog, RoleDialog } from "./RoleDialog";

type Errors = Partial<Record<string, string>>;

const OWNER_BARCODE_STORAGE_KEY = "dzbuild_owner_barcode_v1";
const OWNER_BARCODE_SHOW_DIGITS_KEY = "dzbuild_owner_barcode_show_digits_v1";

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

async function fileToAvatarBytes(file: File, maxSize = 256): Promise<Uint8Array> {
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
      return new Uint8Array(await file.arrayBuffer());
    }

    const side = Math.min(width, height);
    const sx = (width - side) / 2;
    const sy = (height - side) / 2;

    const canvas = document.createElement("canvas");
    canvas.width = maxSize;
    canvas.height = maxSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return new Uint8Array(await file.arrayBuffer());
    }

    ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85),
    );
    if (!blob) {
      return new Uint8Array(await file.arrayBuffer());
    }
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return new Uint8Array(await file.arrayBuffer());
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function UsersSettings({ session }: { session: Session }) {
  const { t } = useTranslation();
  const lang = useLang();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const users = useUsers();
  const roles = useRoles();
  const update = useUpdateUser();
  const deactivate = useDeactivateUser();
  const removeRole = useDeleteRole();
  const [editingUser, setEditingUser] = useState<User | "new" | null>(null);
  const [pinUser, setPinUser] = useState<User | null>(null);
  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | "new" | null>(null);
  const [copyingUser, setCopyingUser] = useState<User | null>(null);
  const [copyingRole, setCopyingRole] = useState<Role | null>(null);
  const canEditRoles = session.isOwner;
  const failure = update.error ?? deactivate.error ?? removeRole.error;

  const confirmDeleteUser = async () => {
    if (!deletingUser) return;
    const target = deletingUser;
    setDeletingBusy(true);
    try {
      await invoke("delete_user", { id: target.id });
      const savedAvatar = getSavedAvatar(target.id);
      if (savedAvatar && !isInlineImageSrc(savedAvatar)) {
        try {
          await removeCustomMedia(savedAvatar);
        } catch {
          // Ignore avatar file cleanup errors
        }
      }
      writeUserAvatar(target.id, null);
      await queryClient.invalidateQueries({ queryKey: ["users"] });
      toast.success("تم حذف المستخدم نهائياً");
      setDeletingUser(null);
    } catch {
      toast.error("تعذر حذف المستخدم — تأكد من تسجيل أمر delete_user في الباك إند");
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{t("settings:users.title")}</h2>
          <Button variant="primary" onClick={() => setEditingUser("new")}>
            <Plus aria-hidden />
            {t("settings:users.add")}
          </Button>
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
              {users.data?.map((u) => (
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
                          aria-label="حذف نهائي"
                          title="حذف نهائي"
                          onClick={() => setDeletingUser(u)}
                        >
                          <Trash2 aria-hidden />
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
      {deletingUser ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !deletingBusy) setDeletingUser(null);
          }}
          title="حذف المستخدم نهائياً"
          description={`هل أنت متأكد من حذف «${deletingUser.displayName}» نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`}
          footer={
            <>
              <Button variant="outline" disabled={deletingBusy} onClick={() => setDeletingUser(null)}>
                {t("common:actions.cancel")}
              </Button>
              <Button variant="danger" disabled={deletingBusy} onClick={() => void confirmDeleteUser()}>
                حذف نهائي
              </Button>
            </>
          }
        >
          <p className="text-sm text-ink-2">
            سيتم حذف حساب المستخدم من النظام مع إزالة صورته المخصصة إن وجدت.
          </p>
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
  const [pendingAvatarBytes, setPendingAvatarBytes] = useState<Uint8Array | null>(null);
  const [avatarRemoved, setAvatarRemoved] = useState(false);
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
    setPendingAvatarBytes(null);
    setAvatarRemoved(false);
    setErrors({});
  }, [user, roles, lang]);

  const handleAvatarPick = async (file?: File) => {
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (user) {
        let relPath: string;
        try {
          relPath = await saveCustomMedia("staff_avatar", bytes, user.id);
        } catch {
          relPath = await saveCustomMedia("staff_avatar", file, user.id);
        }
        setAvatarDraft(relPath);
        setPendingAvatarBytes(null);
        setAvatarRemoved(false);
      } else {
        setPendingAvatarBytes(bytes);
        setAvatarRemoved(false);
        setAvatarDraft(URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "image/jpeg" })));
      }
    } catch {
      toast.error("تعذر حفظ صورة المستخدم في media");
    }
  };

  const handleAvatarRemove = async () => {
    const prev = avatarDraft;
    setAvatarDraft(null);
    setPendingAvatarBytes(null);
    setAvatarRemoved(true);
    if (user && prev && !isInlineImageSrc(prev)) {
      try {
        await removeCustomMedia(prev);
      } catch {
        toast.error("تعذر حذف ملف الصورة من القرص");
      }
    }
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
          onSuccess: async () => {
            if (avatarRemoved) {
              const saved = getSavedAvatar(user.id);
              if (saved && !isInlineImageSrc(saved)) {
                try {
                  await removeCustomMedia(saved);
                } catch {
                  // Ignore cleanup error
                }
              }
              writeUserAvatar(user.id, null);
            } else {
              writeUserAvatar(user.id, avatarDraft);
            }
            toast.success(t("settings:users.updated"));
            onClose();
          },
        },
      );
    } else {
      create.mutate(
        { ...base, username: username.trim() === "" ? null : username.trim(), pin },
        {
          onSuccess: async (created) => {
            const createdId =
              created && typeof created === "object" && "id" in created && typeof created.id === "string"
                ? created.id
                : null;
            if (createdId && pendingAvatarBytes) {
              try {
                const relPath = await saveCustomMedia("staff_avatar", pendingAvatarBytes, createdId);
                writeUserAvatar(createdId, relPath);
              } catch {
                toast.error("تم إنشاء المستخدم لكن تعذر حفظ الصورة في media");
              }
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
