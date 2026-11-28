import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { poolNameOf, usePools } from "./usePools";

/**
 * A pool's name by id, from the ONE cached registry read (no view document carries a name), or `null` while it is not known yet: a caller that builds a
 * line around the name renders the line only once this answers. An id the answered read lacks may be a pool another session created since, so the
 * registry is read once more for that id before it is called a neutral "Deleted pool" (a stale stored document, or a pool deleted since); when a read failed
 * and never answered, or that re-read fails, "Pool 12".
 */
export function usePoolLabel(poolId: number): string | null {
  const { t } = useTranslation();
  const { byId, settled, failed, refetch } = usePools();
  const pool = byId.get(poolId);
  // What the one re-read said about this id: it is `gone` once the fresh registry still lacks it, `unknown` when that read failed.
  const [verdict, setVerdict] = useState<{ id: number; status: "gone" | "unknown" } | null>(null);
  const missing = settled && pool === undefined;
  const checked = verdict?.id === poolId;
  useEffect(() => {
    if (!missing || checked) return;
    let current = true;
    void refetch().then((result) => {
      if (current) setVerdict({ id: poolId, status: result.isError ? "unknown" : "gone" });
    });
    return () => {
      current = false;
    };
  }, [missing, checked, poolId, refetch]);
  if (pool) return pool.name;
  if (failed || (checked && verdict?.status === "unknown")) return poolNameOf(byId, poolId, t);
  return checked ? t("pools.deleted") : null;
}
