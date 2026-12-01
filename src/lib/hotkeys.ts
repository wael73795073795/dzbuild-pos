import { useEffect, useRef } from "react";

export type Hotkey = string;

export type HotkeyHandler = (event: KeyboardEvent) => void;

export interface HotkeyBinding {
  hotkey: Hotkey;
  handler: HotkeyHandler;
  enabled?: boolean;
  allowInEditable?: boolean;
}

function normalizeKeyToken(rawKey: string, code: string): string {
  const lower = rawKey.toLowerCase();
  if (lower === " " || code === "Space") return "Space";
  if (lower === "esc" || lower === "escape") return "Escape";
  if (/^f([1-9]|1[0-2])$/.test(lower)) return lower.toUpperCase();

  const digitMatch = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digitMatch && digitMatch[1]) {
    return digitMatch[1];
  }

  if (rawKey.length === 1) {
    return rawKey.toUpperCase();
  }

  return rawKey.charAt(0).toUpperCase() + rawKey.slice(1);
}

export function formatShortcutFromEvent(event: KeyboardEvent): string | null {
  if (event.metaKey) return null;
  const modifierOnlyKeys = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"]);
  if (modifierOnlyKeys.has(event.key)) return null;

  const baseKey = normalizeKeyToken(event.key, event.code);
  if (!baseKey) return null;

  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(baseKey);

  return parts.join("+");
}

function parseHotkeyParts(hotkey: string): {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
} | null {
  const tokens = hotkey
    .split("+")
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return null;

  let ctrl = false;
  let alt = false;
  let shift = false;
  const keyTokens: string[] = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      ctrl = true;
    } else if (lower === "alt") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else {
      keyTokens.push(token);
    }
  }

  if (keyTokens.length !== 1) return null;

  const rawKey = keyTokens[0]!;
  const lowerKey = rawKey.toLowerCase();
  let normalizedKey: string;
  if (lowerKey === "space") {
    normalizedKey = "Space";
  } else if (lowerKey === "esc" || lowerKey === "escape") {
    normalizedKey = "Escape";
  } else if (/^f([1-9]|1[0-2])$/.test(lowerKey)) {
    normalizedKey = lowerKey.toUpperCase();
  } else if (/^\d$/.test(rawKey)) {
    normalizedKey = rawKey;
  } else if (rawKey.length === 1) {
    normalizedKey = rawKey.toUpperCase();
  } else {
    normalizedKey = rawKey.charAt(0).toUpperCase() + rawKey.slice(1);
  }

  return { ctrl, alt, shift, key: normalizedKey };
}

function matchesEvent(event: KeyboardEvent, hotkey: string): boolean {
  if (event.metaKey) return false;
  const modifierOnlyKeys = new Set(["Control", "Alt", "Shift", "Meta", "OS", "AltGraph"]);
  if (modifierOnlyKeys.has(event.key)) return false;

  const parsed = parseHotkeyParts(hotkey);
  if (!parsed) return false;

  if (
    event.ctrlKey !== parsed.ctrl ||
    event.altKey !== parsed.alt ||
    event.shiftKey !== parsed.shift
  ) {
    return false;
  }

  // Match digits via physical code (Digit0-9 / Numpad0-9) or key so Arabic/AZERTY layouts work cleanly
  if (/^\d$/.test(parsed.key)) {
    const pressedDigit = /^\d$/.test(event.key)
      ? event.key
      : /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
    return pressedDigit === parsed.key;
  }

  // Match single letters via physical Key<Letter> code first so non-Latin layouts (e.g. Arabic) still trigger Ctrl+S, Ctrl+D, etc.
  if (/^[A-Z]$/.test(parsed.key)) {
    if (event.code === `Key${parsed.key}`) {
      return true;
    }
  }

  const captured = formatShortcutFromEvent(event);
  if (!captured) return false;

  const capturedParsed = parseHotkeyParts(captured);
  if (!capturedParsed) return false;

  return (
    capturedParsed.ctrl === parsed.ctrl &&
    capturedParsed.alt === parsed.alt &&
    capturedParsed.shift === parsed.shift &&
    capturedParsed.key.toLowerCase() === parsed.key.toLowerCase()
  );
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    Boolean(el.isContentEditable)
  );
}

function isDialogOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
}

export function useHotkeys(
  bindings: HotkeyBinding[] | Record<string, HotkeyHandler>,
  enabled = true,
): void {
  const bindingsRef = useRef(bindings);
  useEffect(() => {
    bindingsRef.current = bindings;
  }, [bindings]);

  useEffect(() => {
    if (!enabled) return undefined;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (isDialogOpen()) return;

      const current = bindingsRef.current;
      const list: HotkeyBinding[] = Array.isArray(current)
        ? current
        : Object.entries(current).map(([hotkey, handler]) => ({ hotkey, handler }));

      const inEditable = isEditableElement(event.target);
      const hasModifier = event.ctrlKey || event.altKey || event.shiftKey;

      for (const item of list) {
        if (item.enabled === false || !item.hotkey) continue;
        if (!matchesEvent(event, item.hotkey)) continue;

        const isFunctionKey = /^F([1-9]|1[0-2])$/i.test(item.hotkey.trim());
        if (inEditable && !item.allowInEditable && !hasModifier && !isFunctionKey) {
          continue;
        }

        event.preventDefault();
        item.handler(event);
        break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}

export function useCtrlHotkey(
  keyOrHotkey: string,
  handler: HotkeyHandler,
  enabled = true,
): void {
  const trimmed = keyOrHotkey.trim();
  const normalizedHotkey = /^ctrl\+/i.test(trimmed) ? trimmed : `Ctrl+${trimmed}`;

  useHotkeys([{ hotkey: normalizedHotkey, handler, enabled, allowInEditable: true }], enabled);
}
