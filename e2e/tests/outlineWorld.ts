// The outline worlds (`outline.spec.ts`, `accessibility-baselines.spec.ts`), seeded through the admin API: a project the OWNER login owns, a team, an optional
// READER login that owns nothing, milestones, and a draft outline written (and applied) through the API, so a test drives only what it is about.
import { randomUUID } from "node:crypto";
import type { APIRequestContext } from "@playwright/test";
import { apiAsAdmin, expect, uniqueText } from "./helpers";

export interface Account {
  email: string;
  password: string;
}

export interface OutlineWorld {
  api: APIRequestContext;
  /** Owns the project (the owner chain: edits and applies). */
  owner: Account;
  /** A regular login that owns nothing (reads only); present when asked for. */
  reader: Account | null;
  team: string;
  teamId: number;
  projectId: number;
  project: string;
}

type SeedPriority = "MUST" | "SHOULD" | "COULD";

/** One item of a seeded draft, in document order: `entry` names the list entry a leaf is assigned to (a milestone's or a new entry's name). */
interface SeedNode {
  name: string;
  level: number;
  estimateMd?: number;
  priority?: SeedPriority;
  entry?: string;
  wontDo?: boolean;
}

export interface SeedDraft {
  nodes: SeedNode[];
  /** New list entries (their team is the world's team). */
  newEntries?: string[];
  /** The linked entries to keep, by milestone name; every one by default (the rest become "not in the outline"). */
  keep?: string[];
}

interface ReadEntry {
  key: string;
  milestoneId: number | null;
  name: string | null;
  milestone: { name: string } | null;
}

interface ReadOutline {
  revision: number;
  entries: ReadEntry[];
  nodes: { key: string; level: number; name: string; estimateMd?: number | null; priority?: SeedPriority | null; entryKey?: string | null; wontDo?: boolean }[];
  preview: { hash: string; ready: boolean };
}

async function seed(api: APIRequestContext, path: string, data: object, tear: string, teardown: string[]): Promise<number> {
  const response = await api.post(path, { data });
  expect(response.status(), await response.text()).toBe(201);
  const id = ((await response.json()) as { id: number }).id;
  teardown.push(`${tear}/${id}`);
  return id;
}

async function seedUser(api: APIRequestContext, name: string, teardown: string[]): Promise<{ id: number; account: Account }> {
  const account = { email: `${name.toLowerCase()}@astrolabe.local`, password: randomUUID().replace(/-/g, "") };
  const id = await seed(api, "/api/v1/users", { name, email: account.email, password: account.password }, "/api/v1/users", teardown);
  return { id, account };
}

/**
 * The world: an OWNER login (its person owns the project), an optional READER login, a team, and a work stream, program and project below a login-less lead.
 * Every delete path is pushed to `teardown` the moment its row exists; the caller deletes them in REVERSE (the project first, the users last).
 * `prefix` names every row (`e2e-outline`, `e2e-axe-outline`).
 */
export async function seedOutlineWorld(prefix: string, teardown: string[], reader = false): Promise<OutlineWorld> {
  const { api } = await apiAsAdmin();
  const owner = await seedUser(api, uniqueText(`${prefix}-owner`), teardown);
  const readerUser = reader ? await seedUser(api, uniqueText(`${prefix}-reader`), teardown) : null;
  const lead = await seed(api, "/api/v1/people", { name: uniqueText(`${prefix}-lead`) }, "/api/v1/people", teardown);
  const ownerPerson = await seed(api, "/api/v1/people", { name: uniqueText(`${prefix}-ownerperson`), userId: owner.id }, "/api/v1/people", teardown);
  const team = uniqueText(`${prefix}-team`);
  const teamId = await seed(api, "/api/v1/teams", { name: team }, "/api/v1/teams", teardown);
  const streamId = await seed(api, "/api/v1/work-streams", { name: uniqueText(`${prefix}-stream`), ownerPersonId: lead, startDate: "2026-01-05" }, "/api/v1/work-streams", teardown);
  const programId = await seed(api, `/api/v1/work-streams/${streamId}/programs`, { name: uniqueText(`${prefix}-program`), ownerPersonId: lead }, "/api/v1/programs", teardown);
  const project = uniqueText(`${prefix}-project`);
  const projectId = await seed(api, `/api/v1/programs/${programId}/projects`, { name: project, ownerPersonId: ownerPerson }, "/api/v1/projects", teardown);
  return { api, owner: owner.account, reader: readerUser?.account ?? null, team, teamId, projectId, project };
}

/** A milestone of the world's team, unscheduled, or scheduled on `dates` (a schedule write with the project view's current revision). Answers its id. */
export async function addMilestone(world: OutlineWorld, name: string, estimateMd: number, dates?: [string, string]): Promise<number> {
  const created = await world.api.post(`/api/v1/projects/${world.projectId}/milestones`, { data: { name, teamId: world.teamId, estimateMd } });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { id: number }).id;
  if (dates !== undefined) {
    const view = (await (await world.api.get(`/api/v1/views/project/${world.projectId}`)).json()) as { revision: number };
    const placed = await world.api.put(`/api/v1/milestones/${id}/schedule`, { data: { expectedRevision: view.revision, startDate: dates[0], endDate: dates[1] } });
    expect(placed.status(), await placed.text()).toBe(200);
  }
  return id;
}

/** The project's outline as the server answers it now. */
export async function readOutline(world: OutlineWorld): Promise<ReadOutline> {
  const response = await world.api.get(`/api/v1/projects/${world.projectId}/outline`);
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as ReadOutline;
}

const labelOf = (entry: ReadEntry): string => entry.name ?? entry.milestone?.name ?? "";

/**
 * Writes the draft: the list is the project's linked entries (as read now; `keep` narrows it) plus the new ones; a node keeps the key an item of the same name
 * already has (so a later "Changes since" reads an edit, not a removal and an addition).
 */
export async function saveDraft(world: OutlineWorld, draft: SeedDraft): Promise<void> {
  const read = await readOutline(world);
  const kept = read.entries.filter((entry) => draft.keep === undefined || draft.keep.includes(labelOf(entry)));
  const created = (draft.newEntries ?? []).map((name) => ({ key: randomUUID(), name }));
  const entries = [
    ...kept.map((entry) => ({ key: entry.key, milestoneId: entry.milestoneId, name: entry.name })),
    ...created.map((entry) => ({ key: entry.key, name: entry.name, teamId: world.teamId })),
  ];
  const keyOfEntry = new Map([...kept.map((entry) => [labelOf(entry), entry.key] as const), ...created.map((entry) => [entry.name, entry.key] as const)]);
  const keyOfNode = new Map(read.nodes.map((node) => [node.name, node.key]));
  const nodes = draft.nodes.map((node) => ({
    key: keyOfNode.get(node.name) ?? randomUUID(),
    level: node.level,
    name: node.name,
    ...(node.estimateMd === undefined ? {} : { estimateMd: node.estimateMd }),
    ...(node.priority === undefined ? {} : { priority: node.priority }),
    ...(node.entry === undefined ? {} : { entryKey: keyOfEntry.get(node.entry) }),
    ...(node.wontDo === true ? { wontDo: true } : {}),
  }));
  const saved = await world.api.put(`/api/v1/projects/${world.projectId}/outline`, { data: { expectedRevision: read.revision, entries, nodes } });
  expect(saved.status(), await saved.text()).toBe(200);
}

/** Applies the saved draft as the preview shows it now; answers the version it froze. */
async function applyDraft(world: OutlineWorld): Promise<{ id: number; number: number }> {
  const read = await readOutline(world);
  expect(read.preview.ready, "the seeded draft must be ready to apply").toBe(true);
  const applied = await world.api.post(`/api/v1/projects/${world.projectId}/outline/apply`, { data: { expectedRevision: read.revision, previewHash: read.preview.hash } });
  expect(applied.status(), await applied.text()).toBe(200);
  return ((await applied.json()) as { version: { id: number; number: number } }).version;
}

/** The names of the project's active milestones with their estimate and dates, by name. */
export async function readMilestones(world: OutlineWorld): Promise<Map<string, { estimateMd: number; startDate: string | null; endDate: string | null }>> {
  const response = await world.api.get(`/api/v1/milestones?projectId=${world.projectId}&pageSize=100`);
  expect(response.status(), await response.text()).toBe(200);
  const page = (await response.json()) as { items: { name: string; estimateMd: number; startDate: string | null; endDate: string | null }[] };
  return new Map(page.items.map((item) => [item.name, item]));
}

/**
 * The reviewed world: the milestones Alpha (4 man-days) and Legacy (2); a draft that drops Legacy from the list, adds the new milestone Build and breaks the
 * work down (Sketch 3 Must and Review 1.5 Should to Alpha, Ship 2.25 Could to Build, Retire 4 set aside), applied once as version 1. Names carry `e2e` for the rows
 * that outlive the test (the milestones); the frozen version is history and stays.
 */
export async function seedAppliedOutline(world: OutlineWorld): Promise<{ alpha: string; legacy: string; build: string; version: { id: number; number: number } }> {
  const alpha = "e2e Alpha";
  const legacy = "e2e Legacy";
  const build = "e2e Build";
  await addMilestone(world, alpha, 4);
  await addMilestone(world, legacy, 2);
  await saveDraft(world, {
    keep: [alpha],
    newEntries: [build],
    nodes: [
      { name: "Frame the design", level: 1 },
      { name: "Sketch the screens", level: 2, estimateMd: 3, priority: "MUST", entry: alpha },
      { name: "Review the sketches", level: 2, estimateMd: 1.5, priority: "SHOULD", entry: alpha },
      { name: "Ship the build", level: 1, estimateMd: 2.25, priority: "COULD", entry: build },
      { name: "Retire the old tool", level: 1, estimateMd: 4, wontDo: true },
    ],
  });
  return { alpha, legacy, build, version: await applyDraft(world) };
}
