import { Stack, Table, Text } from "@mantine/core";
import type { ParseKeys } from "i18next";
import { useTranslation } from "react-i18next";
import type { DrivenProject } from "../utils/roadmapCritical";
import EntityLink from "./EntityLink";
import ScrollRegion from "./ScrollRegion";

const NO_WRAP = { whiteSpace: "nowrap" } as const;
const TABLE_MAX_HEIGHT = 420;

/**
 * "Drives other projects" (2.6.0), the second block of the roadmap's and the programs page's critical-path panel: the sentence (which says what "drives" means) and a small table, one row per
 * OTHER project whose end a milestone of the picked project drives - the project as the way into its page (dimmed with the page's `notShown` mark when its row is not on the timeline, like
 * the upstream table's), its program and how many of the picked project's milestones drive it. Information only: no row is outlined, no arrow drawn; the figures and the order are the server's.
 */
export default function RoadmapDrives({ name, rows, shown, notShown }: { name: string; rows: readonly DrivenProject[]; shown: ReadonlySet<number>; notShown: ParseKeys }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  const label = t("roadmap.critical.drives.tableAria", { name });
  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>
        {t("roadmap.critical.drives.title")}
      </Text>
      <Text size="sm" c="dimmed">
        {t("roadmap.critical.drives.intro", { name, count: rows.length })}
      </Text>
      <ScrollRegion label={label} minWidth={520} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={label}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("roadmap.critical.drives.column.project")}</Table.Th>
              <Table.Th>{t("roadmap.critical.column.program")}</Table.Th>
              <Table.Th>{t("roadmap.critical.drives.column.milestones")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map(({ project, milestones }) => (
              <Table.Tr key={project.id}>
                <Table.Td>
                  <EntityLink entity={{ kind: "project", id: project.id }} name={project.name} />
                  {!shown.has(project.id) && (
                    <Text span size="sm" c="dimmed">
                      {" "}
                      {t(notShown)}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  <EntityLink entity={{ kind: "program", id: project.programId }} name={project.programName} />
                </Table.Td>
                <Table.Td style={NO_WRAP}>{t("roadmap.critical.drives.milestones", { count: milestones })}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollRegion>
    </Stack>
  );
}
