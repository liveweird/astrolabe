import type { TFunction } from "i18next";

/*
 * The ONE home of number formatting (Q1 of the 2.2.0 checkup): deterministic ("." and no grouping, never a locale API), so a figure reads the same in a
 * test, in CI and on a Polish browser. Man-days are TRIMMED everywhere ("14", "8.5", "0.8"); only the Flow capacity-comparison rows keep their two decimals
 * (`formatMdExact`), because the server flags on exactly that figure and "4.80" must read as the figure it compares. A scanner test
 * (`sourceConventions.test.ts`) keeps `.toFixed(` out of every other file.
 */

/** `value` rounded to `digits` decimals with trailing zeros dropped ("512", "66.7"). */
export const trimDecimals = (value: number, digits: number): string => String(Number(value.toFixed(digits)));

/** A man-day figure: at most two decimals, no trailing zeros ("14", "8.5", "0.8"). */
export const formatMd = (value: number): string => trimDecimals(value, 2);

/** A man-day figure with its two decimals ("4.80", never "4.8"): the Flow capacity comparison only (`utils/capacityDeviations.ts`), where the server flags that exact figure. */
export const formatMdExact = (value: number): string => value.toFixed(2);

/** The count that picks the unit's plural form for a figure that is already formatted: a figure with a visible fraction is always "other", and a text that is no number takes the many/other form. */
function pluralCount(figure: string): number {
  if (figure.includes(".")) return 0.5;
  const count = Number(figure);
  return Number.isFinite(count) ? count : 5;
}

/** "14 man-days" / "1 man-day" / "8.5 man-days" (PL: osobodzień, osobodni, osobodnia for a fraction) from a figure that is already formatted, e.g. one the server sent as text. */
export const manDaysOfFigure = (t: TFunction, figure: string): string => t("common.unit.manDays", { count: pluralCount(figure), md: figure });

/** A man-day figure the server sent as text ("3.00"), trimmed when it is a number ("3"), as sent otherwise ("?"), with its unit. */
export const manDaysOfServerText = (t: TFunction, text: string): string => manDaysOfFigure(t, text.trim() !== "" && Number.isFinite(Number(text)) ? formatMd(Number(text)) : text);

/** A man-day figure with its unit, trimmed. */
export const manDaysText = (t: TFunction, value: number): string => manDaysOfFigure(t, formatMd(value));

/** A man-day figure with its unit and its two decimals (the Flow capacity comparison only). */
export const manDaysExactText = (t: TFunction, value: number): string => manDaysOfFigure(t, formatMdExact(value));
