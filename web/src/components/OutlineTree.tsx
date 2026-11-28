import { useEffect, useMemo, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button, Group, Stack, Table, Title } from "@mantine/core";
import { IconListTree } from "@tabler/icons-react";
import type { OutlineEntry, OutlineNode } from "../api/outline";
import { useRovingGrid } from "../hooks/useRovingGrid";
import type { useOutlineFolds } from "../hooks/useOutlineFolds";
import { outlineRollUps } from "../utils/outlineTotals";
import { OUTLINE_COLUMNS, outlineEntryLabel, outlineRows, visibleOutlineRows, type OutlineFocusRequest } from "../utils/outlineTree";
import EmptyState from "./EmptyState";
import OutlineTreeRow from "./OutlineTreeRow";
import ScrollRegion from "./ScrollRegion";

/**
 * The outline's tree as the WAI-ARIA `treegrid` (`outlines.md` "Web"): one Tab stop for the whole grid (`useRovingGrid`, unchanged), arrows between cells, and on
 * the name cell Left/Right fold: Right opens a closed parent, Left closes an open one or steps to the parent. The nodes arrive as the flat document; rows,
 * parents and sums are derived here (`utils/outlineTree.ts`, `outlineTotals.ts`), nothing is stored.
 */
export default function OutlineTree({
  nodes,
  entries,
  folds,
  focusRequest,
}: {
  nodes: readonly OutlineNode[];
  entries: readonly OutlineEntry[];
  folds: ReturnType<typeof useOutlineFolds>;
  focusRequest: OutlineFocusRequest | null;
}) {
  const { t } = useTranslation();
  const rows = useMemo(() => outlineRows(nodes), [nodes]);
  const rollUps = useMemo(() => outlineRollUps(nodes), [nodes]);
  const labels = useMemo(() => new Map(entries.map((entry) => [entry.key, outlineEntryLabel(entry, t("outline.milestones.gone"))])), [entries, t]);
  const shown = visibleOutlineRows(rows, folds.collapsed);
  const { ref: gridRef, active, onKeyDown: gridKeyDown, onFocus } = useRovingGrid({
    bounds: { rMin: 1, rMax: shown.length, cMax: OUTLINE_COLUMNS.milestone },
    isValid: (pos) => pos.r >= 1 && pos.r <= shown.length,
    fallback: (stale) => ({ r: Math.max(1, Math.min(stale.r, shown.length)), c: stale.c }),
  });

  useEffect(() => {
    if (focusRequest?.kind !== "node") return;
    const row = [...(gridRef.current?.querySelectorAll<HTMLElement>("[data-node-key]") ?? [])].find((element) => element.dataset.nodeKey === focusRequest.key);
    row?.querySelector<HTMLElement>("[data-grid-pos]")?.focus();
  }, [focusRequest, gridRef]);

  /** Left/Right on a name cell fold; everything else (and the other cells' arrows) is the grid's. */
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>("[data-grid-pos]");
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    const [r, c] = (cell?.dataset.gridPos ?? "").split(",").map(Number);
    const row = shown[r - 1];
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
        <EmptyState icon={IconListTree} label={t("outline.tree.empty")} hint={t("outline.tree.emptyHint")} />
      ) : (
        <ScrollRegion label={t("outline.tree.regionAria")} minWidth={640} maxHeight="70vh">
          <Table ref={gridRef} role="treegrid" aria-label={t("outline.tree.aria")} aria-readonly onKeyDown={onKeyDown} onFocus={onFocus}>
            <Table.Thead role="rowgroup">
              <Table.Tr role="row">
                <Table.Th role="columnheader">{t("outline.tree.name")}</Table.Th>
                <Table.Th role="columnheader" ta="right">
                  {t("outline.tree.estimate")}
                </Table.Th>
                <Table.Th role="columnheader">{t("outline.tree.priorityColumn")}</Table.Th>
                <Table.Th role="columnheader">{t("outline.tree.milestone")}</Table.Th>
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
                />
              ))}
            </Table.Tbody>
          </Table>
        </ScrollRegion>
      )}
    </Stack>
  );
}
