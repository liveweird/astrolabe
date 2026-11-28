import { afterEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import OutlineVersions from "./OutlineVersions";
import { routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import { versionSummary } from "../test/outlineVersion";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OutlineVersions", () => {
  test("no version yet says every apply freezes one", async () => {
    vi.stubGlobal("fetch", routeFetch({ "GET /api/v1/projects/7/outline/versions": { items: [], page: 1, pageSize: 20, total: 0 } }));
    renderWithProviders(<OutlineVersions projectId={7} />);
    expect(await screen.findByText(/Every apply freezes a version/)).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Versions" })).toBeTruthy();
  });

  test("versions newest first, each a link to its page with its figures; a login that is gone reads as unknown; paging asks the next page", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/projects/7/outline/versions": (call) => {
          asked.push(call.search);
          const second = call.search.includes("page=2");
          return {
            items: second ? [versionSummary({ id: 30, number: 1, createdBy: null })] : [versionSummary({ id: 31, number: 2, createdCount: 3, updatedCount: 0, totalMd: 12.5, wontDoMd: 0 })],
            page: second ? 2 : 1,
            pageSize: 20,
            total: 21,
          };
        },
      }),
    );
    renderWithProviders(<OutlineVersions projectId={7} />);
    const table = await screen.findByRole("table", { name: "Versions of the outline" });
    const row = within(table).getByRole("link", { name: "Version 2" }).closest("tr") as HTMLElement;
    expect(row.textContent).toContain("12.5");
    expect(within(row).getByRole("link", { name: "Version 2" }).getAttribute("href")).toBe("/projects/7/outline/versions/31");
    expect(within(row).getByRole("link", { name: /Ada Admin/ })).toBeTruthy();
    expect(asked[0]).toContain("sort=-number");
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Versions of the outline" })).getByText("(unknown)")).toBeTruthy());
  });

  test("a page past the end after the list shrank goes back to the last page", async () => {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      routeFetch({
        "GET /api/v1/projects/7/outline/versions": (call) => {
          asked.push(call.search);
          const second = call.search.includes("page=2");
          return { items: second ? [] : [versionSummary()], page: second ? 2 : 1, pageSize: 20, total: second ? 5 : 21 };
        },
      }),
    );
    renderWithProviders(<OutlineVersions projectId={7} />);
    await screen.findByRole("table", { name: "Versions of the outline" });
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(asked.filter((search) => search.includes("page=1")).length).toBeGreaterThanOrEqual(2));
    expect(await screen.findByRole("table", { name: "Versions of the outline" })).toBeTruthy();
  });

  test("a failed read says so and keeps the heading", async () => {
    vi.stubGlobal("fetch", routeFetch({ "GET /api/v1/projects/7/outline/versions": new Response("{}", { status: 500 }) }));
    renderWithProviders(<OutlineVersions projectId={7} />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Versions" })).toBeTruthy();
  });
});
