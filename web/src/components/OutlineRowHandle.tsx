import type { PointerEventHandler } from "react";
import { useDraggable } from "@dnd-kit/core";
import { ActionIcon } from "@mantine/core";
import { IconGripVertical } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import classes from "../theme.module.css";

/** What a held handle tells the tree's `OutlineDndContext`: the row it belongs to. */
export interface OutlineDragData {
  key: string;
}

/**
 * The grip an outline row is dragged by (`outlines-web.md` "Drag"): a button named after its row, `tabIndex={-1}` like the disclosure button (the pointer's way in;
 * the keyboard's is Alt+Shift+arrows and the row menu, which do the same). Only the pointer activator is attached (never dnd-kit's keyboard sensor), and
 * `touch-action` is the grip's alone, so the page still scrolls under a finger. It renders inside the tree's `OutlineDndContext`, which owns the projection, the
 * drop line and the announcements.
 */
export default function OutlineRowHandle({ rowKey, name }: { rowKey: string; name: string }) {
  const { t } = useTranslation();
  const data: OutlineDragData = { key: rowKey };
  const { setNodeRef, listeners } = useDraggable({
    id: `outline-row:${rowKey}`,
    data,
  });
  return (
    <ActionIcon
      ref={setNodeRef}
      size="sm"
      tabIndex={-1}
      aria-label={t("outline.drag.handle", { name })}
      data-outline-handle=""
      data-print="hide"
      className={classes.outlineHandle}
      onPointerDown={listeners?.onPointerDown as PointerEventHandler<HTMLButtonElement> | undefined}
    >
      <IconGripVertical size={14} />
    </ActionIcon>
  );
}
