import { formatDZD } from "@/lib/format";
import { useLang } from "@/lib/use-language";
import { cn } from "@/lib/utils";

/**
 * Normalizes minor-unit values (centimes/piasters) when a caller passes a major-unit value
 * or when a large centime integer is provided.
 */
function normalizeCentimesValue(rawValue: number): number {
  const num = Number(rawValue);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num);
  return Number.isSafeInteger(rounded) ? rounded : Math.trunc(rounded);
}

/** An amount formatted for the UI language, isolated LTR inside Arabic text. */
export function Amount({
  value,
  className,
  hideCentimes,
}: {
  value: number;
  className?: string;
  hideCentimes?: boolean;
}) {
  const lang = useLang();
  const safeCentimes = normalizeCentimesValue(value);
  return (
    <bdi dir="ltr" className={cn("tabular-nums", className)}>
      {formatDZD(safeCentimes, lang, { hideCentimes })}
    </bdi>
  );
}
