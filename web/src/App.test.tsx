import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { MantineProvider } from "@mantine/core";
import { MemoryRouter } from "react-router-dom";
import { render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { consumeSignedOut } from "./auth";
import { APP_VERSION } from "./changelog/version";
import { emptyHomeView } from "./test/home";
import { jsonResponse } from "./test/http";
import { teamLoadRow, teamLoadView } from "./test/teamLoad";
import { currentFixture, historyFixture } from "./test/telemetryFixtures";

const TOKEN_KEY = "astrolabe.auth.token";

/**
 * The three reads the Home page makes at `/` (the open deviation counts and, since 1.18, the plan's figures), and the Teams page's document. A paged envelope or any other blanket body is
 * not one of these documents, so the stubs answer the three URLs with their own empty documents (no connection, a plan of zeros, no person) and leave
 * every other URL to the test. `undefined` = not a Home read.
 */
function homeViews(input: RequestInfo | URL): Promise<Response> | undefined {
  const url = String(input);
  if (url.startsWith("/api/v1/views/deviations")) {
    return Promise.resolve(jsonResponse(200, { revision: 1, asOf: "2026-11-10", connections: [], totals: { warnings: 0, infos: 0, bindings: 0, gone: 0, stillInJira: 0, acknowledged: 0 }, items: [], truncated: false }));
  }
  if (url.startsWith("/api/v1/views/capacity-deviations")) {
    return Promise.resolve(jsonResponse(200, { asOf: "2026-11-10", connections: [], totals: { warnings: 0, infos: 0, gone: 0, acknowledged: 0, teams: 0 }, items: [], truncated: false }));
  }
  if (url === "/api/v1/views/home") {
    return Promise.resolve(jsonResponse(200, emptyHomeView()));
  }
  // The Teams page's one read (1.32), an empty plan's document.
  if (url === "/api/v1/views/team-load") {
    return Promise.resolve(jsonResponse(200, teamLoadView([])));
  }
  return undefined;
}

const emptyPage = () => Promise.resolve(jsonResponse(200, { items: [], page: 1, pageSize: 20, total: 0 }));

function renderApp(route: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MantineProvider env="test">
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[route]}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
}

describe("App shell", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => homeViews(input)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    // The signed-out banner flag is module-level state (`auth.tsx`); the sign-out flows set it and only the login page consumes it.
    consumeSignedOut();
  });

  describe("when authenticated", () => {
    beforeEach(() => {
      localStorage.setItem(TOKEN_KEY, "fake-token");
    });

    test("renders the brand and the home page at /", async () => {
      renderApp("/");
      expect(await screen.findByRole("heading", { level: 2, name: "Home" })).toBeInTheDocument();
      expect(screen.getAllByText("Astrolabe").length).toBeGreaterThan(0);
    });

    test("the navbar shows the version stamp", async () => {
      renderApp("/");
      expect(await screen.findByText(new RegExp(`v${APP_VERSION.replace(/\./g, "\\.")}`))).toBeInTheDocument();
    });

    test("the sidebar renders its sections with every leaf link addressable", async () => {
      renderApp("/");
      // Sections are labelled groups, never toggles — every leaf is in the DOM immediately.
      const overview = await screen.findByRole("group", { name: "Overview" });
      expect(within(overview).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
      // Planning is everyone's: the Plan page is readable by every signed-in user.
      const planning = screen.getByRole("group", { name: "Planning" });
      expect(within(planning).getByRole("link", { name: "Plan" })).toHaveAttribute("href", "/plan");
      expect(within(planning).getByRole("link", { name: "Roadmap" })).toHaveAttribute("href", "/roadmap");
      expect(within(planning).getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/projects");
      // One Roadmap (1.29): the Programs page is its overview mode, so there is no separate leaf.
      expect(within(planning).queryByRole("link", { name: "Programs" })).not.toBeInTheDocument();
      expect(within(planning).queryByRole("link", { name: "Milestones" })).not.toBeInTheDocument();
      // The Dependencies page is the Roadmap's panel (1.29): no leaf of its own.
      expect(within(planning).queryByRole("link", { name: "Dependencies" })).not.toBeInTheDocument();
      expect(within(planning).getByRole("link", { name: "Baselines" })).toHaveAttribute("href", "/baselines");
      const teams = screen.getByRole("group", { name: "Teams and capacity" });
      // Team load is part of Teams (1.32): no leaf of its own.
      expect(within(teams).queryByRole("link", { name: "Team load" })).not.toBeInTheDocument();
      // The Schedule proposals page is the Roadmap overview's Propose (1.33): no leaf of its own.
      expect(within(teams).queryByRole("link", { name: "Schedule proposals" })).not.toBeInTheDocument();
      expect(within(teams).getByRole("link", { name: "Teams" })).toHaveAttribute("href", "/teams");
      expect(within(teams).getByRole("link", { name: "People" })).toHaveAttribute("href", "/people");
      const integrations = screen.getByRole("group", { name: "Integrations" });
      expect(within(integrations).getByRole("link", { name: "Deviations" })).toHaveAttribute("href", "/deviations");
      expect(screen.queryByRole("group", { name: "Administration" })).not.toBeInTheDocument();
      // Account items live in the header menu, not the sidebar.
      expect(screen.queryByRole("link", { name: "Change password" })).not.toBeInTheDocument();
    });

    test("the nav toggle collapses the sidebar to an icon rail and persists the choice", async () => {
      const user = userEvent.setup();
      renderApp("/");
      const overview = await screen.findByRole("group", { name: "Overview" });
      expect(within(overview).getByText("Overview")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Show or hide the navigation" }));

      // The section label text is gone, but every leaf is still addressable by name and href.
      expect(screen.queryByText("Overview")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
      expect(screen.getByRole("link", { name: "Teams" })).toHaveAttribute("href", "/teams");
      expect(localStorage.getItem("astrolabe.viewSettings.appShell.navCollapsed")).toBe("true");
    });

    test("the mobile burger has an accessible name and reports whether the drawer is open", async () => {
      // Mantine hides the burger from `sm` up through a media query happy-dom evaluates against
      // the window width, so the test runs at a phone width (restored afterwards).
      const desktopWidth = window.innerWidth;
      window.innerWidth = 390;
      try {
        const user = userEvent.setup();
        renderApp("/");
        await screen.findByRole("group", { name: "Overview" });
        const burger = screen.getByRole("button", { name: "Toggle navigation" });
        expect(burger).toHaveAttribute("aria-expanded", "false");
        await user.click(burger);
        expect(burger).toHaveAttribute("aria-expanded", "true");
      } finally {
        window.innerWidth = desktopWidth;
      }
    });

    test("a fresh render starts collapsed once the choice was persisted", async () => {
      localStorage.setItem("astrolabe.viewSettings.appShell.navCollapsed", "true");
      renderApp("/");
      await screen.findByRole("heading", { level: 2, name: "Home" });
      expect(screen.queryByText("Overview")).not.toBeInTheDocument();
      const toggle = screen.getByRole("button", { name: "Show or hide the navigation" });
      expect(toggle).not.toHaveAttribute("data-expanded");
      expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("href", "/");
    });

    test("an admin session additionally sees Users and Feature flags in Administration", async () => {
      localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
      renderApp("/");
      const admin = await screen.findByRole("group", { name: "Administration" });
      expect(within(admin).getByRole("link", { name: "Users" })).toHaveAttribute("href", "/users");
      expect(within(admin).getByRole("link", { name: "Feature flags" })).toHaveAttribute("href", "/feature-flags");
    });

    describe("the telemetry panel", () => {
      const PANEL_KEY = "astrolabe.viewSettings.telemetry.panelOpen";

      function stubTelemetry() {
        const fetchMock = vi.fn((url: string) => {
          const home = homeViews(url);
          if (home) return home;
          if (url.startsWith("/api/v1/telemetry/current")) return Promise.resolve(jsonResponse(200, currentFixture()));
          if (url.startsWith("/api/v1/telemetry/history")) return Promise.resolve(jsonResponse(200, historyFixture("memory", "24h", [])));
          return Promise.reject(new Error("offline"));
        });
        vi.stubGlobal("fetch", fetchMock);
        return fetchMock;
      }

      test("an admin opens it from the account menu (it pushes the page, lands in an aside) and closes it with its own button", async () => {
        localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
        stubTelemetry();
        const user = userEvent.setup();
        renderApp("/");
        await user.click(await screen.findByRole("button", { name: /account menu/i }));
        const item = await screen.findByRole("menuitem", { name: "Telemetry panel" });
        expect(item).not.toHaveAttribute("aria-current");
        await user.click(item);
        const aside = await screen.findByRole("complementary", { name: "Telemetry" });
        expect(await within(aside).findByRole("button", { name: "Memory" })).toHaveAttribute("aria-expanded", "true");
        expect(localStorage.getItem(PANEL_KEY)).toBe("true");
        await user.click(within(aside).getByRole("button", { name: "Close" }));
        await waitFor(() => expect(screen.queryByRole("complementary", { name: "Telemetry" })).not.toBeInTheDocument());
        expect(localStorage.getItem(PANEL_KEY)).toBe("false");
      });

      test("a stored open flag never shows it to a regular user, and nothing is requested", async () => {
        localStorage.setItem(PANEL_KEY, "true");
        const fetchMock = stubTelemetry();
        renderApp("/");
        await screen.findByRole("group", { name: "Overview" });
        expect(screen.queryByRole("complementary", { name: "Telemetry" })).not.toBeInTheDocument();
        expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/telemetry/"))).toBe(false);
      });

      test("a render crash inside the panel keeps the page and offers Close panel, which clears the stored flag", async () => {
        localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
        localStorage.setItem(PANEL_KEY, "true");
        // A malformed answer (no processes) crashes the panel's render.
        vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => homeViews(input) ?? Promise.resolve(jsonResponse(200, { generatedAt: 1 }))));
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        const user = userEvent.setup();
        try {
          renderApp("/");
          const aside = await screen.findByRole("complementary", { name: "Telemetry" });
          expect(await within(aside).findByText("The telemetry panel stopped working")).toBeInTheDocument();
          // The shell around it survives.
          expect(screen.getByRole("group", { name: "Overview" })).toBeInTheDocument();
          await user.click(within(aside).getByRole("button", { name: "Close panel" }));
          await waitFor(() => expect(screen.queryByRole("complementary", { name: "Telemetry" })).not.toBeInTheDocument());
          expect(localStorage.getItem(PANEL_KEY)).toBe("false");
        } finally {
          consoleError.mockRestore();
        }
      });

      test("an admin with the flag stored finds it open after a reload", async () => {
        localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
        localStorage.setItem(PANEL_KEY, "true");
        stubTelemetry();
        renderApp("/");
        expect(await screen.findByRole("complementary", { name: "Telemetry" })).toBeInTheDocument();
      });
    });

    test("the tab title follows the page: \"Home · Astrolabe\", then \"Teams · Astrolabe\" after navigating", async () => {
      const user = userEvent.setup();
      vi.mocked(fetch).mockImplementation((input) => homeViews(input) ?? emptyPage());
      renderApp("/");
      await screen.findByRole("heading", { level: 2, name: "Home" });
      expect(document.title).toBe("Home · Astrolabe");

      await user.click(screen.getByRole("link", { name: "Teams" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
      expect(document.title).toBe("Teams · Astrolabe");
    });

    test("focus: a fresh render leaves it on the document, a nav click hands it to the main area", async () => {
      const user = userEvent.setup();
      vi.mocked(fetch).mockImplementation((input) => homeViews(input) ?? emptyPage());
      renderApp("/");
      await screen.findByRole("heading", { level: 2, name: "Home" });
      expect(document.activeElement).toBe(document.body);

      await user.click(screen.getByRole("link", { name: "Teams" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
      expect(screen.getByRole("main")).toHaveFocus();
    });

    test("focus: a page that autofocuses its first field wins over the main area (lazy chunk arriving after the move)", async () => {
      localStorage.setItem("astrolabe.auth.roles", JSON.stringify(["ADMIN"]));
      const user = userEvent.setup();
      vi.mocked(fetch).mockImplementation((input) => homeViews(input) ?? emptyPage());
      renderApp("/users");
      await user.click(await screen.findByRole("link", { name: "New user" }));
      const name = await screen.findByRole("textbox", { name: /Name/ });
      await waitFor(() => expect(name).toHaveFocus());
    });

    test("a regular user opening an administrator's page lands on Home with a note saying why", async () => {
      vi.mocked(fetch).mockImplementation((input) => homeViews(input) ?? emptyPage());
      renderApp("/integrations/jira");
      expect(await screen.findByRole("heading", { level: 2, name: "Home" })).toBeInTheDocument();
      expect(screen.getByRole("note")).toHaveTextContent("That page is for administrators, so Home opened instead.");
    });

    test("the account menu holds the Changelog link; the stamp links there and the trigger carries the dot", async () => {
      const user = userEvent.setup();
      renderApp("/");
      expect(await screen.findByTitle("Build version")).toHaveAttribute("href", "/changelog");
      // The what's-new dot rides the account-menu trigger while the version is unseen.
      expect(screen.getByTitle("What's new")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: /account menu/i }));
      expect(await screen.findByRole("menuitem", { name: /Changelog/ })).toHaveAttribute("href", "/changelog");
    });

    test("opening the changelog clears the what's-new dot immediately", async () => {
      const user = userEvent.setup();
      renderApp("/");
      await user.click(await screen.findByRole("button", { name: /account menu/i }));
      await user.click(await screen.findByRole("menuitem", { name: /Changelog/ }));
      // Explicit timeout — the Changelog chunk is lazy.
      expect(
        await screen.findByRole("heading", { level: 2, name: "Changelog" }, { timeout: 5000 }),
      ).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByTitle("What's new")).not.toBeInTheDocument());
      expect(JSON.parse(localStorage.getItem("astrolabe.changelog")!)).toEqual({
        seenVersion: APP_VERSION,
      });
    });

    test("shows no dot when the current version was already seen", async () => {
      localStorage.setItem("astrolabe.changelog", JSON.stringify({ seenVersion: APP_VERSION }));
      renderApp("/");
      await screen.findByRole("heading", { level: 2, name: "Home" });
      expect(screen.queryByTitle("What's new")).not.toBeInTheDocument();
    });

    test("the old Team load address opens Teams with its filters kept (1.32)", async () => {
      vi.mocked(fetch).mockImplementation((input) =>
        String(input) === "/api/v1/views/team-load"
          ? Promise.resolve(jsonResponse(200, teamLoadView([teamLoadRow({ id: 3, name: "Backend", overloadedWeeks: 1 }), teamLoadRow({ id: 4, name: "Data" })])))
          : (homeViews(input) ?? emptyPage()),
      );
      renderApp("/team-load?warning=overloaded&past=true");
      expect(await screen.findByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
      const table = await screen.findByRole("table", { name: "Teams" });
      expect(within(table).getByRole("link", { name: "Open team Backend" })).toBeInTheDocument();
      expect(within(table).queryByRole("link", { name: "Open team Data" })).not.toBeInTheDocument();
      // The warning survived the redirect; the retired past parameter (1.36) is ignored: there is no switch for it.
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /Filters/ }));
      expect(screen.queryByRole("switch", { name: "Include past weeks" })).toBeNull();
      expect(screen.getByRole("combobox", { name: "Show" })).toHaveValue("With an overloaded week");
    });

    test("an unmatched URL renders the not-found page inside the shell", async () => {
      renderApp("/definitely/not-a-page");
      expect(
        await screen.findByRole("heading", { level: 2, name: "Page not found" }),
      ).toBeInTheDocument();
      // The Shell mounted around it — an unmatched URL must never render a blank document.
      expect(screen.getByText("Astrolabe")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
    });

    test("logout clears the session and lands on the login page", async () => {
      vi.mocked(fetch).mockImplementation((input) => homeViews(input) ?? Promise.resolve(new Response(null, { status: 204 })));
      const user = userEvent.setup();
      renderApp("/");
      await user.click(await screen.findByRole("button", { name: /account menu/i }));
      await user.click(await screen.findByRole("menuitem", { name: "Sign out" }));
      await waitFor(() => expect(localStorage.getItem(TOKEN_KEY)).toBeNull());
      expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
      // The signed-out banner rides the flagSignedOut() handoff.
      expect(screen.getByText("You've been signed out.")).toBeInTheDocument();
    });
  });

  describe("the deploy notice", () => {
    const NOTICE = "A new version of Astrolabe is available. Reload the page to use it.";

    /** Answers the shell's own read of /index.html with the given stamp (`null` = a body with none) and every Home read as usual. */
    function stubServed(commit: string | null) {
      const fetchMock = vi.fn((input: RequestInfo | URL) =>
        homeViews(input) ?? (String(input).endsWith("/index.html")
          ? Promise.resolve(new Response(commit === null ? "<html></html>" : `<meta name="astrolabe-build" content="${commit}">`, { status: 200 }))
          : emptyPage()));
      vi.stubGlobal("fetch", fetchMock);
      return fetchMock;
    }

    beforeEach(() => {
      vi.stubGlobal("__APP_COMMIT__", "bundle1");
      localStorage.setItem(TOKEN_KEY, "fake-token");
    });

    test("another served build puts the notice at the top of the main area, above the page, and it survives navigation", async () => {
      stubServed("other99");
      const user = userEvent.setup();
      renderApp("/");
      // Addressed through its own text: a page may carry status regions of its own.
      const notice = (await screen.findByText(NOTICE)).closest<HTMLElement>('[role="status"]')!;
      expect(notice).not.toBeNull();
      const main = document.getElementById("main-content")!;
      expect(main).toContainElement(notice);
      expect(main.firstElementChild).toBe(notice);
      expect(within(notice).getByRole("button", { name: "Reload" })).toBeInTheDocument();
      await user.click(screen.getByRole("link", { name: "Teams" }));
      expect(await screen.findByRole("heading", { level: 2, name: "Teams" })).toBeInTheDocument();
      expect(screen.getByText(NOTICE)).toBeInTheDocument();
    });

    test("the same stamp, or one that cannot be read, shows nothing", async () => {
      const fetchMock = stubServed("bundle1");
      const { unmount } = renderApp("/");
      await screen.findByRole("group", { name: "Overview" });
      await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/index.html"))).toBe(true));
      await waitFor(() => expect(screen.queryByText(NOTICE)).not.toBeInTheDocument());
      unmount();
      stubServed(null);
      renderApp("/");
      await screen.findByRole("group", { name: "Overview" });
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    });

    test("the login page checks too (1.20): a signed-out tab learns of a deploy", async () => {
      localStorage.clear();
      const fetchMock = stubServed("other99");
      renderApp("/login");
      expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
      expect(await screen.findByText(NOTICE)).toBeInTheDocument();
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/index.html"))).toBe(true);
    });
  });

  describe("when not authenticated", () => {
    test("a protected route redirects to the login page", async () => {
      renderApp("/");
      expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    });

    test("the login page renders directly at /login", async () => {
      renderApp("/login");
      expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
      expect(screen.getByText("Astrolabe")).toBeInTheDocument();
    });
  });
});
