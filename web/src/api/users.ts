// users API (`/api/v1/users`) — the ADMIN management surface plus the self password change.
// Thin endpoint wrappers: transport (authedFetch/ApiError) in ./http, types from ./schema.

import { ApiError, buildQuery, jsonRequest, voidRequest } from "./http";
import type { components, paths } from "./schema";
import { PROBLEM_TYPE } from "./problemTypes";

export type UserPage =
  paths["/api/v1/users"]["get"]["responses"]["200"]["content"]["application/json"];
export type UserResponse =
  paths["/api/v1/users/{id}"]["get"]["responses"]["200"]["content"]["application/json"];
type UserCreateBody =
  paths["/api/v1/users"]["post"]["requestBody"]["content"]["application/json"];
type UserUpdateBody =
  paths["/api/v1/users/{id}"]["put"]["requestBody"]["content"]["application/json"];
type PasswordUpdateBody =
  paths["/api/v1/users/{id}/password"]["put"]["requestBody"]["content"]["application/json"];
type FeaturesUpdateBody =
  paths["/api/v1/users/{id}/features"]["put"]["requestBody"]["content"]["application/json"];
export type Feature = FeaturesUpdateBody["disabledFeatures"][number];
type PermissionsUpdateBody =
  paths["/api/v1/users/{id}/permissions"]["put"]["requestBody"]["content"]["application/json"];
export type Permission = PermissionsUpdateBody["permissions"][number];
type UserSsoBinding = components["schemas"]["UserSsoBinding"];
type UserSsoBindingRequest = components["schemas"]["UserSsoBindingRequest"];
/**
 * The i18n keys of every permission the server knows. `satisfies Record<Permission, …>` makes it exhaustive: a new
 * spec `Permission` value is a compile error here until it has its label and hint.
 */
export const PERMISSION_TEXT = {
  ROADMAP_EDITOR: { label: "common.permission.ROADMAP_EDITOR", hint: "common.permissionHint.ROADMAP_EDITOR" },
} as const satisfies Record<Permission, { label: string; hint: string }>;
/** The permissions the editor lists, in display order — derived from [PERMISSION_TEXT], so it cannot lag the spec. */
export const PERMISSIONS = Object.keys(PERMISSION_TEXT) as Permission[];

type UserListQuery = {
  page: number;
  pageSize: number;
  sort?: string;
  name?: string;
  email?: string;
  role?: string;
  /** Feature-flag state filter — the pair must travel together (the server 400s a lone half). */
  feature?: Feature;
  featureEnabled?: boolean;
  /** Equality filter on the single sign-on link (`true` = linked, `false` = not); omitted = no filter. */
  ssoLinked?: boolean;
};



/** A 429 telling the self password change is locked (the type, never the prose, tells it from the rate bucket's 429). */
export function isPasswordChangeLocked(err: unknown): boolean {
  return err instanceof ApiError && err.type === PROBLEM_TYPE.passwordChangeLocked;
}

/** A 409 telling the last active administrator cannot be demoted or deleted. */
export function isLastAdminConflict(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.type === PROBLEM_TYPE.lastAdmin;
}

/** The i18n key wording one `409` of `PUT /users/{id}/sso`, by its problem `type` (never the prose); the generic one for any other 409. */
export function ssoLinkConflictKey(err: unknown) {
  switch (err instanceof ApiError ? err.type : undefined) {
    case PROBLEM_TYPE.ssoDisabled:
      return "users.ssoDisabledConflict";
    case PROBLEM_TYPE.ssoIneligible:
      return "users.ssoIneligibleConflict";
    case PROBLEM_TYPE.ssoIdentityTaken:
      return "users.ssoIdentityTakenConflict";
    default:
      return "users.ssoSaveConflict";
  }
}

export async function listUsers(q: UserListQuery): Promise<UserPage> {
  const params = buildQuery({
    page: q.page,
    pageSize: q.pageSize,
    sort: q.sort,
    name: q.name,
    email: q.email,
    role: q.role,
    feature: q.feature,
    // buildQuery would keep `false` (deliberately) — but here false must be SENT too, and
    // undefined omitted, which is exactly its default behavior.
    featureEnabled: q.featureEnabled,
    ssoLinked: q.ssoLinked,
  });
  return jsonRequest<UserPage>(`/api/v1/users?${params}`);
}

export async function getUser(id: number): Promise<UserResponse> {
  return jsonRequest<UserResponse>(`/api/v1/users/${id}`);
}

export async function getUserSso(id: number): Promise<UserSsoBinding> {
  return jsonRequest<UserSsoBinding>(`/api/v1/users/${id}/sso`);
}

export async function setUserSso(id: number, subject: string | null): Promise<void> {
  const body: UserSsoBindingRequest = { subject };
  await voidRequest(`/api/v1/users/${id}/sso`, { method: "PUT", body: JSON.stringify(body) });
}

export async function createUser(req: UserCreateBody): Promise<UserResponse> {
  return jsonRequest<UserResponse>("/api/v1/users", {
    method: "POST",
    body: JSON.stringify(req),
  });
}

export async function updateUser(id: number, body: UserUpdateBody): Promise<void> {
  await voidRequest(`/api/v1/users/${id}`, { method: "PUT", body: JSON.stringify(body) });
}

export async function deleteUser(id: number): Promise<void> {
  await voidRequest(`/api/v1/users/${id}`, { method: "DELETE" });
}

/** Wholesale-replace the user's disabled-feature set (ADMIN only). */
export async function updateUserFeatures(id: number, disabledFeatures: Feature[]): Promise<void> {
  const body: FeaturesUpdateBody = { disabledFeatures };
  return voidRequest(`/api/v1/users/${id}/features`, { method: "PUT", body: JSON.stringify(body) });
}

/** Wholesale-replace the user's granted-permission set (ADMIN only; read per request server-side, not a token claim). */
export async function updateUserPermissions(id: number, permissions: Permission[]): Promise<void> {
  const body: PermissionsUpdateBody = { permissions };
  return voidRequest(`/api/v1/users/${id}/permissions`, { method: "PUT", body: JSON.stringify(body) });
}

/** The ONE synced per-user language — the header switcher's fire-and-forget save. */
export async function setUserLanguage(id: number, language: string): Promise<void> {
  await voidRequest(`/api/v1/users/${id}/language`, {
    method: "PUT",
    body: JSON.stringify({ language }),
  });
}

export async function changeUserPassword(id: number, body: PasswordUpdateBody): Promise<void> {
  await voidRequest(`/api/v1/users/${id}/password`, { method: "PUT", body: JSON.stringify(body) });
}
