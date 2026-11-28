import { describe, expect, test } from "vitest";
import LoadingBlock, { InlineLoading } from "./LoadingBlock";
import { renderWithProviders, screen } from "../test/render";

describe("LoadingBlock", () => {
  test("renders one named spinner", () => {
    renderWithProviders(<LoadingBlock />);
    expect(screen.getByLabelText("Loading…")).toBeInTheDocument();
  });
});

describe("InlineLoading", () => {
  test("is ONE status named by its sentence, with what follows it", () => {
    renderWithProviders(
      <InlineLoading label="Saving…">
        <button type="button">Stop</button>
      </InlineLoading>,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Saving…");
    expect(status).toContainElement(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});
