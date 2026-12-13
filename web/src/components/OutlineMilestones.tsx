import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Stack, Table, Text, Title } from "@mantine/core";
import type { ProjectOutline } from "../api/outline";
import type { OutlineEntryEditor } from "../hooks/useOutlineEntries";
import type { OutlineFocusRequest } from "../utils/outlineTree";
import { formatMd, manDaysText } from "../utils/formatNumber";
import OutlineAddEntry from "./OutlineAddEntry";
import OutlineEntryRow from "./OutlineEntryRow";
import OutlineUnlisted from "./OutlineUnlisted";
import ScrollRegion from "./ScrollRegion";

/**
 * The list of milestones the leaves are assigned to (`outlines-web.md` "Web"): per entry its team, its figures by priority ("M 10 · S 4 · C 2", the server's `byPriority`) and
 * the outline's total with the plan's figure beside it where they differ, then the fixed Won't do row, the orange Not assigned line and the project's milestones the
 * list does not name. A row is focusable by key (`focusRequest`) so the missing list can lead here. With `entries` (the owner chain) the list is editable: names,
 * a new entry's team, order, removal, a new milestone and linking one the list did not name (`OutlineEntryRow.tsx`).
 */
export default function OutlineMilestones({
  outline,
  focusRequest,
  entries,
  teams,
  focusEntry,
}: {
  outline: ProjectOutline;
  focusRequest: OutlineFocusRequest | null;
  /** Null for a reader. */
  entries: OutlineEntryEditor | null;
  teams: readonly { id: number; name: string }[];
  /** Asks the page to focus an entry's row by key (null: the form that adds a milestone). */
  focusEntry: (key: string | null) => void;
}) {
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
              {entries !== null && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody ref={body}>
            {outline.entries.map((entry, index) => (
              <OutlineEntryRow
                key={entry.key}
                entry={entry}
                preview={outline.preview}
                editing={
                  entries === null
                    ? null
                    : { editor: entries, teams, index, count: outline.entries.length, neighbour: (outline.entries[index + 1] ?? outline.entries[index - 1])?.key ?? null, focusRow: focusEntry }
                }
              />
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
              <Table.Td ta="right">{formatMd(t, totals.wontDoMd)}</Table.Td>
              {entries !== null && <Table.Td />}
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
          {t("outline.milestones.notAssigned", { count: totals.unassignedCount, md: manDaysText(t, totals.unassignedMd) })}
        </Alert>
      )}
      {entries !== null && <OutlineAddEntry editor={entries} teams={teams} />}
      <OutlineUnlisted projectId={outline.projectId} milestones={outline.unlisted} truncated={outline.unlistedTruncated} editor={entries} focusEntry={focusEntry} />
    </Stack>
  );
}
