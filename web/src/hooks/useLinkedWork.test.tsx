import { afterEach, beforeEach, describe, expect, test } from "vitest";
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

describe("useLinkedWork", () => {
  test("off by default, nothing written until the user chooses, and nothing computed: no rows, no note", () => {
    const { result } = renderHook(() => useLinkedWork(view(true), undefined));
    expect(result.current).toMatchObject({ shown: false, ends: [], none: false });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  test("a choice is remembered under timeline.linkedWork, read back by the next mount, and brings the rows", () => {
    const { result, unmount } = renderHook(() => useLinkedWork(view(true), undefined));
    act(() => result.current.setShown(true));
    expect(JSON.parse(localStorage.getItem(KEY) ?? "null")).toBe(true);
    expect(result.current.ends.map((row) => row.rowId)).toEqual(["ghost:m:9"]);
    unmount();
    expect(renderHook(() => useLinkedWork(view(true), undefined)).result.current.shown).toBe(true);
  });

  test.each(["\"yes\"", "1", "null", "{}", "not json"])("a stored value that is no boolean (%s) is ignored: off", (raw) => {
    localStorage.setItem(KEY, raw);
    expect(renderHook(() => useLinkedWork(view(true), undefined)).result.current.shown).toBe(false);
  });

  test("on with nothing linked says so (none); on before the view has arrived says nothing", () => {
    localStorage.setItem(KEY, "true");
    expect(renderHook(() => useLinkedWork(view(false), undefined)).result.current).toMatchObject({ ends: [], none: true });
    expect(renderHook(() => useLinkedWork(undefined, undefined)).result.current).toMatchObject({ ends: [], none: false });
  });

  test("a far end the chain draws is not a linked row, but it is not 'nothing linked' either", () => {
    localStorage.setItem(KEY, "true");
    const chain = { members: [{ kind: "MILESTONE", id: 9 }] } as never;
    expect(renderHook(() => useLinkedWork(view(true), chain)).result.current).toMatchObject({ ends: [], none: false });
  });
});
