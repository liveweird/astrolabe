import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { WeekLoad } from "../api/teams";
import { effectiveSeries, poolsInPlay, seriesWeek, type LoadSeries } from "../utils/poolLoad";
import type { LoadWeek } from "../utils/timelineLoad";
import { usePools } from "./usePools";
import { useStoredState } from "./useStoredState";

/** What {@link useLoadSeries} answers. */
export type LoadSeriesState = {
  /** The pools the picker offers, in the registry's order (name, then id); fewer than two = no picker. */
  choices: readonly number[];
  /** The series drawn: the stored choice while this view still has that pool in play, else the total. */
  series: LoadSeries;
  setSeries: (next: LoadSeries) => void;
  /** The weeks as the chosen series reads them: what the strip draws. */
  weeks: readonly LoadWeek[];
  /** A pool's name for the picker, the strip's caption and its cell titles; "Pool 12" for an id the registry lacks. */
  nameOf: (poolId: number) => string;
  /** The drawn series' name: "Total" or the pool's. */
  label: string;
};

const NO_CHOICES: readonly number[] = [];

const isLoadSeries = (value: unknown): value is LoadSeries => value === "total" || (typeof value === "number" && Number.isInteger(value) && value > 0);

/** One shared empty list. */
const NO_WEEKS: readonly WeekLoad[] = [];

/**
 * The team page's load series (2.0, `capacity-pools.md` "Web"): the Total or one pool, over the weeks the strip is drawing (`weeks`: the view's, or a previewed
 * proposal's). The pools on offer are those in play in `weeks` OR in `alongside` (the page's own weeks while a proposal previews), so a preview that names fewer pools
 * (unticked moves) neither hides the picker nor drops the pick. ONE browser-remembered choice through `localStorage` and `useStoredState`, like the zoom and the
 * baseline (best-effort). It is only DRAWN while two or more pools are on offer and it names one of them, so a stored pool this team lacks, or a team with one pool,
 * reads the total and writes nothing. Until the registry has answered (or failed) nothing pool-specific is drawn: no picker, no diamond, no name that is not known.
 */
export function useLoadSeries(weeks: readonly WeekLoad[], alongside: readonly WeekLoad[] = NO_WEEKS): LoadSeriesState {
  const [stored, setSeries] = useStoredState<LoadSeries>("team.loadSeries", "total", isLoadSeries);
  const { t } = useTranslation();
  const { pools, settled, failed } = usePools();
  const ready = settled || failed;
  const ids = useMemo(() => poolsInPlay([...weeks, ...alongside]), [weeks, alongside]);
  const choices = useMemo(() => {
    if (!ready) return NO_CHOICES;
    const inPlay = new Set(ids);
    const registered = pools.map((pool) => pool.id).filter((id) => inPlay.has(id));
    return [...registered, ...ids.filter((id) => !registered.includes(id))];
  }, [ids, pools, ready]);
  const series = effectiveSeries(stored, choices);
  const nameOf = (poolId: number) => pools.find((pool) => pool.id === poolId)?.name ?? t("pools.unknown", { id: poolId });
  const drawn = useMemo(() => weeks.map((week) => (ready ? seriesWeek(week, series) : { ...seriesWeek(week, series), overPools: [] })), [weeks, series, ready]);
  return { choices, series, setSeries, weeks: drawn, nameOf, label: series === "total" ? t("pools.load.total") : nameOf(series) };
}
