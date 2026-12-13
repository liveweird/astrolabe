import { useTranslation } from "react-i18next";
import { Button, Stack, Table, Text, Title } from "@mantine/core";
import type { OutlineMilestone } from "../api/outline";
import type { OutlineEntryEditor } from "../hooks/useOutlineEntries";
import { refOf } from "../utils/entityLinks";
import { formatMd } from "../utils/formatNumber";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";

/** The project's milestones the list does not name: an apply leaves them as they are; the owner chain can add one to the list (it stays linked, with its own name and team). */
export default function OutlineUnlisted({
  projectId,
  milestones,
  truncated,
  editor,
  focusEntry,
}: {
  projectId: number;
  milestones: readonly OutlineMilestone[];
  truncated: boolean;
  /** Null for a reader. */
  editor: OutlineEntryEditor | null;
  /** The new entry's row takes the focus (the button that was pressed goes away with its row). */
  focusEntry: (key: string | null) => void;
}) {
  const { t } = useTranslation();
  if (milestones.length === 0) return null;
  return (
    <Stack gap="xs">
      <Title order={4}>{t("outline.milestones.unlistedHeading")}</Title>
      <Text size="sm" c="dimmed">
        {t("outline.milestones.unlistedNote")}
        {truncated &&
          ` ${t("outline.milestones.unlistedCut", { count: milestones.length })}`}
      </Text>
      <ScrollRegion label={t("outline.milestones.unlistedAria")} minWidth={480}>
        <Table aria-label={t("outline.milestones.unlistedAria")}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("outline.milestones.name")}</Table.Th>
              <Table.Th>{t("outline.milestones.team")}</Table.Th>
              <Table.Th ta="right">{t("outline.tree.estimate")}</Table.Th>
              {editor !== null && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {milestones.map((milestone) => (
              <Table.Tr key={milestone.id}>
                <Table.Td>
                  <EntityLink
                    entity={{ kind: "milestone", id: milestone.id, projectId }}
                    name={milestone.name}
                  />
                  {milestone.startDate === null && (
                    <Text size="xs" c="dimmed">
                      {t("outline.milestones.unscheduled")}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <EntityLink
                    entity={refOf("team", milestone.teamId)}
                    name={milestone.teamName}
                  />
                </Table.Td>
                <Table.Td ta="right">{formatMd(t, milestone.estimateMd)}</Table.Td>
                {editor !== null && (
                  <Table.Td ta="right" style={{ width: 1 }}>
                    <Button
                      variant="default"
                      size="compact-xs"
                      aria-label={t("outline.entries.linkAria", {
                        name: milestone.name,
                      })}
                      onClick={() => {
                        const key = editor.link(milestone);
                        if (key !== null) focusEntry(key);
                      }}
                    >
                      {t("outline.entries.link")}
                    </Button>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollRegion>
    </Stack>
  );
}
