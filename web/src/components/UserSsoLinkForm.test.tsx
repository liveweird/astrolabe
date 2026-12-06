import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { act, screen, waitFor } from "@testing-library/react";
import UserSsoLinkForm from "./UserSsoLinkForm";
import { deferred } from "../test/deferred";
import { jsonResponse, routeFetch } from "../test/http";
import { renderWithProviders } from "../test/render";

const TOKEN_KEY = "astrolabe.auth.token";
const ISSUER = "https://idp.example/oauth2/default";

type Binding = { configuredIssuer: string | null; linkedIssuer: string | null; subject: string | null };

function serve(binding: Binding | Response | Promise<Response>, put: Response = new Response(null, { status: 204 })) {
  const fetchMock = routeFetch({
    "GET /api/v1/users/7/sso": () => binding,
    "PUT /api/v1/users/7/sso": put,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function puts(fetchMock: ReturnType<typeof routeFetch>) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === "PUT");
}

describe("UserSsoLinkForm", () => {
  beforeEach(() => {
    localStorage.setItem(TOKEN_KEY, "fake-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  test("renders nothing while the binding is still loading, then the card", async () => {
    const pending = deferred<Response>();
    serve(pending.promise);
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    // Still pending: no empty card (no title, no form, no error).
    expect(screen.queryByText("Single sign-on")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    pending.resolve(jsonResponse(200, { configuredIssuer: ISSUER, linkedIssuer: null, subject: null }));
    expect(await screen.findByText("Single sign-on")).toBeInTheDocument();
    expect(screen.getByText(/password sign-in, password reset and password change are turned off/)).toBeInTheDocument();
  });

  test("renders nothing when single sign-on is off and nothing is linked", async () => {
    const fetchMock = serve(jsonResponse(200, { configuredIssuer: null, linkedIssuer: null, subject: null }));
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // Let the answer land and render (queued microtasks and the query's notify tick), then the card is still absent.
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByText("Single sign-on")).not.toBeInTheDocument();
  });

  test("a failed read shows the error, not an empty card", async () => {
    serve(jsonResponse(500, { title: "x", status: 500 }));
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    expect(await screen.findByText("Single sign-on")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  test("a binding at another issuer than the configured one can be re-linked without editing the subject", async () => {
    const fetchMock = serve({ configuredIssuer: ISSUER, linkedIssuer: "https://old-idp.example/default", subject: "00u-subject" });
    const user = userEvent.setup();
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    const save = await screen.findByRole("button", { name: "Save SSO link" });
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(() => expect(puts(fetchMock)).toHaveLength(1));
    expect(JSON.parse(String(puts(fetchMock)[0]?.[1]?.body))).toEqual({ subject: "00u-subject" });
  });

  test.each([
    ["single sign-on is off", { configuredIssuer: null, linkedIssuer: ISSUER, subject: "00u-subject" }, false],
    ["the binding is at another issuer", { configuredIssuer: ISSUER, linkedIssuer: "https://old-idp.example/default", subject: "00u-subject" }, false],
    ["the account is an administrator", { configuredIssuer: ISSUER, linkedIssuer: ISSUER, subject: "00u-subject" }, true],
  ])("says in one line that the stored binding is not in effect when %s, and still offers Unlink", async (_why, binding, isAdmin) => {
    serve(binding);
    renderWithProviders(<UserSsoLinkForm userId={7} isAdmin={isAdmin} />);

    expect(await screen.findByText(/This binding is not in effect now/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove SSO link" })).toBeInTheDocument();
  });

  test("a binding in effect gets no such note", async () => {
    serve({ configuredIssuer: ISSUER, linkedIssuer: ISSUER, subject: "00u-subject" });
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    expect(await screen.findByText("Single sign-on")).toBeInTheDocument();
    expect(screen.queryByText(/This binding is not in effect now/)).not.toBeInTheDocument();
  });

  test("a binding at the configured issuer needs an edit before it can be saved", async () => {
    serve({ configuredIssuer: ISSUER, linkedIssuer: ISSUER, subject: "00u-subject" });
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    expect(await screen.findByRole("button", { name: "Save SSO link" })).toBeDisabled();
  });

  test.each([
    ["sso-disabled", "Single sign-on is not enabled on this deployment"],
    ["sso-ineligible", "Only regular users can be linked"],
    ["sso-identity-taken", "already linked to another account"],
    ["something-else", "The SSO link could not be saved"],
  ])("a 409 of type %s gets its own wording", async (slug, wording) => {
    serve(
      { configuredIssuer: ISSUER, linkedIssuer: null, subject: null },
      jsonResponse(409, { type: `urn:astrolabe:problem:${slug}`, title: "Conflict", status: 409 }),
    );
    const user = userEvent.setup();
    renderWithProviders(<UserSsoLinkForm userId={7} />);

    await user.type(await screen.findByLabelText("Provider subject"), "00u-new");
    await user.click(screen.getByRole("button", { name: "Save SSO link" }));

    expect(await screen.findByText(new RegExp(wording))).toBeInTheDocument();
  });
});
