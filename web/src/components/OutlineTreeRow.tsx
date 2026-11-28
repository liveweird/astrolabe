import { useTranslation } from "react-i18next";
import classes from "../theme.module.css";
import { ActionIcon, Box, Group, Table, Text } from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { rovingProps } from "../hooks/useRovingGrid";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import { fromCenti } from "../utils/outlineTotals";
import { OUTLINE_MAX_NAME } from "../utils/outlineEdit";
import { OUTLINE_COLUMNS, type OutlineRow } from "../utils/outlineTree";
import { formatMd } from "../utils/timelineLoad";
import { TextCellEditor } from "./OutlineCellEditors";
import { EstimateCell, MilestoneCell, PriorityCell, type OutlineChoice } from "./OutlineTreeCells";
import OutlineRowMenu from "./OutlineRowMenu";

/** A level indents by this much; nodes below `INDENT_LEVELS` levels stop moving right (a very deep tree keeps its name column). */
const INDENT_PX = 16;
const INDENT_LEVELS = 12;

/**
 * One node of the outline as a `treegrid` row (`outlines-web.md` "Web"): its level, place among the siblings and fold state are the row's ARIA, each cell is a
 * roving stop of the page's one grid (`useRovingGrid`, `r` = the row's place among the VISIBLE rows). A parent's estimate is the dimmed, read-only sum of its
 * leaves; a leaf shows its own estimate, priority and where it is assigned. With an `editor` (the owner chain) a cell opens its inline editor
 * (`OutlineCellEditors.tsx`) and the last cell is the row's menu; a reader gets neither.
 */
export default function OutlineTreeRow({
  row,
  r,
  active,
  rollUp,
  expanded,
  assignedTo,
  onToggle,
  editor,
  choices,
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
  editor: OutlineEditor | null;
  /** The places a leaf can go: the list's entries. */
  choices: readonly OutlineChoice[];
}) {
  const { t } = useTranslation();
  const { node } = row;
  const stop = (c: number) => rovingProps(r, c, active.r === r && active.c === c);
  const editing = editor?.editing?.key === node.key ? editor.editing : null;
  // A parent's cells are computed (its sum) or empty: read-only in an editable grid.
  const computed = editor !== null && !row.leaf ? true : undefined;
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
          {editor !== null && editing?.c === OUTLINE_COLUMNS.name ? (
            <TextCellEditor
              label={t("outline.edit.nameAria", { name: node.name })}
              initial={editing.initial ?? node.name}
              typedFirst={editing.initial !== null}
              maxLength={OUTLINE_MAX_NAME}
              onDone={(value, how) => editor.commitCell(node.key, OUTLINE_COLUMNS.name, value, how)}
              onCancel={() => editor.cancelEdit(node.key, OUTLINE_COLUMNS.name)}
            />
          ) : (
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
          )}
        </Group>
      </Table.Td>
      <Table.Td role="gridcell" ta="right" aria-readonly={computed} className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.estimate)}>
        {row.leaf ? (
          <EstimateCell node={node} editor={editor} editing={editing} />
        ) : (
          <Text size="sm" c="dimmed" title={t("outline.tree.sum", { md: formatMd(fromCenti(rollUp)) })}>
            {formatMd(fromCenti(rollUp))}
          </Text>
        )}
      </Table.Td>
      <Table.Td role="gridcell" aria-readonly={computed} className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.priority)}>
        {row.leaf && <PriorityCell node={node} editor={editor} editing={editing} />}
      </Table.Td>
      <Table.Td role="gridcell" aria-readonly={computed} className={classes.outlineStop} {...stop(OUTLINE_COLUMNS.milestone)}>
        {row.leaf && <MilestoneCell node={node} editor={editor} editing={editing} assignedTo={assignedTo} choices={choices} />}
      </Table.Td>
      {editor !== null && (
        <Table.Td role="gridcell" style={{ width: 1 }} ta="right">
          <OutlineRowMenu node={node} leaf={row.leaf} editor={editor} choices={choices} trigger={stop(OUTLINE_COLUMNS.menu)} />
        </Table.Td>
      )}
    </Table.Tr>
  );
}
