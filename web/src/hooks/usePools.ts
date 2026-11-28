import { useMemo } from "react";
import type { TFunction } from "i18next";
import { useQuery } from "@tanstack/react-query";
import { listCapacityPools, type CapacityPool } from "../api/capacityPools";

/** The query key of the registry: a pool write refreshes the `["capacity-pools"]` prefix. */
export const POOLS_QUERY_KEY = ["capacity-pools", "list"] as const;

/** Stable between renders while the read has not answered. */
const NONE: readonly CapacityPool[] = [];

/** What {@link usePools} answers. */
export type Pools = {
  /** The active pools, by name then id (the server's order). */
  pools: readonly CapacityPool[];
  /** Pool id → pool; a pool the read lacks (deleted since, or the read not answered yet) is absent. */
  byId: ReadonlyMap<number, CapacityPool>;
  /** The default pool's id, or null while no read has answered. */
  defaultId: number | null;
  /** The registry holds two or more pools: the only time a dialog shows its pool fields. False while the read is on its way or failed. */
  multiple: boolean;
  /** True once a read has succeeded (a failed re-read keeps the last copy): a name is called "deleted" only then, never from data that has not arrived. */
  settled: boolean;
  /** True while the read has failed and nothing was ever read. */
  failed: boolean;
  /** Reads the registry again; a read already in flight is kept, never restarted. */
  refetch: () => Promise<{ isError: boolean }>;
};

/** A pool's name by id from {@link Pools.byId}; an id the registry lacks (not read yet, or deleted) reads "Pool 12" - the ONE wording of an unnamed pool. */
export const poolNameOf = (byId: ReadonlyMap<number, CapacityPool>, poolId: number, t: TFunction): string => byId.get(poolId)?.name ?? t("pools.unknown", { id: poolId });

/**
 * The capacity pools as ONE cached query (no `staleTime`, like `useTeamOptions`: a pool another session just created must show) under `["capacity-pools","list"]` (the `useTeamColours`
 * shape): the Capacity pools page, the pool
 * pickers and every place that names a pool by id read it, so nothing joins pool names on the server's view documents.
 */
export function usePools(): Pools {
  const { data, isError, refetch } = useQuery({ queryKey: POOLS_QUERY_KEY, queryFn: listCapacityPools });
  return useMemo(() => {
    const pools = data ?? NONE;
    return {
      pools,
      byId: new Map(pools.map((pool) => [pool.id, pool])),
      defaultId: pools.find((pool) => pool.isDefault)?.id ?? null,
      multiple: pools.length >= 2,
      settled: data !== undefined,
      failed: isError && data === undefined,
      refetch: () => refetch({ cancelRefetch: false }),
    };
  }, [data, isError, refetch]);
}
