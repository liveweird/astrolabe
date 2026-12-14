import type { ReactNode } from "react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "../api/http";
import { STALE_REVISION, STALE_SCOPE } from "../test/crossTeamRun";
import { deferred } from "../test/deferred";
import { useProposalCore } from "./useProposalCore";

type Preview = { name: string };
const PREVIEW: Preview = { name: "a proposal" };
const CHECK_KEY = ["plan", "schedule-check", [1], 12, "hash", []];
const KEYS = {
  forbidden: "teams.proposal.forbidden",
  notFound: "teams.proposal.gone",
  invalid: "teams.proposal.invalid",
  failedStatus: "common.error.actionFailedStatus",
  failed: "common.error.actionFailed",
} as const;

let client: QueryClient;
const announce = vi.fn();
const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

/** A mutation as the core reads it: idle unless told otherwise. */
const step = (over: { isPending?: boolean; error?: unknown } = {}) => ({ isPending: over.isPending ?? false, isError: over.error !== undefined, error: over.error ?? null, reset: vi.fn() });
const how = () => ({ rescoped: "the plan changed: a fresh one", stale: "the plan changed: propose again", again: vi.fn(), refresh: [["plan"], ["saved"]] });

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  announce.mockClear();
});

function opened() {
  const rendered = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
  act(() => rendered.result.current.opened(PREVIEW, new Set([1, 2]), false, "ready"));
  return rendered;
}

describe("an answer", () => {
  test("with nothing to show opens nothing and says why; clear takes the note away and resets both mutations", () => {
    const { result } = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
    act(() => result.current.leaveNote("noShare", "2042-01-05", "no share for the pool", "no share for the pool"));
    expect(result.current.proposal).toBeNull();
    expect([result.current.note, result.current.noteDate, result.current.noteText]).toEqual(["noShare", "2042-01-05", "no share for the pool"]);
    expect(announce).toHaveBeenCalledWith("no share for the pool");
    const request = step();
    const apply = step();
    act(() => result.current.clear(request, apply));
    expect([result.current.note, result.current.noteText]).toEqual([null, null]);
    expect(request.reset).toHaveBeenCalledTimes(1);
    expect(apply.reset).toHaveBeenCalledTimes(1);
  });

  test("a note the wrapper does not word itself has no text of its own", () => {
    const { result } = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
    act(() => result.current.leaveNote("nothing", "2042-01-05", "nothing to propose"));
    expect([result.current.note, result.current.noteText]).toEqual(["nothing", null]);
  });

  test("with something to show opens the preview with its ticks and says so; one that takes kept ticks over says the plan changed", () => {
    const { result } = opened();
    expect(result.current.proposal).toBe(PREVIEW);
    expect([...result.current.selected]).toEqual([1, 2]);
    expect(result.current.rescoped).toBe(false);
    expect(announce).toHaveBeenLastCalledWith("ready");
    act(() => result.current.opened(PREVIEW, new Set([1]), true, "ready again"));
    expect(result.current.rescoped).toBe(true);
    expect([...result.current.selected]).toEqual([1]);
  });

  test("a stored proposal is shown with its ticks and nothing is said", () => {
    const { result } = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
    act(() => result.current.show(PREVIEW, new Set([2])));
    expect(result.current.proposal).toBe(PREVIEW);
    expect([...result.current.selected]).toEqual([2]);
    expect(announce).not.toHaveBeenCalled();
  });
});

describe("the kept ticks", () => {
  test("are taken ONCE by the answer that arrives", () => {
    const { result } = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
    const ticks = new Set([1, 3]);
    result.current.keep(ticks);
    expect(result.current.takeKept()).toBe(ticks);
    expect(result.current.takeKept()).toBeNull();
  });

  test("are dropped when the request fails, so they never leak into the next proposal", () => {
    const { result } = renderHook(() => useProposalCore<Preview>(announce), { wrapper });
    result.current.keep(new Set([1]));
    result.current.dropKept();
    expect(result.current.takeKept()).toBeNull();
  });
});

describe("toggle", () => {
  test("ticks and unticks a move", () => {
    const { result } = opened();
    act(() => result.current.toggle(2));
    expect([...result.current.selected]).toEqual([1]);
    act(() => result.current.toggle(3));
    expect([...result.current.selected]).toEqual([1, 3]);
  });

  test("with the tickable moves given, another move cannot be ticked but a ticked one can always be unticked", () => {
    const { result } = opened();
    const tickable = new Set([1]);
    act(() => result.current.toggle(3, tickable));
    expect([...result.current.selected]).toEqual([1, 2]);
    act(() => result.current.toggle(2, tickable));
    expect([...result.current.selected]).toEqual([1]);
    act(() => result.current.toggle(1, tickable));
    act(() => result.current.toggle(1, tickable));
    expect([...result.current.selected]).toEqual([1]);
  });
});

describe("an accept that went through", () => {
  test("refreshes what the wrapper names, says and keeps the outcome, closes the preview and drops the ticked-subset checks", async () => {
    const { result } = opened();
    client.setQueryData(CHECK_KEY, { teams: [] });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await act(async () => result.current.accepted({ accepted: [1], skipped: [{ milestoneId: 2, reason: "STALE" }] }, ["plan"], ["roadmap"]));
    expect(result.current.outcome).toEqual({ accepted: 1, skipped: [{ milestoneId: 2, reason: "STALE" }] });
    expect(announce).toHaveBeenLastCalledWith("1 scheduled · 1 skipped: rescheduled in the meantime");
    expect(result.current.proposal).toBeNull();
    expect([...result.current.selected]).toEqual([]);
    expect(client.getQueryData(CHECK_KEY)).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["plan"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["roadmap"] });
  });

  test("sending the next one forgets the last outcome and refusals", async () => {
    const { result } = opened();
    await act(async () => result.current.accepted({ accepted: [1, 2], skipped: [] }, ["plan"]));
    act(() => result.current.opened(PREVIEW, new Set([1]), true, "ready"));
    expect([result.current.outcome === null, result.current.rescoped]).toEqual([false, true]);
    act(() => result.current.sending());
    expect([result.current.outcome, result.current.stale, result.current.rescoped]).toEqual([null, false, false]);
  });
});

describe("a refused accept", () => {
  test("a stale scope keeps the ticks, closes, says so and asks again at once - WITHOUT waiting for the refresh", async () => {
    const { result } = opened();
    // The refresh stays pending behind the gate: the refusal settles all the same (the accept must not read as running under the fresh preview).
    const gate = deferred();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockReturnValue(gate.promise);
    const told = how();
    let settled = false;
    await act(async () => {
      void result.current.refused(new ApiError(409, STALE_SCOPE), told).then(() => {
        settled = true;
      });
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["saved"] }));
    expect(settled).toBe(true);
    expect(told.again).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith("the plan changed: a fresh one");
    expect(result.current.proposal).toBeNull();
    expect(result.current.stale).toBe(false);
    expect([...(result.current.takeKept() ?? [])]).toEqual([1, 2]);
    gate.resolve();
  });

  test("a stale revision closes, says so and settles only once the refresh has (the accept reads as running until the reload is in)", async () => {
    const { result } = opened();
    const gate = deferred();
    const invalidate = vi.spyOn(client, "invalidateQueries").mockReturnValue(gate.promise);
    const told = how();
    let settled = false;
    await act(async () => {
      void result.current.refused(new ApiError(409, STALE_REVISION), told).then(() => {
        settled = true;
      });
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["saved"] }));
    expect(settled).toBe(false);
    expect(result.current.proposal).toBeNull();
    expect(result.current.stale).toBe(true);
    expect(announce).toHaveBeenLastCalledWith("the plan changed: propose again");
    expect(told.again).not.toHaveBeenCalled();
    expect(result.current.takeKept()).toBeNull();
    await act(async () => {
      gate.resolve();
    });
    await waitFor(() => expect(settled).toBe(true));
  });

  test("any other failure leaves the preview open and is the inline error; a stale refusal is a note, not an error; the request's failure comes first", async () => {
    const { result } = opened();
    announce.mockClear();
    const forbidden = new ApiError(403, { title: "Forbidden", status: 403 });
    const told = how();
    await act(async () => {
      await result.current.refused(forbidden, told);
    });
    expect(result.current.proposal).toBe(PREVIEW);
    expect(result.current.stale).toBe(false);
    expect(announce).not.toHaveBeenCalled();
    expect(told.again).not.toHaveBeenCalled();
    const { errorOf } = result.current;
    expect(errorOf(step(), step(), KEYS)).toBeNull();
    expect(errorOf(step(), step({ error: forbidden }), KEYS)).toBe("Only the team's manager or an administrator can propose a schedule");
    expect(errorOf(step(), step({ error: new ApiError(409, STALE_SCOPE) }), KEYS)).toBeNull();
    expect(errorOf(step(), step({ error: new ApiError(409, STALE_REVISION) }), KEYS)).toBeNull();
    expect(errorOf(step({ error: new ApiError(404, { title: "Not Found", status: 404 }) }), step({ error: forbidden }), KEYS)).toBe("This team no longer exists — reload the page");
  });
});

describe("discard", () => {
  test("holds while the accept runs: nothing closes, nothing is cleared", () => {
    const { result } = opened();
    const request = step();
    const apply = step({ isPending: true });
    let done = true;
    act(() => {
      done = result.current.discard(request, apply);
    });
    expect(done).toBe(false);
    expect(result.current.proposal).toBe(PREVIEW);
    expect(apply.reset).not.toHaveBeenCalled();
  });

  test("otherwise closes the preview, drops its checks and starts afresh", () => {
    const { result } = opened();
    client.setQueryData(CHECK_KEY, { teams: [] });
    const request = step();
    const apply = step();
    let done = false;
    act(() => {
      done = result.current.discard(request, apply);
    });
    expect(done).toBe(true);
    expect(result.current.proposal).toBeNull();
    expect([...result.current.selected]).toEqual([]);
    expect(client.getQueryData(CHECK_KEY)).toBeUndefined();
    expect(request.reset).toHaveBeenCalledTimes(1);
    expect(apply.reset).toHaveBeenCalledTimes(1);
  });
});
