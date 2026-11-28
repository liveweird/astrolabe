// Capacity pools API (`/api/v1/capacity-pools`, V36) — the global, ADMIN-curated registry of the named shares a team's capacity is split into
// (Product, Maintenance, ...). Every authenticated user reads it (the pool pickers, the pages that name a pool); ADMIN writes. Thin endpoint
// wrappers: transport (authedFetch/ApiError) in ./http, types from ./schema.

import { ApiError, jsonRequest, voidRequest } from "./http";
import type { components } from "./schema";

type Schemas = components["schemas"];

export type CapacityPool = Schemas["CapacityPoolResponse"];
export type CapacityPoolBody = Schemas["CapacityPoolCreateRequest"] & Schemas["CapacityPoolUpdateRequest"];

/** The RFC 7807 `type` of the 409 when an active pool already has this name (case-insensitively). */
const NAME_TAKEN_TYPE = "urn:astrolabe:problem:capacity-pool-name-taken";
/** … of the 409 when 20 active pools exist (the cap). */
const LIMIT_TYPE = "urn:astrolabe:problem:capacity-pool-limit";
/** … of the 409 when a delete meets a project, a milestone override or a capacity period that still names the pool. */
const IN_USE_TYPE = "urn:astrolabe:problem:capacity-pool-in-use";
/** … of the 409 when a delete meets the default pool. */
const DEFAULT_TYPE = "urn:astrolabe:problem:capacity-pool-default";

/** A 409 telling an active pool already has this name. */
export function isCapacityPoolNameTaken(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.type === NAME_TAKEN_TYPE;
}

/** A 409 telling the registry is at its cap of 20 active pools. */
export function isCapacityPoolLimit(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.type === LIMIT_TYPE;
}

/** A 409 telling the pool is still named by an active project, milestone override or capacity period. */
export function isCapacityPoolInUse(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.type === IN_USE_TYPE;
}

/** A 409 telling the pool is the default (make another pool the default first). */
export function isCapacityPoolDefault(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409 && err.type === DEFAULT_TYPE;
}

/** What still names a pool: the three counts of the in-use 409's `detail`. */
export type CapacityPoolUsage = { projects: number; milestones: number; periods: number };

/**
 * The counts the server's in-use sentence carries ("… in use by 2 project(s), 1 milestone override(s) and 0 capacity period(s)"), read out so the
 * page can say them in the viewer's language; null when the answer is not that 409 or the sentence is not that shape (the page then says it
 * without numbers).
 */
export function capacityPoolUsage(err: unknown): CapacityPoolUsage | null {
  if (!isCapacityPoolInUse(err)) return null;
  // The sentence holds exactly three numbers, in the order projects, milestone overrides, capacity periods.
  const counts = ((err as ApiError).detail ?? "").match(/\d+/g)?.map(Number) ?? [];
  return counts.length === 3 ? { projects: counts[0], milestones: counts[1], periods: counts[2] } : null;
}

/** The active pools by name, then id: unpaged (a bounded, ADMIN-curated set, at most 20). */
export async function listCapacityPools(): Promise<CapacityPool[]> {
  return (await jsonRequest<Schemas["CapacityPoolList"]>("/api/v1/capacity-pools")).items;
}

/** ADMIN only; never the default pool. `409` for a taken name or the cap. */
export async function createCapacityPool(body: CapacityPoolBody): Promise<CapacityPool> {
  return jsonRequest<CapacityPool>("/api/v1/capacity-pools", { method: "POST", body: JSON.stringify(body) });
}

/** ADMIN only; a full replace of the name and the description (`204`); the default flag moves only through {@link makeCapacityPoolDefault}. */
export async function updateCapacityPool(id: number, body: CapacityPoolBody): Promise<void> {
  await voidRequest(`/api/v1/capacity-pools/${id}`, { method: "PUT", body: JSON.stringify(body) });
}

/** ADMIN only; `409` for the default pool and for a pool something still names. */
export async function deleteCapacityPool(id: number): Promise<void> {
  await voidRequest(`/api/v1/capacity-pools/${id}`, { method: "DELETE" });
}

/** ADMIN only; idempotent (`204`): the flag moves to this pool in one transaction. */
export async function makeCapacityPoolDefault(id: number): Promise<void> {
  await voidRequest(`/api/v1/capacity-pools/${id}/default`, { method: "PUT" });
}
