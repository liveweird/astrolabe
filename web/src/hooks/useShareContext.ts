import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { TeamView } from "../api/teams";
import { usePools } from "./usePools";
import type { ShareContext } from "./useScheduleProposal";

const NO_PERIODS: TeamView["capacity"]["periods"] = [];

/**
 * What the team page's own proposal reads to tell "no share for the pool" from "no capacity" (2.0.0): the page's capacity periods, which carry
 * their splits, and a pool's name from the one cached registry (an id it lacks reads "Pool 12").
 */
export function useShareContext(view: TeamView | undefined): ShareContext {
  const { t } = useTranslation();
  const { byId } = usePools();
  const periods = view?.capacity.periods ?? NO_PERIODS;
  return useMemo(
    () => ({ periods, poolName: (poolId) => byId.get(poolId)?.name ?? t("pools.unknown", { id: poolId }) }),
    [periods, byId, t],
  );
}
