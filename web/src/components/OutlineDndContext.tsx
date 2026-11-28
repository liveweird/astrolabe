import { useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useTranslation } from "react-i18next";
import { OutlineHeldRunContext } from "../hooks/useOutlineHeldRun";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import { gapAt, OUTLINE_INDENT_LEVELS, OUTLINE_INDENT_PX, projectDrop, runKeys, type DropPlan } from "../utils/outlineDrag";
import type { OutlineDoc } from "../utils/outlineEdit";
import type { OutlineRow } from "../utils/outlineTree";
import { ROW_AUTO_SCROLL } from "../utils/timelineDragTracking";
import classes from "../theme.module.css";
import type { OutlineDragData } from "./OutlineRowHandle";

/** dnd-kit's own live region says nothing: the page's one status region (`editor.say`) is the single announcer (pick-up, each new place, drop, cancel). */
const SILENT: Announcements = {
  onDragStart: () => undefined,
  onDragMove: () => undefined,
  onDragOver: () => undefined,
  onDragEnd: () => undefined,
  onDragCancel: () => undefined,
};

const SENSOR = { activationConstraint: { distance: 5 } };

/** The drop line: where it is on the screen (fixed, client coordinates) and what it stands for. */
interface Line {
  top: number;
  left: number;
  width: number;
  plan: DropPlan;
}

/** The slack, in pixels, around the scrolling region where a pointer still counts as over the tree. */
const REGION_SLACK = 24;

const samePlace = (a: DropPlan | null, b: DropPlan | null): boolean =>
  a?.parentKey === b?.parentKey && a?.index === b?.index && a?.level === b?.level && (a === null) === (b === null);

/**
 * The outline tree's drag and drop of a row with its subtree (`outlines-web.md` "Drag"), on `@dnd-kit/core`: the pointer sensor only. Rows are not sortable items
 * (a drop depends on the horizontal offset too, and the rows' heights differ), so the gap comes from the other visible rows' midpoints against the LIVE pointer
 * (dnd-kit's `delta` includes the scroll adjustment of an autoscroll) and the level from `delta.x` (`utils/outlineDrag.ts`, `projectDrop`). The held rows stay where
 * they are, at half strength; a line at the gap, indented to the projected level, shows the drop, and a card follows the pointer. The drop goes through
 * `editor.drop`, the SAME pure edits and commit as the keys, so the shape rules, the undo and the autosave apply unchanged. A pointer outside the scrolling region
 * drops nothing; Escape cancels (the sensor's own).
 */
export default function OutlineDndContext({
  doc,
  shown,
  gridRef,
  editor,
  children,
}: {
  doc: OutlineDoc;
  /** The rows now visible, in order. */
  shown: readonly OutlineRow[];
  gridRef: RefObject<HTMLTableElement | null>;
  editor: OutlineEditor;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { say } = editor;
  const [held, setHeld] = useState<{
    key: string;
    name: string;
    run: ReadonlySet<string>;
  } | null>(null);
  const [line, setLine] = useState<Line | null>(null);
  const drag = useRef<{
    key: string;
    name: string;
    /** Where the pointer was at pick-up, and how far the scrolling region and the window had scrolled then (dnd-kit's `delta` includes the scroll since). */
    startX: number;
    startY: number;
    scroll: { region: number; window: number };
    plan: DropPlan | null;
    /** The line as last drawn: a scroll under a still pointer moves it even when the place is the same. */
    line: Line | null;
    /** A first move says where the row is even when that is no place (outside the tree), then only a new place is said. */
    moved: boolean;
  } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, SENSOR));

  /** The plan for the pointer NOW: the gap among the other rows as laid out on the screen, the level from the horizontal offset; null outside the tree. */
  const planNow = (delta: { x: number; y: number }): Line | null => {
    const current = drag.current;
    const grid = gridRef.current;
    if (current === null || grid === null) return null;
    const scroller = grid.closest<HTMLElement>('[role="region"]');
    // dnd-kit's `delta` is the pointer's travel PLUS the scroll since pick-up (so a card stays under the pointer in a scrolled box): take that back out to get the
    // pointer's place on the screen, where the rows' live rectangles are.
    const x = current.startX + delta.x;
    const y = current.startY + delta.y - ((scroller?.scrollTop ?? 0) - current.scroll.region) - (window.scrollY - current.scroll.window);
    const region = scroller?.getBoundingClientRect();
    if (
      region !== undefined &&
      (y < region.top - REGION_SLACK || y > region.bottom + REGION_SLACK || x < region.left - REGION_SLACK || x > region.right + REGION_SLACK)
    )
      return null;
    const run = runKeys(doc.nodes, current.key);
    const rows = [...grid.querySelectorAll<HTMLElement>("tbody tr[data-node-key]")].filter((row) => !run.has(row.dataset.nodeKey ?? ""));
    const rects = rows.map((row) => row.getBoundingClientRect());
    const plan = projectDrop(doc, shown, current.key, gapAt(rects, y), delta.x);
    if (plan === null || rects.length === 0) return null;
    const first = rows[0].querySelector("td")?.getBoundingClientRect();
    const table = grid.getBoundingClientRect();
    // The cell's own padding, then the indent of the projected level (the name column's) and the handle's room.
    const left = Math.max((first?.left ?? table.left) + 10 + (Math.min(plan.level, OUTLINE_INDENT_LEVELS) - 1) * OUTLINE_INDENT_PX, 0);
    const top = plan.gap < rects.length ? rects[plan.gap].top : rects[rects.length - 1].bottom;
    return {
      top,
      left,
      width: Math.max(Math.min(table.right, window.innerWidth) - left, 0),
      plan,
    };
  };

  const sentence = (name: string, plan: DropPlan): string => {
    const where = t(plan.parentKey === null ? "outline.drag.overTop" : "outline.drag.overUnder", {
      name,
      pos: plan.index + 1,
      size: plan.size,
      level: plan.level,
      parent: doc.nodes.find((node) => node.key === plan.parentKey)?.name ?? "",
    });
    const lost = plan.lostFrom === null ? "" : ` ${t("outline.drag.overLoses", { name: doc.nodes.find((node) => node.key === plan.lostFrom)?.name ?? "" })}`;
    return where + lost;
  };

  const finish = () => {
    drag.current = null;
    setHeld(null);
    setLine(null);
  };

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const data = active.data.current as OutlineDragData | undefined;
    const node = doc.nodes.find((candidate) => candidate.key === data?.key);
    if (data === undefined || node === undefined) return;
    const run = runKeys(doc.nodes, data.key);
    drag.current = {
      key: data.key,
      name: node.name,
      startX: "clientX" in activatorEvent ? (activatorEvent as PointerEvent).clientX : 0,
      startY: "clientY" in activatorEvent ? (activatorEvent as PointerEvent).clientY : 0,
      scroll: { region: gridRef.current?.closest<HTMLElement>('[role="region"]')?.scrollTop ?? 0, window: window.scrollY },
      plan: null,
      line: null,
      moved: false,
    };
    setHeld({ key: data.key, name: node.name, run });
    say(run.size > 1 ? t("outline.drag.pickedUp", { name: node.name, count: run.size - 1 }) : t("outline.drag.pickedUpLeaf", { name: node.name }));
  };

  // dnd-kit reports a move for a pointer move AND for a scroll under a still pointer: the plan is read afresh either way. A new place is said once; the line
  // follows the rows whenever it moved on the screen, even in the same place (a scroll).
  const onDragMove = ({ delta }: DragMoveEvent) => {
    const current = drag.current;
    if (current === null) return;
    const next = planNow(delta);
    const drawn = next === null || next.plan.unchanged ? null : next;
    const before = current.line;
    if (drawn?.top !== before?.top || drawn?.left !== before?.left || drawn?.width !== before?.width || drawn?.plan.index !== before?.plan.index)
      setLine(drawn);
    current.line = drawn;
    if (current.moved && samePlace(next?.plan ?? null, current.plan)) return;
    current.moved = true;
    current.plan = next?.plan ?? null;
    say(
      next === null
        ? t("outline.drag.outside", { name: current.name })
        : next.plan.unchanged
          ? t("outline.drag.unchanged", { name: current.name })
          : sentence(current.name, next.plan),
    );
  };

  const onDragEnd = ({ delta }: DragEndEvent) => {
    const current = drag.current;
    if (current === null) return;
    const target = planNow(delta);
    finish();
    if (target === null) say(t("outline.drag.outside", { name: current.name }));
    else if (target.plan.unchanged) say(t("outline.drag.unchanged", { name: current.name }));
    else editor.drop(current.key, target.plan.parentKey, target.plan.index);
  };

  const onDragCancel = () => {
    const name = drag.current?.name;
    finish();
    if (name !== undefined) say(t("outline.drag.cancelled", { name }));
  };

  const heldRun = useMemo(() => held?.run ?? null, [held]);
  return (
    <OutlineHeldRunContext.Provider value={heldRun}>
      <DndContext
        id="outline"
        sensors={sensors}
        autoScroll={ROW_AUTO_SCROLL}
        onDragStart={onDragStart}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        accessibility={{
          announcements: SILENT,
          screenReaderInstructions: { draggable: "" },
        }}
      >
        {children}
        {line !== null && (
          <div
            aria-hidden="true"
            data-outline-drop=""
            data-drop-level={line.plan.level}
            data-drop-parent={line.plan.parentKey ?? ""}
            data-drop-index={line.plan.index}
            className={classes.outlineDropLine}
            style={{ top: line.top - 1, left: line.left, width: line.width }}
          />
        )}
        {/* The card a held row is dragged by (the rows stay put). Mounted ONLY while a row is held: a mounted DragOverlay switches every drag to "overlay mode". */}
        {held !== null && (
          <DragOverlay dropAnimation={null}>
            <div className={classes.timelineRowGhost}>{held.name}</div>
          </DragOverlay>
        )}
      </DndContext>
    </OutlineHeldRunContext.Provider>
  );
}
