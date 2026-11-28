import { vi } from "vitest";
import { Route, Routes } from "react-router-dom";
import { QueryClient } from "@tanstack/react-query";
import ProjectOutline from "../pages/ProjectOutline";
import type { OutlineEntry, OutlineNode, ProjectOutline as ProjectOutlineDocument } from "../api/outline";
import { routeFetch } from "./http";
import { emptyOutlinePreview, outlineDocument, outlineEntry, outlineNode, outlineNodeKey } from "./outline";
import { renderWithProviders } from "./render";

export const E1 = outlineNodeKey(901);
export const E2 = outlineNodeKey(902);
export const E3 = outlineNodeKey(903);

export const milestone = (id: number, name: string, estimateMd: number) => ({ id, name, teamId: 4, teamName: "Delivery", estimateMd, startDate: null, endDate: null });

/**
 * The plan's first vector in a document: A > A1 3.00 Must, A2 1.50 Should -> e1 "Design" (linked, 5 in the plan); B 2.25 Could -> e2 "Build" (new); C > C1 4.00 won't do, C2 unassigned. The
 * caller edits it.
 */
export function vectorOne(over: Partial<ProjectOutlineDocument> = {}): ProjectOutlineDocument {
  return outlineDocument({
    nodes: [
      outlineNode(1, 1, "A"),
      outlineNode(2, 2, "A1", { estimateMd: 3, priority: "MUST", entryKey: E1 }),
      outlineNode(3, 2, "A2", { estimateMd: 1.5, priority: "SHOULD", entryKey: E1 }),
      outlineNode(4, 1, "B", { estimateMd: 2.25, priority: "COULD", entryKey: E2 }),
      outlineNode(5, 1, "C"),
      outlineNode(6, 2, "C1", { estimateMd: 4, wontDo: true }),
      outlineNode(7, 2, "C2"),
    ],
    entries: [
      outlineEntry(901, { milestoneId: 11, milestone: milestone(11, "Design", 5), byPriority: { must: 3, should: 1.5, could: 0, none: 0 } }),
      outlineEntry(902, { name: "Build", teamId: 4, byPriority: { must: 0, should: 0, could: 2.25, none: 0 } }),
    ],
    unlisted: [milestone(12, "Legacy", 2)],
    preview: {
      ...emptyOutlinePreview,
      ready: false,
      blockers: [{ kind: "LEAF_UNASSIGNED", nodeKey: outlineNodeKey(7) }],
      blockerCounts: [{ kind: "LEAF_UNASSIGNED", count: 1 }],
      creates: [{ entryKey: E2, name: "Build", teamId: 4, teamName: "Delivery", estimateMd: 2.25 }],
      updates: [{ entryKey: E1, milestoneId: 11, nameFrom: "Design", nameTo: null, estimateFrom: 5, estimateTo: 4.5 }],
      totals: { leafCount: 5, assignedMd: 6.75, wontDoMd: 4, unassignedMd: 0, unassignedCount: 1, byPriority: { must: 3, should: 1.5, could: 2.25, none: 0 } },
    },
    ...over,
  });
}

export interface SavedBody {
  expectedRevision: number;
  entries: { key: string; milestoneId?: number; name?: string; teamId?: number | null }[];
  nodes: OutlineNode[];
}

/**
 * What a server does with the page: answers the draft, takes the PUTs (recording each body, answering the next revision), reads the teams and the (empty) versions; `routes` adds or replaces
 * any route.
 */
export function renderOutlinePage(outline: ProjectOutlineDocument, options: { put?: (body: SavedBody, call: number) => unknown; id?: number; routes?: Parameters<typeof routeFetch>[0] } = {}) {
  const id = options.id ?? 7;
  const bodies: SavedBody[] = [];
  let stored = outline;
  const fetchMock = routeFetch({
    [`GET /api/v1/projects/${id}/outline`]: () => stored,
    [`PUT /api/v1/projects/${id}/outline`]: (call) => {
      const body = call.json() as SavedBody;
      bodies.push(body);
      const answer = options.put?.(body, bodies.length);
      if (answer !== undefined) return answer;
      const revision = body.expectedRevision + 1;
      const known = new Map<string, OutlineEntry>(stored.entries.map((entry) => [entry.key, entry]));
      const plan = [...stored.unlisted, ...stored.entries.flatMap((entry) => (entry.milestone === null ? [] : [entry.milestone]))];
      // The draft as the server would now read it back: the entries as written, a linked one with the milestone it points at.
      stored = {
        ...stored,
        exists: true,
        revision,
        nodes: body.nodes,
        entries: body.entries.map((entry) => ({
          ...(known.get(entry.key) ?? outlineEntry(0, { key: entry.key })),
          milestoneId: entry.milestoneId ?? null,
          milestone: plan.find((milestone) => milestone.id === entry.milestoneId) ?? null,
          name: entry.name ?? null,
          teamId: entry.teamId ?? null,
        })),
        unlisted: plan.filter((milestone) => !body.entries.some((entry) => entry.milestoneId === milestone.id)),
      };
      return { revision };
    },
    [`GET /api/v1/projects/${id}/outline/versions`]: { items: [], page: 1, pageSize: 20, total: 0 },
    ...options.routes,
    "GET /api/v1/teams": { items: [{ id: 4, name: "Delivery" }, { id: 5, name: "Platform" }], page: 1, pageSize: 100, total: 2 },
  });
  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = renderWithProviders(
    <Routes>
      <Route path="/projects/:id/outline" element={<ProjectOutline />} />
      <Route path="/projects/:id" element={<p>The project page</p>} />
    </Routes>,
    { route: `/projects/${id}/outline`, queryClient },
  );
  return { ...view, bodies, fetchMock, queryClient };
}
