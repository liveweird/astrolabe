import { describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../test/render";
import PaginationBar from "./PaginationBar";

describe("PaginationBar", () => {
  test("is presentational: a page past the end is shown as given, never moved by the bar itself", () => {
    const onPageChange = vi.fn();
    renderWithProviders(<PaginationBar total={20} page={2} pageSize={20} onPageChange={onPageChange} onPageSizeChange={vi.fn()} />);
    expect(onPageChange).not.toHaveBeenCalled();
  });

  test("an empty list has no footer: no count, no page size, no pager; one row is enough for it", () => {
    const { rerender } = renderWithProviders(<PaginationBar total={0} page={1} pageSize={20} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} />);
    expect(screen.queryByText("0 total")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Rows per page" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
    rerender(<PaginationBar total={1} page={1} pageSize={20} onPageChange={vi.fn()} onPageSizeChange={vi.fn()} />);
    expect(screen.getByText("1 total")).toBeInTheDocument();
  });
});
