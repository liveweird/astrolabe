import { useRef, type PointerEventHandler, type ReactNode } from "react";
import { Button, Table, Text } from "@mantine/core";
import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { IconGripVertical } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useElementWidth } from "../hooks/useElementWidth";
import type { DragData } from "../hooks/useTimelinePreview";
import type { BarId } from "../utils/timelineModel";
import { NARROW_BELOW } from "../utils/timelineNarrow";
import ScrollRegion from "./ScrollRegion";
import classes from "../theme.module.css";

/** The table's width inside the scroll region (name, project or team, estimate, Schedule and the menu). */
const TRAY_MIN_WIDTH = 480;

export interface TrayItem {
  id: BarId;
  /** The short name (announcements, the Schedule button's name). */
  label: string;
  /** One entry per column. */
  cells: readonly ReactNode[];
  /** May the caller schedule it? (The page's `can` flag.) Without it the row has no handle and no Schedule button. */
  canSchedule: boolean;
  /** The page is read-only for now (a proposal previews): the Schedule button is disabled and the row cannot be dragged. */
  disabled?: boolean;
  /** Extra controls after Schedule (the row menu). */
  actions?: ReactNode;
  /**
   * The page marks this row as the one it was opened at (1.31, a milestone's address): `aria-current`, the accent stripe, and a programmatic focus target (`data-tray-item`, `tabIndex` -1;
   * never a tab stop).
   */
  current?: boolean;
}

function TrayRow({ item, onSchedule }: { item: TrayItem; onSchedule: (id: BarId) => void }) {
  const { t } = useTranslation();
  const data: DragData = { kind: "tray", barId: item.id, label: item.label };
  const draggable = item.canSchedule && item.disabled !== true;
  const { setNodeRef, listeners, transform, isDragging } = useDraggable({ id: `tray:${item.id}`, data, disabled: !draggable });
  // The handle is a pointer affordance only: the Schedule button is the keyboard and screen-reader path, so only the pointer
  // activator is attached to it (never the keyboard sensor's onKeyDown).
  const pointer = { onPointerDown: listeners?.onPointerDown as PointerEventHandler<HTMLSpanElement> | undefined };
  return (
    <Table.Tr
      ref={setNodeRef}
      className={[isDragging ? classes.timelineTrayRowDragging : "", item.current === true ? classes.rowCurrent : ""].filter(Boolean).join(" ") || undefined}
      style={{ transform: CSS.Translate.toString(transform) }}
      data-tray-item={item.id}
      {...(item.current === true ? { "aria-current": "true" as const, tabIndex: -1 } : {})}
    >
      <Table.Td style={{ width: 1 }}>
        {draggable && (
          <span aria-hidden="true" className={classes.timelineTrayHandle} {...pointer}>
            <IconGripVertical size={16} />
          </span>
        )}
      </Table.Td>
      {item.cells.map((cell, index) => (
        <Table.Td key={index}>{cell}</Table.Td>
      ))}
      <Table.Td style={{ width: 1, whiteSpace: "nowrap" }} ta="right">
        {item.canSchedule && (
          <Button size="compact-sm" variant="default" disabled={item.disabled === true} aria-label={t("timeline.tray.scheduleAria", { name: item.label })} onClick={() => onSchedule(item.id)}>
            {t("timeline.tray.schedule")}
          </Button>
        )}
        {item.actions}
      </Table.Td>
    </Table.Tr>
  );
}

/**
 * The Unscheduled tray: a plain table of the rows that have no dates yet. With `canSchedule` a row can be dragged (by its pointer
 * handle) onto the timeline above — it is scheduled at the day under the pointer for one calendar week — or scheduled with its
 * Schedule button, which hands the page the id and lets it choose the dates (the deterministic path). It must sit inside the
 * page's `TimelineDndContext`. It is deliberately not in a scroll region: a dragged row translates out of the table, over the
 * timeline, and a scroller would clip it. Only while its own box is narrower than `NARROW_BELOW` (the Gantt pane's rule, `timeline.md`
 * "Hidden columns") it is a labelled `ScrollRegion` that scrolls sideways instead of widening the page.
 */
export default function TimelineUnscheduledTray({
  label,
  columns,
  items,
  emptyText,
  onSchedule,
}: {
  /** The table's accessible name. */
  label: string;
  /** Column headers, aligned with each item's `cells`. */
  columns: readonly string[];
  items: readonly TrayItem[];
  emptyText: string;
  onSchedule: (id: BarId) => void;
}) {
  const { t } = useTranslation();
  // The box is measured, not the table: it is always mounted, so the width is known whenever the first row arrives.
  const boxRef = useRef<HTMLDivElement>(null);
  const narrow = (useElementWidth(boxRef, NARROW_BELOW) ?? NARROW_BELOW) < NARROW_BELOW;
  const table = (
    <Table aria-label={label}>
      <Table.Thead>
        <Table.Tr>
          <Table.Th aria-label={t("timeline.tray.dragColumn")} style={{ width: 1 }} />
          {columns.map((column) => (
            <Table.Th key={column}>{column}</Table.Th>
          ))}
          <Table.Th aria-label={t("common.table.operations")} style={{ width: 1 }} />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {items.map((item) => (
          <TrayRow key={item.id} item={item} onSchedule={onSchedule} />
        ))}
      </Table.Tbody>
    </Table>
  );
  return (
    <div ref={boxRef}>
      {items.length === 0 ? (
        <Text c="dimmed">{emptyText}</Text>
      ) : narrow ? (
        <ScrollRegion label={label} minWidth={TRAY_MIN_WIDTH}>
          {table}
        </ScrollRegion>
      ) : (
        table
      )}
    </div>
  );
}
