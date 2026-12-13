import { useTranslation } from "react-i18next";
import { Badge, List, Stack, Table, Text, Title } from "@mantine/core";
import type { OutlineVersion } from "../api/outline";
import { formatDate } from "../utils/formatDate";
import { isoDateToEpochMillis } from "../utils/isoDate";
import { formatMd, manDaysText } from "../utils/formatNumber";
import EntityLink from "./EntityLink";
import EntitySentence from "./EntitySentence";
import NoBreak from "./NoBreak";
import OutlineFigures from "./OutlineFigures";
import ScrollRegion from "./ScrollRegion";
import classes from "../theme.module.css";

/**
 * What an apply did, per list entry, as the version froze it (`outlines-web.md` "Web"): the milestone, what happened to it, its estimate (from and to where it changed), the
 * leaves assigned and their man-days by priority; then the project's milestones the list did not name, which the apply left alone.
 */
export default function OutlineVersionMilestones({ version }: { version: OutlineVersion }) {
  const { t } = useTranslation();
  const { applied, unlisted, unlistedCount } = version;
  const { projectId } = version.version;
  // A team stays TEXT here: the version froze its name, not its id, and a name looked up now can be another team after a rename.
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
                    <Text size="sm">
                      <EntityLink entity={{ kind: "milestone", id: entry.milestoneId, projectId }} name={entry.name} />
                    </Text>
                    {entry.nameFrom !== null && (
                      <Text size="xs" c="dimmed">
                        {t("outline.milestones.renamedFrom", { name: entry.nameFrom })}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>{entry.teamName}</Table.Td>
                  <Table.Td>
                    <Badge color={entry.action === "CREATED" ? "green" : "gray"}>
                      {t(`outline.version.action.${entry.action}`)}
                    </Badge>
                  </Table.Td>
                  <Table.Td ta="right" className={classes.noBreak}>
                    {entry.estimateFromMd != null && entry.estimateFromMd !== entry.estimateMd
                      ? t("outline.apply.change", { from: formatMd(t, entry.estimateFromMd), to: formatMd(t, entry.estimateMd) })
                      : formatMd(t, entry.estimateMd)}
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
              <List.Item key={milestone.id}>
                <EntitySentence
                  text={(marks) =>
                    milestone.startDate === null
                      ? t("outline.version.unlistedUnscheduled", { name: marks.name, team: milestone.teamName, md: marks.md })
                      : t("outline.version.unlistedScheduled", { name: marks.name, team: milestone.teamName, md: marks.md, start: formatDate(isoDateToEpochMillis(milestone.startDate)) })
                  }
                  slots={{
                    name: <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId }} name={milestone.name} underline="always" />,
                    md: <NoBreak>{manDaysText(t, milestone.estimateMd)}</NoBreak>,
                  }}
                />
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
