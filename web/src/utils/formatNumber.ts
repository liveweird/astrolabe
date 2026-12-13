import type { TFunction } from "i18next";

/*
 * The ONE home of number formatting (Q1 of the 2.2.0 checkup): deterministic (no grouping, never a locale API such as `Intl` or `toLocaleString`), so a figure reads the
 * same in a test, in CI and on a browser of any locale. The ONE thing that follows the language is the decimal separator (2.7.0): "." in English ("7.5", "4.80", "66.7%"),
 * "," in Polish ("7,5", "4,80", "66,7%"). It comes from the locale files (`common.number.decimalSeparator`) through the `t` every caller already holds, so a formatter stays a pure
 * function of (value, t): `i18n.getFixedT("pl")` formats Polish in a test, `useTranslation().t` follows the viewer, and a memo that lists `t` follows a language switch.
 * Man-days are TRIMMED everywhere ("14", "8.5", "0.8"); only the Flow capacity-comparison rows keep their two decimals (`formatMdExact`), because the server flags on exactly that figure
 * and "4.80" must read as the figure it compares. Only DISPLAY goes through here: a URL, a query parameter, an API payload or anything copied for another tool keeps ".".
 * A scanner test (`sourceConventions.test.ts`) keeps `.toFixed(` and the locale number APIs out of every other file.
 * Two exceptions, both deliberate: whole counts (`formatCount`, telemetry) keep their no-break-space thousands grouping in both languages, and the Jira peek shows a
 * resolved estimate as Jira sent it (`localizeFigureText`, only its separator localised), not rounded.
 */

/** The decimal separator of the language `t` speaks: "," when its locale file says so, "." otherwise (also for a stub `t` that returns its key). */
export const decimalSeparatorOf = (t: TFunction): "." | "," => (t("common.number.decimalSeparator") === "," ? "," : ".");

/** A figure that is already written with "." (a number's own text, a server text) in the language's separator. */
const localizeDecimal = (t: TFunction, figure: string): string => (decimalSeparatorOf(t) === "," ? figure.replace(".", ",") : figure);

/** A figure the server sent as text and that is shown as it came ("3.50", a Jira estimate in its own unit): a plain decimal takes the language's separator, any other text stays as sent. */
export const localizeFigureText = (t: TFunction, text: string): string => (/^-?\d+\.\d+$/.test(text) ? localizeDecimal(t, text) : text);

/** `value` rounded to `digits` decimals with trailing zeros dropped ("512", "66.7"; Polish "66,7"). */
export const trimDecimals = (t: TFunction, value: number, digits: number): string => localizeDecimal(t, String(Number(value.toFixed(digits))));

/** A man-day figure: at most two decimals, no trailing zeros ("14", "8.5", "0.8"; Polish "8,5"). */
export const formatMd = (t: TFunction, value: number): string => trimDecimals(t, value, 2);

/** A man-day figure with its two decimals ("4.80", never "4.8"; Polish "4,80"): the Flow capacity comparison only (`utils/capacityDeviations.ts`), where the server flags that exact figure. */
export const formatMdExact = (t: TFunction, value: number): string => localizeDecimal(t, value.toFixed(2));

/** The count that picks the unit's plural form for a formatted figure: one with a visible fraction (either separator) is always "other", a text that is no number takes the many/other form. */
function pluralCount(figure: string): number {
  if (/[.,]/.test(figure)) return 0.5;
  const count = Number(figure);
  return Number.isFinite(count) ? count : 5;
}

/** "14 man-days" / "1 man-day" / "8.5 man-days" (PL: osobodzień, osobodni, osobodnia for a fraction) from a figure that is already formatted, e.g. one the server sent as text. */
const manDaysOfFigure = (t: TFunction, figure: string): string => t("common.unit.manDays", { count: pluralCount(figure), md: figure });

/** A man-day figure the server sent as text ("3.00"), trimmed when it is a number ("3", Polish "4,5"), as sent otherwise ("?"), with its unit. */
export const manDaysOfServerText = (t: TFunction, text: string): string => manDaysOfFigure(t, text.trim() !== "" && Number.isFinite(Number(text)) ? formatMd(t, Number(text)) : text);

/** A man-day figure with its unit, trimmed. */
export const manDaysText = (t: TFunction, value: number): string => manDaysOfFigure(t, formatMd(t, value));

/** A man-day figure with its unit and its two decimals (the Flow capacity comparison only). */
export const manDaysExactText = (t: TFunction, value: number): string => manDaysOfFigure(t, formatMdExact(t, value));
