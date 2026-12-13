import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { Table } from "@mantine/core";
import { renderWithProviders, screen } from "../test/render";
import SortHeader from "./SortHeader";

function renderHeader(activeField: "name" | "email", activeDir: "asc" | "desc", onToggle = vi.fn()) {
  renderWithProviders(
    <Table>
      <Table.Thead>
        <Table.Tr>
          <SortHeader field="name" label="Name" activeField={activeField} activeDir={activeDir} onToggle={onToggle} />
          <SortHeader field="email" label="Email" activeField={activeField} activeDir={activeDir} onToggle={onToggle} width={120} />
        </Table.Tr>
      </Table.Thead>
    </Table>,
  );
  return onToggle;
}

describe("SortHeader", () => {
  test("the active column carries aria-sort for its direction, the others none", () => {
    renderHeader("name", "asc");
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: "Email" })).toHaveAttribute("aria-sort", "none");
  });

  test("descending reads as descending, and a click asks to toggle that field", async () => {
    const onToggle = renderHeader("email", "desc");
    expect(screen.getByRole("columnheader", { name: "Email" })).toHaveAttribute("aria-sort", "descending");
    await userEvent.setup().click(screen.getByRole("button", { name: "Name" }));
    expect(onToggle).toHaveBeenCalledWith("name");
  });

  test("the button takes the header cell's font size and line height (the theme's 12 px), never Mantine's own 16 px", () => {
    renderHeader("name", "asc");
    const button = screen.getByRole("button", { name: "Name" });
    expect(button.style.fontSize).toBe("inherit");
    expect(button.style.lineHeight).toBe("inherit");
    expect(button.style.minHeight).toBe("24px");
  });
  test("align right puts the header cell's text on the right, as the figures under it", () => {
    renderWithProviders(
      <Table>
        <Table.Thead>
          <Table.Tr>
            <SortHeader field="name" label="Count" activeField="name" activeDir="asc" onToggle={vi.fn()} align="right" />
          </Table.Tr>
        </Table.Thead>
      </Table>,
    );
    expect(getComputedStyle(screen.getByRole("columnheader", { name: "Count" })).textAlign).toBe("right");
  });
});
