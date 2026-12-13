import type { TFunction } from "i18next";
import { isoWeekOf, toEpochDay } from "./timelineScale";
import { weekCode, weekLetterOf } from "./weekCode";

/** "W05 · 2027-02-01" (Polish "T05 · 2027-02-01"): the ISO week number and its Monday (the date sorts and is what the strip positions). */
export const weekLabel = (t: TFunction, weekStart: string) => `${weekCode(weekLetterOf(t), isoWeekOf(toEpochDay(weekStart)).week)} · ${weekStart}`;
