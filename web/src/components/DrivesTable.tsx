import { Stack, Table } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { DrivenRow, NamedDrivenMilestone } from "../utils/drives";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";
import SlackCell from "./SlackCell";
import TableDisclosure from "./TableDisclosure";

const TABLE_MAX_HEIGHT = 420;

/** The rows name their project (the Project column, the team page's) or the table has no such column (`projectColumn={false}`, the project page's). */
type DrivesTableProps = { rows: readonly DrivenRow<NamedDrivenMilestone>[]; projectColumn?: true } | { rows: readonly DrivenRow[]; projectColumn: false };

/**
 * "Drives other projects" (2.5.0), a Critical chain section's table (behind a disclosure; the section's heading names it): one row per milestone that drives the end of another
 * project - the milestone, its own project (the team page's; the project page passes `projectColumn={false}`: every row is its own), its own slack (the figure the Slack column shows) and
 * the driven projects, every name a link, so the user can go to the project's page, which draws its whole chain. Information only; the figures are the server's.
 */
export default function DrivesTable(props: DrivesTableProps) {
  const { t } = useTranslation();
  // The Project column needs each milestone to name its project, so the two shapes differ in the type: `projectColumn: false` takes rows without a name (a null name = no cell).
  const rows = props.projectColumn === false ? props.rows.map((row) => ({ ...row, projectName: null })) : props.rows.map((row) => ({ ...row, projectName: row.milestone.projectName }));
  const label = t("timeline.drives.aria");
  return (
    <TableDisclosure showLabel={t("timeline.drives.show")} hideLabel={t("timeline.drives.hide")}>
      <ScrollRegion label={label} minWidth={640} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={label} stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("project.column.milestone")}</Table.Th>
              {props.projectColumn !== false && <Table.Th>{t("teams.view.column.project")}</Table.Th>}
              <Table.Th>{t("project.column.slack")}</Table.Th>
              <Table.Th>{t("timeline.drives.column")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(({ milestone, drives, projectName }) => (
              <Table.Tr key={milestone.id}>
                <Table.Td>
                  <EntityLink entity={{ kind: "milestone", id: milestone.id, projectId: milestone.projectId }} name={milestone.name} size="sm" />
                </Table.Td>
                {projectName !== null && (
                  <Table.Td>
                    <EntityLink entity={{ kind: "project", id: milestone.projectId }} name={projectName} size="sm" />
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
