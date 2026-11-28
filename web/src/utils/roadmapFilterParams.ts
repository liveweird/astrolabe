import { idOf } from "./deviationFilters";
import type { RoadmapFilters } from "./roadmapRows";

/** The Roadmap's whole filter state: the seven filters and the program pick (the ids of the picked programs; empty = every program). */
export type RoadmapFilterState = { filters: RoadmapFilters; pick: number[] };

/** What a link may name: any of the filters and the pick (an unnamed one is off). */
export type RoadmapFilterLink = { filters?: Partial<RoadmapFilters>; pick?: readonly number[] };

/** The eight parameter names, in the order they are written (`poolId` last: every address written before the pool filter reads and writes as before). */
const NAMES = ["programId", "workStreamId", "teamId", "ownerPersonId", "flagged", "severity", "unranked", "poolId"] as const;

/** A flag severity a URL may name (the exact words; anything else is dropped). */
const severityOf = (value: string | null): RoadmapFilters["severity"] => (value === "WARNING" || value === "INFO" ? value : null);

/** More programs than this in one URL are cut (the plan has about twenty). */
const MAX_PICK = 100;

/** True when the URL names any of the eight filter parameters (even a malformed one): such a URL is taken as written, a bare one is not. */
export function hasRoadmapFilterParams(params: URLSearchParams): boolean {
  return NAMES.some((name) => params.has(name));
}

/** True when the URL names a filter only the Prioritization mode reads (everything but `programId`, which the overview reads too): an old link that did. */
export function hasPrioritizationOnlyParams(params: URLSearchParams): boolean {
  return NAMES.some((name) => name !== "programId" && params.has(name));
}

/** The program pick a URL names (the Roadmap's and the Programs page's alike): a repeated `programId`, malformed values dropped, de-duplicated, ascending, at most 100. */
export function parseProgramPick(params: URLSearchParams): number[] {
  return [...new Set(params.getAll("programId").map(idOf).filter((id): id is number => id !== undefined))].sort((a, b) => a - b).slice(0, MAX_PICK);
}

/** The canonical pick: de-duplicated, ascending, at most 100 (the one spelling both pages write). */
const canonicalPick = (pick: readonly number[]): number[] => [...new Set(pick)].sort((a, b) => a - b).slice(0, MAX_PICK);

/** The URL's search with its `programId` parameters replaced by the canonical `pick` (none when empty); every other parameter is kept. */
export function withProgramPick(current: URLSearchParams, pick: readonly number[]): URLSearchParams {
  const next = new URLSearchParams(current);
  next.delete("programId");
  for (const id of canonicalPick(pick)) next.append("programId", String(id));
  return next;
}

/**
 * The filter state a URL names: every malformed value is dropped (a stale link never breaks the page), `flagged` and `unranked` are a state only as the exact
 * word `true`, `severity` only as `WARNING` or `INFO`, a repeated `programId` is the pick ({@link parseProgramPick}). Anything the URL does not name is off.
 */
export function parseRoadmapFilter(params: URLSearchParams): RoadmapFilterState {
  const pick = parseProgramPick(params);
  return {
    filters: {
      workStreamId: idOf(params.get("workStreamId")) ?? null,
      teamId: idOf(params.get("teamId")) ?? null,
      ownerPersonId: idOf(params.get("ownerPersonId")) ?? null,
      flaggedOnly: params.get("flagged") === "true",
      severity: severityOf(params.get("severity")),
      unrankedOnly: params.get("unranked") === "true",
      poolId: idOf(params.get("poolId")) ?? null,
    },
    pick,
  };
}

/** The state as URL parameters (only the set ones, in one stable order), the inverse of {@link parseRoadmapFilter}; empty when nothing is set. */
export function roadmapFilterParams({ filters, pick }: RoadmapFilterLink): URLSearchParams {
  const params = new URLSearchParams();
  for (const id of canonicalPick(pick ?? [])) params.append("programId", String(id));
  if (filters?.workStreamId != null) params.set("workStreamId", String(filters.workStreamId));
  if (filters?.teamId != null) params.set("teamId", String(filters.teamId));
  if (filters?.ownerPersonId != null) params.set("ownerPersonId", String(filters.ownerPersonId));
  if (filters?.flaggedOnly === true) params.set("flagged", "true");
  if (filters?.severity != null) params.set("severity", filters.severity);
  if (filters?.unrankedOnly === true) params.set("unranked", "true");
  if (filters?.poolId != null) params.set("poolId", String(filters.poolId));
  return params;
}

/** The URL's search with its eight filter parameters replaced by `state`'s; a foreign parameter is kept. */
export function withRoadmapFilterParams(current: URLSearchParams, state: RoadmapFilterLink): URLSearchParams {
  const next = new URLSearchParams(current);
  for (const name of NAMES) next.delete(name);
  for (const [name, value] of roadmapFilterParams(state)) next.append(name, value);
  return next;
}

/** True when the state narrows nothing (a bare URL says exactly this). */
export function isRoadmapFilterEmpty({ filters, pick }: RoadmapFilterState): boolean {
  return roadmapFilterParams({ filters, pick }).size === 0;
}
