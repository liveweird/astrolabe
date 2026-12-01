import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import EditUser from "./EditUser";
import { jsonResponse } from "../test/http";
import { renderWithProviders } from "../test/render";

const TOKEN_KEY = "astrolabe.auth.token";
const ROLES_KEY = "astrolabe.auth.roles";

type FetchMock = ReturnType<typeof vi.fn>;

const STORED_USER = { id: 7, name: "Bob Basic", email: "bob@example.com", roles: [] as string[] };

function PathProbe() {
  const location = useLocation();
  return <div data-testid="probe">{location.pathname}</div>;
}

function renderEdit(route = "/users/7/edit") {
  return renderWithProviders(
    <Routes>
      <Route path="/users/:id/edit" element={<EditUser />} />
      <Route path="/users" element={<PathProbe />} />
      <Route path="/" element={<PathProbe />} />
    </Routes>,
    { route },
  );
}

function mockGetAndPut(mockFetch: FetchMock, putStatus = 204, putBody: unknown = null) {
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET" && url === "/api/v1/users/7") {
      return Promise.resolve(jsonResponse(200, STORED_USER));
    }
    if (method === "PUT" && url === "/api/v1/users/7/language") {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (method === "PUT" && url === "/api/v1/users/7") {
      return Promise.resolve(
        putStatus === 204
          ? new Response(null, { status: 204 })
          : jsonResponse(putStatus, putBody ?? { title: "x", status: putStatus }),
      );
    }
    return Promise.resolve(jsonResponse(404, {}));
  });
}

describe("EditUser page", () => {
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

  test("the linked-person switch belongs to the create form only", async () => {
    mockGetAndPut(mockFetch);
    renderEdit();

    await screen.findByLabelText("Administrator");
    expect(screen.queryByRole("switch", { name: /^Also create a linked person/ })).not.toBeInTheDocument();
  });

  test("saves an exact provider subject in a separate SSO form", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/v1/users/7" && !init?.method) return Promise.resolve(jsonResponse(200, STORED_USER));
      if (url === "/api/v1/users/7/sso" && !init?.method) {
        return Promise.resolve(jsonResponse(200, { configuredIssuer: "https://example.okta.com", linkedIssuer: null, subject: null }));
      }
      if (url === "/api/v1/users/7/sso" && init?.method === "PUT") return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(jsonResponse(404, {}));
    });
    const user = userEvent.setup();
    renderEdit();

    const subject = await screen.findByLabelText("Provider subject");
    await user.type(subject, "00uExactCase_9");
    await user.click(screen.getByRole("button", { name: "Save SSO link" }));

    await waitFor(() => expect(mockFetch.mock.calls.some(([url, init]) =>
      url === "/api/v1/users/7/sso"
      && (init as RequestInit | undefined)?.method === "PUT"
      && (init as RequestInit).body === JSON.stringify({ subject: "00uExactCase_9" }),
    )).toBe(true));
  });

  test("rejects spaces in a provider subject instead of treating an empty value as unlink", async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url === "/api/v1/users/7") return Promise.resolve(jsonResponse(200, STORED_USER));
      if (url === "/api/v1/users/7/sso") {
        return Promise.resolve(jsonResponse(200, { configuredIssuer: "https://example.okta.com", linkedIssuer: null, subject: null }));
      }
      return Promise.resolve(jsonResponse(404, {}));
    });
    const user = userEvent.setup();
    renderEdit();

    const subject = await screen.findByLabelText("Provider subject");
    await user.type(subject, "00u has-space");
    await user.click(screen.getByRole("button", { name: "Save SSO link" }));

    expect(await screen.findByText(/visible ASCII characters only, without spaces/i)).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === "PUT")).toBe(false);
  });

  test("keeps the SSO form open with guidance when the binding cannot be saved", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/v1/users/7" && !init?.method) return Promise.resolve(jsonResponse(200, STORED_USER));
      if (url === "/api/v1/users/7/sso" && !init?.method) {
        return Promise.resolve(jsonResponse(200, { configuredIssuer: "https://example.okta.com", linkedIssuer: null, subject: null }));
      }
      if (url === "/api/v1/users/7/sso" && init?.method === "PUT") {
        return Promise.resolve(jsonResponse(409, { title: "Conflict", status: 409 }));
      }
      return Promise.resolve(jsonResponse(404, {}));
    });
    const user = userEvent.setup();
    renderEdit();

    await user.type(await screen.findByLabelText("Provider subject"), "00u-conflict");
    await user.click(screen.getByRole("button", { name: "Save SSO link" }));

    expect(await screen.findByText(/SSO link could not be saved/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Provider subject")).toHaveValue("00u-conflict");
  });

  test("offers unlink when SSO is disabled but a binding remains", async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (url === "/api/v1/users/7" && !init?.method) return Promise.resolve(jsonResponse(200, STORED_USER));
      if (url === "/api/v1/users/7/sso" && !init?.method) {
        return Promise.resolve(jsonResponse(200, {
          configuredIssuer: null, linkedIssuer: "https://old.okta.com", subject: "00u-old",
        }));
      }
      if (url === "/api/v1/users/7/sso" && init?.method === "PUT") return Promise.resolve(new Response(null, { status: 204 }));
      return Promise.resolve(jsonResponse(404, {}));
    });
    const user = userEvent.setup();
    renderEdit();

    expect(await screen.findByLabelText("Provider subject")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Remove SSO link" }));
    await waitFor(() => expect(mockFetch.mock.calls.some(([url, init]) =>
      url === "/api/v1/users/7/sso"
      && (init as RequestInit | undefined)?.method === "PUT"
      && (init as RequestInit).body === JSON.stringify({ subject: null }),
    )).toBe(true));
  });

  test("pre-fills the form, PUTs the edited user with roles, and navigates back", async () => {
    mockGetAndPut(mockFetch);
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));

    await user.clear(nameInput);
    await user.type(nameInput, "Bob Promoted");
    await user.click(screen.getByLabelText("Administrator"));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("/users"));
    const putCall = mockFetch.mock.calls.find(
      ([url, init]) => (init as RequestInit | undefined)?.method === "PUT" && url === "/api/v1/users/7",
    );
    expect(JSON.parse((putCall![1] as RequestInit).body as string)).toEqual({
      name: "Bob Promoted",
      email: "bob@example.com",
      roles: ["ADMIN"],
    });
    // The language was untouched — no language PUT rides along.
    expect(
      mockFetch.mock.calls.some(([url]) => url === "/api/v1/users/7/language"),
    ).toBe(false);
  });

  test("a changed language is saved via its own endpoint after the main update", async () => {
    mockGetAndPut(mockFetch);
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));

    await user.click(screen.getByLabelText("Language", { selector: "input" }));
    await user.click(await screen.findByRole("option", { name: "Polski" }));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => expect(screen.getByTestId("probe")).toHaveTextContent("/users"));
    const putUrls = mockFetch.mock.calls
      .filter(([, init]) => (init as RequestInit | undefined)?.method === "PUT")
      .map(([url]) => url);
    // Its own endpoint, AFTER the main update (a failed save never half-applies).
    expect(putUrls).toEqual(["/api/v1/users/7", "/api/v1/users/7/language"]);
    const langCall = mockFetch.mock.calls.find(([url]) => url === "/api/v1/users/7/language");
    expect(JSON.parse((langCall![1] as RequestInit).body as string)).toEqual({ language: "pl" });
  });

  test("a last-administrator 409 shows its dedicated message", async () => {
    mockGetAndPut(mockFetch, 409, {
      type: "urn:astrolabe:problem:last-admin",
      title: "Conflict",
      status: 409,
      detail: "The last administrator cannot be demoted",
    });
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByText(/last administrator cannot be removed/i)).toBeInTheDocument();
    expect(screen.queryByTestId("probe")).not.toBeInTheDocument();
  });

  test("the last-admin type picks its branch whatever the sentence says", async () => {
    mockGetAndPut(mockFetch, 409, {
      type: "urn:astrolabe:problem:last-admin",
      title: "Conflict",
      status: 409,
      detail: "Refused: nobody else could sign in with full access",
    });
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByText(/last administrator cannot be removed/i)).toBeInTheDocument();
  });

  test("an untyped 409 whose sentence mentions an administrator still reads as email-in-use", async () => {
    mockGetAndPut(mockFetch, 409, { title: "Conflict", status: 409, detail: "The administrator list is unchanged" });
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByText(/already used by another account/i)).toBeInTheDocument();
  });

  test("a plain 409 reads as email-in-use", async () => {
    mockGetAndPut(mockFetch, 409);
    const user = userEvent.setup();
    renderEdit();

    const nameInput = (await screen.findByLabelText(/^name( \*)?$/i)) as HTMLInputElement;
    await waitFor(() => expect(nameInput.value).toBe("Bob Basic"));
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByText(/already used by another account/i)).toBeInTheDocument();
  });

  test("404 on load shows the not-found alert with a back link", async () => {
    mockFetch.mockImplementation(() => Promise.resolve(jsonResponse(404, { title: "nf", status: 404 })));
    renderEdit();

    expect(await screen.findByText("There is no user with this id — it may have been deleted.")).toBeInTheDocument();
    // The page's own header carries the way back (no second button under the alert).
    expect(screen.getByRole("link", { name: "Users" })).toHaveAttribute("href", "/users");
  });

});
