import { useTranslation } from "react-i18next";
import classes from "../theme.module.css";
import { ActionIcon, Badge, Box, Group, Table, Text } from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { rovingProps } from "../hooks/useRovingGrid";
import { formatMd } from "../utils/timelineLoad";
import { fromCenti } from "../utils/outlineTotals";
import { OUTLINE_COLUMNS, type OutlineRow } from "../utils/outlineTree";

/** A level indents by this much; nodes below `INDENT_LEVELS` levels stop moving right (a very deep tree keeps its name column). */
const INDENT_PX = 16;
const INDENT_LEVELS = 12;

/**
 * One node of the outline as a `treegrid` row (`outlines.md` "Web"): its level, place among the siblings and fold state are the row's ARIA, each cell is a
 * roving stop of the page's one grid (`useRovingGrid`, `r` = the row's place among the VISIBLE rows). A parent's estimate is the dimmed, read-only sum of its
 * leaves; a leaf shows its own estimate, priority and where it is assigned. Read-only here: the editing slice puts its cell editors in the same cells.
 */
export default function OutlineTreeRow({
  row,
  r,
  active,
  rollUp,
  expanded,
  assignedTo,
  onToggle,
}: {
  row: OutlineRow;
  r: number;
  active: { r: number; c: number };
  /** The sum of the leaves at or under the node, in hundredths. */
  rollUp: number;
  expanded: boolean;
  /** The label of the list entry a leaf is assigned to. */
  assignedTo: string | null;
  onToggle: (key: string) => void;
}) {
  const { t } = useTranslation();
  const { node } = row;
  const stop = (c: number) => rovingProps(r, c, active.r === r && active.c === c);
  return (
    <Table.Tr
      role="row"
      data-node-key={node.key}
      aria-level={node.level}
      aria-posinset={row.posInSet}
      aria-setsize={row.setSize}
      aria-expanded={row.leaf ? undefined : expanded}
    >
      <Table.Td role="gridcell" className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.name)}>
        <Group gap={4} wrap="nowrap" pl={(Math.min(node.level, INDENT_LEVELS) - 1) * INDENT_PX}>
          {row.leaf ? (
            <Box w={22} h={22} flex="0 0 auto" aria-hidden />
          ) : (
            <ActionIcon
              size="sm"
              tabIndex={-1}
              aria-label={t(expanded ? "outline.tree.collapse" : "outline.tree.expand", { name: node.name })}
              onClick={() => onToggle(node.key)}
            >
              {expanded ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
            </ActionIcon>
          )}
          <Box miw={0}>
            <Text size="sm" fw={row.leaf ? undefined : 500}>
              {node.name}
            </Text>
            {node.note != null && node.note !== "" && (
              <Text size="xs" c="dimmed">
                {node.note}
              </Text>
            )}
          </Box>
        </Group>
      </Table.Td>
      <Table.Td role="gridcell" ta="right" className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.estimate)}>
        {row.leaf ? (
          <Text size="sm">{node.estimateMd == null ? t("outline.tree.noValue") : formatMd(node.estimateMd)}</Text>
        ) : (
          <Text size="sm" c="dimmed" title={t("outline.tree.sum", { md: formatMd(fromCenti(rollUp)) })}>
            {formatMd(fromCenti(rollUp))}
          </Text>
        )}
      </Table.Td>
      <Table.Td role="gridcell" className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.priority)}>
        {row.leaf && <Text size="sm">{node.priority == null ? t("outline.tree.noValue") : t(`outline.priority.${node.priority}`)}</Text>}
      </Table.Td>
      <Table.Td role="gridcell" className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.milestone)}>
        {row.leaf &&
          (node.wontDo === true ? (
            <Text size="sm">{t("outline.tree.wontDo")}</Text>
          ) : assignedTo === null ? (
            <Badge color="orange">{t("outline.tree.notAssigned")}</Badge>
          ) : (
            <Text size="sm">{assignedTo}</Text>
          ))}
      </Table.Td>
    </Table.Tr>
  );
}
