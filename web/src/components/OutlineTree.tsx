import { useEffect, useMemo, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button, Group, Stack, Table, Title, VisuallyHidden } from "@mantine/core";
import { IconListTree } from "@tabler/icons-react";
import type { OutlineEntry, OutlineNode } from "../api/outline";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import { useRovingGrid } from "../hooks/useRovingGrid";
import type { useOutlineFolds } from "../hooks/useOutlineFolds";
import { outlineCommandOf } from "../utils/outlineKeys";
import { outlineRollUps } from "../utils/outlineTotals";
import { OUTLINE_COLUMNS, outlineEntryLabel, outlineRows, visibleOutlineRows, type OutlineFocusRequest } from "../utils/outlineTree";
import EmptyState from "./EmptyState";
import OutlineDndContext from "./OutlineDndContext";
import OutlineTreeRow from "./OutlineTreeRow";
import type { OutlineChoice } from "./OutlineTreeCells";
import ScrollRegion from "./ScrollRegion";

/**
 * The outline's tree as the WAI-ARIA `treegrid` (`outlines-web.md` "Web"): one Tab stop for the whole grid (`useRovingGrid`, unchanged), arrows between cells, and on
 * the name cell Left/Right fold: Right opens a closed parent, Left closes an open one or steps to the parent. The nodes arrive as the flat document; rows,
 * parents and sums are derived here (`utils/outlineTree.ts`, `outlineTotals.ts`), nothing is stored. With an `editor` (the owner chain) the grid is editable:
 * the keys of `utils/outlineKeys.ts` run its commands, a cell being edited keeps its own keys, and a focus request names the cell to focus by key.
 */
export default function OutlineTree({
  nodes,
  entries,
  folds,
  focusRequest,
  editor,
}: {
  nodes: readonly OutlineNode[];
  entries: readonly OutlineEntry[];
  folds: ReturnType<typeof useOutlineFolds>;
  focusRequest: OutlineFocusRequest | null;
  /** Null for a reader. */
  editor: OutlineEditor | null;
}) {
  const { t } = useTranslation();
  const rows = useMemo(() => outlineRows(nodes), [nodes]);
  const rollUps = useMemo(() => outlineRollUps(nodes), [nodes]);
  const labels = useMemo(() => new Map(entries.map((entry) => [entry.key, outlineEntryLabel(entry, t("outline.milestones.gone"))])), [entries, t]);
  const choices = useMemo<OutlineChoice[]>(() => entries.map((entry) => ({ key: entry.key, label: labels.get(entry.key) ?? "" })), [entries, labels]);
  const shown = visibleOutlineRows(rows, folds.collapsed);
  const { ref: gridRef, active, onKeyDown: gridKeyDown, onFocus: gridFocus } = useRovingGrid({
    bounds: { rMin: 1, rMax: shown.length, cMax: editor === null ? OUTLINE_COLUMNS.milestone : OUTLINE_COLUMNS.menu },
    isValid: (pos) => pos.r >= 1 && pos.r <= shown.length,
    fallback: (stale) => ({ r: Math.max(1, Math.min(stale.r, shown.length)), c: stale.c }),
  });

  const doc = useMemo(() => ({ entries, nodes }), [entries, nodes]);
  /** An editor's grid sits in the drag context (`OutlineDndContext`); a reader's has none, and no grips. */
  const wrapped = (grid: ReactNode) =>
    editor === null ? (
      grid
    ) : (
      <OutlineDndContext doc={doc} shown={shown} gridRef={gridRef} editor={editor}>
        {grid}
      </OutlineDndContext>
    );

  useEffect(() => {
    // A request that opens an editor leaves the focus to the editor, which takes it when it mounts.
    if (focusRequest?.kind !== "node" || focusRequest.edit === true) return;
    const row = [...(gridRef.current?.querySelectorAll<HTMLElement>("[data-node-key]") ?? [])].find((element) => element.dataset.nodeKey === focusRequest.key);
    const stops = [...(row?.querySelectorAll<HTMLElement>("[data-grid-pos]") ?? [])];
    (stops.find((stop) => stop.dataset.gridPos?.endsWith(`,${focusRequest.c ?? 0}`)) ?? stops[0])?.focus();
  }, [focusRequest, gridRef]);

  /** The grid's own focus bookkeeping, and the row the editor's toolbar and menu act on. */
  const onFocus = (event: FocusEvent<HTMLElement>) => {
    gridFocus(event);
    const target = event.target as HTMLElement;
    const key = target.closest<HTMLElement>("[data-node-key]")?.dataset.nodeKey;
    const c = Number(target.closest<HTMLElement>("[data-grid-pos]")?.dataset.gridPos?.split(",")[1]);
    if (editor !== null && key !== undefined && Number.isInteger(c)) editor.setCurrent(key, c);
  };

  /** Left/Right on a name cell fold; everything else (and the other cells' arrows) is the grid's. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // A cell being edited has its editor's keys (and the arrows are its own): the grid hears nothing.
    if (editor?.editing != null) return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-grid-pos]");
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    const [r, c] = (cell?.dataset.gridPos ?? "").split(",").map(Number);
    const row = shown[r - 1];
    if (editor !== null && row !== undefined && cell !== null && gridRef.current?.contains(cell) === true) {
      const command = outlineCommandOf(event);
      if (command !== null && editor.command(command, row.node.key, c)) {
        event.preventDefault();
        return;
      }
    }
    if (!plain || c !== OUTLINE_COLUMNS.name || row === undefined) return gridKeyDown(event);
    const open = !folds.collapsed.has(row.node.key);
    if (!row.leaf && ((event.key === "ArrowRight" && !open) || (event.key === "ArrowLeft" && open))) {
      event.preventDefault();
      folds.toggle(row.node.key);
    } else if (event.key === "ArrowLeft" && row.parent >= 0) {
      event.preventDefault();
      const parentKey = rows[row.parent].node.key;
      const parentRow = [...(gridRef.current?.querySelectorAll<HTMLElement>("[data-node-key]") ?? [])].find((element) => element.dataset.nodeKey === parentKey);
      parentRow?.querySelector<HTMLElement>("[data-grid-pos]")?.focus();
    } else {
      gridKeyDown(event);
    }
  };

  return (
    <Stack gap="xs">
      <Group justify="space-between" align="center" wrap="wrap">
        <Title order={3} size="h4">
          {t("outline.tree.heading")}
        </Title>
        {rows.some((row) => !row.leaf) && (
          <Group gap="xs">
            <Button variant="default" size="compact-sm" onClick={folds.expandAll}>
              {t("outline.tree.expandAll")}
            </Button>
            <Button variant="default" size="compact-sm" onClick={folds.collapseAll}>
              {t("outline.tree.collapseAll")}
            </Button>
          </Group>
        )}
      </Group>
      {rows.length === 0 ? (
        <EmptyState icon={IconListTree} label={t("outline.tree.empty")} hint={t(editor === null ? "outline.tree.emptyHint" : "outline.tree.emptyEditHint")} />
      ) : (
        wrapped(
          <ScrollRegion label={t("outline.tree.regionAria")} minWidth={editor === null ? 640 : 720} maxHeight="70vh">
            <Table
              ref={gridRef}
              role="treegrid"
              aria-label={t("outline.tree.aria")}
              aria-readonly={editor === null ? true : undefined}
              onKeyDown={onKeyDown}
              onFocus={onFocus}
            >
              <Table.Thead role="rowgroup">
                <Table.Tr role="row">
                  <Table.Th role="columnheader">{t("outline.tree.name")}</Table.Th>
                  <Table.Th role="columnheader" ta="right">
                    {t("outline.tree.estimate")}
                  </Table.Th>
                  <Table.Th role="columnheader">{t("outline.tree.priorityColumn")}</Table.Th>
                  <Table.Th role="columnheader">{t("outline.tree.milestone")}</Table.Th>
                  {editor !== null && (
                    <Table.Th role="columnheader">
                      <VisuallyHidden>{t("outline.menu.column")}</VisuallyHidden>
                    </Table.Th>
                  )}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody role="rowgroup">
                {shown.map((row, index) => (
                  <OutlineTreeRow
                    key={row.node.key}
                    row={row}
                    r={index + 1}
                    active={active}
                    rollUp={rollUps[row.index]}
                    expanded={!folds.collapsed.has(row.node.key)}
                    assignedTo={row.node.entryKey == null ? null : (labels.get(row.node.entryKey) ?? null)}
                    onToggle={folds.toggle}
                    editor={editor}
                    choices={choices}
                  />
                ))}
              </Table.Tbody>
            </Table>
          </ScrollRegion>,
        )
      )}
    </Stack>
  );
}
