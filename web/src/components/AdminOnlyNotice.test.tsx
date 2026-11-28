import { describe, expect, test } from "vitest";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { ADMIN_ONLY_STATE } from "../auth";
import { renderWithProviders, screen, waitFor } from "../test/render";
import AdminOnlyNotice from "./AdminOnlyNotice";

function Probe() {
  const location = useLocation();
  return <p data-testid="state">{JSON.stringify(location.state)}</p>;
}

function renderHome(state?: unknown) {
  return renderWithProviders(
    <Routes>
      <Route
        path="/"
        element={
          <>
            <AdminOnlyNotice />
            <Probe />
          </>
        }
      />
    </Routes>,
    { route: "/", state },
  );
}

describe("AdminOnlyNotice", () => {
  test("says why Home opened after the admin-only redirect, then drops the state from the history entry", async () => {
    renderHome(ADMIN_ONLY_STATE);
    expect(screen.getByRole("note")).toHaveTextContent("That page is for administrators, so Home opened instead.");
    await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("null"));
    // The state is gone but the note stays until it is closed.
    expect(screen.getByRole("note")).toBeInTheDocument();
  });

  test("closing hides it", async () => {
    renderHome(ADMIN_ONLY_STATE);
    await userEvent.setup().click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("note")).toBeNull();
  });

  test("a plain visit to Home shows nothing", () => {
    renderHome();
    expect(screen.queryByRole("note")).toBeNull();
  });
});
