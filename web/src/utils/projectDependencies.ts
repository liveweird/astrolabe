import type { DependencyEndpoint, EndpointKind, ProjectDependency } from "../api/dependencies";
import type { ProjectView, UpstreamEntity } from "../api/milestones";
import { arrowSpecsFor, conflictCountOf, conflictsByBarFor, ghostRowId, markCriticalArrows } from "./dependencyArrows";
import { heavyIds, shownChain } from "./drivenChain";
import { chainArrowSpecs } from "./teamChain";
import type { BarId, TimelineArrowData } from "./timelineModel";

/**
 * The project view's dependencies adapted to the Timeline (`.claude/docs/timeline.md` "Arrows"): which external endpoints become
 * ghost rows, whether the project gets its summary row, and the arrows between rows. Pure: it only arranges what the server
 * resolved — the checks (`status`, shortfall, dates) are the server's, never recomputed here.
 */

/** The summary row's id (and its one bar's): the project itself as an endpoint. Strings never collide with the milestones' numeric ids. */
export const projectRowId = (projectId: number): string => `project:${projectId}`;

const isOwnProject = (endpoint: DependencyEndpoint, view: ProjectView) => endpoint.kind === "PROJECT" && endpoint.id === view.project.id;
const isOwnMilestone = (endpoint: DependencyEndpoint, view: ProjectView) => endpoint.kind === "MILESTONE" && endpoint.projectId === view.project.id;
const isExternal = (endpoint: DependencyEndpoint, view: ProjectView) => endpoint.projectId !== view.project.id;

const ends = (dependency: ProjectDependency) => [dependency.predecessor, dependency.successor];

const byText = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);

/** Ghost order: start, end, name (case-insensitive), kind, id. */
const byGhostOrder = (a: DependencyEndpoint, b: DependencyEndpoint) =>
  byText(a.startDate ?? "", b.startDate ?? "") ||
  byText(a.endDate ?? "", b.endDate ?? "") ||
  byText(a.name.toLowerCase(), b.name.toLowerCase()) ||
  byText(a.kind, b.kind) ||
  a.id - b.id;

/** The distinct endpoints of other projects that have dates (a project's dates are its derived span), by start, end, name (case-insensitive), kind, id. */
function ghostEndpoints(view: ProjectView): DependencyEndpoint[] {
  const byRow = new Map<string, DependencyEndpoint>();
  for (const endpoint of view.dependencies.flatMap(ends)) {
    if (isExternal(endpoint, view) && endpoint.startDate !== null && endpoint.endDate !== null) byRow.set(ghostRowId(endpoint), endpoint);
  }
  return [...byRow.values()].sort(byGhostOrder);
}

/** What the page's ghost rows are: `endpoints` in row order, and `rowOf` = the row an entity is drawn on (`null` when it has none: not a neighbour, not a drawn chain member). */
export type GhostRows = { endpoints: DependencyEndpoint[]; rowOf: (end: { kind: string; id: number }) => string | null };

const spanKey = (end: DependencyEndpoint) => `${end.projectId}|${end.startDate}|${end.endDate}`;

/**
 * The ghost rows (2.4.0). Off (`chain` false): the direct neighbours, as ever. With the critical-path toggle on: the neighbours PLUS every member of the view's whole
 * critical chain, one row per kind + id, in ONE group by start, end, name. A project a chain link names and its milestones that span the very same days (the one that
 * ends its span, alone on it, or all of them) are ONE row: the row that stands is a neighbour's (a row that exists with the toggle off never goes away: the project's,
 * else the milestone's), else the PROJECT's (the entity a link names, its name leads to the project page); the others resolve to it in `rowOf`, so a link on either
 * lands on that row (same days, same edges). Two milestones on the same days with no project beside them are two rows. The chain's members are the block's AND the way toward a driven project's
 * end (2.9.0, `shownChain`: one row per kind + id, so a member on both is one row).
 */
export function ghostRows(view: ProjectView, chain: boolean): GhostRows {
  const neighbours = ghostEndpoints(view);
  const neighbourIds = new Set(neighbours.map(ghostRowId));
  // A member of this very project is never a ghost row (the server lists none: its own milestones are rows and it has no row for itself here); dropped defensively.
  const members = chain ? (shownChain(view.criticalChain)?.members ?? []).filter((member) => member.projectId !== view.project.id && !neighbourIds.has(ghostRowId(member))) : [];
  const groups = new Map<string, DependencyEndpoint[]>();
  for (const end of [...neighbours, ...members]) {
    const group = groups.get(spanKey(end));
    if (group === undefined) groups.set(spanKey(end), [end]);
    else group.push(end);
  }
  const stands = new Map<string, string>();
  for (const group of groups.values()) {
    if (!group.some((end) => end.kind === "PROJECT")) continue;
    const isNeighbour = (end: DependencyEndpoint) => neighbourIds.has(ghostRowId(end));
    const host = group.find((end) => isNeighbour(end) && end.kind === "PROJECT") ?? group.find(isNeighbour) ?? group.find((end) => end.kind === "PROJECT");
    if (host === undefined) continue;
    for (const end of group) if (end !== host && !isNeighbour(end)) stands.set(ghostRowId(end), ghostRowId(host));
  }
  const endpoints = [...neighbours, ...members.filter((member) => !stands.has(ghostRowId(member)))].sort(byGhostOrder);
  const rowIds = new Set(endpoints.map(ghostRowId));
  return { endpoints, rowOf: (end) => stands.get(ghostRowId(end)) ?? (rowIds.has(ghostRowId(end)) ? ghostRowId(end) : null) };
}

/** The summary row exists only while the project ITSELF is an endpoint of at least one link (v0.6's project rows will make it unconditional). */
export function summaryRowNeeded(view: ProjectView): boolean {
  return view.dependencies.some((dependency) => ends(dependency).some((endpoint) => isOwnProject(endpoint, view)));
}

/** How many links are violated: the "N conflicts" badge. */
export const conflictCount = (view: ProjectView): number => conflictCountOf(view.dependencies);

/** Violated links per own bar (an own milestone's id, or the summary row's id), counting a link on both of its own ends — the bar's accessible name says so. */
export const conflictsByBar = (view: ProjectView): Map<BarId, number> =>
  conflictsByBarFor(view.dependencies, (endpoint) => (isOwnProject(endpoint, view) ? projectRowId(view.project.id) : isOwnMilestone(endpoint, view) ? endpoint.id : null));

/** How many active links end on a milestone of this project (either end): what its delete takes with it. */
export function linksOfMilestone(view: ProjectView, milestoneId: number): number {
  return view.dependencies.filter((dependency) => ends(dependency).some((endpoint) => isOwnMilestone(endpoint, view) && endpoint.id === milestoneId)).length;
}

/** The row and bar (one and the same id for the synthetic rows) an endpoint is drawn on; a milestone of this project is its own row. */
function barOf(endpoint: DependencyEndpoint, view: ProjectView): BarId {
  if (isOwnProject(endpoint, view)) return projectRowId(view.project.id);
  return isOwnMilestone(endpoint, view) ? endpoint.id : ghostRowId(endpoint);
}

/**
 * One arrow per link that has dates on both ends (an UNSCHEDULED link has no bar to point at). The Timeline skips an arrow whose row
 * or bar it does not have (a tray milestone's, a project with no span), so a link to one is simply not drawn. `critical` (the page's
 * critical-path toggle) flags the arrows of the links the server marked `critical`, the `dependencies[]` rows on the way to a driven project's end (`heavyIds`, 2.9.0)
 * and adds the whole chain's own links
 * (`criticalChain.links` and the way's, all critical, between two ghost rows, none on a row of its own); off, no arrow carries the flag and the chain adds none.
 */
export function arrowSpecs(view: ProjectView, critical = false, rows: GhostRows = ghostRows(view, critical)): TimelineArrowData[] {
  const specs = arrowSpecsFor(view.dependencies, (endpoint) => barOf(endpoint, view));
  if (!critical) return specs;
  const shown = shownChain(view.criticalChain);
  const chain = shown === undefined ? [] : chainArrowSpecs(shown, (end) => rows.rowOf(end)).filter((spec) => spec.from.row !== spec.to.row);
  return [...markCriticalArrows(specs, view.dependencies, heavyIds(view.criticalChain)), ...chain];
}

// ---- the critical path (v0.7): what `view.criticalPath.upstream` means for the rows and the Critical chain list ----

/** An entity's identity across the view's lists (a link end, an upstream entry): its kind and id. */
const entityKey = (entity: { kind: EndpointKind; id: number }) => `${entity.kind}:${entity.id}`;

/**
 * The server's upstream entries by kind + id: the lookup behind a ghost row's slack and emphasis (never by `hops`: a milestone of a project a link names is 1 hop, but only the project is a
 * ghost row).
 */
export const upstreamIndex = (view: ProjectView): ReadonlyMap<string, UpstreamEntity> => new Map(view.criticalPath.upstream.map((entry) => [entityKey(entry), entry]));

/** The upstream entry of a ghost endpoint, or undefined when it is downstream-only or unconnected to this project's end. */
export const upstreamOf = (index: ReadonlyMap<string, UpstreamEntity>, endpoint: DependencyEndpoint): UpstreamEntity | undefined => index.get(entityKey(endpoint));

/** Does a critical link end on the project ITSELF? The summary bar is then on the critical path. */
export const summaryCritical = (view: ProjectView): boolean =>
  view.dependencies.some((dependency) => dependency.critical && ends(dependency).some((endpoint) => isOwnProject(endpoint, view)));

/**
 * The Critical chain list: the server's `upstream` minus the entities already drawn as ghost rows (the neighbours and the chain's members, by kind + id; the
 * rows show their own slack), in the server's order, split into the chain (`critical`: what the timeline does not draw, normally nothing, e.g. the members past the
 * chain's cap) and the entries that have slack. The section exists only while the toggle is on, so the chain's rows are counted.
 */
export function chainEntries(view: ProjectView): { onChain: UpstreamEntity[]; withSlack: UpstreamEntity[] } {
  const { rowOf } = ghostRows(view, true);
  const listed = view.criticalPath.upstream.filter((entry) => rowOf(entry) === null);
  return { onChain: listed.filter((entry) => entry.critical), withSlack: listed.filter((entry) => !entry.critical) };
}
