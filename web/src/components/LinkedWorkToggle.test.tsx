import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/react";
import LinkedWorkToggle from "./LinkedWorkToggle";
import { renderWithProviders } from "../test/render";

describe("LinkedWorkToggle", () => {
  test.each([true, false])("is a button named Linked work, pressed exactly when the rows are shown (%s)", (shown) => {
    renderWithProviders(<LinkedWorkToggle shown={shown} onChange={() => undefined} />);
    expect(screen.getByRole("button", { name: "Linked work" })).toHaveAttribute("aria-pressed", String(shown));
  });

  test("a press asks for the opposite, and the button is reachable by keyboard", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(<LinkedWorkToggle shown onChange={onChange} />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Linked work" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(false);
    rerender(<LinkedWorkToggle shown={false} onChange={onChange} />);
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(true);
  });
});
