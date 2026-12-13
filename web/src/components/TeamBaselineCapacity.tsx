import { Stack, Table, Text, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TeamView } from "../api/teams";
import { hasRealSplit, splitLine } from "../utils/baselineSplit";
import ScrollRegion from "./ScrollRegion";
import { formatMd } from "../utils/formatNumber";

const NO_WRAP = { whiteSpace: "nowrap" } as const;

/**
 * The capacity the picked baseline froze, beside the page's current Capacity table (1.26, under it): "was" next to "is", as the shadow bars
 * show "was" dates. The server's ranges as they arrive (each period to the day before the next, the last without end), read-only; nothing is
 * recomputed. `captured` false (a baseline taken before baselines froze capacity) is UNKNOWN: one dimmed note and no heading; captured with
 * no periods says the team had no capacity then. 2.0: a "Split" column (the frozen split by the names the server sent, deleted pools included) only
 * while a listed period froze a real split (two or more pools); a period that recorded none, or one pool at 100 %, shows "—" (as the WIP column does).
 */
export default function TeamBaselineCapacity({ baseline }: { baseline: NonNullable<TeamView["baseline"]> }) {
  const { t } = useTranslation();
  const { name, capacity } = baseline;
  if (!capacity.captured) {
    return (
      <Text size="sm" c="dimmed">
        {t("teams.view.baselineCapacity.notCaptured", { name })}
      </Text>
    );
  }
  const label = t("teams.view.baselineCapacity.aria", { name });
  const showSplit = capacity.periods.some((period) => hasRealSplit(period.pools));
  return (
    <Stack gap="xs">
      <Title order={4} size="h5">
        {t("teams.view.baselineCapacity.title", { name })}
      </Title>
      {capacity.periods.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("teams.view.baselineCapacity.none")}
        </Text>
      ) : (
        <ScrollRegion label={label} minWidth={520}>
          <Table aria-label={label}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("teams.view.baselineCapacity.column.from")}</Table.Th>
                <Table.Th>{t("teams.view.baselineCapacity.column.to")}</Table.Th>
                <Table.Th>{t("teams.view.period.mdPerWeek")}</Table.Th>
                <Table.Th>{t("teams.view.period.wipLimit")}</Table.Th>
                {showSplit && <Table.Th>{t("teams.view.split.column")}</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {capacity.periods.map((period) => (
                <Table.Tr key={period.from}>
                  <Table.Td style={NO_WRAP}>{period.from}</Table.Td>
                  <Table.Td style={NO_WRAP}>{period.to ?? t("teams.view.baselineCapacity.openEnd")}</Table.Td>
                  <Table.Td>{formatMd(t, period.mdPerWeek)}</Table.Td>
                  <Table.Td>{period.wipLimit ?? "—"}</Table.Td>
                  {showSplit && <Table.Td>{splitLine(period.pools, t) ?? "—"}</Table.Td>}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollRegion>
      )}
    </Stack>
  );
}
