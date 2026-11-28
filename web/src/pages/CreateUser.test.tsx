import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import CreateUser from "./CreateUser";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";
import { openPageInfo } from "../test/pageInfo";
import { clientWithKeptHome, homeReadIsStale } from "../test/home";
import type { QueryClient } from "@tanstack/react-query";

const TOKEN_KEY = "astrolabe.auth.token";
const ROLES_KEY = "astrolabe.auth.roles";

const PASSWORD_RE = /^[A-Za-z0-9_-]{16}$/;

type FetchMock = ReturnType<typeof vi.fn>;

function PathProbe() {
  const location = useLocation();
  return <div data-testid="probe">{location.pathname}</div>;
}

function renderCreate(queryClient?: QueryClient) {
  return renderWithProviders(
    <Routes>
      <Route path="/users/new" element={<CreateUser />} />
      <Route path="/users" element={<PathProbe />} />
      <Route path="/" element={<PathProbe />} />
    </Routes>,
    { route: "/users/new", queryClient },
  );
}

function mockPost(mockFetch: FetchMock, status = 201) {
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "POST" && url === "/api/v1/users") {
      return Promise.resolve(
        status === 201
          ? jsonResponse(201, { id: 9, name: "Alice", email: "alice@example.com", roles: [] })
          : jsonResponse(status, { title: "x", status }),
      );
    }
    return Promise.resolve(jsonResponse(404, {}));
  });
}

function postBodyOf(mockFetch: FetchMock): Record<string, unknown> {
  const call = mockFetch.mock.calls.find(
    ([url, init]) => (init as RequestInit | undefined)?.method === "POST" && url === "/api/v1/users",
  );
  return JSON.parse((call![1] as RequestInit).body as string) as Record<string, unknown>;
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>, admin = false) {
  await user.type(screen.getByLabelText(/^name( \*)?$/i), "Alice");
  await user.type(screen.getByLabelText(/^email( \*)?$/i), "alice@example.com");
  if (admin) await user.click(screen.getByLabelText("Administrator"));
  await user.click(screen.getByRole("button", { name: /^create$/i }));
}

describe("CreateUser page", () => {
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

  test("the heading has its About this page info", async () => {
    renderCreate();
    expect(within(await openPageInfo(userEvent.setup())).getByText(/Astrolabe generates the password and shows it once/)).toBeInTheDocument();
  });

  test("posts a generated password and reveals it once in the confirmation modal", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    renderCreate();

    // No password inputs anywhere on the form.
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();

    await fillAndSubmit(user);
    expect(await screen.findByText("User created")).toBeInTheDocument();

    const body = postBodyOf(mockFetch);
    expect(body).toEqual({
      name: "Alice",
      email: "alice@example.com",
      password: expect.stringMatching(PASSWORD_RE),
      roles: [],
      language: "en",
      alsoCreatePerson: true,
    });
    const password = body.password as string;

    // Masked by default; the eye toggle reveals and hides it again.
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByText(password)).not.toBeInTheDocument();
    expect(within(dialog).getByText("*".repeat(password.length))).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /show password/i }));
    expect(within(dialog).getByText(password)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /hide password/i }));
    expect(within(dialog).queryByText(password)).not.toBeInTheDocument();

    // The onboarding mailto draft carries the password, CRLF-encoded.
    const mailto = within(dialog).getByRole("link", { name: /compose onboarding email/i });
    expect(mailto.getAttribute("href")).toContain(encodeURIComponent(password));
  });

  test("closing the confirmation navigates away and the password is gone for good", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    renderCreate();

    await fillAndSubmit(user);
    const dialog = await screen.findByRole("dialog");
    const password = postBodyOf(mockFetch).password as string;
    await user.click(within(dialog).getByRole("button", { name: /^close$/i }));

    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("/users"));
    expect(screen.queryByText(password)).not.toBeInTheDocument();
    expect(screen.queryByText("User created")).not.toBeInTheDocument();
  });

  test("the Administrator checkbox posts the ADMIN role", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    renderCreate();

    await fillAndSubmit(user, true);
    await screen.findByText("User created");
    expect(postBodyOf(mockFetch).roles).toEqual(["ADMIN"]);
  });

  test("a 409 surfaces the email-in-use error and stays on the form", async () => {
    mockPost(mockFetch, 409);
    const user = userEvent.setup();
    renderCreate();

    await fillAndSubmit(user);
    expect(await screen.findByText(/already used by another account/i)).toBeInTheDocument();
    expect(screen.queryByTestId("probe")).not.toBeInTheDocument();
  });

  test("the linked-person switch is on by default, describes itself, and posts alsoCreatePerson", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    const queryClient = clientWithKeptHome();
    renderCreate(queryClient);

    const toggle = screen.getByRole("switch", { name: /^Also create a linked person/ });
    expect(toggle).toBeChecked();
    expect(screen.getByText("Lets this login be picked as an owner or a team manager.")).toBeInTheDocument();

    await fillAndSubmit(user);
    await screen.findByText("User created");
    expect(postBodyOf(mockFetch).alsoCreatePerson).toBe(true);
    // The new person is linked to a login: Home's "Yours" moves, and Home keeps its read for a minute.
    expect(homeReadIsStale(queryClient)).toBe(true);
  });

  test("switching it off posts alsoCreatePerson false", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole("switch", { name: /^Also create a linked person/ }));
    await fillAndSubmit(user);
    await screen.findByText("User created");
    expect(postBodyOf(mockFetch).alsoCreatePerson).toBe(false);
  });

  test("a 409 from the people directory says so, not that the email is used by another account", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) =>
      Promise.resolve(
        (init?.method ?? "GET") === "POST" && url === "/api/v1/users"
          ? jsonResponse(409, {
              type: "urn:astrolabe:problem:person-email-taken",
              title: "Conflict",
              status: 409,
              detail: "A person with this email already exists",
            })
          : jsonResponse(404, {}),
      ),
    );
    const user = userEvent.setup();
    renderCreate();

    await fillAndSubmit(user);
    expect(await screen.findByText(/A person with this email already exists, so nothing was created/)).toBeInTheDocument();
    expect(screen.queryByText(/already used by another account/i)).not.toBeInTheDocument();
  });

  test("the person-email-taken type picks its branch whatever the sentence says; an untyped 409 mentioning a person reads as the login's email", async () => {
    const answer = (body: Record<string, unknown>) =>
      mockFetch.mockImplementation((url: string, init?: RequestInit) =>
        Promise.resolve(
          (init?.method ?? "GET") === "POST" && url === "/api/v1/users" ? jsonResponse(409, { title: "Conflict", status: 409, ...body }) : jsonResponse(404, {}),
        ),
      );
    answer({ type: "urn:astrolabe:problem:person-email-taken", detail: "Somebody in the directory has it" });
    const user = userEvent.setup();
    renderCreate();

    await fillAndSubmit(user);
    expect(await screen.findByText(/A person with this email already exists, so nothing was created/)).toBeInTheDocument();

    answer({ detail: "A person with this email already exists" });
    await user.click(screen.getByRole("button", { name: /^create$/i }));
    expect(await screen.findByText(/already used by another account/i)).toBeInTheDocument();
    expect(screen.queryByText(/A person with this email already exists, so nothing was created/)).not.toBeInTheDocument();
  });

  test("client-side validation blocks an empty submission", async () => {
    mockPost(mockFetch);
    const user = userEvent.setup();
    renderCreate();

    await user.click(screen.getByRole("button", { name: /^create$/i }));
    expect(await screen.findByText(/1–50 characters/i)).toBeInTheDocument();
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
