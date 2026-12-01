import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import App from "../App";
import appSource from "../App.tsx?raw";
import { headingOutline } from "../test/headings";
import { jsonResponse, routeFetch } from "../test/http";
import { planView } from "../test/planView";
import { renderWithProviders } from "../test/render";
import { roadmapView } from "../test/roadmapView";

// The heading-outline guard for EVERY page the router registers (web/CLAUDE.md "One heading outline
// everywhere"): the PageHeader title is the h2, sections h3, inner blocks h4. Rendered through the
// real <App/> routes under an ADMIN session with an empty-everything API, so it pins the structure
// every page keeps whatever it loads (the per-page tests pin the loaded outlines).

/** Route patterns → a concrete path the page renders at. */
function concretePath(pattern: string): string {
  return pattern.replace(":id", "1");
}

const ROUTE_PATTERNS = [...appSource.matchAll(/<Route\s+(?:index|path="([^"]+)")/g)]
  .map((m) => m[1] ?? "")
  .filter((p) => p !== "*");

// Pages outside the shell (the auth cards) render signed OUT; the rest need a session.
const SIGNED_OUT = new Set(["/login", "/login/sso", "/reset-password", "/reset-password/confirm"]);

function emptyApi() {
  const notFound = () => jsonResponse(404, { title: "Not found", status: 404 });
  const emptyPage = { items: [], page: 1, pageSize: 20, total: 0 };
  return routeFetch({
    "GET /api/v1/login/options": { sso: null },
    "GET /api/v1/views/plan": planView({ revision: 0 }),
    "GET /api/v1/views/roadmap": roadmapView({ revision: 0 }),
    "GET /api/v1/views/programs": { revision: 0, teams: [], links: [], workStreams: [] },
    "GET /api/v1/baselines": { items: [], can: { manage: true } },
    "GET /api/v1/views/team-load": { revision: 0, totals: { teams: 0, overloadedTeams: 0, wipExceededTeams: 0, unscheduledMilestones: 0 }, teams: [], truncated: false },
    "GET /api/v1/views/dependencies": { revision: 0, totals: { links: 0, violated: 0, unscheduled: 0 }, projects: [], teams: [], milestones: [], dependencies: [], truncated: false },
    "GET /api/v1/users": emptyPage,
    "GET /api/v1/teams": emptyPage,
    "GET /api/v1/people": emptyPage,
    "GET /api/v1/milestones": emptyPage,
    // Everything else a page asks for is not found (the shell's session read, the deploy check, the detail and integration pages).
    "GET /api/v1/users/:id": notFound,
    "GET /api/v1/people/:id": notFound,
    "GET /api/v1/projects/:id/outline": notFound,
    "GET /api/v1/outline-versions/:id": notFound,
    "GET /api/v1/public-holidays": notFound,
    "GET /api/v1/capacity-pools": { items: [] },
    "GET /api/v1/schedule-proposals/teams": notFound,
    "GET /api/v1/saved-schedule-proposals": { items: [] },
    "GET /api/v1/saved-schedule-proposals/:id": notFound,
    "GET /api/v1/integrations/*": notFound,
    "GET /api/v1/views/*": notFound,
    "GET /index.html": notFound,
  });
}

describe("heading outline of every registered page", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", emptyApi());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("the route list was read from App.tsx", () => {
    expect(ROUTE_PATTERNS.length).toBeGreaterThanOrEqual(12);
  });

  test.each(ROUTE_PATTERNS.map((p) => [p === "" ? "/" : `/${p.replace(/^\//, "")}`] as const))(
    "%s starts at h2 and never skips a level",
    async (pattern) => {
      if (!SIGNED_OUT.has(pattern)) {
        localStorage.setItem("astrolabe.auth.token", "fake-token");
        localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
        localStorage.setItem("astrolabe.auth.userId", "1");
      }
      renderWithProviders(<App />, { route: concretePath(pattern) });
      // Settled: a heading exists and nothing is still loading, so late sections are in the outline too.
      await waitFor(() => {
        expect(screen.getAllByRole("heading").length).toBeGreaterThan(0);
        expect(document.querySelector('[aria-busy="true"], .mantine-Loader-root')).toBeNull();
      });
      const outline = headingOutline();
      expect(outline[0][0], JSON.stringify(outline)).toBe(2);
      outline.forEach(([level], i) => {
        if (i > 0) expect(level, `${outline[i][1]} in ${JSON.stringify(outline)}`).toBeLessThanOrEqual(outline[i - 1][0] + 1);
      });
    },
  );
});
