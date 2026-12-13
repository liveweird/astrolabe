import type { TFunction } from "i18next";

/** English's week letter: only the default of `headerRows` for a caller with no language (the real one is `common.week.letter`, read by {@link weekLetterOf}). */
export const DEFAULT_WEEK_LETTER = "W";

/** The week letter of the viewer's language ("W" in English, "T" for tydzień in Polish): `common.week.letter`, the one source of every week label (the header, the weekly table). */
export const weekLetterOf = (t: TFunction): string => t("common.week.letter");

/** THE week label builder: the letter, the ISO week number on two digits and, for a week group, the ISO year ("W05", "T05", "W49 2026"). */
export const weekCode = (weekLetter: string, week: number, year?: number): string => `${weekLetter}${String(week).padStart(2, "0")}${year === undefined ? "" : ` ${year}`}`;
