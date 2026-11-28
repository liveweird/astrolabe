import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import {
  applyProjectOutline,
  getProjectOutline,
  outlineApplyConflict,
  outlineKey,
  type OutlineApplyConflict,
  type OutlineApplyResponse,
  type ProjectOutline,
} from "../api/outline";
import { refreshJiraAndTimelines } from "../utils/queryRefresh";
import { loadErrorMessage, saveErrorMessage } from "../utils/saveError";
import type { OutlineDraft } from "./useOutlineDraft";

/**
 * Where the apply dialog is: `preparing` (saving the draft, reading the server's verdict), `unsaved` (the draft could not be saved, so nothing is previewed),
 * `loadFailed`, `preview` (the server's verdict on the saved draft: confirm only when it is ready), `applying`, `done`.
 */
export type OutlineApplyPhase = "closed" | "preparing" | "unsaved" | "loadFailed" | "preview" | "applying" | "done";

const APPLY_ERRORS = {
  forbidden: "outline.apply.error.forbidden",
  notFound: "outline.apply.error.gone",
  conflict: "outline.apply.error.conflict",
  invalid: "outline.apply.error.invalid",
  failed: "outline.apply.error.generic",
} as const;

/**
 * The apply flow (`outlines-web.md` "Web"): open = flush the draft (it must end clean, else nothing is previewed), read the outline afresh and show its `preview`; confirm =
 * `POST …/outline/apply` with the revision read and the hash shown. The three 409s (the draft moved, the plan no longer matches the preview, the draft is not ready)
 * reload the preview in place with a notice, nothing is written. On success the page takes the relinked draft (`reload`) and the plan, roadmap and Jira queries are
 * refreshed (new milestones show up), and only then the dialog says "done"; a reload or refresh that fails neither undoes the apply nor skips the other step.
 */
export function useOutlineApply(projectId: number, draft: Pick<OutlineDraft, "flush" | "reload">) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<OutlineApplyPhase>("closed");
  const [outline, setOutline] = useState<ProjectOutline | null>(null);
  const [notice, setNotice] = useState<OutlineApplyConflict | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<OutlineApplyResponse | null>(null);
  // A newer open, reload or close makes an answer still on its way stale.
  const run = useRef(0);
  const { flush } = draft;

  const prepare = useCallback(
    async (conflict: OutlineApplyConflict | null) => {
      const mine = ++run.current;
      setPhase("preparing");
      setNotice(conflict);
      setFailure(null);
      try {
        const clean = await flush();
        const fresh = clean ? await queryClient.fetchQuery({ queryKey: outlineKey(projectId), queryFn: () => getProjectOutline(projectId), staleTime: 0 }) : null;
        if (mine !== run.current) return;
        if (fresh === null) setPhase("unsaved");
        else {
          setOutline(fresh);
          setPhase("preview");
        }
      } catch (err) {
        if (mine !== run.current) return;
        setFailure(loadErrorMessage(err, t));
        setPhase("loadFailed");
      }
    },
    [flush, queryClient, projectId, t],
  );

  const confirm = useCallback(async () => {
    if (phase !== "preview" || outline === null || !outline.preview.ready) return;
    setPhase("applying");
    setFailure(null);
    try {
      const applied = await applyProjectOutline(projectId, { expectedRevision: outline.revision, previewHash: outline.preview.hash });
      run.current++;
      // The apply happened. The page takes the relinked draft and the plan's views are refreshed BEFORE the dialog says so. The steps are independent (a failed
      // reload does not skip the refresh, whose outline a clean store adopts) and neither failing undoes the apply.
      await draft.reload().catch(() => undefined);
      await refreshJiraAndTimelines(queryClient).catch(() => undefined);
      setResult(applied);
      setPhase("done");
    } catch (err) {
      const conflict = outlineApplyConflict(err);
      if (conflict !== null) void prepare(conflict);
      else {
        setFailure(saveErrorMessage(err, t, APPLY_ERRORS));
        setPhase("preview");
      }
    }
  }, [phase, outline, projectId, draft, queryClient, prepare, t]);

  const open = useCallback(() => {
    setResult(null);
    void prepare(null);
  }, [prepare]);

  const close = useCallback(() => {
    run.current++;
    setPhase("closed");
  }, []);

  return { phase, outline, notice, failure, result, open, reload: () => void prepare(null), confirm, close };
}
