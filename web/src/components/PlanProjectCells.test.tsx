import { describe, expect, test } from "vitest";
import { SecondLine, TwoLineName } from "./PlanProjectCells";
import { renderWithProviders, screen } from "../test/render";

describe("TwoLineName", () => {
  test("the name is the first line and what belongs to it a second one, in separate blocks, the cell's text still reading 'Name Second'", () => {
    const { container } = renderWithProviders(<TwoLineName first={<a href="/p/1">Checkout</a>} second={<SecondLine>Payments</SecondLine>} />);
    const cell = container.querySelector('[data-part="two-line-name"]') as HTMLElement;
    expect(cell.children).toHaveLength(2);
    expect(cell.children[0]).toHaveTextContent("Checkout");
    expect(cell.children[1]).toHaveTextContent("Payments");
    expect(screen.getByRole("link", { name: "Checkout" })).toBeInTheDocument();
    expect(cell.textContent).toBe("Checkout Payments");
  });

  test("a fixed item (a work stream's '(closed)') stays whole beside the item that truncates", () => {
    const { container } = renderWithProviders(<TwoLineName first="Stream" second={<><SecondLine fixed>(closed)</SecondLine><SecondLine>An owner with a very long name</SecondLine></>} />);
    const items = container.querySelectorAll<HTMLElement>('[data-part="two-line-name"] > div > span');
    expect(items).toHaveLength(2);
    expect(items[0].style.flexShrink).toBe("0");
    expect(items[1].style.minWidth).toBe("0");
  });
});
