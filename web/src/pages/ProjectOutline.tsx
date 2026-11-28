import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Stack, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getProjectOutline, outlineKey, type ProjectOutline as ProjectOutlineDocument } from "../api/outline";
import { ApiError } from "../api/http";
import EditPageLoadState from "../components/EditPageLoadState";
import EntityLink from "../components/EntityLink";
import EntitySentence from "../components/EntitySentence";
import OutlineMilestones from "../components/OutlineMilestones";
import OutlineMissing from "../components/OutlineMissing";
import OutlineTree from "../components/OutlineTree";
import PageHeader from "../components/PageHeader";
import { useOutlineFolds } from "../hooks/useOutlineFolds";
import { refOf } from "../utils/entityLinks";
import { formatDateTime } from "../utils/formatDate";
import { projectPath } from "../utils/planLinks";
import { outlineRows, type OutlineFocusRequest } from "../utils/outlineTree";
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

/**
 * A loaded outline: the tree, the milestones the leaves go to and what is missing. Read-only for now; the page's folds and its one focus request (the missing list's
 * "Show" buttons) live here, so the tree and the list stay independent of each other.
 */
function OutlineBody({ id, outline }: { id: number; outline: ProjectOutlineDocument }) {
  const { t } = useTranslation();
  const rows = useMemo(() => outlineRows(outline.nodes), [outline.nodes]);
  const folds = useOutlineFolds(rows);
  const [request, setRequest] = useState<OutlineFocusRequest | null>(null);
  const show = ({ kind, key }: Pick<OutlineFocusRequest, "kind" | "key">) => {
    if (kind === "node") folds.reveal(key);
    setRequest({ kind, key, n: (request?.n ?? 0) + 1 });
  };
  return (
    <Stack gap="md">
      <PageHeader
        title={t("outline.title")}
        description={t("outline.intro")}
        backTo={{ to: projectPath(id), label: t("outline.backToProject") }}
        facts={<AppliedFacts outline={outline} />}
      />
      {!outline.exists && (
        <Text size="sm" c="dimmed" role="note">
          {t("outline.notSaved")}
        </Text>
      )}
      {!outline.can.edit && (
        <Text size="sm" c="dimmed" role="note">
          {t("outline.readOnly")}
        </Text>
      )}
      <OutlineTree nodes={outline.nodes} entries={outline.entries} folds={folds} focusRequest={request} />
      <OutlineMilestones outline={outline} focusRequest={request} />
      <OutlineMissing outline={outline} onShow={show} />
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
 * A project's outline (`/projects/:id/outline`, 2.1.0; `outlines.md` "Web"): its breakdown tree with roll-ups, the list of milestones with the leaves' totals by priority
 * and the won't-do stash, and the server's missing list. The page reads `GET /projects/{id}/outline` under `["plan","outline",id]`; everyone reads it.
 */
export default function ProjectOutline() {
  const { id } = useParams();
  // Keyed by the id: another project starts from its own folds and focus.
  return <OutlinePage key={id} id={Number(id)} />;
}
