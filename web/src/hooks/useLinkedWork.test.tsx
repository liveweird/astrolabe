import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { TeamView } from "../api/teams";
import { useLinkedWork } from "./useLinkedWork";

const KEY = "astrolabe.viewSettings.timeline.linkedWork";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

const end = (kind: "MILESTONE" | "PROJECT", id: number, teamId: number | null) => ({ kind, id, name: `n${id}`, projectId: 7, projectName: "P", teamId, teamName: teamId === null ? null : "T", startDate: "2027-02-01", endDate: "2027-02-05" });
const view = (linked: boolean): Pick<TeamView, "team" | "scheduled" | "dependencies"> =>
  ({
    team: { id: 1 },
    scheduled: [{ id: 1 }],
    dependencies: linked
      ? [{ id: 5, predecessor: end("MILESTONE", 9, 2), successor: end("MILESTONE", 1, 1), type: "FS", lagDays: 0, check: { status: "OK" }, critical: false, can: { edit: false, delete: false } }]
      : [],
  }) as unknown as Pick<TeamView, "team" | "scheduled" | "dependencies">;

type Run = { v: ReturnType<typeof view> | undefined };
const run = (v: Run["v"], chain: never | undefined = undefined, announce: (text: string) => void = () => undefined) =>
  renderHook((props: Run) => useLinkedWork(props.v, chain, announce), { initialProps: { v } });

describe("useLinkedWork", () => {
  test("off by default, nothing written until the user chooses: no rows, the toggle available when the team has a far end", () => {
    const { result } = run(view(true));
    expect(result.current).toMatchObject({ shown: false, ends: [], available: true });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("a choice is remembered under timeline.linkedWork, read back by the next mount, and brings the rows", () => {
    const { result, unmount } = run(view(true));
    act(() => result.current.setShown(true));
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toBe(true);
    expect(result.current.ends.map((row) => row.rowId)).toEqual(["ghost:m:9"]);
    unmount();
    expect(run(view(true)).result.current.shown).toBe(true);
  });

  test.each(["\"yes\"", "1", "null", "{}", "not json"])("a stored value that is no boolean (%s) is ignored: off", (raw) => {
    localStorage.setItem(KEY, raw);
    expect(run(view(true)).result.current.shown).toBe(false);
  });

  test("nothing linked: the toggle is not available and a remembered 'on' shows nothing; before the view has arrived neither", () => {
    localStorage.setItem(KEY, "true");
    expect(run(view(false)).result.current).toMatchObject({ shown: false, ends: [], available: false });
    expect(run(undefined).result.current).toMatchObject({ shown: false, ends: [], available: false });
  });

  test("a far end the chain draws is not a linked row, but it still makes the toggle available", () => {
    localStorage.setItem(KEY, "true");
    const chain = { members: [{ kind: "MILESTONE", id: 9 }] } as never;
    expect(run(view(true), chain).result.current).toMatchObject({ ends: [], available: true });
  });

  test("a switch-on says once how many rows it added (the polite region); a mount with it on, and a second render, say nothing; on again after off says again", () => {
    const announce = vi.fn();
    const { result, rerender } = run(view(true), undefined, announce);
    expect(announce).not.toHaveBeenCalled();
    act(() => result.current.setShown(true));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith("Linked work shown: 1 row was added to the timeline.");
    rerender({ v: view(true) });
    expect(announce).toHaveBeenCalledTimes(1);
    act(() => result.current.setShown(false));
    act(() => result.current.setShown(true));
    expect(announce).toHaveBeenCalledTimes(2);
  });

  test("a page that opens with it on says nothing, even when the view arrives later; a switch-on that adds nothing says so", () => {
    localStorage.setItem(KEY, "true");
    const announce = vi.fn();
    const first = run(undefined, undefined, announce);
    first.rerender({ v: view(true) });
    expect(first.result.current.ends).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
    first.unmount();
    localStorage.setItem(KEY, "false");
    const chain = { members: [{ kind: "MILESTONE", id: 9 }] } as never;
    const second = run(view(true), chain, announce);
    act(() => second.result.current.setShown(true));
    expect(announce).toHaveBeenLastCalledWith("Linked work shown: no rows were added to the timeline.");
  });
});
