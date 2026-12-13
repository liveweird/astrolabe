// Display formatting for the telemetry panel: units, deterministic (symbols, no locale APIs), so a figure reads the
// same in a test, in CI and on a Polish browser; only the decimal separator follows the language ("83,3%"), through the `t` of the caller (`formatNumber.ts`).
import type { TFunction } from "i18next";
import { trimDecimals } from "./formatNumber";

const DASH = "—";

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Whole bytes as B / KB / MB / GB (binary multiples, the way a container limit is written: 768 MB is 768 MiB). */
export function formatBytes(t: TFunction, bytes: number | null | undefined): string {
  if (bytes == null) return DASH;
  const abs = Math.abs(bytes);
  if (abs >= GB) return `${trimDecimals(t, bytes / GB, 2)} GB`;
  if (abs >= MB) return `${trimDecimals(t, bytes / MB, 1)} MB`;
  if (abs >= KB) return `${trimDecimals(t, bytes / KB, 1)} KB`;
  return `${trimDecimals(t, bytes, 0)} B`;
}

/** Milliseconds as ms / s / min / h / d, one step up at each unit boundary. Also an age. */
export function formatDuration(t: TFunction, ms: number | null | undefined): string {
  if (ms == null) return DASH;
  const abs = Math.abs(ms);
  if (abs < SECOND) return `${trimDecimals(t, ms, abs < 10 ? 1 : 0)} ms`;
  if (abs < MINUTE) return `${trimDecimals(t, ms / SECOND, 1)} s`;
  if (abs < HOUR) return `${trimDecimals(t, ms / MINUTE, 1)} min`;
  if (abs < 2 * DAY) return `${trimDecimals(t, ms / HOUR, 1)} h`;
  return `${trimDecimals(t, ms / DAY, 1)} d`;
}

/** A percentage that is already in percent (the server's `percentOfLimit`), one decimal. */
export function formatPercent(t: TFunction, percent: number | null | undefined): string {
  return percent == null ? DASH : `${trimDecimals(t, percent, 1)}%`;
}

/** A 0..1 ratio as a percentage. */
export function formatRatio(t: TFunction, ratio: number | null | undefined): string {
  return ratio == null ? DASH : formatPercent(t, ratio * 100);
}

/** A count with a no-break space between thousands ("64 000"), readable in both languages. */
export function formatCount(count: number | null | undefined): string {
  if (count == null) return DASH;
  const digits = String(Math.round(Math.abs(count)));
  let grouped = "";
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) grouped += "\u00a0";
    grouped += digits[i];
  }
  return count < 0 ? `-${grouped}` : grouped;
}

/** The two memory warnings: a container's working set at 80 % of its limit is high, at 90 % critical. */
export type MemoryLevel = "high" | "critical";

const MEMORY_HIGH_PERCENT = 80;
const MEMORY_CRITICAL_PERCENT = 90;

export function memoryLevel(percentOfLimit: number | null | undefined): MemoryLevel | null {
  if (percentOfLimit == null) return null;
  if (percentOfLimit >= MEMORY_CRITICAL_PERCENT) return "critical";
  if (percentOfLimit >= MEMORY_HIGH_PERCENT) return "high";
  return null;
}
