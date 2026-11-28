import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { useRoadmapRanking } from "./useRoadmapRanking";
import { useScheduleProposal } from "./useScheduleProposal";
import { useTeamOrder } from "./useTeamOrder";
import { teamViewKey, useTeamSchedule } from "./useTeamSchedule";
import { roadmapViewKey, type RoadmapView } from "../api/roadmap";
import type { TeamView } from "../api/teams";
import { jsonResponse } from "../test/http";

// v0.9: the write paths with a baseline pick. The view's cache key carries the pick, so a write must (a) never start from the previous pick's
// placeholder copy, (b) roll back into the entry it was made on, and (c) store its answered revision into the entry it was made on and
// into no other - a sibling entry keeps its old order AND its old revision (`useRoadmapRanking.test.tsx`, `teamWriteSiblings.test.tsx`).

vi.mock("../utils/toast", () => ({ showSuccessToast: vi.fn() }));

const row = (id: number, startDate: string | null, endDate: string | null) => ({ id, name: `m${id}`, projectId: 7, projectName: "Invoices", rankPosition: 1, flags: [], startDate, endDate });
const BASELINE = { id: 5, name: "Q1", planRevision: 4, milestones: [], removed: [] };

const teamView = (over: Record<string, unknown> = {}) =>
  ({
    revision: 12,
    team: { id: 1, can: { schedule: true, editCapacity: true, editOrder: true } },
    scheduled: [row(5, "2042-03-02", "2042-03-03"), row(6, "2042-03-09", "2042-03-10")],
    unscheduled: [row(1, null, null)],
    order: { custom: false, revision: 1, milestoneIds: [] },
    ...over,
  }) as unknown as TeamView;

let client: QueryClient;
let mockFetch: ReturnType<typeof vi.fn>;
/** Held answers by URL suffix: a request for it waits until the test releases it. */
let held: Map<string, { promise: Promise<Response>; release: (response: Response) => void }>;
let puts: { url: string; body: unknown }[];
let putAnswer: () => Response;
/** When set, a PUT waits for it (a save that is still running). */
let putGate: Promise<Response> | null;
const announce = vi.fn();

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>{children}</MemoryRouter>
  </QueryClientProvider>
);

function hold(suffix: string) {
  let release!: (response: Response) => void;
  const promise = new Promise<Response>((resolve) => {
    release = resolve;
  });
  held.set(suffix, { promise, release });
  return { release: (response: Response) => held.get(suffix)?.release(response) };
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  held = new Map();
  puts = [];
  putAnswer = () => jsonResponse(200, { revision: 13 });
  putGate = null;
  announce.mockClear();
  mockFetch = vi.fn((url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push({ url, body: JSON.parse(init.body as string) });
      return putGate ?? Promise.resolve(putAnswer());
    }
    const gate = [...held].find(([suffix]) => url.endsWith(suffix));
    if (gate) return gate[1].promise;
    if (url.startsWith("/api/v1/views/team/1")) {
      const asked = { ...(url.includes("baseline=5") ? { baseline: BASELINE } : {}), ...(url.includes("criticalChain=true") ? { criticalChain: { members: [], links: [], truncated: false } } : {}) };
      return Promise.resolve(jsonResponse(200, teamView(asked)));
    }
    return Promise.resolve(jsonResponse(404, { title: "x", status: 404 }));
  });
  vi.stubGlobal("fetch", mockFetch);
  localStorage.setItem("astrolabe.auth.token", "fake-token");
});

afterEach(() => {
  for (const stop of watching.splice(0)) stop();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const watching: (() => void)[] = [];
/** The page showing a pick: an observer keeps its entry ACTIVE, so a plan refresh refetches it instead of dropping it (the cached copy is what a refetch answers here). */
const watch = (pick: number | null) => {
  const key = teamViewKey(1, pick);
  watching.push(new QueryObserver(client, { queryKey: key, queryFn: () => client.getQueryData<TeamView>(key) as TeamView, staleTime: Infinity }).subscribe(() => undefined));
};
const entry = (pick: number | null) => client.getQueryData<TeamView>(teamViewKey(1, pick));
const startOf = (view: TeamView | undefined, id: number) => [...(view?.scheduled ?? []), ...(view?.unscheduled ?? [])].find((m) => m.id === id)?.startDate;

describe("the schedule path with a baseline pick", () => {
  test("the Critical path toggle changes the key, not the pick: the placeholder keeps the pick's overlay while the chain loads (a change is still refused), and the chain entry brings both", async () => {
    const next = hold("&criticalChain=true");
    const { result, rerender } = renderHook(({ chain }: { chain: boolean }) => useTeamSchedule(1, 5, chain), { wrapper, initialProps: { chain: false } });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    rerender({ chain: true });
    await waitFor(() => expect(result.current.placeholder).toBe(true));
    // the shadow bars do not blink off: the same pick's overlay stays, and the plain copy has no chain block
    expect(result.current.view?.baseline).toEqual(BASELINE);
    expect(result.current.view?.criticalChain).toBeUndefined();
    act(() => {
      expect(result.current.commit(5, "2042-03-16", "2042-03-17")).toBe(false);
    });
    expect(puts).toEqual([]);
    await act(async () => {
      next.release(jsonResponse(200, teamView({ baseline: BASELINE, criticalChain: { members: [], links: [], truncated: false } })));
    });
    await waitFor(() => expect(result.current.placeholder).toBe(false));
    expect(result.current.view?.baseline).toEqual(BASELINE);
    expect(result.current.view?.criticalChain).toEqual({ members: [], links: [], truncated: false });
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(["/api/v1/views/team/1?baseline=5", "/api/v1/views/team/1?baseline=5&criticalChain=true"]);
  });

  test("another PICK still drops the placeholder's overlay, chain or not", async () => {
    hold("?baseline=6&criticalChain=true");
    const { result, rerender } = renderHook(({ pick }: { pick: number | null }) => useTeamSchedule(1, pick, true), { wrapper, initialProps: { pick: 5 as number | null } });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    rerender({ pick: 6 });
    await waitFor(() => expect(result.current.placeholder).toBe(true));
    expect(result.current.view?.baseline).toBeUndefined();
    expect(result.current.view?.criticalChain).toBeDefined();
  });

  test("the PUT carries the picked view's revision and its success stores the new revision into the entry it was made on only", async () => {
    client.setQueryData(teamViewKey(1, null), teamView());
    const { result } = renderHook(() => useTeamSchedule(1, 5), { wrapper });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    // the optimistic step keeps the overlay of the entry it ran on
    act(() => void result.current.commit(5, "2042-03-16", "2042-03-17"));
    expect(result.current.view?.baseline).toEqual(BASELINE);
    expect(startOf(entry(5), 5)).toBe("2042-03-16");
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(puts).toEqual([{ url: "/api/v1/milestones/5/schedule", body: { expectedRevision: 12, startDate: "2042-03-16", endDate: "2042-03-17" } }]);
    // the entry of the other pick is GONE (`teamWriteSiblings.test.tsx`: nothing is ever written from a copy the write has outdated)
    expect(entry(null)).toBeUndefined();
  });

  test("a pick changed while the save runs: the failure rolls back the entry the change was made on and leaves the other pick's alone", async () => {
    let fail!: (response: Response) => void;
    putGate = new Promise<Response>((resolve) => {
      fail = resolve;
    });
    client.setQueryData(teamViewKey(1, null), teamView());
    const { result, rerender } = renderHook(({ pick }: { pick: number | null }) => useTeamSchedule(1, pick), { wrapper, initialProps: { pick: 5 as number | null } });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    // pick 5's entry stays watched (as if still on screen), so the rollback into it can be read after the refresh
    watch(5);
    act(() => void result.current.commit(5, "2042-03-16", "2042-03-17"));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(startOf(entry(5), 5)).toBe("2042-03-16");
    rerender({ pick: null });
    expect(result.current.pending).toBe(true);
    await act(async () => {
      fail(jsonResponse(500, { title: "x", status: 500 }));
    });
    await waitFor(() => expect(result.current.pending).toBe(false));
    // rolled back into pick 5's entry, nothing leaked into the entry the page shows now
    expect(startOf(entry(5), 5)).toBe("2042-03-02");
    expect(startOf(entry(null), 5)).toBe("2042-03-02");
  });

  test("a change is refused out loud while the shown copy is only the previous pick's placeholder, and the overlay is not in it", async () => {
    const next = hold("?baseline=6");
    const { result, rerender } = renderHook(({ pick }: { pick: number | null }) => useTeamSchedule(1, pick), { wrapper, initialProps: { pick: 5 as number | null } });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    rerender({ pick: 6 });
    await waitFor(() => expect(result.current.placeholder).toBe(true));
    expect(result.current.view?.baseline).toBeUndefined();
    act(() => {
      expect(result.current.commit(5, "2042-03-16", "2042-03-17")).toBe(false);
    });
    expect(result.current.refused).toBe(true);
    expect(announce).not.toHaveBeenCalled();
    expect(puts).toEqual([]);
    await act(async () => {
      next.release(jsonResponse(200, teamView({ baseline: { ...BASELINE, id: 6 } })));
    });
    await waitFor(() => expect(result.current.placeholder).toBe(false));
    expect(result.current.refused).toBe(false);
    expect(result.current.view?.baseline?.id).toBe(6);
    act(() => {
      expect(result.current.commit(5, "2042-03-16", "2042-03-17")).toBe(true);
    });
    await waitFor(() => expect(puts).toHaveLength(1));
  });
});

describe("the order path with a baseline pick", () => {
  test("refused while the view is the placeholder; otherwise its order revision goes into the written entry only", async () => {
    client.setQueryData(teamViewKey(1, null), teamView());
    client.setQueryData(teamViewKey(1, 5), teamView({ baseline: BASELINE }));
    watch(5);
    const { result, rerender } = renderHook(({ loading }: { loading: boolean }) => useTeamOrder(1, client.getQueryData<TeamView>(teamViewKey(1, 5)), announce, 5, loading), {
      wrapper,
      initialProps: { loading: true },
    });
    act(() => {
      expect(result.current.move(5, 1)).toBe(false);
    });
    expect(result.current.refused).toBe(true);
    expect(announce).toHaveBeenCalledWith("A save is still running — try your change again in a moment.");
    expect(puts).toEqual([]);
    rerender({ loading: false });
    expect(result.current.refused).toBe(false);
    act(() => {
      expect(result.current.move(5, 1)).toBe(true);
    });
    await waitFor(() => expect(puts).toHaveLength(1));
    await waitFor(() => expect(result.current.pending).toBe(false));
    // the written entry (pick 5) adopts the answered order revision; the sibling held the OLD order and is removed
    expect(entry(5)?.order.revision).toBe(13);
    expect(entry(null)).toBeUndefined();
  });
});

describe("the proposal's accept with a baseline pick", () => {
  test("is refused out loud while the view is the placeholder", async () => {
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith("/schedule-proposal")
          ? jsonResponse(200, {
              revision: 12,
              scopeHash: "b".repeat(64),
              asOf: "2042-01-05",
              teamId: 1,
              moves: [{ milestoneId: 1, name: "m1", projectId: 7, projectName: "Invoices", estimateMd: 4, from: null, to: { start: "2042-01-07", end: "2042-01-09" }, workingDays: 3, shiftDays: null }],
              unchanged: [],
              unplaced: [],
              weeks: [],
              weeksTruncated: false,
              dependencies: [],
            })
          : jsonResponse(404, { title: "x", status: 404 }),
      ),
    );
    const { result, rerender } = renderHook(({ loading }: { loading: boolean }) => useScheduleProposal(1, announce, loading, 5), { wrapper, initialProps: { loading: false } });
    act(() => void result.current.propose());
    await waitFor(() => expect(result.current.proposal).not.toBeNull());
    rerender({ loading: true });
    act(() => {
      expect(result.current.accept()).toBe(false);
    });
    expect(result.current.refused).toBe(true);
    expect(mockFetch.mock.calls.some(([url]) => /milestone-schedules$/.test(url as string))).toBe(false);
  });
});

describe("the roadmap ranking with a baseline pick", () => {
  const project = (id: number) => ({ id, name: `p${id}`, rankPosition: id, span: null, baseline: { span: null, movement: { kind: "UNCHANGED" } } });
  let serverRevision = 7;
  const roadmap = (): RoadmapView =>
    ({ revision: serverRevision, can: { editRank: true }, teams: [], links: [], ranked: [{ position: 1, project: project(1) }, { position: 2, project: project(2) }], unranked: [], baseline: { id: 5, name: "Q1", planRevision: 4, removedProjects: [] } }) as unknown as RoadmapView;

  test("a success stores the ranking revision into the entry the change was made on only; the placeholder copy has no overlay anywhere and takes no write", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push({ url, body: JSON.parse(init.body as string) });
        serverRevision = 8;
        return Promise.resolve(jsonResponse(200, { revision: 8 }));
      }
      const gate = [...held].find(([suffix]) => url.endsWith(suffix));
      if (gate) return gate[1].promise;
      return Promise.resolve(jsonResponse(200, roadmap()));
    });
    client.setQueryData(roadmapViewKey(null), { ...roadmap(), baseline: undefined });
    const { result, rerender } = renderHook(({ pick }: { pick: number | null }) => useRoadmapRanking(pick), { wrapper, initialProps: { pick: 5 as number | null } });
    await waitFor(() => expect(result.current.view?.baseline).toBeDefined());
    act(() => void result.current.move(2, -1, [1, 2]));
    await waitFor(() => expect(client.getQueryData<RoadmapView>(roadmapViewKey(5))?.revision).toBe(8));
    // the other pick's entry still holds the old order, so it keeps the old revision (a write from it is answered 409, never accepted)
    expect(client.getQueryData<RoadmapView>(roadmapViewKey(null))?.revision).toBe(7);
    expect(puts).toEqual([{ url: "/api/v1/roadmap/ranking", body: { projectIds: [2, 1], expectedRevision: 7 } }]);
    await waitFor(() => expect(result.current.pending).toBe(false));
    // A -> B while B loads: no project row (nor the top-level block) still carries A's overlay, and a ranking change is refused
    const next = hold("?baseline=6");
    rerender({ pick: 6 });
    await waitFor(() => expect(result.current.placeholder).toBe(true));
    expect(result.current.view?.baseline).toBeUndefined();
    expect(JSON.stringify(result.current.view)).not.toContain("baseline");
    act(() => {
      expect(result.current.move(2, -1, [1, 2])).toBe(false);
    });
    expect(result.current.refused).toBe(true);
    expect(puts).toHaveLength(1);
    await act(async () => {
      next.release(jsonResponse(200, roadmap()));
    });
    await waitFor(() => expect(result.current.placeholder).toBe(false));
  });
});

describe("the roadmap ranking with a critical-path target (1.7)", () => {
  const project = (id: number) => ({ id, name: `p${id}`, rankPosition: id, span: null });
  const chain = { projectId: 2, projects: [{ projectId: 1, slackDays: 0, critical: true, hops: 1 }], pairs: [{ predecessorProjectId: 1, successorProjectId: 2 }] };
  const roadmap = (): RoadmapView =>
    ({
      revision: 7,
      can: { editRank: true },
      teams: [],
      links: [],
      ranked: [{ position: 1, project: project(1) }, { position: 2, project: project(2) }],
      unranked: [],
      criticalPath: chain,
    }) as unknown as RoadmapView;

  test("the optimistic step keeps the cached criticalPath block; the entry is the target's; the previous target's copy shows no chain and takes no write", async () => {
    putGate = new Promise<Response>(() => undefined);
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return putGate!;
      const gate = [...held].find(([suffix]) => url.endsWith(suffix));
      return gate ? gate[1].promise : Promise.resolve(jsonResponse(200, roadmap()));
    });
    const { result, rerender } = renderHook(({ target }: { target: number | null }) => useRoadmapRanking(null, target), { wrapper, initialProps: { target: 2 as number | null } });
    await waitFor(() => expect(result.current.view?.criticalPath).toEqual(chain));
    act(() => void result.current.move(2, -1, [1, 2]));
    // the PUT is still running: the step wrote the new order into THIS target's entry and left the chain untouched
    const step = client.getQueryData<RoadmapView>(roadmapViewKey(null, 2));
    expect(step?.ranked.map((entry) => entry.project.id)).toEqual([2, 1]);
    expect(step?.criticalPath).toEqual(chain);
    expect(client.getQueryData<RoadmapView>(roadmapViewKey(null))).toBeUndefined();
    // another target while it loads: the old chain belongs to the old target, so the copy shown carries none
    const next = hold("?criticalPath=3");
    rerender({ target: 3 });
    await waitFor(() => expect(result.current.placeholder).toBe(true));
    expect(result.current.view).toBeDefined();
    expect(result.current.view).not.toHaveProperty("criticalPath");
    await act(async () => {
      next.release(jsonResponse(200, { ...roadmap(), criticalPath: { ...chain, projectId: 3 } }));
    });
    await waitFor(() => expect(result.current.view?.criticalPath?.projectId).toBe(3));
  });
});
