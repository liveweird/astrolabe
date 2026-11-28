import { useMemo } from "react";
import { useParams } from "react-router-dom";
import { Stack } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { getOutlineVersion, outlineVersionKey, type OutlineEntry, type OutlineVersion as OutlineVersionDocument } from "../api/outline";
import { ApiError } from "../api/http";
import RecordLoadState from "../components/RecordLoadState";
import EntityLink from "../components/EntityLink";
import EntitySentence from "../components/EntitySentence";
import NoBreak from "../components/NoBreak";
import OutlineTree from "../components/OutlineTree";
import OutlineVersionChanges from "../components/OutlineVersionChanges";
import OutlineVersionMilestones from "../components/OutlineVersionMilestones";
import PageHeader from "../components/PageHeader";
import { useOutlineFolds } from "../hooks/useOutlineFolds";
import { refOf } from "../utils/entityLinks";
import { formatDateTime } from "../utils/formatDate";
import { outlinePath } from "../utils/outlineLinks";
import { outlineRows } from "../utils/outlineTree";
import { manDaysText } from "../utils/formatNumber";

/** The tree's list entries as a frozen version knows them: one per entry the apply handled, named as it left it, linked to nothing live. */
const frozenEntries = (version: OutlineVersionDocument): OutlineEntry[] =>
  version.applied.map((entry) => ({ key: entry.key, milestoneId: entry.milestoneId, name: entry.name, teamId: null, milestone: null, gone: false, byPriority: entry.byPriority }));

function VersionBody({ projectId, version: loaded }: { projectId: number; version: OutlineVersionDocument }) {
  const { t } = useTranslation();
  const { version } = loaded;
  const entries = useMemo(() => frozenEntries(loaded), [loaded]);
  const rows = useMemo(() => outlineRows(loaded.nodes), [loaded.nodes]);
  const folds = useOutlineFolds(rows);
  const when = formatDateTime(version.createdAt);
  const { number, createdBy } = version;
  return (
    <Stack gap="md">
      <PageHeader
        title={t("outline.version.title", { number })}
        description={t("outline.version.intro")}
        backTo={{ to: outlinePath(projectId), label: t("outline.version.back") }}
        facts={
          <>
            {createdBy === null ? (
              t("outline.appliedAnonymous", { number, when })
            ) : (
              <EntitySentence
                text={(marks) => t("outline.appliedBy", { number, when, by: marks.by })}
                slots={{ by: <EntityLink entity={refOf("person", createdBy.personId)} name={createdBy.name} underline="always" /> }}
              />
            )}
            {" · "}
            <EntitySentence
              text={(marks) => t("outline.version.counts", { created: version.createdCount, updated: version.updatedCount, total: marks.total, wontDo: marks.wontDo })}
              slots={{ total: <NoBreak>{manDaysText(t, version.totalMd)}</NoBreak>, wontDo: <NoBreak>{manDaysText(t, version.wontDoMd)}</NoBreak> }}
            />
          </>
        }
      />
      <OutlineVersionMilestones version={loaded} />
      <OutlineTree nodes={loaded.nodes} entries={entries} folds={folds} focusRequest={null} editor={null} />
      <OutlineVersionChanges versionId={version.id} />
    </Stack>
  );
}

function VersionPage({ projectId, versionId }: { projectId: number; versionId: number }) {
  const { t } = useTranslation();
  const valid = Number.isInteger(projectId) && projectId > 0 && Number.isInteger(versionId) && versionId > 0;
  const query = useQuery({ queryKey: outlineVersionKey(versionId), queryFn: () => getOutlineVersion(versionId), enabled: valid });
  // A version that belongs to another project is not this address's version.
  if (query.data === undefined || query.data.version.projectId !== projectId) {
    const gone = !valid || query.data !== undefined || query.error instanceof ApiError && query.error.status === 404;
    return (
      <RecordLoadState
        kind="outlineVersion"
        isLoading={valid && query.isLoading}
        notFound={gone}
        error={query.error}
        backTo={{ to: outlinePath(projectId), label: t("outline.version.back") }}
      />
    );
  }
  return <VersionBody projectId={projectId} version={query.data} />;
}

/**
 * One frozen version of a project's outline (`/projects/:id/outline/versions/:versionId`, `outlines-web.md` "Web"): what the apply did per milestone, the tree as it was
 * applied (the outline page's own read-only treegrid) and "Changes since", this version against the current draft. Everyone reads it.
 */
export default function OutlineVersion() {
  const { id, versionId } = useParams();
  return <VersionPage key={`${id}/${versionId}`} projectId={Number(id)} versionId={Number(versionId)} />;
}
