import { useEffect, useState } from "react";
import { cn, initials } from "@/lib/utils";
import { resolveCustomMediaSrc } from "@/lib/plugins/customMedia";

const AVATAR_STORAGE_KEY = "dzbuild.userAvatars.v1";
const AVATAR_CHANGE_EVENT = "dzbuild:user-avatar-changed";

export function readUserAvatarsMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(AVATAR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function writeUserAvatar(userId: string, refOrDataUrl: string | null): void {
  const next = readUserAvatarsMap();
  if (refOrDataUrl) {
    next[userId] = refOrDataUrl;
  } else {
    delete next[userId];
  }
  window.localStorage.setItem(AVATAR_STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(AVATAR_CHANGE_EVENT));
}

function useResolvedAvatarSrc(
  rawSrc: string | null | undefined,
  version: number,
): string | null {
  const [resolved, setResolved] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!rawSrc) {
      setResolved(null);
      return;
    }
    void resolveCustomMediaSrc(rawSrc, version).then((url) => {
      if (!cancelled) setResolved(url);
    });
    return () => {
      cancelled = true;
    };
  }, [rawSrc, version]);

  return resolved;
}

function useStoredUserAvatar(userId?: string | null): { value: string | null; version: number } {
  const [state, setState] = useState<{ value: string | null; version: number }>(() => ({
    value: userId ? (readUserAvatarsMap()[userId] ?? null) : null,
    version: 0,
  }));

  useEffect(() => {
    if (!userId) {
      setState((prev) => ({ value: null, version: prev.version + 1 }));
      return;
    }
    const sync = () =>
      setState((prev) => ({
        value: readUserAvatarsMap()[userId] ?? null,
        version: prev.version + 1,
      }));
    sync();
    window.addEventListener(AVATAR_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(AVATAR_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [userId]);

  return state;
}

export function Avatar({
  name,
  userId,
  src,
  size = "md",
}: {
  name: string;
  userId?: string | null;
  src?: string | null;
  size?: "md" | "lg";
}) {
  const stored = useStoredUserAvatar(userId);
  const rawValue = src !== undefined ? src : stored.value;
  const imageUrl = useResolvedAvatarSrc(rawValue, stored.version);
  const sizeClass = size === "lg" ? "size-16 text-2xl" : "size-11 text-lg";

  if (imageUrl) {
    return (
      <img
        src={imageUrl}
        alt=""
        aria-hidden
        className={cn(
          "shrink-0 rounded-full border border-line object-cover",
          sizeClass,
        )}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-brand-soft font-bold text-ink",
        sizeClass,
      )}
    >
      {initials(name)}
    </span>
  );
}
