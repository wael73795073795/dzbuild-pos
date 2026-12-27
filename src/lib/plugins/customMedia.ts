import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";

export type CustomMediaKind = "login_logo" | "staff_avatar" | "pos_menu_card";

export async function saveCustomMedia(
  kind: CustomMediaKind,
  bytes: Uint8Array,
  id?: string,
): Promise<string> {
  return invoke<string>("custom_media_save", {
    kind,
    id: id ?? null,
    bytes: Array.from(bytes),
  });
}

export async function removeCustomMedia(relPath: string | null | undefined): Promise<void> {
  if (!relPath || isInlineImageSrc(relPath)) return;
  await invoke("custom_media_remove", { relPath });
}

export function isInlineImageSrc(value: string): boolean {
  return value.startsWith("data:") || value.startsWith("blob:") || value.startsWith("http");
}

export async function resolveCustomMediaSrc(
  value: string | null | undefined,
  cacheBust?: number,
): Promise<string | null> {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();
  if (isInlineImageSrc(trimmed)) return trimmed;

  const baseDir = await appDataDir();
  const normalized = trimmed.replace(/^\/+/, "").replace(/\//g, "\\");
  const fullPath = await join(baseDir, "media", normalized);
  const url = convertFileSrc(fullPath);
  return cacheBust ? `${url}?v=${cacheBust}` : url;
}
