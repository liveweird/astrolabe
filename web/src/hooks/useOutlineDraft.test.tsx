import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { forgetKeptOutlineDrafts, useOutlineDraft } from "./useOutlineDraft";
import type { ProjectOutline } from "../api/outline";
import { DEBOUNCE_MS, MAX_WAIT_MS, RETRY_MS } from "../utils/outlineDraftStore";
import { addItem, setEstimate, type OutlineDoc } from "../utils/outlineEdit";
import { jsonResponse, routeFetch } from "../test/http";
import { outlineDocument, outlineEntry, outlineNode, outlineNodeKey } from "../test/outline";

const PATH = "/api/v1/projects/7/outline";
const NO_NAMES = new Map<number, string>();

const base = (): ProjectOutline =>
  outlineDocument({
    revision: 3,
    entries: [outlineEntry(901, { milestoneId: 11 }), outlineEntry(902, { name: "Build", teamId: 4 })],
    nodes: [outlineNode(1, 1, "A"), outlineNode(2, 2, "A1", { estimateMd: 3 }), outlineNode(3, 1, "B")],
  });

const wrapperOf = (queryClient: QueryClient) => ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

/** What the page's server answers: one PUT handler per test, every body recorded. */
function setup(put: (body: { expectedRevision: number }, call: number) => unknown, server: ProjectOutline = base()) {
  const bodies: { expectedRevision: number; entries: unknown[]; nodes: { name: string }[] }[] = [];
  const fetchMock = routeFetch({
    [`PUT ${PATH}`]: (call) => {
      bodies.push(call.json() as (typeof bodies)[number]);
      return put(bodies.at(-1) as { expectedRevision: number }, bodies.length);
    },
    [`GET ${PATH}`]: () => ({ ...server, revision: 9, nodes: [outlineNode(8, 1, "Fresh")] }),
  });
  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = wrapperOf(queryClient);
  const hook = renderHook(({ outline }: { outline: ProjectOutline }) => useOutlineDraft(7, outline, NO_NAMES), { wrapper, initialProps: { outline: server } });
  return { ...hook, bodies, queryClient };
}

const edit = (doc: OutlineDoc) => addItem(doc, null, outlineNodeKey(50 + doc.nodes.length), "N" + doc.nodes.length)?.doc as OutlineDoc;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  // Unmounting sends what is unsaved: let that request meet the stub, then drop the stubs.
  cleanup();
  await vi.advanceTimersByTimeAsync(0);
  forgetKeptOutlineDrafts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
});

describe("useOutlineDraft: the save loop", () => {
  test("starts clean, and a change is saved once, DEBOUNCE after the last one, with the revision it was read at", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    expect(result.current.state).toBe("saved");
    act(() => result.current.commit(edit(result.current.doc)));
    expect(result.current.state).toBe("pending");
    await advance(DEBOUNCE_MS - 1);
    expect(bodies).toHaveLength(0);
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS - 1);
    expect(bodies).toHaveLength(0);
    await advance(1);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].expectedRevision).toBe(3);
    expect(bodies[0].nodes.map((node) => node.name)).toEqual(["A", "A1", "B", "N3", "N4"]);
    expect(result.current.state).toBe("saved");
    expect(result.current.dirty).toBe(false);
  });

  test("the entries go as the PUT takes them: a linked one by its milestone, a new one by its team", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(bodies[0].entries).toEqual([
      { key: outlineNodeKey(901), milestoneId: 11 },
      { key: outlineNodeKey(902), teamId: 4, name: "Build" },
    ]);
  });

  test("a steady stream of edits is still saved: at most MAX_WAIT after the first unsaved one", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    for (let at = 0; at < 5; at += 1) {
      act(() => result.current.commit(edit(result.current.doc)));
      await advance(900);
    }
    expect(bodies).toHaveLength(0);
    // The sixth edit lands 4,500 ms after the first: the pause is cut to what is left of MAX_WAIT.
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(MAX_WAIT_MS - 4500 - 1);
    expect(bodies).toHaveLength(0);
    await advance(1);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].nodes).toHaveLength(3 + 6);
  });

  test("edits made during a save are queued, not refused: one request at a time, the next carries the answered revision", async () => {
    const releases: ((answer: object) => void)[] = [];
    const { result, bodies } = setup((_, call) => (call === 1 ? new Promise((resolve) => releases.push(resolve)) : { revision: 5 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("saving");
    act(() => result.current.commit(edit(result.current.doc)));
    expect(result.current.state).toBe("saving");
    expect(result.current.doc.nodes).toHaveLength(5);
    await advance(10_000);
    expect(bodies).toHaveLength(1);
    await act(async () => releases[0]({ revision: 4 }));
    expect(result.current.state).toBe("pending");
    await advance(DEBOUNCE_MS);
    expect(bodies).toHaveLength(2);
    expect(bodies[1].expectedRevision).toBe(4);
    expect(bodies[1].nodes).toHaveLength(5);
    expect(result.current.state).toBe("saved");
  });

  test("a 409 stops the loop for good and keeps the local document until a reload takes the server's", async () => {
    const { result, bodies } = setup(() => jsonResponse(409, { type: "urn:astrolabe:problem:stale-revision", title: "stale", status: 409 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("stale");
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(60_000);
    expect(bodies).toHaveLength(1);
    expect(result.current.state).toBe("stale");
    expect(result.current.doc.nodes).toHaveLength(5);
    expect(await result.current.flush()).toBe(false);
    await act(async () => result.current.reload());
    expect(result.current.state).toBe("saved");
    expect(result.current.doc.nodes.map((node) => node.name)).toEqual(["Fresh"]);
    expect(result.current.canUndo).toBe(false);
  });

  test("a failure that may pass is retried with a growing pause and says it is not saved", async () => {
    const { result, bodies } = setup((_, call) => (call < 3 ? jsonResponse(500, { title: "boom" }) : { revision: 4 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("retrying");
    await advance(RETRY_MS[0] - 1);
    expect(bodies).toHaveLength(1);
    await advance(1);
    expect(bodies).toHaveLength(2);
    expect(result.current.state).toBe("retrying");
    await advance(RETRY_MS[1]);
    expect(bodies).toHaveLength(3);
    expect(bodies.map((body) => body.expectedRevision)).toEqual([3, 3, 3]);
    expect(result.current.state).toBe("saved");
  });

  test("a refusal (403) is not retried: the same bytes would be refused again", async () => {
    const { result, bodies } = setup(() => jsonResponse(403, { title: "no" }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("failed");
    await advance(120_000);
    expect(bodies).toHaveLength(1);
  });

  test("a refusal stops the loop only until the next edit or undo: a new document is tried again", async () => {
    const { result, bodies } = setup((_, call) => (call === 1 ? jsonResponse(403, { title: "no" }) : { revision: 4 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("failed");
    act(() => result.current.commit(edit(result.current.doc)));
    expect(result.current.state).toBe("pending");
    expect(result.current.error).toBeNull();
    await advance(DEBOUNCE_MS);
    expect(bodies).toHaveLength(2);
    expect(result.current.state).toBe("saved");
  });

  test("an undo after a refusal also leaves it", async () => {
    const { result, bodies } = setup(() => jsonResponse(400, { title: "bad" }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("failed");
    act(() => void result.current.undo());
    expect(result.current.state).toBe("saved");
    await advance(10_000);
    expect(bodies).toHaveLength(1);
  });

  test("going back to the saved document ends the burst: the next edit waits a fresh debounce, not what is left of MAX_WAIT", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(900);
    act(() => void result.current.undo());
    await advance(MAX_WAIT_MS);
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS - 1);
    expect(bodies).toHaveLength(0);
    await advance(1);
    expect(bodies).toHaveLength(1);
  });

  test("flush saves at once and says whether the draft is clean; it also waits for a save that is out", async () => {
    const releases: ((answer: object) => void)[] = [];
    const { result, bodies } = setup((_, call) => (call === 1 ? new Promise((resolve) => releases.push(resolve)) : { revision: 5 }));
    act(() => result.current.commit(edit(result.current.doc)));
    let flushed: boolean | null = null;
    act(() => {
      void result.current.flush().then((clean) => (flushed = clean));
    });
    await advance(0);
    expect(bodies).toHaveLength(1);
    expect(flushed).toBeNull();
    act(() => result.current.commit(edit(result.current.doc)));
    await act(async () => releases[0]({ revision: 4 }));
    await advance(0);
    expect(bodies).toHaveLength(2);
    expect(flushed).toBe(true);
    expect(result.current.state).toBe("saved");
  });

  test("leaving the page sends what is unsaved at once, and the queued edits after it", async () => {
    const releases: ((answer: object) => void)[] = [];
    const { result, bodies, unmount } = setup((_, call) => (call === 1 ? new Promise((resolve) => releases.push(resolve)) : { revision: 5 }));
    act(() => result.current.commit(edit(result.current.doc)));
    unmount();
    await advance(0);
    expect(bodies).toHaveLength(1);
    await act(async () => releases[0]({ revision: 4 }));
    await advance(0);
    expect(bodies).toHaveLength(1);
  });

  test("leaving the page mid-save sends the edits queued behind it, still at the answered revision", async () => {
    const releases: ((answer: object) => void)[] = [];
    const { result, bodies, unmount } = setup((_, call) => (call === 1 ? new Promise((resolve) => releases.push(resolve)) : { revision: 5 }));
    act(() => result.current.commit(edit(result.current.doc)));
    await advance(DEBOUNCE_MS);
    act(() => result.current.commit(edit(result.current.doc)));
    unmount();
    await act(async () => releases[0]({ revision: 4 }));
    await advance(0);
    expect(bodies).toHaveLength(2);
    expect(bodies[1].expectedRevision).toBe(4);
  });

  test("a page left with unsaved work keeps saving it: retries with the same pauses, and a page that opens the project takes the store over", async () => {
    const { result, bodies, unmount } = setup((_, call) => (call < 3 ? jsonResponse(500, { title: "boom" }) : { revision: 4 }));
    act(() => result.current.commit(edit(result.current.doc)));
    unmount();
    await advance(0);
    expect(bodies).toHaveLength(1);
    await advance(RETRY_MS[0]);
    expect(bodies).toHaveLength(2);
    // The same project opens again while the store is still retrying: it gets the same draft, unsaved edits included.
    const again = renderHook(() => useOutlineDraft(7, base(), NO_NAMES), { wrapper: wrapperOf(new QueryClient()) });
    expect(again.result.current.doc.nodes).toHaveLength(4);
    expect(again.result.current.state).toBe("retrying");
    await advance(RETRY_MS[1]);
    expect(bodies).toHaveLength(3);
    expect(again.result.current.state).toBe("saved");
    again.unmount();
  });

  test("a left page's store lets go once refused, and a new page then starts from the server's document", async () => {
    const { result, bodies, unmount } = setup(() => jsonResponse(409, { title: "stale" }));
    act(() => result.current.commit(edit(result.current.doc)));
    unmount();
    await advance(0);
    expect(bodies).toHaveLength(1);
    const again = renderHook(() => useOutlineDraft(7, base(), NO_NAMES), { wrapper: wrapperOf(new QueryClient()) });
    expect(again.result.current.doc.nodes).toHaveLength(3);
    expect(again.result.current.state).toBe("saved");
    again.unmount();
  });

  test("the tab being hidden saves at once; beforeunload asks only while there is something unsaved", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    act(() => result.current.commit(edit(result.current.doc)));
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    expect((dirty as BeforeUnloadEvent).returnValue).toBe("");
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(bodies).toHaveLength(1);
    expect(result.current.dirty).toBe(false);
  });
});

describe("useOutlineDraft: undo, the view and the server's newer revision", () => {
  test("undo and redo walk the history; undoing back to the saved document needs no save", async () => {
    const { result, bodies } = setup(() => ({ revision: 4 }));
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.commit(edit(result.current.doc)));
    act(() => result.current.commit(edit(result.current.doc)));
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);
    act(() => void result.current.undo());
    act(() => void result.current.undo());
    expect(result.current.doc.nodes).toHaveLength(3);
    expect(result.current.state).toBe("saved");
    expect(result.current.canRedo).toBe(true);
    await advance(10_000);
    expect(bodies).toHaveLength(0);
    act(() => void result.current.redo());
    expect(result.current.doc.nodes).toHaveLength(4);
    expect(result.current.state).toBe("pending");
    act(() => expect(result.current.undo()).toBe(true));
    act(() => expect(result.current.undo()).toBe(false));
  });

  test("the history is bounded", () => {
    const { result } = setup(() => ({ revision: 4 }));
    for (let at = 0; at < 130; at += 1) {
      act(() => result.current.commit(setEstimate(result.current.doc, outlineNodeKey(2), at / 10 + 0.1)?.doc ?? result.current.doc));
    }
    let undone = 0;
    while (result.current.undo()) undone += 1;
    expect(undone).toBe(100);
  });

  test("the view is the server's document while nothing is unsaved, and the local draft laid over it while something is", async () => {
    const server = base();
    const { result, rerender } = setup(() => ({ revision: 4 }), server);
    expect(result.current.view).toBe(server);
    act(() => result.current.commit(edit(result.current.doc)));
    expect(result.current.view).not.toBe(server);
    expect(result.current.view.nodes).toHaveLength(4);
    expect(result.current.view.preview.blockers.some((blocker) => blocker.kind === "LEAF_UNASSIGNED")).toBe(true);
    await advance(DEBOUNCE_MS);
    // Saved, the server's answer not read back yet: the view still shows the local draft.
    expect(result.current.view.nodes).toHaveLength(4);
    rerender({ outline: { ...server, revision: 4, nodes: [...result.current.doc.nodes] } });
    expect(result.current.view.revision).toBe(4);
  });

  test("a newer revision read while the draft is clean is adopted (another tab saved)", () => {
    const server = base();
    const { result, rerender } = setup(() => ({ revision: 4 }), server);
    rerender({ outline: { ...server, revision: 6, nodes: [outlineNode(8, 1, "Elsewhere")] } });
    expect(result.current.doc.nodes.map((node) => node.name)).toEqual(["Elsewhere"]);
  });

  test("a newer revision is not adopted over unsaved edits: the save will say stale", async () => {
    const server = base();
    const { result, rerender } = setup(() => jsonResponse(409, { title: "stale" }), server);
    act(() => result.current.commit(edit(result.current.doc)));
    rerender({ outline: { ...server, revision: 6, nodes: [outlineNode(8, 1, "Elsewhere")] } });
    expect(result.current.doc.nodes).toHaveLength(4);
    await advance(DEBOUNCE_MS);
    expect(result.current.state).toBe("stale");
  });
});
