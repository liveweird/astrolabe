# Optional Okta sign-in

- **Spec** [sso.spec.ts](../tests/sso.spec.ts)
- **Actors** A seeded administrator and a throwaway regular user.
- **Owns** The throwaway user and its single sign-on binding. The test removes the user through the API.

## Scenario: an explicitly linked Okta identity signs in at the requested page

1. The administrator creates a regular password account and binds its exact test identity provider subject.
   - *Expected* The account's correct password is now refused at sign-in (`401`, like an unknown email): a linked account is Okta-only.
2. The user opens a protected Teams URL with a query and fragment, chooses Okta, and enters the bound subject at the stub provider.
   - *Expected* Astrolabe signs in as the linked user and restores the entire Teams URL.
3. The user signs out of Astrolabe. The administrator removes the binding. The user tries the same Okta identity again.
   - *Expected* Astrolabe refuses the identity and returns to a usable login page.
4. The user signs in with the local password.
   - *Expected* Unlinking restored the password door, and the original account works.

## Run against the disposable provider

The provider and app share a network namespace so the app and browser can both reach the issuer at `http://127.0.0.1:18098`.
From the repository root, start the isolated development stack and run the test.

```bash
docker compose -p astrolabe-sso -f docker-compose.yaml -f e2e/compose.sso.yaml up -d --build --wait
cd e2e
E2E_SSO=1 E2E_BASE_URL=http://localhost:18086 E2E_MAILPIT_URL=http://localhost:18029 \
  E2E_JIRA_STUB_URL=http://localhost:18096 E2E_FLOW_STUB_URL=http://localhost:18097 \
  npm test -- sso.spec.ts
```

From the repository root, remove the disposable stack with `docker compose -p astrolabe-sso -f docker-compose.yaml -f e2e/compose.sso.yaml down --volumes`.

The nightly `e2e.yml` does the same after the main run, in its steps "Start the SSO stack" and "Run SSO E2E" (host ports 18086, 18029, 18096 and 18097); the spec skips on any other stack because `E2E_SSO` is unset.
