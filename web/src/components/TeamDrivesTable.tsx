import { Stack, Table } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { DrivenRow } from "../utils/teamDrives";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";
import SlackCell from "./SlackCell";
import TableDisclosure from "./TableDisclosure";

const TABLE_MAX_HEIGHT = 420;

/**
 * "Drives other projects" (2.5.0), the team page's Critical chain section's second table (behind a disclosure; the section's heading names it): one row per milestone of the
 * team that drives the end of another project - the milestone, its own project, its own slack (the figure the Slack column shows) and the driven projects, every name a link, so
 * the user can go to the project's page, which draws its whole chain. Information only; the figures are the server's.
 */
export default function TeamDrivesTable({ rows }: { rows: readonly DrivenRow[] }) {
  const { t } = useTranslation();
  const label = t("teams.view.drives.aria");
  return (
    <TableDisclosure showLabel={t("teams.view.drives.show")} hideLabel={t("teams.view.drives.hide")}>
      <ScrollRegion label={label} minWidth={640} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={label} stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("project.column.milestone")}</Table.Th>
              <Table.Th>{t("teams.view.column.project")}</Table.Th>
              <Table.Th>{t("project.column.slack")}</Table.Th>
              <Table.Th>{t("teams.view.drives.column")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(({ milestone, drives }) => (
              <Table.Tr key={milestone.id}>
                <Table.Td>
                  <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId: milestone.projectId }} name={milestone.name} size="sm" />
                </Table.Td>
                <Table.Td>
                  <EntityLink entity={{ kind: "project", id: milestone.projectId }} name={milestone.projectName} size="sm" />
                </Table.Td>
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
