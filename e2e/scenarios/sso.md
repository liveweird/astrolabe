# Optional Okta sign-in

- **Spec** [sso.spec.ts](../tests/sso.spec.ts)
- **Actors** A seeded administrator and a throwaway regular user.
- **Owns** The throwaway user and its single sign-on binding. The test removes the user through the API.

## Scenario: an explicitly linked Okta identity signs in at the requested page

1. The administrator creates a regular password account and binds its exact test identity provider subject.
2. The user opens a protected Teams URL with a query and fragment, chooses Okta, and enters the bound subject at the stub provider.
   - *Expected* Astrolabe signs in as the linked user and restores the entire Teams URL.
3. The user signs out of Astrolabe. The administrator removes the binding. The user tries the same Okta identity again.
   - *Expected* Astrolabe refuses the identity and returns to a usable login page.
4. The user signs in with the local password.
   - *Expected* The original account still works.
