import { describe, expect, test } from "vitest";
import { TwoLineName, SecondLine } from "./PlanProjectCells";
import { TWO_LINE_GAP_CSS } from "../utils/timelineText";
import { renderWithProviders, screen } from "../test/render";

describe("TwoLineName", () => {
  test("reads 'name owner', the name on the first line and the second line's items after it", () => {
    renderWithProviders(<TwoLineName first={<a href="/p">Alpha</a>} second={<SecondLine>Ada</SecondLine>} />);
    const cell = document.querySelector('[data-part="two-line-name"]') as HTMLElement;
    expect(cell).toHaveTextContent("Alpha Ada");
    expect(screen.getByText("Ada")).toBeInTheDocument();
  });

  test("the second line is plain secondary text, never a link: the cell holds the first line's link alone (WCAG 2.5.8)", () => {
    renderWithProviders(<TwoLineName first={<a href="/p">Alpha</a>} second={<SecondLine>Ada</SecondLine>} />);
    const cell = document.querySelector('[data-part="two-line-name"]') as HTMLElement;
    expect(cell.querySelectorAll("a")).toHaveLength(1);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("Ada").closest("a")).toBeNull();
  });

  test("spaces its lines by what the row leaves, from the Timeline's own row variable (WCAG 1.4.4)", () => {
    // the CSS is the pure arithmetic of `twoLineGapPx` over the live `--timeline-row` and `rem`: pinned as a string (a test DOM resolves neither)
    expect(TWO_LINE_GAP_CSS).toBe("max(0px, calc(var(--timeline-row, 36px) - 3px - 1.95rem))");
    renderWithProviders(<TwoLineName first="Alpha" second={<SecondLine>Ada</SecondLine>} />);
    const cell = document.querySelector('[data-part="two-line-name"]') as HTMLElement;
    expect(cell.style.paddingBlock || cell.style.paddingTop).toBe("1px");
  });
});
