// The RFC 7807 `type` URNs the server answers with (`documentation.yaml`, one `urn:astrolabe:problem:<slug>` per problem): spelled out ONCE here, so a client
// predicate (`isStaleRevision`, `isAlreadyBound`, ...) and a table keyed by type never carry their own copy of a slug.

const urn = <Slug extends string>(slug: Slug) => `urn:astrolabe:problem:${slug}` as const;

export const PROBLEM_TYPE = {
  /** A write whose `expectedRevision` is behind the plan's (a ranking, an order, a milestone move, an outline). */
  staleRevision: urn("stale-revision"),
  /** A batch accept or a saved proposal whose team scope changed since the proposal was made. */
  staleScope: urn("stale-scope"),
  /** An acknowledge whose deviations are not the ones the client read (or there are none). */
  staleDeviations: urn("stale-deviations"),
  /** An outline apply whose confirmed preview no longer matches the plan. */
  staleOutlinePreview: urn("stale-outline-preview"),
  /** An outline apply whose draft still has blockers. */
  outlineNotReady: urn("outline-not-ready"),
  /** A link that would close a dependency cycle (the `cycle` member then names the path). */
  dependencyCycle: urn("dependency-cycle"),
  /** A bind whose target is taken (1:1 both ways, a Jira binding or a Flow team link). */
  alreadyBound: urn("already-bound"),
  /** A claim while a run of the same connection and kind is unfinished. */
  runInProgress: urn("run-in-progress"),
  /** A `500` for a statement the database cancelled at its time limit. */
  databaseTimeout: urn("database-timeout"),
  /** A `503` for a cross-team schedule computation (the run, the accept's look-again, a proposal save) when every server permit is taken; carries `Retry-After`. */
  scheduleBusy: urn("schedule-busy"),
  /** The last active administrator would be demoted or deleted. */
  lastAdmin: urn("last-admin"),
  /** The self password change's `429` lock after repeated wrong current passwords (the rate bucket's 429 is `about:blank`). */
  passwordChangeLocked: urn("password-change-locked"),
  /** `PUT /users/{id}/sso`: single sign-on is not enabled on this deployment. */
  ssoDisabled: urn("sso-disabled"),
  /** `PUT /users/{id}/sso`: the account is not a regular user (an administrator cannot be linked). */
  ssoIneligible: urn("sso-ineligible"),
  /** `PUT /users/{id}/sso`: the identity is already linked to another active account. */
  ssoIdentityTaken: urn("sso-identity-taken"),
  personEmailTaken: urn("person-email-taken"),
  personLoginTaken: urn("person-login-taken"),
  capacityPoolNameTaken: urn("capacity-pool-name-taken"),
  capacityPoolLimit: urn("capacity-pool-limit"),
  capacityPoolInUse: urn("capacity-pool-in-use"),
  capacityPoolDefault: urn("capacity-pool-default"),
  baselineLimit: urn("baseline-limit"),
  /** A view's `?baseline=` naming a baseline that is unknown or deleted (a `400`). */
  unknownBaseline: urn("unknown-baseline"),
  /** No Test connection has stored a discovery yet. */
  jiraNotDiscovered: urn("jira-not-discovered"),
  /** The stored token cannot be decrypted (a changed `DATA_ENCRYPTION_KEY`). */
  jiraTokenUnreadable: urn("jira-token-unreadable"),
  /** The connection's mapping no longer fits the site. */
  jiraMappingInvalid: urn("jira-mapping-invalid"),
  /** A rooted import's linked node cannot be read from. */
  jiraRootUnusable: urn("jira-root-unusable"),
} as const;
