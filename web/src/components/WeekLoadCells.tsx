import { Badge, Group, Stack, Text } from "@mantine/core";
import { Trans, useTranslation } from "react-i18next";
import type { WeekLoad } from "../api/teams";
import { weekPools, type PoolFigures } from "../utils/poolLoad";
import { formatMd, manDaysText } from "../utils/formatNumber";
import PoolName from "./PoolName";
import { warnsOverload } from "../utils/weekOverload";

/**
 * A week's verdicts as words — never colour alone: ORANGE "Overloaded · +2.50 MD" and/or ORANGE "Over WIP limit" (both warnings, nothing
 * moves), else a gray "OK" or, when the team has no capacity yet that week, a gray "No capacity". A week the server marks `flowCapacity`
 * (1.9: an open Flow capacity deviation's held days meet it) adds "Differs from Flow" beside the verdict — orange for WARNING, gray for INFO.
 * Used by the weekly load table (`TeamWeeklyLoad`; the Teams page's own weeks table, 1.21, is gone since 1.36); the text helpers sit in
 * `utils/weekLoadText.ts` (fast refresh: a component file exports components only).
 */
export function WeekStatus({ week }: { week: WeekLoad }) {
  const { t } = useTranslation();
  const warned = warnsOverload(week) || week.wipExceeded;
  return (
    <Group gap={6} wrap="nowrap">
      {week.overloaded && (
        // miw max-content: a badge shrinks (and clips its sentence with an ellipsis) when the table is tight; the column grows instead.
        <Badge color="orange" tt="none" miw="max-content">
          {t("teams.view.status.overloaded", { md: manDaysText(t, week.overloadMd ?? week.load - (week.capacity ?? 0)) })}
        </Badge>
      )}
      {!week.overloaded && week.poolOverloaded === true && (
        // A pool over its share while the total is not: the verdict the deep link and the badge count (the pool detail is the Pools column's).
        <Badge color="orange" tt="none" miw="max-content">
          {t("teams.view.status.poolOverloaded")}
        </Badge>
      )}
      {week.wipExceeded && (
        <Badge color="orange" tt="none" miw="max-content">
          {t("teams.view.status.wipExceeded")}
        </Badge>
      )}
      {!warned && (
        <Badge color="gray" tt="none" miw="max-content">
          {t(week.capacity === null ? "teams.view.status.noCapacity" : "teams.view.status.ok")}
        </Badge>
      )}
      {week.flowCapacity != null && (
        <Badge color={week.flowCapacity === "WARNING" ? "orange" : "gray"} tt="none" miw="max-content" data-flow-badge={week.flowCapacity}>
          {t("teams.view.status.flowCapacity")}
        </Badge>
      )}
    </Group>
  );
}

/** The line's wording: the figures against the pool's share, or the load alone while the team has no capacity, or the over-its-share sentence. */
const lineKey = (pool: PoolFigures) => {
  if (pool.capacity === null) return "pools.load.lineNoCapacity";
  return pool.overloaded ? "pools.load.lineOver" : "pools.load.line";
};

/**
 * The weekly table's Pools cell (2.0, drawn only while the table's weeks name two or more pools): one line per pool in play that week, "Product 8.00 / 7.50" (load
 * over the pool's share; the load alone when the team has no capacity), a pool over its share saying so in words, "over its share by 0.5" (the Status cell's orange
 * "Pool over its share" is the same verdict), a week with no pool in play "—".
 */
export function WeekPools({ week }: { week: WeekLoad }) {
  const pools = weekPools(week);
  if (pools.length === 0) return <>—</>;
  return (
    <Stack gap={0}>
      {pools.map((pool) => (
        <Text key={pool.poolId} size="sm" inherit fw={pool.overloaded ? 600 : undefined} style={{ whiteSpace: "nowrap" }}>
          <Trans
            i18nKey={lineKey(pool)}
            values={{ load: formatMd(pool.load), capacity: formatMd(pool.capacity ?? 0), md: formatMd(pool.overloadMd ?? pool.load - (pool.capacity ?? 0)) }}
            components={{ pool: <PoolName poolId={pool.poolId} fallback="—" /> }}
          />
        </Text>
      ))}
    </Stack>
  );
}
