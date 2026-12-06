import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { act, renderWithProviders, screen, waitFor, within } from "../test/render";
import { deferred } from "../test/deferred";
import { jsonResponse } from "../test/http";
import { headingOutline } from "../test/headings";
import { openPageInfo } from "../test/pageInfo";
import { clientWithKeptHome, homeReadIsStale, homeView } from "../test/home";
import { HOME_VIEW_KEY } from "../api/home";
import { CONNECTION, DISCOVERY, FAILING_TEST, MAPPING_DEFAULTS_ONLY, PASSING_TEST, run } from "../test/jira";
import type { QueryClient } from "@tanstack/react-query";
import type { JiraConnection } from "../api/jira";
import type { SyncRun } from "../api/sync";
import { IDLE_REFRESH_MS } from "../utils/syncRuns";
import JiraConnectionDetails from "./JiraConnectionDetails";

const TOKEN_KEY = "astrolabe.auth.token";
const ROLES_KEY = "astrolabe.auth.roles";
const BASE = "/api/v1/integrations/jira/connections/1";
type FetchMock = ReturnType<typeof vi.fn>;

type World = { connection?: JiraConnection; runs: SyncRun[]; claim: () => Response; test: () => Response };

function serve(mockFetch: FetchMock, overrides: Partial<World> = {}) {
  const world: World = {
    connection: CONNECTION,
    runs: [],
    claim: () => jsonResponse(202, run({ id: 8, outcome: null, finishedAt: null, startedAt: Date.now(), running: true })),
    test: () => jsonResponse(200, PASSING_TEST),
    ...overrides,
  };
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/v1/integrations/jira/connections/2" && method === "GET") return Promise.resolve(jsonResponse(200, { ...CONNECTION, id: 2, name: "Other Jira" }));
    if (url.startsWith("/api/v1/integrations/jira/connections/2/")) return Promise.resolve(jsonResponse(404, { title: "x", status: 404 }));
    if (url === BASE && method === "GET") return Promise.resolve(world.connection ? jsonResponse(200, world.connection) : jsonResponse(404, { title: "Not Found", status: 404 }));
    if (url.startsWith("/api/v1/integrations/jira/bindings") && method === "GET") return Promise.resolve(jsonResponse(200, { items: [], page: 1, pageSize: 20, total: 0 }));
    if (url === `${BASE}/discovery`) return Promise.resolve(jsonResponse(200, DISCOVERY));
    if (url === `${BASE}/mapping`) return Promise.resolve(jsonResponse(200, MAPPING_DEFAULTS_ONLY));
    if (url === `${BASE}/coverage`) return Promise.resolve(jsonResponse(200, { state: "NOT_SYNCED", readAt: null, levels: [] }));
    if (url === `${BASE}/test` && method === "POST") return Promise.resolve(world.test());
    if (url.startsWith("/api/v1/integrations/sync/runs") && method === "GET") return Promise.resolve(jsonResponse(200, { items: world.runs }));
    if (url === "/api/v1/integrations/sync/runs" && method === "POST") {
      const response = world.claim();
      if (response.status === 202) world.runs = [run({ id: 8, outcome: null, finishedAt: null, startedAt: Date.now(), running: true }), ...world.runs];
      return Promise.resolve(response);
    }
    return Promise.resolve(jsonResponse(404, { title: "x", status: 404 }));
  });
  return world;
}

function renderPage(route = "/integrations/jira/1", queryClient?: QueryClient) {
  return renderWithProviders(
    <Routes>
      <Route
        path="/integrations/jira/:id"
        element={
          <>
            <Link to="/integrations/jira/2">other connection</Link>
            <JiraConnectionDetails />
          </>
        }
      />
      <Route path="/integrations/jira" element={<p>the list</p>} />
    </Routes>,
    { route, queryClient },
  );
}

describe("Jira connection page", () => {
  let mockFetch: FetchMock;
  beforeEach(() => {
    mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    localStorage.setItem(TOKEN_KEY, "fake-token");
    localStorage.setItem(ROLES_KEY, JSON.stringify(["ADMIN"]));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("a discovered connection shows its facts (never the token), the runs, and the Mapping section with the report, the editor and Peek", async () => {
    serve(mockFetch, { runs: [run()] });
    renderPage();
    expect(await screen.findByRole("heading", { level: 2, name: "Acme Jira" })).toBeInTheDocument();
    await screen.findByRole("form", { name: "Field mapping" });
    expect(headingOutline()).toEqual([
      [2, "Acme Jira"],
      [3, "Connection"],
      [4, "Recent runs"],
      [3, "Mapping"],
      [4, "Discovery report"],
      [4, "Field mapping"],
      [4, "Peek at an issue"],
      [3, "Coverage"],
      [3, "Links to plan items"],
    ]);
    const facts = screen.getByRole("table", { name: "Connection facts" });
    const site = within(facts).getByRole("link", { name: "https://acme.atlassian.net" });
    expect(site.getAttribute("rel")).toContain("noopener");
    expect(within(facts).getByText("A token is stored")).toBeInTheDocument();
    // Last test and "fields discovered" are the same instant in the fixture.
    expect(within(facts).getAllByText("2026-11-06 09:30")).toHaveLength(2);
    expect(within(facts).getByText("Passed")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Recent runs" })).getByText("Succeeded")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "What the defaults rest on" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Peek" })).toBeInTheDocument();
  });

  test("the page has its ⓘ \"About this page\" with the connection's description", async () => {
    serve(mockFetch);
    renderPage();
    await screen.findByRole("heading", { level: 2 });
    const dialog = await openPageInfo(userEvent.setup());
    expect(dialog).toHaveTextContent("One Jira connection");
  });

  test("a stub-served connection wears the Development stub badge in its facts; a genuine one does not", async () => {
    serve(mockFetch, { connection: { ...CONNECTION, siteUrl: "https://stub-sample.atlassian.net", stub: true } });
    const { unmount } = renderPage();
    const facts = await screen.findByRole("table", { name: "Connection facts" });
    expect(within(facts).getByText("Development stub")).toBeInTheDocument();
    unmount();
    serve(mockFetch);
    renderPage();
    const genuine = await screen.findByRole("table", { name: "Connection facts" });
    expect(within(genuine).queryByText("Development stub")).not.toBeInTheDocument();
  });

  test("a stub-answered Test connection shows the note under the result", async () => {
    serve(mockFetch, { test: () => jsonResponse(200, { ...PASSING_TEST, stub: true }) });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/answered by the built-in development Jira stub/)).toBeInTheDocument();
  });

  test("before any test has stored a discovery the Mapping section says to test first, with no empty form", async () => {
    serve(mockFetch, { connection: { ...CONNECTION, discoveredAt: null, lastTestedAt: null, lastTestOk: null, cloudId: null } });
    renderPage();
    expect(await screen.findByText(/Test the connection first/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Field mapping" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Peek" })).not.toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([url]) => url === `${BASE}/discovery`)).toBe(false);
    expect(headingOutline()).toEqual([
      [2, "Acme Jira"],
      [3, "Connection"],
      [4, "Recent runs"],
      [3, "Mapping"],
      [3, "Coverage"],
      [3, "Links to plan items"],
    ]);
  });

  test("the first Test connection of a connection that had no discovery opens the mapping on the DEFAULTS, never on an empty form", async () => {
    // The mapping read before any discovery has defaults null; only a read after the test carries them.
    let discovered = false;
    const lateMapping = deferred();
    let lateMappingAsked = false;
    serve(mockFetch, { connection: { ...CONNECTION, discoveredAt: null, lastTestedAt: null, lastTestOk: null } });
    const base = mockFetch.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === BASE && method === "GET") return Promise.resolve(jsonResponse(200, discovered ? CONNECTION : { ...CONNECTION, discoveredAt: null, lastTestedAt: null, lastTestOk: null }));
      // After the test the discovery is answered at once and the mapping late: the editor must not open on the copy read before.
      if (url === `${BASE}/mapping`) {
        if (discovered) lateMappingAsked = true;
        return discovered
          ? lateMapping.promise.then(() => jsonResponse(200, MAPPING_DEFAULTS_ONLY))
          : Promise.resolve(jsonResponse(200, { mapping: null, defaults: null, effective: null, discoveredAt: null, problems: [] }));
      }
      if (url === `${BASE}/test` && method === "POST") {
        discovered = true;
        return Promise.resolve(jsonResponse(200, PASSING_TEST));
      }
      return base(url, init);
    });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText(/Test the connection first/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    // The mapping read after the test is held at a gate until the test has seen it asked, then answered.
    await waitFor(() => expect(lateMappingAsked).toBe(true));
    await act(async () => {});
    expect(screen.queryByRole("form", { name: "Field mapping" })).toBeNull();
    lateMapping.resolve();
    const form = await screen.findByRole("form", { name: "Field mapping" });
    expect(within(form).getAllByRole("combobox", { name: "Start" })[2]).toHaveValue("Target start — customfield_10020");
    expect(within(form).getAllByRole("combobox", { name: "Jira level" })[2]).toHaveValue("Level 1 — Epic");
  });

  test("Test connection runs the stored probe and lists every row; a missing scope is explained next to the failed row", async () => {
    const world = serve(mockFetch);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    const table = await screen.findByRole("table", { name: "Connection test results" });
    expect(within(table).getAllByText("OK")).toHaveLength(4);
    expect(screen.getByRole("heading", { level: 4, name: "Test result" })).toBeInTheDocument();
    // The verdict is said in a polite status region as well.
    expect(screen.getByText("Test passed. OK: 4 of 4.").closest('[role="status"]')).toHaveAttribute("aria-live", "polite");

    world.test = () => jsonResponse(200, FAILING_TEST);
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/needs scope: read:jql:jira/)).toBeInTheDocument();
    expect(screen.getByText(/missing that probe's scope/)).toBeInTheDocument();
    expect(screen.getByText("Test failed. Required probes that failed: 1 of 4.")).toBeInTheDocument();
  });

  test("a test whose result was not recorded (an edit raced it) says to test again; a 429 reads in words", async () => {
    const world = serve(mockFetch, { test: () => jsonResponse(200, { ...PASSING_TEST, recorded: false }) });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(/this result was not recorded/)).toBeInTheDocument();
    world.test = () => jsonResponse(429, { title: "Too Many Requests", status: 429 });
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tests in a minute");
    // A stale result must not sit under the new error: the table and its summary are gone.
    expect(screen.queryByRole("table", { name: "Connection test results" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Test passed/)).not.toBeInTheDocument();
  });

  test("Refresh now claims a run (202), says it is running and shows the new row, with no error", async () => {
    const world = serve(mockFetch);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Refresh now" }));
    await waitFor(() => expect(mockFetch.mock.calls.some(([url, init]) => url === "/api/v1/integrations/sync/runs" && (init as RequestInit).method === "POST")).toBe(true));
    const post = mockFetch.mock.calls.find(([url, init]) => url === "/api/v1/integrations/sync/runs" && (init as RequestInit).method === "POST")!;
    expect(JSON.parse((post[1] as RequestInit).body as string)).toEqual({ kind: "JIRA", connectionId: 1 });
    expect(await screen.findByText(/A refresh is running/)).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Recent runs" })).getByText("Running")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(world.runs).toHaveLength(1);
  });

  test("a 409 run-in-progress is a normal state: told as a note, never an error", async () => {
    // The race: the button was enabled, and a scheduled run claimed the connection before the click arrived.
    const world = serve(mockFetch, {
      claim: () => {
        world.runs = [run({ id: 5, trigger: "SCHEDULED", requestedByUserId: null, outcome: null, finishedAt: null, startedAt: Date.now() - 5_000, running: true })];
        return jsonResponse(409, { title: "Conflict", status: 409, type: "urn:astrolabe:problem:run-in-progress" });
      },
    });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Refresh now" }));
    expect(await screen.findByText(/A refresh is already running for this connection/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // The runs list followed: the scheduled run is there, and the button now waits for it.
    expect(await within(screen.getByRole("table", { name: "Recent runs" })).findByText("Scheduled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh now" })).toBeDisabled();
  });

  test("a refresh past the per-user bucket (429) reads in words, not as a bare status", async () => {
    serve(mockFetch, { claim: () => jsonResponse(429, { title: "Too Many Requests", status: 429 }) });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Refresh now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests. Wait a minute and try again.");
  });

  test("Refresh now is disabled while a run is running (the polled list's verdict) and comes back when it ends, re-reading the connection", async () => {
    const world = serve(mockFetch, { runs: [run({ id: 5, outcome: null, finishedAt: null, running: true })] });
    const queryClient = clientWithKeptHome();
    queryClient.setQueryData(["jira", "links"], { connections: [], links: [], truncated: false });
    renderPage(undefined, queryClient);
    const button = await screen.findByRole("button", { name: "Refresh now" });
    await waitFor(() => expect(button).toBeDisabled());
    expect(homeReadIsStale(queryClient)).toBe(false);
    const connectionReads = () => mockFetch.mock.calls.filter(([url, init]) => url === BASE && ((init as RequestInit | undefined)?.method ?? "GET") === "GET").length;
    const before = connectionReads();
    // The run ends: the next poll of the list says so (RUN_POLL_MS), and the status facts are read again.
    world.runs = [run({ id: 5, outcome: "SUCCEEDED", running: false })];
    await waitFor(() => expect(button).toBeEnabled(), { timeout: 6_000 });
    await waitFor(() => expect(connectionReads()).toBeGreaterThan(before));
    // A run that ends while the page is open moved Home's Jira side too, and the links view's `mappingOk` (the dialogs' connections).
    expect([homeReadIsStale(queryClient), queryClient.getQueryState(["jira", "links"])?.isInvalidated]).toEqual([true, true]);
  });

  describe("an open page follows the server without a reload", () => {
    afterEach(() => vi.useRealTimers());
    const T0 = Date.UTC(2026, 10, 6, 11, 0);
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const scheduled = { id: 7, startedAt: T0 + 1_000, finishedAt: T0 + 5_000, outcome: "SUCCEEDED" as const, errorCode: null, trigger: "SCHEDULED" as const, running: false };

    test("a scheduled run that started and finished while the page was open reaches the runs table and the facts at the next slow refresh", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(T0);
      const world = serve(mockFetch);
      renderPage();
      const facts = await screen.findByRole("table", { name: "Connection facts" });
      expect(within(screen.getByRole("table", { name: "Recent runs" })).queryByText("Scheduled")).not.toBeInTheDocument();
      expect(within(facts).getByText("Never synced")).toBeInTheDocument();
      // The scheduler ran, nobody clicked anything.
      world.runs = [run(scheduled)];
      world.connection = { ...CONNECTION, lastRun: scheduled, status: { state: "CURRENT", lastRun: scheduled, lastSucceededAt: scheduled.startedAt, consecutiveFailures: 0, nextPollAt: T0 + 20 * 60_000 } };
      await advance(IDLE_REFRESH_MS + 100);
      expect(await within(screen.getByRole("table", { name: "Recent runs" })).findByText("Scheduled")).toBeInTheDocument();
      expect(within(screen.getByRole("table", { name: "Connection facts" })).getByRole("rowheader", { name: "Status" }).closest("tr")).toHaveTextContent("Current");
      expect(within(screen.getByRole("table", { name: "Connection facts" })).getByRole("rowheader", { name: "Last success (UTC)" }).closest("tr")).toHaveTextContent("2026-11-06 11:00");
    });

    test("a run that began and ended between two idle polls (never seen as live) still re-reads the coverage counts", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(T0);
      const world = serve(mockFetch);
      const coverageReads = () => mockFetch.mock.calls.filter(([url]) => url === `${BASE}/coverage`).length;
      renderPage();
      await screen.findByRole("table", { name: "Connection facts" });
      await waitFor(() => expect(coverageReads()).toBe(1));
      // Nothing moved: an idle poll that sees the same newest run (none) does not re-read the counts.
      await advance(IDLE_REFRESH_MS + 100);
      expect(coverageReads()).toBe(1);
      // A run was claimed and finished between two polls: the list only ever shows it finished.
      world.runs = [run(scheduled)];
      await advance(IDLE_REFRESH_MS + 100);
      await waitFor(() => expect(coverageReads()).toBe(2));
      // The same run again (identity and finish unchanged): no further re-read.
      await advance(IDLE_REFRESH_MS + 100);
      expect(coverageReads()).toBe(2);
      // A newer run after it, again finished before the next poll: the counts are re-read once more.
      world.runs = [run({ ...scheduled, id: 9, startedAt: T0 + 60_000, finishedAt: T0 + 65_000 }), run(scheduled)];
      await advance(IDLE_REFRESH_MS + 100);
      await waitFor(() => expect(coverageReads()).toBe(3));
    });

    test("a connection that became due mid-minute reads 'due now' alone, with no clock time, not 'next poll in 1 min' against the older tick", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(T0);
      const world = serve(mockFetch);
      renderPage();
      await screen.findByRole("table", { name: "Connection facts" });
      world.connection = { ...CONNECTION, status: { state: "CURRENT", lastRun: scheduled, lastSucceededAt: scheduled.startedAt, consecutiveFailures: 0, nextPollAt: T0 + 20_000 } };
      await advance(IDLE_REFRESH_MS + 100);
      const next = await waitFor(() => {
        const row = within(screen.getByRole("table", { name: "Connection facts" })).getByRole("rowheader", { name: "Next poll (UTC)" }).closest("tr")!;
        expect(row).toHaveTextContent("due now");
        return row;
      });
      expect(next).not.toHaveTextContent("2026-11-06");
      expect(next).not.toHaveTextContent("next poll in");
    });

    test("a manual refresh that finished before the first poll still moves the facts: the connection is re-read when the claim settles", async () => {
      const world = serve(mockFetch);
      const base = mockFetch.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
      mockFetch.mockImplementation((url: string, init?: RequestInit) => {
        if (url === "/api/v1/integrations/sync/runs" && init?.method === "POST") {
          const done = run({ id: 8, outcome: "SUCCEEDED", running: false });
          world.runs = [done];
          world.connection = { ...CONNECTION, status: { state: "CURRENT", lastRun: { id: 8, startedAt: done.startedAt, finishedAt: done.finishedAt ?? null, outcome: "SUCCEEDED", errorCode: null, trigger: "MANUAL", running: false }, lastSucceededAt: done.startedAt, consecutiveFailures: 0, nextPollAt: null } };
          return Promise.resolve(jsonResponse(202, done));
        }
        return base(url, init);
      });
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole("button", { name: "Refresh now" }));
      const facts = screen.getByRole("table", { name: "Connection facts" });
      await waitFor(() => expect(within(facts).getByRole("rowheader", { name: "Status" }).closest("tr")).toHaveTextContent("Current"));
      expect(screen.getByRole("button", { name: "Refresh now" })).toBeEnabled();
    });
  });

  test("the sync facts: the state with its next poll, the last success (dated and aged), the next poll and the interval", async () => {
    const NOW = Date.UTC(2026, 10, 6, 11, 0);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    try {
      const startedAt = NOW - 4 * 60_000;
      const last = { id: 7, startedAt, finishedAt: startedAt + 60_000, outcome: "SUCCEEDED" as const, errorCode: null, trigger: "SCHEDULED" as const, running: false };
      serve(mockFetch, { connection: { ...CONNECTION, lastRun: last, status: { state: "CURRENT", lastRun: last, lastSucceededAt: startedAt, consecutiveFailures: 0, nextPollAt: NOW + 7 * 60_000 - 5_000 } } });
      renderPage();
      const facts = await screen.findByRole("table", { name: "Connection facts" });
      const rowOf = (label: string) => within(facts).getByRole("rowheader", { name: label }).closest("tr")!;
      expect(within(rowOf("Status")).getByText("Current")).toBeInTheDocument();
      expect(within(rowOf("Status")).getByText("next poll in 7 min")).toBeInTheDocument();
      expect(within(rowOf("Last success (UTC)")).getByText("2026-11-06 10:56")).toBeInTheDocument();
      expect(within(rowOf("Last success (UTC)")).getByText("4 minutes ago")).toBeInTheDocument();
      expect(within(rowOf("Next poll (UTC)")).getByText("2026-11-06 11:06")).toBeInTheDocument();
      expect(within(rowOf("Next poll (UTC)")).getByText("next poll in 7 min")).toBeInTheDocument();
      expect(within(rowOf("Polling")).getByText("every 15 min")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test("a manual-only connection says so (Polling, Next poll and the status line); an untested one says to test first; a failing one counts its streak with the code", async () => {
    serve(mockFetch, { connection: { ...CONNECTION, pollIntervalMinutes: null, status: { ...CONNECTION.status, state: "CURRENT", lastSucceededAt: 1 } } });
    const first = renderPage();
    const facts = await screen.findByRole("table", { name: "Connection facts" });
    expect(within(facts).getByRole("rowheader", { name: "Polling" }).closest("tr")).toHaveTextContent("Manual only");
    expect(within(facts).getByRole("rowheader", { name: "Next poll (UTC)" }).closest("tr")).toHaveTextContent("manual only");
    first.unmount();

    serve(mockFetch, { connection: { ...CONNECTION, discoveredAt: null, lastTestedAt: null, lastTestOk: null } });
    const second = renderPage();
    const untested = await screen.findByRole("table", { name: "Connection facts" });
    // The Status row's line and the Next poll fact both say it.
    expect(within(untested).getAllByText("not polled: test the connection first")).toHaveLength(2);
    second.unmount();

    const failed = { id: 7, startedAt: 1, finishedAt: 2, outcome: "FAILED" as const, errorCode: "TOKEN_UNREADABLE" as const, trigger: "SCHEDULED" as const, running: false };
    serve(mockFetch, { connection: { ...CONNECTION, status: { state: "FAILED", lastRun: failed, lastSucceededAt: null, consecutiveFailures: 3, nextPollAt: 99 } } });
    renderPage();
    const failing = await screen.findByRole("table", { name: "Connection facts" });
    expect(within(failing).getByRole("rowheader", { name: "Status" }).closest("tr")).toHaveTextContent("Failed3 failures in a row · TOKEN_UNREADABLE");
  });

  test("an unfinished run the server does not call running reads as interrupted, in words that claim nothing about what happens next", async () => {
    serve(mockFetch, { runs: [run({ id: 5, outcome: null, finishedAt: null, startedAt: Date.now(), running: false })] });
    renderPage();
    const table = await screen.findByRole("table", { name: "Recent runs" });
    expect(await within(table).findByText("Interrupted")).toBeInTheDocument();
    expect(within(table).getByText("No result was recorded and nothing is running it now.")).toBeInTheDocument();
    expect(screen.queryByText(/A refresh is running/)).not.toBeInTheDocument();
  });

  test("the page starts over when the route's id changes in place: a test result of one connection never shows under another", async () => {
    serve(mockFetch);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("table", { name: "Connection test results" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "other connection" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Other Jira" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Connection test results" })).not.toBeInTheDocument();
  });

  test("after an edit cleared the verdict of a discovered connection the facts say it was not tested since the change", async () => {
    serve(mockFetch, { connection: { ...CONNECTION, lastTestedAt: null, lastTestOk: null } });
    renderPage();
    const facts = await screen.findByRole("table", { name: "Connection facts" });
    expect(within(facts).getByText("Not tested since the connection was last changed")).toBeInTheDocument();
    expect(within(facts).queryByText("Never tested")).not.toBeInTheDocument();
  });

  test("a disabled connection cannot be refreshed, and says why", async () => {
    serve(mockFetch, { connection: { ...CONNECTION, enabled: false } });
    renderPage();
    const button = await screen.findByRole("button", { name: "Refresh now" });
    expect(button).toBeDisabled();
    expect(screen.getByText("The connection is disabled.")).toBeInTheDocument();
  });

  test("a failed run reads its typed error honestly in the table", async () => {
    serve(mockFetch, { runs: [run({ outcome: "FAILED", errorCode: "NOT_DISCOVERED", errorDetail: "The connection has not been tested yet" })] });
    renderPage();
    const table = await screen.findByRole("table", { name: "Recent runs" });
    expect(await within(table).findByText("Failed")).toBeInTheDocument();
    expect(within(table).getByText("No discovery yet; test the connection first (NOT_DISCOVERED)")).toBeInTheDocument();
  });

  test("an unknown connection (404) and a malformed id are the not-found alert under the page's title", async () => {
    serve(mockFetch, { connection: undefined });
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("There is no Jira connection with this id — it may have been deleted.");
    expect(screen.getByRole("heading", { level: 2, name: "Jira connection" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Jira connections" })).toBeInTheDocument();
  });

  test("Edit opens the editor on the connection", async () => {
    serve(mockFetch);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Acme Jira");
    expect(within(dialog).getByLabelText("API token")).toHaveValue("");
  });
});

describe("Jira connection page - Home's kept read", () => {
  let mockFetch: FetchMock;
  beforeEach(() => {
    mockFetch = vi.fn();
    vi.stubGlobal("fetch", mockFetch);
    localStorage.setItem(TOKEN_KEY, "fake-token");
    localStorage.setItem(ROLES_KEY, JSON.stringify(["ADMIN"]));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("the page's own writes mark Home's kept read stale: a stored test, Refresh now and a mapping save", async () => {
    serve(mockFetch);
    const base = mockFetch.getMockImplementation() as (url: string, init?: RequestInit) => Promise<Response>;
    mockFetch.mockImplementation((url: string, init?: RequestInit) =>
      url === `${BASE}/mapping` && init?.method === "PUT" ? Promise.resolve(new Response(null, { status: 204 })) : base(url, init),
    );
    const queryClient = clientWithKeptHome();
    const user = userEvent.setup();
    renderPage(undefined, queryClient);
    await user.click(await screen.findByRole("button", { name: "Test connection" }));
    await screen.findByRole("table", { name: "Connection test results" });
    expect(homeReadIsStale(queryClient)).toBe(true);
    queryClient.setQueryData(HOME_VIEW_KEY, homeView());
    expect(homeReadIsStale(queryClient)).toBe(false);
    await user.click(screen.getByRole("button", { name: "Refresh now" }));
    await waitFor(() => expect(homeReadIsStale(queryClient)).toBe(true));
    queryClient.setQueryData(HOME_VIEW_KEY, homeView());
    await user.click(await screen.findByRole("button", { name: "Save mapping" }));
    await waitFor(() => expect(homeReadIsStale(queryClient)).toBe(true));
  });
});
