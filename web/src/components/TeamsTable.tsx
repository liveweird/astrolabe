import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import { Anchor, Badge, Group, Menu, Stack, Table, Text } from "@mantine/core";
import { IconPencil, IconTrash } from "@tabler/icons-react";
import type { TeamLoadRow, TeamLoadView } from "../api/teamLoad";
import type { TeamColour } from "../utils/teamColours";
import { entityPath, refOf } from "../utils/entityLinks";
import { teamWeeklyLoadPath } from "../utils/teamLinks";
import type { WeeklyLoadKind } from "../utils/weeklyLoadAddress";
import BadgeLink from "./BadgeLink";
import DestructiveMenuItem from "./DestructiveMenuItem";
import EntityLink from "./EntityLink";
import RowActionsMenu from "./RowActionsMenu";
import ScrollRegion from "./ScrollRegion";
import type { TeamSortField } from "../utils/teamLoadSort";
import SortHeader, { type SortDir } from "./SortHeader";
import TeamSwatch from "./TeamSwatch";

/** One orange warning badge, only while positive (a zero figure is not a claim); `text` is the worded figure. */
function WarningBadge({ text }: { text: string | null }) {
  return text === null ? null : (
    <Badge color="orange">
      {text}
    </Badge>
  );
}

/**
 * A row's week-count badge, a link to the weeks behind it (1.36: the team page's weekly load table, opened, focused and scrolled to the first week of its `kind`; `teamWeeklyLoadPath`). Only while
 * positive. The link's name starts with the figure and says where it goes, with the team's name (the same figure shows on every row).
 */
function WeeksBadge({ row, kind, color, figure }: { row: TeamLoadRow; kind: WeeklyLoadKind; color: "orange" | "gray"; figure: string | null }) {
  const { t } = useTranslation();
  return figure === null ? null : (
    <BadgeLink whole to={teamWeeklyLoadPath(row.id, kind)} color={color} ariaLabel={t("teamLoad.weeklyLoadAria", { figure, name: row.name })}>
      {figure}
    </BadgeLink>
  );
}

/** The facts line: the totals exactly as the server counted them over EVERY team (never recounted from the rows a filter or the cap left). */
export function TeamsFacts({ totals }: { totals: TeamLoadView["totals"] }) {
  const { t } = useTranslation();
  return (
    <Group gap="md" role="group" aria-label={t("teams.factsAria")}>
      <Text size="sm">{t("teamLoad.facts.teams", { count: totals.teams })}</Text>
      <Text size="sm">{t("home.plan.notScheduled", { count: totals.unscheduledMilestones })}</Text>
      <WarningBadge text={totals.overloadedTeams > 0 ? t("home.roadmap.overloadedTeams", { count: totals.overloadedTeams }) : null} />
      <WarningBadge text={totals.wipExceededTeams > 0 ? t("home.roadmap.wipTeams", { count: totals.wipExceededTeams }) : null} />
    </Group>
  );
}

/** The manager and the three week columns keep one line, so the Name column takes what is left (its description is clamped to one line anyway). */
const NO_WRAP = { whiteSpace: "nowrap" } as const;

const HEADERS = [
  { field: "name", label: "common.field.name", align: undefined },
  { field: "manager", label: "teams.column.manager", align: undefined },
  { field: "milestones", label: "home.mine.column.milestones", align: "right" },
  { field: "unscheduledMilestones", label: "home.mine.column.notScheduled", align: "right" },
  { field: "overloadedWeeks", label: "teamLoad.column.overloaded", align: undefined },
  { field: "wipExceededWeeks", label: "teamLoad.column.wip", align: undefined },
  { field: "weeksWithoutCapacity", label: "teamLoad.column.capacity", align: undefined },
] as const satisfies readonly { field: TeamSortField; label: string; align?: "right" }[];

type RowProps = {
  row: TeamLoadRow;
  colour: TeamColour | undefined;
  /** ADMIN: the row's kebab (Edit, Delete). A UX gate only; the server decides. */
  admin: boolean;
  onEdit: (row: TeamLoadRow) => void;
  onDelete: (row: TeamLoadRow) => void;
};

function TeamRow({ row, colour, admin, onEdit, onDelete }: RowProps) {
  const { t } = useTranslation();
  return (
    <Table.Tr>
      <Table.Td>
        <Stack gap={0}>
          {/* The name is the way into the team page - a real link (the detail-link rule); its colour swatch stands before it. */}
          <Group gap="xs" wrap="nowrap">
            <TeamSwatch colour={colour} />
            <EntityLink entity={{ kind: "team", id: row.id }} name={row.name} size="sm" fw={500} />
          </Group>
          {row.description !== null && row.description !== "" && (
            <Text size="xs" c="dimmed" lineClamp={1}>
              {row.description}
            </Text>
          )}
        </Stack>
      </Table.Td>
      <Table.Td style={NO_WRAP}>
        <Text size="sm" c={row.managerName === null ? "dimmed" : undefined}>
          {row.managerName === null ? t("teams.noManager") : <EntityLink entity={refOf("person", row.managerPersonId)} name={row.managerName} />}
        </Text>
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm">{row.milestones}</Text>
      </Table.Td>
      <Table.Td ta="right">
        {row.unscheduledMilestones > 0 ? (
          <Anchor
            component={RouterLink}
            to={entityPath({ kind: "team", id: row.id })}
            size="sm"
            aria-label={t("teamLoad.notScheduledAria", { count: row.unscheduledMilestones, name: row.name })}
          >
            {row.unscheduledMilestones}
          </Anchor>
        ) : (
          <Text size="sm">{row.unscheduledMilestones}</Text>
        )}
      </Table.Td>
      <Table.Td style={NO_WRAP}>
        <WeeksBadge row={row} kind="overloaded" color="orange" figure={row.overloadedWeeks > 0 ? t("teams.view.overloadedWeeks", { count: row.overloadedWeeks }) : null} />
      </Table.Td>
      <Table.Td style={NO_WRAP}>
        <WeeksBadge row={row} kind="wip" color="orange" figure={row.wipExceededWeeks > 0 ? t("teams.view.wipWeeks", { count: row.wipExceededWeeks }) : null} />
      </Table.Td>
      <Table.Td style={NO_WRAP}>
        <WeeksBadge row={row} kind="nocapacity" color="gray" figure={row.weeksWithoutCapacity > 0 ? t("teamLoad.withoutCapacity", { count: row.weeksWithoutCapacity }) : null} />
      </Table.Td>
      {admin && (
        <Table.Td style={{ width: 1 }} ta="right">
          <RowActionsMenu label={t("common.table.operationsAria", { name: row.name })}>
            <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => onEdit(row)} aria-label={t("common.action.editAria", { name: row.name })}>
              {t("common.action.edit")}
            </Menu.Item>
            <Menu.Divider />
            <DestructiveMenuItem
              leftSection={<IconTrash size={14} />}
              onClick={() => onDelete(row)}
              aria-label={t("common.action.deleteAria", { name: row.name })}
            >
              {t("common.action.delete")}
            </DestructiveMenuItem>
          </RowActionsMenu>
        </Table.Td>
      )}
    </Table.Tr>
  );
}

/**
 * The Teams table (1.32): one row per team of the team-load document, in the order given - the name (swatch, link, the description under it), the manager,
 * the milestones, the ones not scheduled, the three week counts (links to the team's weekly load table), and an ADMIN's row menu. Every data column sorts (`sortTeams`; the page owns the choice).
 */
export default function TeamsTable({
  rows,
  colours,
  admin,
  sortField,
  sortDir,
  onSort,
  onEdit,
  onDelete,
}: {
  rows: readonly TeamLoadRow[];
  colours: ReadonlyMap<number, TeamColour>;
  admin: boolean;
  sortField: TeamSortField;
  sortDir: SortDir;
  onSort: (field: TeamSortField) => void;
  onEdit: (row: TeamLoadRow) => void;
  onDelete: (row: TeamLoadRow) => void;
}) {
  const { t } = useTranslation();
  return (
    <ScrollRegion label={t("teams.title")} minWidth={960}>
      <Table aria-label={t("teams.title")}>
        <Table.Thead>
          <Table.Tr>
            {HEADERS.map(({ field, label, align }) => (
              <SortHeader key={field} field={field} label={t(label)} align={align} activeField={sortField} activeDir={sortDir} onToggle={onSort} />
            ))}
            {admin && <Table.Th aria-label={t("common.table.operations")} style={{ width: 1 }} />}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((row) => (
            <TeamRow key={row.id} row={row} colour={colours.get(row.id)} admin={admin} onEdit={onEdit} onDelete={onDelete} />
          ))}
        </Table.Tbody>
      </Table>
    </ScrollRegion>
  );
}
