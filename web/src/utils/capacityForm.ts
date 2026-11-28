import type { TFunction } from "i18next";
import type { CapacityPeriod, CapacityPeriodBody } from "../api/teams";
import { isValidIsoDate } from "./isoDate";
import { sameSplit, splitIsValid, toShares, type Percents } from "./poolSplit";
import { saveErrorMessage } from "./saveError";

// Server limits (teams/TeamCapacity.kt, infra/validation/Dates.kt) mirrored client-side. NO weekday rule: a capacity period may start
// on ANY calendar day (a weekend date applies from the next working day) — the server accepts it, so the form must not refuse it.
/** Exclusive upper bound of man-days per week: `0 <= x < 1_000_000`, at most two decimals. */
const MAN_DAYS_LIMIT = 1_000_000;
const MAN_DAYS_DECIMALS = 100;
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;
const MIN_WIP_LIMIT = 1;
const MAX_WIP_LIMIT = 99;

/** A capacity period's fields. The numbers are Mantine's `NumberInput` values: a number, or a string while the field is empty or half-typed. */
export type CapacityFormValues = {
  effectiveFrom: string | null;
  mdPerWeek: number | string;
  /** Empty = no limit. */
  wipLimit: number | string;
  /** The split the user typed; null = not touched (the dialog shows the period's own split, or the one in force before a new period's date). */
  percents: Percents | null;
};

export const EMPTY_CAPACITY_FORM: CapacityFormValues = { effectiveFrom: null, mdPerWeek: "", wipLimit: "", percents: null };

export function fromCapacityPeriod(period: CapacityPeriod): CapacityFormValues {
  return { effectiveFrom: period.effectiveFrom, mdPerWeek: period.mdPerWeek, wipLimit: period.wipLimit ?? "", percents: null };
}

/** The number in a field, or `null` when it is empty or not a number yet. */
function numberOf(value: number | string): number | null {
  if (value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

const present = (value: string | null): value is string => value !== null && value !== "";

export function capacityFormValidation(t: TFunction, shownFor: (date: string | null) => Percents = () => ({})) {
  return {
    effectiveFrom: (value: string | null) => {
      if (!present(value) || !isValidIsoDate(value)) return t("teams.view.validation.date");
      const year = Number(value.slice(0, 4));
      return year >= MIN_YEAR && year <= MAX_YEAR ? null : t("teams.view.validation.date");
    },
    mdPerWeek: (value: number | string) => {
      const manDays = numberOf(value);
      if (manDays === null) return t("teams.view.validation.manDays");
      const decimalsOk = Math.abs(Math.round(manDays * MAN_DAYS_DECIMALS) - manDays * MAN_DAYS_DECIMALS) < 1e-6;
      return manDays >= 0 && manDays < MAN_DAYS_LIMIT && decimalsOk ? null : t("teams.view.validation.manDays");
    },
    wipLimit: (value: number | string) => {
      if (value === "") return null;
      const limit = numberOf(value);
      return limit !== null && Number.isInteger(limit) && limit >= MIN_WIP_LIMIT && limit <= MAX_WIP_LIMIT ? null : t("teams.view.validation.wipLimit");
    },
    // An untouched split is never judged here: it is the stored (or inherited) one, and the server's rule is the rule. A split typed back to what
    // was shown is untouched too (a stored share on a deleted pool leaves the shown active ones under 100).
    percents: (value: Percents | null, values: CapacityFormValues) =>
      value === null || sameSplit(value, shownFor(values.effectiveFrom)) || splitIsValid(value) ? null : t("teams.view.split.mustAdd"),
  };
}

/**
 * The wire body: an empty WIP limit travels as an explicit null (a PUT is a full replace, so null clears the limit). `pools` travels ONLY when the
 * user changed the split away from `shown` (what the dialog showed: the period's own split, or the one a new period inherits): omitted, the server
 * keeps the stored split on a PUT and inherits it on a POST.
 */
export function toCapacityBody(values: CapacityFormValues, shown: Percents): CapacityPeriodBody {
  const body: CapacityPeriodBody = {
    effectiveFrom: values.effectiveFrom ?? "",
    mdPerWeek: numberOf(values.mdPerWeek) ?? 0,
    wipLimit: numberOf(values.wipLimit),
  };
  return values.percents === null || sameSplit(values.percents, shown) ? body : { ...body, pools: toShares(values.percents) };
}

/**
 * True when the form changes `target`'s split and nothing else (date, man-days and WIP limit as stored): the one edit a Flow period takes through
 * the split-only write, so it stays Flow's.
 */
export function onlySplitChanged(values: CapacityFormValues, target: CapacityPeriod, shown: Percents): boolean {
  const { pools, ...fields } = toCapacityBody(values, shown);
  return pools !== undefined && fields.effectiveFrom === target.effectiveFrom && fields.mdPerWeek === target.mdPerWeek && fields.wipLimit === target.wipLimit;
}

/** The capacity save vocabulary — a 409 is the date clash and is handled by the dialog (it marks the date field); `withSplit` names the split in the 400. */
export function capacitySaveErrorMessage(err: unknown, t: TFunction, withSplit = false): string {
  return saveErrorMessage(err, t, {
    forbidden: "teams.view.saveForbidden",
    notFound: "teams.view.saveGone",
    invalid: withSplit ? "teams.view.saveInvalidSplit" : "teams.view.saveInvalid",
    failedStatus: "common.error.saveFailedStatus",
    failed: "common.error.saveFailedNetwork",
  });
}
