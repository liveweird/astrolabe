import { Badge, Group, NumberInput, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CapacityPoolShare } from "../api/teams";
import type { CapacityPool } from "../api/capacityPools";
import { splitTotal, type Percents } from "../utils/poolSplit";
import PoolName from "./PoolName";

/**
 * A capacity period's split between the pools: one whole-number percent input per ACTIVE pool, in registry order, a live "Total: N %" line (orange
 * while it is not 100) and, once the caller has a verdict (`error`), the "must add up to 100 %" sentence. A pool of the stored split that is no longer
 * active (`stale`, the period's own shares the registry lacks) is shown read-only and flagged: its share is not sent, so the active pools carry the 100 %.
 * The caller decides WHEN to show it (a dialog shows pool fields only while the registry holds two or more pools) and owns the values.
 */
export default function PoolSplitFields({
  pools,
  value,
  onChange,
  stale = [],
  error,
}: {
  pools: readonly CapacityPool[];
  value: Percents;
  onChange: (next: Percents) => void;
  stale?: readonly CapacityPoolShare[];
  error?: string | null;
}) {
  const { t } = useTranslation();
  const total = splitTotal(value);
  return (
    <Stack gap="xs" role="group" aria-label={t("teams.view.split.title")}>
      <div>
        <Text size="sm" fw={500}>
          {t("teams.view.split.title")}
        </Text>
        <Text size="xs" c="dimmed">
          {t("teams.view.split.hint")}
        </Text>
      </div>
      {pools.map((pool) => (
        <NumberInput
          key={pool.id}
          label={pool.name}
          value={value[pool.id] ?? 0}
          onChange={(next) => onChange({ ...value, [pool.id]: next })}
          min={0}
          max={100}
          step={5}
          suffix=" %"
          allowDecimal={false}
          allowNegative={false}
          clampBehavior="none"
          error={error ? true : undefined}
        />
      ))}
      {stale.map((share) => (
        <Group key={share.poolId} gap="xs" wrap="nowrap" title={t("teams.view.split.inactiveHint")}>
          <Text size="sm" c="dimmed">
            <PoolName poolId={share.poolId} /> {share.percent} %
          </Text>
          <Badge color="orange" tt="none">
            {t("teams.view.split.inactive")}
          </Badge>
        </Group>
      ))}
      <Text size="sm" c={total === 100 ? "dimmed" : "orange"} aria-live="polite">
        {t("teams.view.split.total", { total: Number.isFinite(total) ? total : "?" })}
      </Text>
      {error && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
