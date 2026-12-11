import { Table } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { CriticalArrowRow } from "../utils/teamChain";
import { DependencyEndCell, DependencyLagText } from "./DependencyCells";
import ScrollRegion from "./ScrollRegion";
import TableDisclosure from "./TableDisclosure";

const NO_WRAP = { whiteSpace: "nowrap" } as const;
const TABLE_MAX_HEIGHT = 420;

/**
 * The critical arrows of a page as text (behind a disclosure): the arrows are `aria-hidden` decoration, so this table is their accessible equivalent. One row per critical dependency: predecessor and
 * successor each with their project and team as links, the type and the lag. Shared by the team page's and the project page's Critical chain sections (`timeline-links.md`); information only.
 */
export default function CriticalArrowsTable({ rows }: { rows: readonly CriticalArrowRow[] }) {
  const { t } = useTranslation();
  const label = t("timeline.criticalArrows.aria");
  return (
    <TableDisclosure showLabel={t("timeline.criticalArrows.show")} hideLabel={t("timeline.criticalArrows.hide")}>
      <ScrollRegion label={label} minWidth={640} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={label} stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("project.dependency.column.predecessor")}</Table.Th>
              <Table.Th>{t("project.dependency.column.successor")}</Table.Th>
              <Table.Th>{t("project.dependency.column.type")}</Table.Th>
              <Table.Th>{t("project.dependency.column.lag")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((row) => (
              <Table.Tr key={row.id}>
                <Table.Td>
                  <DependencyEndCell end={row.predecessor} />
                </Table.Td>
                <Table.Td>
                  <DependencyEndCell end={row.successor} />
                </Table.Td>
                <Table.Td style={NO_WRAP}>{t(`project.dependency.type.${row.type}`)}</Table.Td>
                <Table.Td style={NO_WRAP}>
                  <DependencyLagText lagDays={row.lagDays} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollRegion>
    </TableDisclosure>
  );
}
