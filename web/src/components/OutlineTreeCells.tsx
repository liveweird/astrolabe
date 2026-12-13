import { useTranslation } from "react-i18next";
import { Badge, Text } from "@mantine/core";
import type { OutlineNode } from "../api/outline";
import type { EditingCell, OutlineEditor } from "../hooks/useOutlineEditor";
import { parseOutlineEstimate } from "../utils/outlineEstimate";
import { OUTLINE_COLUMNS } from "../utils/outlineTree";
import { formatMd } from "../utils/formatNumber";
import { SelectCellEditor, TextCellEditor } from "./OutlineCellEditors";

/** A place a leaf can go: a list entry (`key` and its label). */
export interface OutlineChoice {
  key: string;
  label: string;
}

interface CellProps {
  node: OutlineNode;
  editor: OutlineEditor | null;
  /** The editing state when it is THIS row's. */
  editing: EditingCell | null;
}

export function EstimateCell({ node, editor, editing }: CellProps) {
  const { t } = useTranslation();
  if (editor !== null && editing?.c === OUTLINE_COLUMNS.estimate) {
    return (
      <TextCellEditor
        label={t("outline.edit.estimateAria", { name: node.name })}
        initial={editing.initial ?? (node.estimateMd == null ? "" : formatMd(t, node.estimateMd))}
        typedFirst={editing.initial !== null}
        maxLength={9}
        inputMode="decimal"
        validate={(text) => parseOutlineEstimate(text) !== undefined}
        onDone={(value, how) => editor.commitCell(node.key, OUTLINE_COLUMNS.estimate, value, how)}
        onCancel={() => editor.cancelEdit(node.key, OUTLINE_COLUMNS.estimate)}
      />
    );
  }
  return <Text size="sm">{node.estimateMd == null ? t("outline.tree.noValue") : formatMd(t, node.estimateMd)}</Text>;
}

export function PriorityCell({ node, editor, editing }: CellProps) {
  const { t } = useTranslation();
  if (editor !== null && editing?.c === OUTLINE_COLUMNS.priority) {
    const options = [
      { value: "", label: t("outline.priority.none") },
      ...(["MUST", "SHOULD", "COULD"] as const).map((value) => ({ value, label: t(`outline.priority.${value}`) })),
    ];
    return (
      <SelectCellEditor
        label={t("outline.edit.priorityAria", { name: node.name })}
        initial={node.priority ?? ""}
        options={options}
        onDone={(value, how) => editor.commitCell(node.key, OUTLINE_COLUMNS.priority, value, how)}
        onCancel={() => editor.cancelEdit(node.key, OUTLINE_COLUMNS.priority)}
      />
    );
  }
  return <Text size="sm">{node.priority == null ? t("outline.tree.noValue") : t(`outline.priority.${node.priority}`)}</Text>;
}

export function MilestoneCell({ node, editor, editing, assignedTo, choices }: CellProps & { assignedTo: string | null; choices: readonly OutlineChoice[] }) {
  const { t } = useTranslation();
  if (editor !== null && editing?.c === OUTLINE_COLUMNS.milestone) {
    const options = [
      { value: "", label: t("outline.tree.notAssigned") },
      { value: "w", label: t("outline.tree.wontDo") },
      ...choices.map((choice) => ({ value: `e:${choice.key}`, label: choice.label })),
    ];
    const initial = node.wontDo === true ? "w" : node.entryKey == null ? "" : `e:${node.entryKey}`;
    return (
      <SelectCellEditor
        label={t("outline.edit.milestoneAria", { name: node.name })}
        initial={options.some((option) => option.value === initial) ? initial : ""}
        options={options}
        onDone={(value, how) => editor.commitCell(node.key, OUTLINE_COLUMNS.milestone, value, how)}
        onCancel={() => editor.cancelEdit(node.key, OUTLINE_COLUMNS.milestone)}
      />
    );
  }
  if (node.wontDo === true) return <Text size="sm">{t("outline.tree.wontDo")}</Text>;
  return assignedTo === null ? <Badge color="orange">{t("outline.tree.notAssigned")}</Badge> : <Text size="sm">{assignedTo}</Text>;
}
