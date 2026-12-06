import { apiAsAdmin, expect, loginViaForm, signOut, test, uniqueText } from "./helpers";

test("an explicitly linked Okta identity signs in at the requested page", async ({ page }) => {
  test.skip(process.env.E2E_SSO !== "1", "Needs the disposable SSO stack and E2E_SSO=1: see e2e/scenarios/sso.md (Run against the disposable provider)");
  const { api } = await apiAsAdmin();
  const subject = uniqueText("e2e-okta");
  const email = `${subject}@astrolabe.local`;
  const password = `${subject}-password`;
  let userPath: string | undefined;
  try {
    const created = await api.post("/api/v1/users", { data: { name: subject, email, password } });
    expect(created.status()).toBe(201);
    const { id } = (await created.json()) as { id: number };
    userPath = `/api/v1/users/${id}`;
    expect((await api.put(`${userPath}/sso`, { data: { subject } })).status()).toBe(204);

    // A linked account is Okta-only: the right password is refused with the same 401 an unknown email gets.
    expect((await page.request.post("/api/v1/login", { data: { email, password } })).status()).toBe(401);

    await page.goto("/teams?source=sso#directory");
    await page.getByRole("button", { name: "Sign in with Okta" }).click();
    await expect(page.getByRole("heading", { name: "Stub identity provider" })).toBeVisible();
    await page.getByRole("textbox", { name: "Subject" }).fill(subject);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/teams\?source=sso#directory$/);
    await expect(page.getByRole("heading", { name: "Teams", exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem("astrolabe.auth.userId"))).toBe(String(id));

    await signOut(page);
    await expect(page).toHaveURL(/\/login$/);
    expect((await api.put(`${userPath}/sso`, { data: { subject: null } })).status()).toBe(204);
    await page.getByRole("button", { name: "Sign in with Okta" }).click();
    await page.getByRole("textbox", { name: "Subject" }).fill(subject);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert")).toContainText("This account is not allowed to sign in with this provider.");
    await expect(page).toHaveURL(/\/login$/);
    await loginViaForm(page, email, password);
  } finally {
    try {
      if (userPath) expect((await api.delete(userPath)).status()).toBe(204);
    } finally {
      await api.dispose();
    }
  }
});
