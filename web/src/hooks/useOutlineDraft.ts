import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { fetchFreshOutline, outlineKey, putProjectOutline, type OutlineEntry, type ProjectOutline } from "../api/outline";
import { OutlineDraftStore } from "../utils/outlineDraftStore";
import type { OutlineDoc } from "../utils/outlineEdit";
import { localOutline } from "../utils/outlineLocal";

/** A local entry as the PUT takes it: a linked entry names its milestone (and a pending rename), a new one its name and team. */
const toEntryDoc = (entry: OutlineEntry) => ({
  key: entry.key,
  ...(entry.milestoneId === null ? { teamId: entry.teamId } : { milestoneId: entry.milestoneId }),
  ...(entry.name === null ? {} : { name: entry.name }),
});

/**
 * Stores whose page was left with unsaved work, by project: they go on saving (retrying with the pauses of `OutlineDraftStore`) until clean or refused,
 * and a page that opens the same project takes the store over, unsaved edits and all. What can still be lost: an in-app navigation while the draft is
 * `stale` or `failed` (the loop is stopped), and a browser that closes the tab before the request is out.
 */
const kept = new Map<number, OutlineDraftStore>();

/**
 * Lets go of every kept store (a test's end): the module-level `kept` map outlives a test under `isolate: false`.
 * @public the one reset every outline page test calls; knip's production run sees no importer.
 */
export function forgetKeptOutlineDrafts(): void {
  for (const store of kept.values()) store.abandon();
  kept.clear();
}

const docOf = (outline: ProjectOutline): OutlineDoc => ({ entries: outline.entries, nodes: outline.nodes });

/**
 * A project's outline draft (`outlines-web.md` "The save loop"): the local document, its undo history and the autosave of `utils/outlineDraftStore.ts`, on top of
 * the page's query. A save that is out or queued when the page goes away is finished by the same store (`kept`). `view` is what the page shows: the server's document while nothing is
 * unsaved, the server's document with the local draft laid over it
 * (`utils/outlineLocal.ts`) while edits are queued or saved but not yet read back. A saved draft refetches the server's verdict once it is clean; a
 * newer revision read while clean (another tab saved) is adopted. The draft is flushed when the page unmounts and when the tab is hidden, and a reload
 * asks before it would drop unsaved edits (`beforeunload`).
 */
export function useOutlineDraft(projectId: number, server: ProjectOutline, teamNames: ReadonlyMap<number, string>) {
  const queryClient = useQueryClient();
  const [store] = useState(
    () =>
      kept.get(projectId) ??
      new OutlineDraftStore(
        async (doc, expectedRevision) => (await putProjectOutline(projectId, { expectedRevision, entries: doc.entries.map(toEntryDoc), nodes: [...doc.nodes] })).revision,
        docOf(server),
        server.revision,
        () => void queryClient.invalidateQueries({ queryKey: outlineKey(projectId) }),
      ),
  );
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);

  useEffect(() => {
    if (kept.get(projectId) === store) kept.delete(projectId);
    store.whenSettled(null);
    store.activate();
    return () => {
      store.dispose();
      if (!store.isWorking()) return;
      kept.set(projectId, store);
      store.whenSettled(() => {
        if (kept.get(projectId) === store) kept.delete(projectId);
      });
    };
  }, [store, projectId]);

  useEffect(() => {
    // Clean and the server holds a newer revision (another tab saved): take it. Never while unsaved edits or a save are in play.
    if (snapshot.state === "saved" && !snapshot.dirty && server.revision > snapshot.revision) store.reset(docOf(server), server.revision);
  }, [server, snapshot, store]);

  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === "hidden") void store.saveNow();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (!store.getSnapshot().dirty) return;
      event.preventDefault();
      // Some browsers ask only when a return value is set.
      event.returnValue = "";
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", warn);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", warn);
    };
  }, [store]);

  /** Drops the local draft and takes the server's (after `stale`, or on the user's word). */
  const reload = useCallback(async () => {
    const fresh = await fetchFreshOutline(queryClient, projectId);
    store.reset(docOf(fresh), fresh.revision);
  }, [queryClient, projectId, store]);

  const showServer = !snapshot.dirty && server.revision >= snapshot.revision;
  const view = useMemo(() => (showServer ? server : localOutline(server, snapshot.doc, teamNames)), [showServer, server, snapshot.doc, teamNames]);

  return {
    view,
    doc: snapshot.doc,
    state: snapshot.state,
    error: snapshot.error,
    dirty: snapshot.dirty,
    canUndo: snapshot.canUndo,
    canRedo: snapshot.canRedo,
    commit: store.commit,
    undo: store.undo,
    redo: store.redo,
    flush: store.flush,
    /** The newest local document (after a command that just committed, before the next render). */
    latestDoc: () => store.getSnapshot().doc,
    reload,
  };
}

export type OutlineDraft = ReturnType<typeof useOutlineDraft>;
