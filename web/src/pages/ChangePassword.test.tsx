import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { notifications } from "@mantine/notifications";
import { Route, Routes } from "react-router-dom";
import { consumeSignedOut, pendingSignedOut } from "../auth";
import ChangePassword from "./ChangePassword";
import { jsonResponse, routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";
import { openPageInfo } from "../test/pageInfo";

const TOKEN_KEY = "astrolabe.auth.token";
const USER_ID_KEY = "astrolabe.auth.userId";

type FetchMock = ReturnType<typeof routeFetch>;

async function fill(user: ReturnType<typeof userEvent.setup>, current: string, next: string, confirm = next) {
  await user.type(screen.getByLabelText(/^current password( \*)?$/i), current);
  await user.type(screen.getByLabelText(/^new password( \*)?$/i, { selector: "input" }), next);
  await user.type(screen.getByLabelText(/^confirm new password( \*)?$/i), confirm);
  await user.click(screen.getByRole("button", { name: /^save$/i }));
}

describe("ChangePassword page", () => {
  let mockFetch: FetchMock;

  // Installs the routes of one test; a call no route names fails the test (the validation test names none).
  function stub(table: Parameters<typeof routeFetch>[0]) {
    mockFetch = routeFetch(table);
    vi.stubGlobal("fetch", mockFetch);
  }

  beforeEach(() => {
    stub({});
    localStorage.setItem(TOKEN_KEY, "fake-token");
    localStorage.setItem(USER_ID_KEY, "5");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    consumeSignedOut();
  });

  function renderPage() {
    return renderWithProviders(
      <Routes>
        <Route path="/" element={<ChangePassword />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>,
    );
  }

  test("the heading has its About this page info", async () => {
    renderPage();
    expect(within(await openPageInfo(userEvent.setup())).getByText(/Change the password of your own account/)).toBeInTheDocument();
  });

  test("PUTs to the caller's own password endpoint, toasts and signs this device out", async () => {
    const toast = vi.spyOn(notifications, "show").mockReturnValue("id");
    stub({ "PUT /api/v1/users/5/password": new Response(null, { status: 204 }) });
    const user = userEvent.setup();
    renderPage();

    await fill(user, "old-password-1", "new-password-42");
    await waitFor(() => expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Password changed", color: "green" }),
    ));
    const putCall = mockFetch.mock.calls.find(
      ([url, init]) =>
        (init as RequestInit | undefined)?.method === "PUT" && url === "/api/v1/users/5/password",
    );
    expect(JSON.parse((putCall![1] as RequestInit).body as string)).toEqual({
      password: "new-password-42",
      currentPassword: "old-password-1",
    });
    // The server ended every token of the account, this one's included: the session is cleared locally, no /logout
    // call is made, and /login opens with the password-changed notice flagged.
    expect(await screen.findByText("login page")).toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(pendingSignedOut()).toBe("passwordChanged");
    expect(mockFetch.mock.calls.some(([url]) => url === "/api/v1/logout")).toBe(false);
    toast.mockRestore();
  });

  test("client-side validation: length, byte ceiling, and mismatch", async () => {
    const user = userEvent.setup();
    renderPage();

    await fill(user, "old-password-1", "short", "short");
    expect(await screen.findByText(/at least 10 characters/i)).toBeInTheDocument();

    // 24 × 🐸 = 96 UTF-8 bytes — over the 71-byte bcrypt ceiling despite few "characters".
    const froggy = "🐸".repeat(24);
    await user.clear(screen.getByLabelText(/^new password( \*)?$/i, { selector: "input" }));
    await user.clear(screen.getByLabelText(/^confirm new password( \*)?$/i));
    await user.type(screen.getByLabelText(/^new password( \*)?$/i, { selector: "input" }), froggy);
    await user.type(screen.getByLabelText(/^confirm new password( \*)?$/i), froggy);
    await user.click(screen.getByRole("button", { name: /^save$/i }));
    expect(await screen.findByText(/at most 71 bytes/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^new password( \*)?$/i, { selector: "input" }));
    await user.clear(screen.getByLabelText(/^confirm new password( \*)?$/i));
    await user.type(screen.getByLabelText(/^new password( \*)?$/i, { selector: "input" }), "new-password-42");
    await user.type(screen.getByLabelText(/^confirm new password( \*)?$/i), "different-42");
    await user.click(screen.getByRole("button", { name: /^save$/i }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("a 403 reads as wrong current password", async () => {
    stub({ "PUT /api/v1/users/5/password": jsonResponse(403, { title: "Forbidden", status: 403 }) });
    const user = userEvent.setup();
    renderPage();

    await fill(user, "wrong-old-1", "new-password-42");
    expect(await screen.findByText(/current password is incorrect/i)).toBeInTheDocument();
    // A failed change keeps the session.
    expect(localStorage.getItem(TOKEN_KEY)).toBe("fake-token");
    expect(pendingSignedOut()).toBeNull();
  });

  test("a 409 says the account signs in through single sign-on and has no password", async () => {
    stub({
      "PUT /api/v1/users/5/password": jsonResponse(409, {
        type: "urn:astrolabe:problem:sso-password-unavailable",
        title: "Conflict",
        status: 409,
      }),
    });
    const user = userEvent.setup();
    renderPage();

    await fill(user, "old-password-1", "new-password-42");

    expect(await screen.findByText(/signs in through single sign-on and has no password/)).toBeInTheDocument();
    expect(screen.queryByText("login page")).not.toBeInTheDocument();
  });

  test("the lock's 429 (its own problem type) reads as the temporary lock, not as a wrong password", async () => {
    stub({
      "PUT /api/v1/users/5/password": jsonResponse(429, {
        type: "urn:astrolabe:problem:password-change-locked",
        title: "Too Many Requests",
        status: 429,
        detail: "Too many wrong current passwords — try again later",
      }),
    });
    const user = userEvent.setup();
    renderPage();

    await fill(user, "old-password-1", "new-password-42");
    expect(await screen.findByText(/password changes are locked.*reset your password/i)).toBeInTheDocument();
    expect(screen.queryByText(/current password is incorrect/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("fake-token");
    expect(pendingSignedOut()).toBeNull();
  });

  test("the rate bucket's 429 (type about:blank) says to wait a minute, not that the password is locked", async () => {
    stub({
      "PUT /api/v1/users/5/password": jsonResponse(429, {
        type: "about:blank",
        title: "Too Many Requests",
        status: 429,
        detail: "Rate limit exceeded — retry later",
      }),
    });
    const user = userEvent.setup();
    renderPage();

    await fill(user, "old-password-1", "new-password-42");
    expect(await screen.findByText(/too many requests.*wait a minute/i)).toBeInTheDocument();
    expect(screen.queryByText(/password changes are locked/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/current password is incorrect/i)).not.toBeInTheDocument();
    expect(localStorage.getItem(TOKEN_KEY)).toBe("fake-token");
    expect(pendingSignedOut()).toBeNull();
  });
});
