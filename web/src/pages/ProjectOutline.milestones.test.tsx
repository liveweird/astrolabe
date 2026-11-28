import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import { forgetKeptOutlineDrafts } from "../hooks/useOutlineDraft";
import { E1, E2, renderOutlinePage, vectorOne } from "../test/outlinePage";

const textContent = (element: Element): string => (element.textContent ?? "").replace(/\s+/g, " ").trim();
const list = () => screen.getByRole("table", { name: "Milestones of the list" });
/** A list entry's row, found by the name in its field. */
const entryRow = (name: string) => within(list()).getByDisplayValue(name).closest("tr") as HTMLElement;
const saveState = () => document.querySelector("[data-save-state]")?.getAttribute("data-save-state");
const said = () => textContent(screen.getAllByRole("status").find((region) => region.getAttribute("aria-live") === "polite") as HTMLElement).replace(/\u00a0/g, "");

async function page(over = {}) {
  const view = renderOutlinePage(vectorOne(over));
  await screen.findByRole("treegrid");
  return { ...view, user: userEvent.setup() };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await Promise.resolve();
  forgetKeptOutlineDrafts();
  vi.unstubAllGlobals();
});

describe("editing the list of milestones", () => {
  test("a new milestone goes to the end with its name and team; Enter in the name adds it; the figures start at zero", async () => {
    const { user, bodies } = await page();
    await screen.findAllByRole("option", { name: "Platform" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Team" }), "Platform");
    await user.type(screen.getByRole("textbox", { name: "New milestone" }), "Ship{Enter}");
    const row = entryRow("Ship");
    expect(within(row).getByText("New")).toBeTruthy();
    expect((within(row).getByRole("combobox", { name: "Team of the milestone Ship" }) as HTMLSelectElement).value).toBe("5");
    expect(textContent(row)).toContain("M 0 · S 0 · C 0");
    expect((screen.getByRole("textbox", { name: "New milestone" }) as HTMLInputElement).value).toBe("");
    expect(said()).toBe("Milestone “Ship” added to the list.");
    await waitFor(() => expect(saveState()).toBe("saved"), { timeout: 4000 });
    expect(bodies[0].entries.at(-1)).toMatchObject({ teamId: 5, name: "Ship" });
    expect(bodies[0].entries.map((entry) => entry.key).slice(0, 2)).toEqual([E1, E2]);
  }, 10_000);

  test("a new milestone without a team is a blocker of the missing list until a team is chosen in its row", async () => {
    const { user } = await page();
    await user.type(screen.getByRole("textbox", { name: "New milestone" }), "Docs");
    await user.click(screen.getByRole("button", { name: "Add milestone" }));
    expect(screen.getByText("The new milestone “Docs” has no team")).toBeTruthy();
    await user.selectOptions(within(entryRow("Docs")).getByRole("combobox", { name: "Team of the milestone Docs" }), "Delivery");
    expect(screen.queryByText("The new milestone “Docs” has no team")).toBeNull();
  });

  test("a milestone the list does not name is added linked, keeping its own name and team; the unlisted table loses it", async () => {
    const { user, bodies } = await page();
    await user.click(screen.getByRole("button", { name: "Add to the list: Legacy" }));
    const row = entryRow("Legacy");
    expect(within(row).queryByText("New")).toBeNull();
    expect(within(row).getByRole("link", { name: "Open team Delivery" })).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Milestones of the project that are not in the list" })).toBeNull();
    expect(said()).toBe("Milestone “Legacy” added to the list.");
    await waitFor(() => expect(saveState()).toBe("saved"), { timeout: 4000 });
    expect(bodies[0].entries.at(-1)).toEqual({ key: expect.any(String), milestoneId: 12 });
  }, 10_000);

  test("a rename of a linked milestone is pending (the plan's name stays beside it); typing the plan's name again clears it", async () => {
    const { user, bodies } = await page();
    const field = within(entryRow("Design")).getByRole("textbox", { name: "Name of the milestone Design" });
    await user.clear(field);
    await user.type(field, "Design v2{Enter}");
    expect(textContent(entryRow("Design v2"))).toContain("was Design");
    await waitFor(() => expect(saveState()).toBe("saved"), { timeout: 4000 });
    expect(bodies[0].entries[0]).toMatchObject({ milestoneId: 11, name: "Design v2" });
    const again = within(entryRow("Design v2")).getByRole("textbox", { name: "Name of the milestone Design v2" });
    await user.clear(again);
    await user.type(again, "Design{Enter}");
    expect(textContent(entryRow("Design"))).not.toContain("was");
    await waitFor(() => expect(bodies).toHaveLength(2), { timeout: 4000 });
    expect(bodies[1].entries[0]).toEqual({ key: E1, milestoneId: 11 });
  }, 12_000);

  test("a name the list refuses puts the shown name back in the field", async () => {
    const { user } = await page();
    const field = within(entryRow("Build")).getByRole("textbox", { name: "Name of the milestone Build" }) as HTMLInputElement;
    await user.clear(field);
    await user.type(field, "\u200b{Enter}");
    expect(within(list()).getByDisplayValue("Build")).toBeTruthy();
    expect(saveState()).toBe("saved");
  });

  test("Escape in a name field drops the typing", async () => {
    const { user } = await page();
    const field = within(entryRow("Build")).getByRole("textbox", { name: "Name of the milestone Build" });
    await user.type(field, "zzz{Escape}");
    expect(within(list()).getByDisplayValue("Build")).toBeTruthy();
    expect(saveState()).toBe("saved");
  });

  test("the focus stays on the list: a removed entry's neighbour, then the form; a linked milestone's new row", async () => {
    const { user } = await page();
    await user.click(screen.getByRole("button", { name: "Add to the list: Legacy" }));
    await waitFor(() => expect(document.activeElement?.closest("tr")).toBe(entryRow("Legacy")));
    await user.click(within(entryRow("Design")).getByRole("button", { name: "Operations for the milestone Design" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove from the list" }));
    await waitFor(() => expect(document.activeElement).toBe(entryRow("Build")));
    for (const name of ["Build", "Legacy"]) {
      await user.click(within(entryRow(name)).getByRole("button", { name: `Operations for the milestone ${name}` }));
      await user.click(await screen.findByRole("menuitem", { name: "Remove from the list" }));
    }
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "New milestone" })));
  });

  test("removing an entry unassigns the leaves that pointed at it, and a linked milestone is listed as not in the outline again", async () => {
    const { user } = await page();
    await user.click(within(entryRow("Design")).getByRole("button", { name: "Operations for the milestone Design" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove from the list" }));
    expect(within(list()).queryByDisplayValue("Design")).toBeNull();
    const grid = screen.getByRole("treegrid");
    const cell = (name: string) => within(within(grid).getByText(name).closest("[role=row]") as HTMLElement).getAllByRole("gridcell")[3];
    expect(textContent(cell("A1"))).toBe("Not assigned");
    expect(textContent(cell("A2"))).toBe("Not assigned");
    expect(screen.getByText("“A1” is not assigned to a milestone or to Won't do")).toBeTruthy();
    const unlisted = screen.getByRole("table", { name: "Milestones of the project that are not in the list" });
    expect(within(unlisted).getByRole("link", { name: "Open milestone Design" })).toBeTruthy();
    expect(screen.getByText("Not assigned: 3 leaves, 4.5 man-days", { exact: false })).toBeTruthy();
    expect(said()).toBe("“Design” removed from the list; the leaves assigned to it are unassigned.");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(within(list()).getByDisplayValue("Design")).toBeTruthy();
    expect(textContent(cell("A1"))).toBe("Design");
  });

  test("the order changes from the menu and with Alt+Shift+Up and Down on the row, and the row keeps the focus", async () => {
    const { user, bodies } = await page();
    await user.click(within(entryRow("Design")).getByRole("button", { name: "Operations for the milestone Design" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));
    const order = () => within(list()).getAllByRole("textbox").map((field) => (field as HTMLInputElement).value);
    expect(order()).toEqual(["Build", "Design"]);
    expect(said()).toBe("“Design” moved: position 2 of 2.");
    await waitFor(() => expect(document.activeElement?.getAttribute("data-entry-key")).toBe(E1));
    act(() => (entryRow("Build") as HTMLElement).focus());
    await user.keyboard("{Alt>}{Shift>}{ArrowDown}{/Shift}{/Alt}");
    expect(order()).toEqual(["Design", "Build"]);
    expect(document.activeElement?.getAttribute("data-entry-key")).toBe(E2);
    await user.click(within(entryRow("Design")).getByRole("button", { name: "Operations for the milestone Design" }));
    expect((await screen.findByRole("menuitem", { name: "Move up" })).hasAttribute("disabled")).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(saveState()).toBe("saved"), { timeout: 4000 });
    expect(bodies[0].entries.map((entry) => entry.key)).toEqual([E1, E2]);
  }, 12_000);

  test("an assignment in the tree moves the list's figures at once, with nothing saved yet", async () => {
    const { user, bodies } = await page();
    const grid = screen.getByRole("treegrid");
    const row = within(grid).getByText("C2").closest("[role=row]") as HTMLElement;
    act(() => within(row).getAllByRole("gridcell")[1].focus());
    await user.keyboard("{F2}1.5{Enter}");
    act(() => within(row).getAllByRole("gridcell")[3].focus());
    await user.keyboard("{Enter}");
    await user.selectOptions(screen.getByRole("combobox", { name: "Milestone of C2" }), "Build");
    await user.keyboard("{Enter}");
    expect(textContent(entryRow("Build"))).toContain("no priority 1.5");
    expect(textContent(entryRow("Build"))).toContain("3.75");
    expect(screen.queryByText(/^Not assigned: 1 leaf/)).toBeNull();
    expect(bodies).toHaveLength(0);
  });

  test("a reader sees the list as text: no fields, no menus, no way to add", async () => {
    renderOutlinePage(vectorOne({ can: { edit: false, apply: false } }));
    await screen.findByRole("treegrid");
    expect(within(list()).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(list()).getByText("Design")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add milestone" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to the list: Legacy" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Operations for the milestone/ })).toBeNull();
  });

  test("a milestone deleted in the plan stays in the list as text and can be removed", async () => {
    const { user } = await page({ entries: [{ ...vectorOne().entries[0], milestone: null, gone: true }, vectorOne().entries[1]] });
    expect(within(list()).getAllByText("Deleted in the plan").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Operations for the milestone Deleted in the plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Remove from the list" }));
    expect(within(list()).queryByText("Deleted in the plan")).toBeNull();
  });
});
