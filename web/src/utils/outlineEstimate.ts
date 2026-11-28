/** The estimate rule of a milestone (`milestoneForm.ts`): `0 <= x < 1,000,000` man-days, at most two decimals. */
const ESTIMATE = /^\d{1,6}([.,]\d{1,2})?$/;

/** A typed estimate: `null` for an empty text (the estimate is cleared), the number (a comma is a decimal point), or `undefined` when it is no estimate. */
export function parseOutlineEstimate(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  return ESTIMATE.test(trimmed) ? Number(trimmed.replace(",", ".")) : undefined;
}
