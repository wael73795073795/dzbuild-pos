import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { appDataDir, join } from "@tauri-apps/api/path";

export type CustomMediaKind = "login_logo" | "staff_avatar" | "pos_menu_card";

async function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("read_error"));
    reader.readAsDataURL(file);
  });
}

export async function saveCustomMedia(
  kind: CustomMediaKind,
  bytesOrFile: Uint8Array | File,
  id?: string,
): Promise<string> {
  const bytes =
    bytesOrFile instanceof File
      ? new Uint8Array(await bytesOrFile.arrayBuffer())
      : bytesOrFile;

  try {
    // Primary Tauri command (if registered in Rust backend)
    return await invoke<string>("custom_media_save", {
      kind,
      id: id ?? null,
      bytes: Array.from(bytes),
    });
  } catch {
    // Reliable fallback so image selection/saving never deadlocks in UI
    if (bytesOrFile instanceof File) {
      return fileToDataUrl(bytesOrFile);
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: "image/jpeg" });
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error ?? new Error("blob_read_error"));
      reader.readAsDataURL(blob);
    });
  }
}

export async function removeCustomMedia(relPath: string | null | undefined): Promise<void> {
  if (!relPath || isInlineImageSrc(relPath)) return;
  try {
    await invoke("custom_media_remove", { relPath });
  } catch {
    // Ignore if backend command is not registered yet
  }
}

export function isInlineImageSrc(value: string): boolean {
  return (
    value.startsWith("data:") ||
    value.startsWith("blob:") ||
    value.startsWith("http://") ||
    value.startsWith("https://")
  );
}

export async function resolveCustomMediaSrc(
  value: string | null | undefined,
  cacheBust?: number,
): Promise<string | null> {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();
  if (isInlineImageSrc(trimmed)) return trimmed;

  try {
    const baseDir = await appDataDir();
    const normalized = trimmed.replace(/^\/+/, "").replace(/\//g, "\\");
    const fullPath = await join(baseDir, "media", normalized);
    const url = convertFileSrc(fullPath);
    return cacheBust ? `${url}?v=${cacheBust}` : url;
  } catch {
    return null;
  }
}
