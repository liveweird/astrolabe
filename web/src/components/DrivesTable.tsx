import { Stack, Table } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { DrivenRow } from "../utils/drives";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";
import SlackCell from "./SlackCell";
import TableDisclosure from "./TableDisclosure";

const TABLE_MAX_HEIGHT = 420;

/**
 * "Drives other projects" (2.5.0), a Critical chain section's table (behind a disclosure; the section's heading names it): one row per milestone that drives the end of another
 * project - the milestone, its own project (the team page's; the project page passes `projectColumn={false}`: every row is its own), its own slack (the figure the Slack column shows) and
 * the driven projects, every name a link, so the user can go to the project's page, which draws its whole chain. Information only; the figures are the server's.
 */
export default function DrivesTable({ rows, projectColumn = true }: { rows: readonly DrivenRow[]; projectColumn?: boolean }) {
  const { t } = useTranslation();
  const label = t("timeline.drives.aria");
  return (
    <TableDisclosure showLabel={t("timeline.drives.show")} hideLabel={t("timeline.drives.hide")}>
      <ScrollRegion label={label} minWidth={640} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={label} stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("project.column.milestone")}</Table.Th>
              {projectColumn && <Table.Th>{t("teams.view.column.project")}</Table.Th>}
              <Table.Th>{t("project.column.slack")}</Table.Th>
              <Table.Th>{t("timeline.drives.column")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(({ milestone, drives }) => (
              <Table.Tr key={milestone.id}>
                <Table.Td>
                  <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId: milestone.projectId }} name={milestone.name} size="sm" />
                </Table.Td>
                {projectColumn && (
                  <Table.Td>
                    <EntityLink entity={{ kind: "project", id: milestone.projectId }} name={milestone.projectName ?? ""} size="sm" />
                  </Table.Td>
                )}
                <Table.Td style={{ whiteSpace: "nowrap" }}>
                  <SlackCell slackDays={milestone.slackDays} critical={milestone.critical} />
                </Table.Td>
                <Table.Td>
                  <Stack gap={2}>
                    {drives.map((project) => (
                      <EntityLink key={project.projectId} entity={{ kind: "project", id: project.projectId }} name={project.projectName} size="sm" />
                    ))}
                  </Stack>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollRegion>
    </TableDisclosure>
  );
}
