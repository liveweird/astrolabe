import { describe, expect, test } from "vitest";
import { ApiError } from "../api/http";
import { renderWithProviders, screen } from "../test/render";
import { headingOutline } from "../test/headings";
import RecordLoadState, { type RecordKind } from "./RecordLoadState";

const KINDS: [RecordKind, string, string][] = [
  ["project", "Project", "project"],
  ["outline", "Outline", "project"],
  ["outlineVersion", "Outline version", "outline version"],
  ["team", "Team", "team"],
  ["person", "Person", "person"],
  ["baseline", "Baseline", "baseline"],
  ["user", "User", "user"],
  ["jiraConnection", "Jira connection", "Jira connection"],
  ["flowConnection", "Flow connection", "Flow connection"],
];
const BACK = { to: "/somewhere", label: "Back to somewhere" };

describe("RecordLoadState", () => {
  test.each(KINDS)("%s: the h2 is the record kind and a 404 covers a deleted AND a never-existing id", (kind, heading, noun) => {
    renderWithProviders(<RecordLoadState kind={kind} isLoading={false} notFound error={new ApiError(404, null)} backTo={BACK} />);
    expect(headingOutline()).toEqual([[2, heading]]);
    expect(screen.getByRole("alert")).toHaveTextContent(`There is no ${noun} with this id — it may have been deleted.`);
    expect(screen.getByRole("alert")).not.toHaveTextContent("no longer exists");
    expect(screen.getByRole("link", { name: "Back to somewhere" })).toHaveAttribute("href", "/somewhere");
  });

  test("any other failure is a titled alert over the status-mapped message, never the raw error", () => {
    renderWithProviders(<RecordLoadState kind="team" isLoading={false} notFound={false} error={new ApiError(500, { detail: "stack trace" })} backTo={BACK} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Could not load the team");
    expect(alert).toHaveTextContent("Load failed (500)");
    expect(alert).not.toHaveTextContent("stack trace");
    expect(headingOutline()).toEqual([[2, "Team"]]);
  });

  test("the back link sits above the title", () => {
    renderWithProviders(<RecordLoadState kind="person" isLoading={false} notFound error={undefined} backTo={BACK} />);
    const link = screen.getByRole("link", { name: "Back to somewhere" });
    const title = screen.getByRole("heading", { level: 2, name: "Person" });
    expect(link.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("while loading: the spinner under the same h2, no alert", () => {
    renderWithProviders(<RecordLoadState kind="baseline" isLoading notFound={false} error={undefined} backTo={BACK} />);
    expect(screen.getByRole("status", { name: "Loading…" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(headingOutline()).toEqual([[2, "Baseline"]]);
  });

  test("without backTo (a page with its own header) only the alert renders: no heading, no link", () => {
    renderWithProviders(<RecordLoadState kind="user" isLoading={false} notFound error={undefined} />);
    expect(screen.getByRole("alert")).toHaveTextContent("There is no user with this id — it may have been deleted.");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
