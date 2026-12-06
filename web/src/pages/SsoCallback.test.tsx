import { StrictMode, useCallback } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { act, renderWithProviders, screen, waitFor } from "../test/render";
import { jsonResponse } from "../test/http";
import i18n from "../i18n";
import SsoCallback from "./SsoCallback";
import SessionBoundary from "../components/SessionBoundary";

function DestinationProbe() {
  const location = useLocation();
  return <div>{`${location.pathname}${location.search}${location.hash}`}</div>;
}

function RoutedCallback() {
  const navigate = useNavigate();
  const replaceLocation = useCallback((destination: string) => navigate(destination, { replace: true }), [navigate]);
  return <SsoCallback replaceLocation={replaceLocation} />;
}

const SESSION = {
  token: "sso-access", expiresAt: 1, refreshToken: "sso-refresh", refreshExpiresAt: 2,
  userId: 7, roles: [], disabledFeatures: [], language: "en",
};

describe("SsoCallback", () => {
  afterEach(async () => {
    // The language first: switching it may write the stored choice that the clear below must remove.
    await i18n.changeLanguage("en");
    vi.unstubAllGlobals();
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  test("exchanges once in StrictMode, strips the fragment, and restores a safe deep link", async () => {
    window.history.replaceState(null, "", "/login/sso#code=one-time");
    sessionStorage.setItem("astrolabe.sso.returnTo", JSON.stringify({
      pathname: "/contracts", search: "?type=OPENAPI", hash: "#quality",
    }));
    const fetch = vi.fn(() => Promise.resolve(jsonResponse(200, SESSION)));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("__APP_COMMIT__", "unknown");
    renderWithProviders(
      <StrictMode>
        <SessionBoundary>
          <Routes>
            <Route path="/login/sso" element={<RoutedCallback />} />
            <Route path="/contracts" element={<DestinationProbe />} />
          </Routes>
        </SessionBoundary>
      </StrictMode>,
      { route: "/login/sso#code=one-time" },
    );

    expect(await screen.findByText("/contracts?type=OPENAPI#quality")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("/api/v1/login/sso/exchange", expect.objectContaining({ method: "POST" }));
    expect(localStorage.getItem("astrolabe.auth.token")).toBe("sso-access");
  });

  test("falls back home for a stored mismatched-origin destination", async () => {
    window.history.replaceState(null, "", "/login/sso#code=one-time");
    sessionStorage.setItem("astrolabe.sso.returnTo", JSON.stringify({ pathname: "//evil.example/steal" }));
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(200, SESSION))));
    vi.stubGlobal("__APP_COMMIT__", "unknown");
    renderWithProviders(
      <Routes>
        <Route path="/login/sso" element={<RoutedCallback />} />
        <Route path="/" element={<DestinationProbe />} />
      </Routes>,
      { route: "/login/sso#code=one-time" },
    );
    await waitFor(() => expect(screen.getByText("/")).toBeInTheDocument());
  });

  test("never reuses a stale router fragment after the native browser has left the callback", async () => {
    window.history.replaceState(null, "", "/teams");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("__APP_COMMIT__", "unknown");

    renderWithProviders(
      <Routes>
        <Route path="/login/sso" element={<RoutedCallback />} />
      </Routes>,
      { route: "/login/sso#code=already-exchanged" },
    );

    expect(await screen.findByText(/sign-in link is incomplete/i)).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/teams");
  });

  test.each([
    [401, "This sign-in link is invalid, expired, or has already been used."],
    [429, "Too many sign-in attempts. Try again shortly."],
    [500, "Single sign-on failed. Check your connection and try again."],
  ])("shows the localized exchange failure for HTTP %s", async (status, message) => {
    window.history.replaceState(null, "", "/login/sso#code=rejected-code");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(status, { title: "Rejected", status }))));
    vi.stubGlobal("__APP_COMMIT__", "unknown");

    renderWithProviders(
      <Routes>
        <Route path="/login/sso" element={<RoutedCallback />} />
      </Routes>,
      { route: "/login/sso#code=rejected-code" },
    );

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });

  test("the failure text follows a language switch made after it appeared", async () => {
    window.history.replaceState(null, "", "/login/sso#code=rejected-code");
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(jsonResponse(401, { title: "Rejected", status: 401 }))));
    vi.stubGlobal("__APP_COMMIT__", "unknown");

    renderWithProviders(
      <Routes>
        <Route path="/login/sso" element={<RoutedCallback />} />
      </Routes>,
      { route: "/login/sso#code=rejected-code" },
    );
    expect(await screen.findByText("This sign-in link is invalid, expired, or has already been used.")).toBeInTheDocument();

    await act(async () => { await i18n.changeLanguage("pl"); });
    expect(await screen.findByText("Ten link logowania jest nieprawidłowy, wygasł lub został już użyty.")).toBeInTheDocument();
  });

  test("does not overwrite a session that changed while the exchange was pending", async () => {
    window.history.replaceState(null, "", "/login/sso#code=late-code");
    let finishExchange!: (response: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>((resolve) => { finishExchange = resolve; }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("__APP_COMMIT__", "unknown");

    renderWithProviders(
      <Routes>
        <Route path="/login/sso" element={<RoutedCallback />} />
        <Route path="/login" element={<DestinationProbe />} />
      </Routes>,
      { route: "/login/sso#code=late-code" },
    );
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    localStorage.setItem("astrolabe.auth.token", "newer-session");

    await act(async () => { finishExchange(jsonResponse(200, SESSION)); });
    expect(await screen.findByText("/login")).toBeInTheDocument();
    expect(localStorage.getItem("astrolabe.auth.token")).toBe("newer-session");
  });
});
