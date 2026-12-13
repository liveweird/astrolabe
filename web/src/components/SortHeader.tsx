import { Table, UnstyledButton } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconArrowsSort } from "@tabler/icons-react";

export type SortDir = "asc" | "desc";

/**
 * A sortable column header cycling the list sort (pair with usePagedSort's toggleSort, or a page's own client-side sort such as the Teams table's `nextSort`).
 * Renders its own `Table.Th` so the sort state also lands as `aria-sort` on the header
 * cell — the icon alone is mouse-eyes-only. The button inherits the header cell's font size and
 * line height (the theme's 12 px, `.tableHead th`): Mantine's own button is 16 px, which made a sortable
 * header larger than a plain one. `minHeight` keeps the 24 px target.
 */
export default function SortHeader<F extends string>({
  field,
  label,
  activeField,
  activeDir,
  onToggle,
  width,
  align,
}: {
  field: F;
  label: string;
  activeField: F;
  activeDir: SortDir;
  onToggle: (field: F) => void;
  /** A fixed column width (px) for `layout="fixed"` tables — omit on the one wide column. */
  width?: number;
  /** `right` for a numeric column. */
  align?: "right";
}) {
  const isActive = activeField === field;
  const Icon = !isActive ? IconArrowsSort : activeDir === "asc" ? IconArrowUp : IconArrowDown;
  return (
    <Table.Th aria-sort={!isActive ? "none" : activeDir === "asc" ? "ascending" : "descending"} w={width} ta={align}>
      <UnstyledButton
        onClick={() => onToggle(field)}
        style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600, fontSize: "inherit", lineHeight: "inherit", minHeight: 24 }}
      >
        <span>{label}</span>
        <Icon size={14} stroke={1.5} opacity={isActive ? 1 : 0.4} />
      </UnstyledButton>
    </Table.Th>
  );
}
