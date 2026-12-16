import { useContext } from "react";
import userEvent from "@testing-library/user-event";
import { useLocation, useNavigate } from "react-router-dom";
import { expect, test, vi } from "vitest";
import { renderWithProviders, screen, waitFor, within } from "../test/render";
import { TutorialContext } from "./tutorialContext";
import { visibleSections } from "../utils/navigation";
import PageHeader from "./PageHeader";
import TutorialButton from "./TutorialButton";
import TutorialProvider from "./TutorialProvider";

// The browser suite exercises Joyride's real tooltip, spotlight and keyboard behavior.
vi.mock("./TutorialRunner", () => ({
  default: ({ feature, onClose, onLibrary }: { feature: boolean; onClose: () => void; onLibrary: () => void }) => (
    <>
      <button type="button" onClick={onClose}>{feature ? "End feature guide" : "End app tour"}</button>
      <button type="button" onClick={onLibrary}>All tutorials</button>
    </>
  ),
}));

function TestShell() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const tutorials = useContext(TutorialContext);
  return (
    <>
      <button type="button" onClick={(event) => tutorials?.openLibrary(event.currentTarget)}>Choose a guide</button>
      <button type="button" onClick={() => void navigate(-1)}>Go back</button>
      <button type="button" onClick={() => void navigate("?mode=prioritization", { replace: true })}>Set default mode</button>
      <header><TutorialButton /></header>
      <PageHeader title={pathname + search} />
    </>
  );
}

const library = () => within(screen.getByRole("dialog", { name: "Tutorials" }));

test.each([false, true])("the library follows sidebar permissions (admin: %s)", async (admin) => {
  renderWithProviders(<TutorialProvider sections={visibleSections(admin)}><TestShell /></TutorialProvider>, { route: "/users" });
  const user = userEvent.setup();
  expect(Boolean(screen.queryByRole("button", { name: "Start tutorial" }))).toBe(admin);
  const chooser = screen.getByRole("button", { name: "Choose a guide" });
  await user.click(chooser);
  expect(library().getByRole("button", { name: "Deviations" })).toBeVisible();
  expect(Boolean(library().queryByRole("heading", { name: "Administration" }))).toBe(admin);
  expect(Boolean(library().queryByRole("button", { name: "Jira" }))).toBe(admin);
  await user.click(library().getByRole("button", { name: "Close" }));
  await waitFor(() => expect(chooser).toHaveFocus());
});

test("a library choice survives its landing and query normalization, then closes on Back", async () => {
  renderWithProviders(<TutorialProvider sections={visibleSections(false)}><TestShell /></TutorialProvider>, { route: "/changelog" });
  const user = userEvent.setup();
  const launcher = screen.getByRole("button", { name: "Tutorials" });
  await user.click(launcher);
  await user.click(library().getByRole("button", { name: "Roadmap" }));
  expect(await screen.findByRole("heading", { name: "/roadmap" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "End feature guide" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Set default mode" }));
  expect(screen.getByRole("heading", { name: "/roadmap?mode=prioritization" })).toBeVisible();
  expect(screen.getByRole("button", { name: "End feature guide" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Go back" }));
  expect(screen.getByRole("heading", { name: "/changelog" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "End feature guide" })).not.toBeInTheDocument();
  await waitFor(() => expect(launcher).toHaveFocus());
});

test("the contextual launcher keeps the current detail page and can return through the library", async () => {
  renderWithProviders(<TutorialProvider sections={visibleSections(false)}><TestShell /></TutorialProvider>, { route: "/projects/42" });
  const user = userEvent.setup();
  const launcher = screen.getByRole("button", { name: "Start tutorial" });
  await user.click(launcher);
  expect(await screen.findByRole("button", { name: "End feature guide" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "All tutorials" }));
  await user.click(library().getByRole("button", { name: "Quick app tour" }));
  await user.click(await screen.findByRole("button", { name: "End app tour" }));
  expect(screen.getByRole("heading", { name: "/projects/42" })).toBeVisible();
  await waitFor(() => expect(launcher).toHaveFocus());
});

test("the library can start a guide for the page already open", async () => {
  renderWithProviders(<TutorialProvider sections={visibleSections(false)}><TestShell /></TutorialProvider>, { route: "/plan" });
  const user = userEvent.setup();
  const chooser = screen.getByRole("button", { name: "Choose a guide" });
  await user.click(chooser);
  await user.click(library().getByRole("button", { name: "Plan" }));
  await user.click(await screen.findByRole("button", { name: "End feature guide" }));
  expect(screen.getByRole("heading", { name: "/plan" })).toBeVisible();
  await waitFor(() => expect(chooser).toHaveFocus());
});
