import { Badge, Group, Stack, Table, Text, Title } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { BaselineCapacity, BaselineCapacityFigure } from "../api/baselines";
import { splitDiffers, splitLine, splitOnlyChange } from "../utils/baselineSplit";
import ScrollRegion from "./ScrollRegion";
import { manDaysText } from "../utils/formatNumber";

const NO_WRAP = { whiteSpace: "nowrap" } as const;
const TABLE_MAX_HEIGHT = 420;

/** A capacity figure in words (man-days per week and the WIP limit); null = no capacity in force, a figure of its own, not zero. */
function figureText(figure: BaselineCapacityFigure | null, t: TFunction): string {
  if (figure === null) return t("baselines.compare.capacity.noCapacity");
  return t(figure.wipLimit === null ? "baselines.compare.capacity.figureNoWip" : "baselines.compare.capacity.figure", { md: manDaysText(t, figure.mdPerWeek), wip: figure.wipLimit });
}

/**
 * One side of a change row: the figure, then (dimmed) its frozen split. The split shows when it is a real one (two or more pools); on a row where
 * the two sides' splits differ it shows in full on both (one pool at 100 % too), so the difference can be read. `note` marks the row whose only
 * difference is the split. A side that recorded no split shows none: "not recorded" is no claim about the split.
 */
function FigureCell({ figure, full, note }: { figure: BaselineCapacityFigure | null; full: boolean; note: boolean }) {
  const { t } = useTranslation();
  const split = figure === null ? null : splitLine(figure.pools, t, full);
  return (
    <Table.Td>
      {figureText(figure, t)}
      {split !== null && (
        <Text size="xs" c="dimmed">
          {split}
        </Text>
      )}
      {note && (
        <Text size="xs" c="dimmed">
          {t("baselines.compare.capacity.splitOnly")}
        </Text>
      )}
    </Table.Td>
  );
}

/**
 * The Capacity section of the comparison page (1.26, h3): per team, the maximal date ranges on which its capacity (man-days per week AND WIP
 * limit) differs between the baseline and now (or the other baseline) - the server's ranges, read as they arrive (to = null: no end). Only the
 * changed teams are listed (at most 2,000 change rows, `truncated` says so). The facts are information, so every badge is gray. `captured` false
 * is UNKNOWN, not "no capacity": a baseline taken before baselines froze capacity. 2.0: each figure also shows the pool split it froze
 * (`FigureCell`; the server lists a split difference only when both sides recorded one, and such a row says it is the split alone that changed).
 */
export default function BaselineCapacitySection({ capacity, sides }: { capacity: BaselineCapacity; sides: { then: string; now: string } | null }) {
  const { t } = useTranslation();
  const tableLabel = t("baselines.compare.capacity.tableAria");
  return (
    <Stack gap="sm">
      <Title order={3} size="h4">
        {t("baselines.compare.capacity.title")}
      </Title>
      {!capacity.captured ? (
        <Text size="sm" c="dimmed">
          {t(sides === null ? "baselines.compare.capacity.notCaptured" : "baselines.compare.capacity.notCapturedAgainst")}
        </Text>
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {t("baselines.compare.capacity.intro")}
          </Text>
          <Group gap="xs" wrap="wrap">
            <Badge color="gray" tt="none">
              {t("baselines.compare.capacity.totals", { changed: capacity.totals.changedTeams, total: capacity.totals.teams })}
            </Badge>
          </Group>
          {capacity.teams.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("baselines.compare.capacity.none")}
            </Text>
          ) : (
            <ScrollRegion label={tableLabel} minWidth={760} maxHeight={TABLE_MAX_HEIGHT}>
              <Table aria-label={tableLabel} stickyHeader>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("baselines.compare.capacity.column.from")}</Table.Th>
                    <Table.Th>{t("baselines.compare.capacity.column.to")}</Table.Th>
                    <Table.Th>{sides === null ? t("baselines.compare.column.baseline") : t("baselines.compare.column.then", sides)}</Table.Th>
                    <Table.Th>{sides === null ? t("baselines.compare.column.current") : t("baselines.compare.column.now", sides)}</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                {/* One rowgroup per team: its name row heads the ranges under it. */}
                {capacity.teams.map((team) => (
                  <Table.Tbody key={team.teamId}>
                    <Table.Tr>
                      <Table.Th scope="rowgroup" colSpan={4}>
                        {team.teamName}
                      </Table.Th>
                    </Table.Tr>
                    {team.changes.map((change) => {
                      const full = splitDiffers(change.then?.pools, change.now?.pools);
                      return (
                        <Table.Tr key={change.from}>
                          <Table.Td style={NO_WRAP} ps="xl">
                            {change.from}
                          </Table.Td>
                          <Table.Td style={NO_WRAP}>{change.to ?? t("baselines.compare.capacity.openEnd")}</Table.Td>
                          <FigureCell figure={change.then} full={full} note={false} />
                          <FigureCell figure={change.now} full={full} note={splitOnlyChange(change.then, change.now)} />
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                ))}
              </Table>
            </ScrollRegion>
          )}
          {capacity.truncated && (
            <Text size="sm" c="dimmed" role="note">
              {t("baselines.compare.capacity.truncated", { count: capacity.teams.reduce((sum, team) => sum + team.changes.length, 0) })}
            </Text>
          )}
        </>
      )}
    </Stack>
  );
}
