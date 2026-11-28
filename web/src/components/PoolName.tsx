import type { ReactNode } from "react";
import { usePoolLabel } from "../hooks/usePoolLabel";

/**
 * A pool's name by id, as plain text, never a link (a pool has no page of its own); the rules of the lookup, the "Deleted pool" and "Pool 12" fallbacks are
 * `usePoolLabel`'s. Nothing is said while the name is not known yet, or `fallback` (a dash in a table cell).
 */
export default function PoolName({ poolId, fallback = null }: { poolId: number; fallback?: ReactNode }) {
  const label = usePoolLabel(poolId);
  return <>{label ?? fallback}</>;
}
