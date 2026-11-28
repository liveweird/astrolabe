import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Badge, Group, Stack, Table, Text, Title } from "@mantine/core";
import type { OutlineEntry, OutlineMilestone, OutlinePreview, ProjectOutline } from "../api/outline";
import { refOf } from "../utils/entityLinks";
import { fromCenti, toCenti } from "../utils/outlineTotals";
import { outlineEntryLabel, type OutlineFocusRequest } from "../utils/outlineTree";
import { formatMd } from "../utils/timelineLoad";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";
import classes from "../theme.module.css";

const SHRINK = { whiteSpace: "nowrap" } as const;

/** "M 10 · S 4 · C 2" (and "no priority 0.75" when some leaves have none): the parts are abbreviations that name themselves. */
function Figures({ entry }: { entry: OutlineEntry }) {
  const { t } = useTranslation();
  const { must, should, could, none } = entry.byPriority;
  const parts = [
    { key: "MUST", md: must },
    { key: "SHOULD", md: should },
    { key: "COULD", md: could },
  ] as const;
  return (
    <Text size="sm" style={SHRINK}>
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && " · "}
          <abbr title={t(`outline.priority.${part.key}`)}>{t(`outline.priority.${part.key}Short`)}</abbr> {formatMd(part.md)}
        </span>
      ))}
      {none > 0 && ` · ${t("outline.priority.none").toLowerCase()} ${formatMd(none)}`}
    </Text>
  );
}

/** The entry's team: a linked milestone's own, else (a new entry) the team its create names. */
function teamOf(entry: OutlineEntry, creates: OutlinePreview["creates"]): { id: number | null; name: string | null } {
  if (entry.milestone !== null) return { id: entry.milestone.teamId, name: entry.milestone.teamName };
  const create = creates.find((candidate) => candidate.entryKey === entry.key);
  return { id: create?.teamId ?? entry.teamId, name: create?.teamName ?? null };
}

function EntryRow({ entry, outline }: { entry: OutlineEntry; outline: ProjectOutline }) {
  const { t } = useTranslation();
  const { preview } = outline;
  const team = teamOf(entry, preview.creates);
  // Hundredths, like the server: 0.1 + 0.2 is 0.3 and equals a plan figure of 0.3.
  const total = toCenti(entry.byPriority.must) + toCenti(entry.byPriority.should) + toCenti(entry.byPriority.could) + toCenti(entry.byPriority.none);
  const plan = entry.milestone === null ? null : toCenti(entry.milestone.estimateMd);
  const kept = preview.kept.some((item) => item.entryKey === entry.key && item.reason === "NOTHING_ASSIGNED");
  return (
    <Table.Tr data-entry-key={entry.key} tabIndex={-1} className={classes.outlineStop}>
      <Table.Td>
        <Group gap="xs" wrap="wrap">
          <Text size="sm">{outlineEntryLabel(entry, t("outline.milestones.gone"))}</Text>
          {entry.milestoneId === null && <Badge>{t("outline.milestones.isNew")}</Badge>}
          {entry.gone && <Badge color="orange">{t("outline.milestones.gone")}</Badge>}
        </Group>
        {entry.name !== null && entry.milestone !== null && entry.name !== entry.milestone.name && (
          <Text size="xs" c="dimmed">
            {t("outline.milestones.renamedFrom", { name: entry.milestone.name })}
          </Text>
        )}
      </Table.Td>
      <Table.Td>{team.name === null ? t("outline.milestones.teamUnknown") : <EntityLink entity={refOf("team", team.id)} name={team.name} />}</Table.Td>
      <Table.Td>
        <Figures entry={entry} />
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm">{formatMd(fromCenti(total))}</Text>
        {kept ? (
          <Text size="xs" c="dimmed">
            {t("outline.milestones.kept")}
          </Text>
        ) : (
          plan !== null && plan !== total && (
            <Text size="xs" c="dimmed">
              {t("outline.milestones.inPlan", { md: formatMd(fromCenti(plan)) })}
            </Text>
          )
        )}
      </Table.Td>
    </Table.Tr>
  );
}

function Unlisted({ projectId, milestones, truncated }: { projectId: number; milestones: readonly OutlineMilestone[]; truncated: boolean }) {
  const { t } = useTranslation();
  if (milestones.length === 0) return null;
  return (
    <Stack gap="xs">
      <Title order={4}>{t("outline.milestones.unlistedHeading")}</Title>
      <Text size="sm" c="dimmed">
        {t("outline.milestones.unlistedNote")}
        {truncated && ` ${t("outline.milestones.unlistedCut", { count: milestones.length })}`}
      </Text>
      <ScrollRegion label={t("outline.milestones.unlistedAria")} minWidth={480}>
        <Table aria-label={t("outline.milestones.unlistedAria")}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("outline.milestones.name")}</Table.Th>
              <Table.Th>{t("outline.milestones.team")}</Table.Th>
              <Table.Th ta="right">{t("outline.tree.estimate")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {milestones.map((milestone) => (
              <Table.Tr key={milestone.id}>
                <Table.Td>
                  <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId }} name={milestone.name} />
                  {milestone.startDate === null && (
                    <Text size="xs" c="dimmed">
                      {t("outline.milestones.unscheduled")}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <EntityLink entity={refOf("team", milestone.teamId)} name={milestone.teamName} />
                </Table.Td>
                <Table.Td ta="right">{formatMd(milestone.estimateMd)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollRegion>
    </Stack>
  );
}

/**
 * The list of milestones the leaves are assigned to (`outlines.md` "Web"): per entry its team, its figures by priority ("M 10 · S 4 · C 2", the server's `byPriority`) and
 * the outline's total with the plan's figure beside it where they differ, then the fixed Won't do row, the orange Not assigned line and the project's milestones the
 * list does not name. A row is focusable by key (`focusRequest`) so the missing list can lead here.
 */
export default function OutlineMilestones({ outline, focusRequest }: { outline: ProjectOutline; focusRequest: OutlineFocusRequest | null }) {
  const { t } = useTranslation();
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    if (focusRequest?.kind !== "entry") return;
    [...(body.current?.querySelectorAll<HTMLElement>("[data-entry-key]") ?? [])].find((row) => row.dataset.entryKey === focusRequest.key)?.focus();
  }, [focusRequest]);
  const { totals } = outline.preview;
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("outline.milestones.heading")}
      </Title>
      <ScrollRegion label={t("outline.milestones.aria")} minWidth={560}>
        <Table aria-label={t("outline.milestones.aria")}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("outline.milestones.name")}</Table.Th>
              <Table.Th>{t("outline.milestones.team")}</Table.Th>
              <Table.Th>{t("outline.milestones.byPriority")}</Table.Th>
              <Table.Th ta="right">{t("outline.milestones.total")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody ref={body}>
            {outline.entries.map((entry) => (
              <EntryRow key={entry.key} entry={entry} outline={outline} />
            ))}
            <Table.Tr>
              <Table.Td>
                <Text size="sm">{t("outline.milestones.wontDo")}</Text>
                <Text size="xs" c="dimmed">
                  {t("outline.milestones.wontDoNote")}
                </Text>
              </Table.Td>
              <Table.Td />
              <Table.Td />
              <Table.Td ta="right">{formatMd(totals.wontDoMd)}</Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>
      </ScrollRegion>
      {outline.entries.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("outline.milestones.empty")}
        </Text>
      )}
      {totals.unassignedCount > 0 && (
        <Alert color="orange" variant="light" role="note">
          {t("outline.milestones.notAssigned", { count: totals.unassignedCount, md: formatMd(totals.unassignedMd) })}
        </Alert>
      )}
      <Unlisted projectId={outline.projectId} milestones={outline.unlisted} truncated={outline.unlistedTruncated} />
    </Stack>
  );
}
