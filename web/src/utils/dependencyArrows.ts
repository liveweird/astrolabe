import type { DependencyEndpoint, DependencyType, ProjectDependency } from "../api/dependencies";
import type { BarId, TimelineArrowData } from "./timelineModel";

/**
 * The view-independent part of turning a view's `dependencies[]` into Timeline arrows and conflict counts (the project view's and the
 * team view's share it). Pure: the checks (`status`, shortfall, dates) are the SERVER's and are only read here. A page decides which
 * row/bar an endpoint is drawn on (`rowOf`/`barOf`); an endpoint it answers `null` for has no bar on that timeline.
 */

/** Dependency type to the bar edges its arrow joins: the predecessor's, then the successor's. */
export const EDGES: Record<DependencyType, readonly ["START" | "END", "START" | "END"]> = {
  FS: ["END", "START"],
  SS: ["START", "START"],
  FF: ["END", "END"],
  SF: ["START", "END"],
};

/** A ghost row's id (and its one bar's): another project's milestone or another project - on the project page and, with the critical chain (1.27), on the team page. */
export const ghostRowId = (endpoint: { kind: string; id: number }): string => (endpoint.kind === "MILESTONE" ? `ghost:m:${endpoint.id}` : `ghost:p:${endpoint.id}`);

/** How many links are violated: the "N conflicts" badge. */
export function conflictCountOf(dependencies: readonly ProjectDependency[]): number {
  return dependencies.filter((dependency) => dependency.check.status === "VIOLATED").length;
}

/** Violated links per bar, counting a link on both of its ends when both are bars of this timeline — the bar's accessible name says so. */
export function conflictsByBarFor(dependencies: readonly ProjectDependency[], barOf: (endpoint: DependencyEndpoint) => BarId | null): Map<BarId, number> {
  const counts = new Map<BarId, number>();
  for (const dependency of dependencies) {
    if (dependency.check.status !== "VIOLATED") continue;
    for (const endpoint of [dependency.predecessor, dependency.successor]) {
      const bar = barOf(endpoint);
      if (bar !== null) counts.set(bar, (counts.get(bar) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * One arrow per link that has dates on both ends (an UNSCHEDULED link has no bar to point at) and a row on this timeline for both
 * ends (`rowOf`: a row's id, which is also its one bar's id; `null` = not on this timeline, so the arrow is left out). The
 * Timeline itself still skips an arrow whose row it does not mount, so a link to a tray milestone is simply not drawn.
 */
export function arrowSpecsFor(dependencies: readonly ProjectDependency[], rowOf: (endpoint: DependencyEndpoint) => BarId | null): TimelineArrowData[] {
  const specs: TimelineArrowData[] = [];
  for (const dependency of dependencies) {
    if (dependency.check.status === "UNSCHEDULED") continue;
    const from = rowOf(dependency.predecessor);
    const to = rowOf(dependency.successor);
    if (from === null || to === null) continue;
    const [fromKind, toKind] = EDGES[dependency.type];
    specs.push({
      id: dependency.id,
      from: { row: from, bar: from, kind: fromKind },
      to: { row: to, bar: to, kind: toKind },
      violated: dependency.check.status === "VIOLATED",
      label: `${dependency.predecessor.name} → ${dependency.successor.name}, ${dependency.type}`,
    });
  }
  return specs;
}

/**
 * The critical-path flag (v0.7, the team page since 1.7): `specs` with `critical: true` on every arrow whose link the server marked `critical`; any other arrow
 * is returned as it came. `also` (2.9.0) is the ids of further links drawn heavy: the `dependencies[]` rows on the way to a driven project's end (`heavyIds`), whose own `critical` is false.
 * A page calls it only while its critical-path toggle is on, so off no arrow carries the flag.
 */
export function markCriticalArrows(specs: readonly TimelineArrowData[], dependencies: readonly ProjectDependency[], also: ReadonlySet<number> = new Set()): TimelineArrowData[] {
  const criticalIds = new Set(dependencies.filter((dependency) => dependency.critical).map((dependency) => dependency.id));
  return specs.map((spec) => (criticalIds.has(spec.id as number) || also.has(spec.id as number) ? { ...spec, critical: true } : spec));
}
