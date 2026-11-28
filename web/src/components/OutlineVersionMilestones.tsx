import { useTranslation } from "react-i18next";
import { Badge, List, Stack, Table, Text, Title } from "@mantine/core";
import type { OutlineVersion } from "../api/outline";
import { formatDate } from "../utils/formatDate";
import { isoDateToEpochMillis } from "../utils/isoDate";
import { formatMd, manDaysText } from "../utils/formatNumber";
import OutlineFigures from "./OutlineFigures";
import ScrollRegion from "./ScrollRegion";

/**
 * What an apply did, per list entry, as the version froze it (`outlines-web.md` "Web"): the milestone, what happened to it, its estimate (from and to where it changed), the
 * leaves assigned and their man-days by priority; then the project's milestones the list did not name, which the apply left alone.
 */
export default function OutlineVersionMilestones({ version }: { version: OutlineVersion }) {
  const { t } = useTranslation();
  const { applied, unlisted, unlistedCount } = version;
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("outline.version.milestones")}
      </Title>
      {applied.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("outline.milestones.empty")}
        </Text>
      ) : (
        <ScrollRegion label={t("outline.version.milestonesAria")} minWidth={720}>
          <Table aria-label={t("outline.version.milestonesAria")}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("outline.milestones.name")}</Table.Th>
                <Table.Th>{t("outline.milestones.team")}</Table.Th>
                <Table.Th>{t("outline.version.did")}</Table.Th>
                <Table.Th ta="right">{t("outline.version.estimate")}</Table.Th>
                <Table.Th ta="right">{t("outline.version.leaves")}</Table.Th>
                <Table.Th>{t("outline.milestones.byPriority")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {applied.map((entry) => (
                <Table.Tr key={entry.key}>
                  <Table.Td>
                    <Text size="sm">{entry.name}</Text>
                    {entry.nameFrom !== null && (
                      <Text size="xs" c="dimmed">
                        {t("outline.milestones.renamedFrom", { name: entry.nameFrom })}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{entry.teamName}</Table.Td>
                  <Table.Td>
                    <Badge color={entry.action === "CREATED" ? "green" : entry.action === "UPDATED" ? "cyan" : "gray"}>
                      {t(`outline.version.action.${entry.action}`)}
                    </Badge>
                  </Table.Td>
                  <Table.Td ta="right">
                    {entry.estimateFromMd != null && entry.estimateFromMd !== entry.estimateMd
                      ? t("outline.apply.change", { from: formatMd(entry.estimateFromMd), to: formatMd(entry.estimateMd) })
                      : formatMd(entry.estimateMd)}
                  </Table.Td>
                  <Table.Td ta="right">{entry.leafCount}</Table.Td>
                  <Table.Td>
                    <OutlineFigures figures={entry.byPriority} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollRegion>
      )}
      {unlistedCount > 0 && (
        <Stack gap={4}>
          <Text size="sm" fw={600}>
            {t("outline.version.unlisted", { n: unlistedCount })}
          </Text>
          <Text size="sm">{t("outline.apply.unlistedNote")}</Text>
          <List size="sm" aria-label={t("outline.apply.unlistedAria")}>
            {unlisted.map((milestone) => (
              <List.Item key={milestone.milestoneId}>
                {milestone.startDate === null
                  ? t("outline.version.unlistedUnscheduled", { name: milestone.name, team: milestone.teamName, md: manDaysText(t, milestone.estimateMd) })
                  : t("outline.version.unlistedScheduled", { name: milestone.name, team: milestone.teamName, md: manDaysText(t, milestone.estimateMd), start: formatDate(isoDateToEpochMillis(milestone.startDate)) })}
              </List.Item>
            ))}
          </List>
          {unlistedCount > unlisted.length && (
            <Text size="sm" c="dimmed">
              {t("outline.milestones.unlistedCut", { count: unlisted.length })}
            </Text>
          )}
        </Stack>
      )}
    </Stack>
  );
}
