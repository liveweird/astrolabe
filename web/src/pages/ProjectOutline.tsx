import { useEffect, useMemo, useRef } from "react";
import { useParams } from "react-router-dom";
import { Stack, Text, VisuallyHidden } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getProjectOutline, outlineKey, type ProjectOutline as ProjectOutlineDocument } from "../api/outline";
import { ApiError } from "../api/http";
import { listEveryTeam } from "../api/teams";
import ConfirmActionModal from "../components/ConfirmActionModal";
import EditPageLoadState from "../components/EditPageLoadState";
import EntityLink from "../components/EntityLink";
import EntitySentence from "../components/EntitySentence";
import OutlineApply from "../components/OutlineApply";
import OutlineMilestones from "../components/OutlineMilestones";
import OutlineMissing from "../components/OutlineMissing";
import OutlineToolbar from "../components/OutlineToolbar";
import OutlineTree from "../components/OutlineTree";
import OutlineVersions from "../components/OutlineVersions";
import PageHeader from "../components/PageHeader";
import { useOutlineDraft } from "../hooks/useOutlineDraft";
import { useOutlineEditor } from "../hooks/useOutlineEditor";
import { useOutlineEntries } from "../hooks/useOutlineEntries";
import { useOutlineFolds } from "../hooks/useOutlineFolds";
import { refOf } from "../utils/entityLinks";
import { formatDateTime } from "../utils/formatDate";
import { projectPath } from "../utils/planLinks";
import { outlineRows } from "../utils/outlineTree";
import { loadErrorMessage } from "../utils/saveError";

/** The newest apply, and whether the draft has moved since: the header's facts line. */
function AppliedFacts({ outline }: { outline: ProjectOutlineDocument }) {
  const { t } = useTranslation();
  const { lastApplied } = outline;
  if (lastApplied === null) return <>{t("outline.neverApplied")}</>;
  const when = formatDateTime(lastApplied.at);
  const { number, by } = lastApplied;
  return (
    <>
      {by === null ? (
        t("outline.appliedAnonymous", { number, when })
      ) : (
        <EntitySentence
          text={(marks) => t("outline.appliedBy", { number, when, by: marks.by })}
          slots={{ by: <EntityLink entity={refOf("person", by.personId)} name={by.name} underline="always" /> }}
        />
      )}
      {outline.revision !== outline.appliedRevision && ` · ${t("outline.editedSince")}`}
    </>
  );
}

const NO_TEAMS: readonly { id: number; name: string }[] = [];

/**
 * A loaded outline: the tree, the milestones the leaves go to and what is missing. The owner chain edits (`can.edit`): the draft saves itself
 * (`useOutlineDraft`), the editor runs the tree's commands (`useOutlineEditor`) and the list's (`useOutlineEntries`), and the page owns what they share: the
 * folds, the one polite announcement, the delete confirmation. A reader gets the same page without the editing.
 */
function OutlineBody({ id, outline: server }: { id: number; outline: ProjectOutlineDocument }) {
  const { t } = useTranslation();
  const canEdit = server.can.edit;
  const teams = useQuery({ queryKey: ["teams", "options"], queryFn: listEveryTeam, enabled: canEdit }).data ?? NO_TEAMS;
  const teamNames = useMemo(() => new Map(teams.map((team) => [team.id, team.name])), [teams]);
  const draft = useOutlineDraft(id, server, teamNames);
  const outline = draft.view;
  const rows = useMemo(() => outlineRows(outline.nodes), [outline.nodes]);
  const folds = useOutlineFolds(rows);
  const editor = useOutlineEditor({ draft, folds });
  const entries = useOutlineEntries({ doc: draft.doc, commit: draft.commit, say: editor.say });
  const { say } = editor;

  // The save state's changes are said once, in the page's one status region: "Saved" when a save came back (not when an undo returned to the saved document,
  // and not on top of a command's own announcement a moment ago), "Not saved, trying again" once per run of retries, and the two stops.
  const said = useRef({ state: draft.state, spoke: draft.state });
  const lastCommandAt = editor.announcement.at;
  useEffect(() => {
    const before = said.current;
    if (before.state === draft.state) return;
    said.current = { state: draft.state, spoke: before.spoke };
    const spoke = (state: "saved" | "retrying" | "stale" | "failed") => {
      said.current.spoke = state;
      say(t(`outline.save.${state}Say`));
    };
    if (draft.state === "saved" && before.state === "saving" && Date.now() - lastCommandAt > 1000) spoke("saved");
    else if (draft.state === "retrying" && before.spoke !== "retrying") spoke("retrying");
    else if (draft.state === "failed" || draft.state === "stale") spoke(draft.state);
    else if (draft.state === "saved") said.current.spoke = "saved";
  }, [draft.state, say, t, lastCommandAt]);

  const pending = editor.pendingDelete;
  return (
    <Stack gap="md">
      <PageHeader
        title={t("outline.title")}
        description={t("outline.intro")}
        backTo={{ to: projectPath(id), label: t("outline.backToProject") }}
        facts={<AppliedFacts outline={outline} />}
        actions={outline.can.apply ? <OutlineApply projectId={id} draft={draft} /> : undefined}
      />
      {!outline.exists && (
        <Text size="sm" c="dimmed" role="note">
          {t("outline.notSaved")}
        </Text>
      )}
      {!canEdit && (
        <Text size="sm" c="dimmed" role="note">
          {t("outline.readOnly")}
        </Text>
      )}
      {canEdit && <OutlineToolbar editor={editor} draft={draft} onReload={() => void draft.reload().catch(() => undefined)} />}
      <OutlineTree nodes={outline.nodes} entries={outline.entries} folds={folds} focusRequest={editor.focusRequest} editor={canEdit ? editor : null} />
      <OutlineMilestones
        outline={outline}
        focusRequest={editor.focusRequest}
        entries={canEdit ? entries : null}
        teams={teams}
        focusEntry={(key) => (key === null ? document.querySelector<HTMLElement>("[data-outline-new-entry]")?.focus() : editor.show({ kind: "entry", key }))}
      />
      <OutlineMissing outline={outline} onShow={editor.show} />
      <OutlineVersions projectId={id} />
      <ConfirmActionModal
        opened={pending !== null}
        onClose={editor.cancelDelete}
        title={t("outline.delete.title")}
        message={t("outline.delete.message", { name: pending?.name ?? "", count: pending?.count ?? 0 })}
        cancelLabel={t("common.action.cancel")}
        confirmLabel={t("common.action.delete")}
        onConfirm={editor.confirmDelete}
        onClosed={editor.dialogClosed}
      />
      <VisuallyHidden role="status" aria-live="polite">
        {editor.announcement.text}
        {editor.announcement.n % 2 === 0 ? "" : "\u00a0"}
      </VisuallyHidden>
    </Stack>
  );
}

function OutlinePage({ id }: { id: number }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: outlineKey(id), queryFn: () => getProjectOutline(id), enabled: Number.isInteger(id) });
  if (query.data === undefined) {
    // A non-numeric address is a project that does not exist, as on the project page (and asks nothing).
    const gone = !Number.isInteger(id) || (query.error instanceof ApiError && query.error.status === 404);
    return (
      <EditPageLoadState
        isLoading={query.isLoading}
        message={gone ? t("outline.notFound") : `${t("outline.loadFailed")}: ${loadErrorMessage(query.error, t)}`}
        backTo={projectPath(id)}
        backLabel={t("outline.backToProject")}
        title={t("outline.title")}
      />
    );
  }
  return <OutlineBody id={id} outline={query.data} />;
}

/**
 * A project's outline (`/projects/:id/outline`, 2.1.0; `outlines-web.md` "Web"): its breakdown tree with roll-ups, the list of milestones with the leaves' totals by priority
 * and the won't-do stash, and the server's missing list. The page reads `GET /projects/{id}/outline` under `["plan","outline",id]`; everyone reads it.
 */
export default function ProjectOutline() {
  const { id } = useParams();
  // Keyed by the id: another project starts from its own folds and focus.
  return <OutlinePage key={id} id={Number(id)} />;
}
