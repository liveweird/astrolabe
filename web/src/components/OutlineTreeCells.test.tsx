import { afterEach, describe, expect, test, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { OutlineNode } from "../api/outline";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import i18n from "../i18n";
import { renderWithProviders } from "../test/render";
import { OUTLINE_COLUMNS } from "../utils/outlineTree";
import { EstimateCell } from "./OutlineTreeCells";

const NODE = { key: "k1", level: 1, name: "A1", estimateMd: 7.5 } as OutlineNode;
const EDITOR = { commitCell: vi.fn(), cancelEdit: vi.fn() } as unknown as OutlineEditor;
const EDITING = { key: "k1", c: OUTLINE_COLUMNS.estimate, initial: null, fresh: false };

afterEach(() => i18n.changeLanguage("en"));

describe("the outline's estimate cell: the decimal comma", () => {
  test("shown and prefilled with the language's separator; the typed text accepts either (outlineEstimate.ts)", async () => {
    const { unmount } = renderWithProviders(<EstimateCell node={NODE} editor={EDITOR} editing={null} />);
    expect(screen.getByText("7.5")).toBeInTheDocument();
    unmount();
    await i18n.changeLanguage("pl");
    const shown = renderWithProviders(<EstimateCell node={NODE} editor={EDITOR} editing={null} />);
    expect(screen.getByText("7,5")).toBeInTheDocument();
    shown.unmount();
    renderWithProviders(<EstimateCell node={NODE} editor={EDITOR} editing={EDITING} />);
    expect(screen.getByRole("textbox")).toHaveValue("7,5");
  });
});
