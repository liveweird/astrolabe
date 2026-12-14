import { Group, Stack, Text, Title } from "@mantine/core";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { ProjectView, UpstreamEntity } from "../api/milestones";
import { drivenRows, startDriven } from "../utils/drives";
import { chainEntries } from "../utils/projectDependencies";
import { criticalArrowRows } from "../utils/teamChain";
import CriticalArrowsTable from "./CriticalArrowsTable";
import DrivesTable from "./DrivesTable";
import EntityLink from "./EntityLink";
import TableDisclosure from "./TableDisclosure";
import UpstreamTable, { type UpstreamRow } from "./UpstreamTable";

/** The server's upstream entries as the shared table's rows: a project's name links to its page, a milestone's to its row on its project's page. */
function rowsOf(entries: readonly UpstreamEntity[], ownProjectId: number, t: TFunction): UpstreamRow[] {
  return entries.map((entry) => ({
    key: `${entry.kind}:${entry.id}`,
    hops: entry.hops,
    name: entry.name,
    entity: entry.kind === "MILESTONE" ? { kind: "milestone", id: entry.id, projectId: entry.projectId } : { kind: "project", id: entry.projectId },
    ariaLabel: t(entry.kind === "MILESTONE" ? "project.ghostMilestoneLinkAria" : "project.ghostLinkAria", { text: entry.name, project: entry.projectName }),
    kind: t(`project.dependency.kind.${entry.kind}`),
    context: entry.projectName,
    // The context names a milestone's project: plain for a project row (it is the name itself) and for this page's own project (its subject).
    ...(entry.kind === "PROJECT" || entry.projectId === ownProjectId ? {} : { contextEntity: { kind: "project", id: entry.projectId } as const }),
    startDate: entry.startDate,
    endDate: entry.endDate,
    slackDays: entry.slackDays,
    critical: entry.critical,
  }));
}

/**
 * The Critical chain section of the project page (v0.7, mounted only while the critical-path toggle is on): the ACCESSIBLE surface of the chain. Since 2.4.0 the
 * timeline draws the whole chain (every member of `criticalChain` as a dimmed ghost row, its links as critical arrows), so "On the chain" lists only the members the
 * timeline does NOT draw (the server's `criticalPath.upstream` minus the drawn rows, by kind + id; normally none, e.g. the members past the chain's cap, said in a note),
 * "Critical arrows" is the arrows' text equivalent (the team page's table, shared; the way toward a driven project's end, 2.9.0, included, with its own sentence and cut
 * line) and "Upstream with slack" (behind a disclosure) = the rest by slack, with a note
 * (counting the rows listed) when the server cut it at its cap. With a milestone of this project that drives another project's end (2.6.0, `criticalChain.drivenProjects`) a last part,
 * "Drives other projects", follows: a sentence (which also says why an outlined bar can show slack), the cut line when the server cut the list and the table (`DrivesTable`, a link to
 * each driven project's page) - only when a row exists. With the projects this project's own START drives (2.8.0, `drivenByStart`: no milestone behind them) the part also mounts
 * with no row: one dimmed sentence and a link to each. Information only; nothing moves.
 */
export default function CriticalChain({ view }: { view: ProjectView }) {
  const { t } = useTranslation();
  const { onChain, withSlack } = chainEntries(view);
  const { upstreamTruncated } = view.criticalPath;
  const arrows = criticalArrowRows(view, view.criticalChain);
  const driven = drivenRows(view, view.criticalChain);
  const way = view.criticalChain.drivenChain;
  const wayArrows = way !== undefined && (way.links.length > 0 || way.dependencyIds.length > 0);
  // The projects this project's own START drives (2.8.0): no milestone is behind them, so they have no table row, only a sentence and the links.
  const start = startDriven(view.criticalChain);
  // "Empty" means two things: no critical member upstream at all (the chain lies inside this project), or every one is drawn on the timeline.
  const allDrawn = onChain.length === 0 && view.criticalPath.upstream.some((entry) => entry.critical);
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("project.critical.title")}
      </Title>
      <Text size="sm" c="dimmed">
        {t("project.critical.intro")}
      </Text>
      <Text size="sm" fw={600}>
        {t("project.critical.onChain")}
      </Text>
      {onChain.length === 0 ? <Text c="dimmed">{t(allDrawn ? "project.critical.allDrawn" : "project.critical.empty")}</Text> : <UpstreamTable rows={rowsOf(onChain, view.project.id, t)} label={t("project.critical.onChainAria")} contextHeader={t("project.critical.column.project")} kindColumn />}
      {/* `truncated` is true when EITHER list hit its cap: the members note only while some member is listed above, a links-only cut says so apart. */}
      {view.criticalChain.truncated && (
        <Text size="sm" c="dimmed">
          {t(onChain.length > 0 ? "project.critical.chainCut" : "project.critical.chainLinksCut")}
        </Text>
      )}
      {view.criticalChain.drivenChain?.truncated === true && (
        <Text size="sm" c="dimmed">
          {t("project.critical.drivenCut")}
        </Text>
      )}
      {arrows.length > 0 && (
        <>
          <Text size="sm" fw={600}>
            {t("project.critical.arrows")}
          </Text>
          {/* A way with no link and no dependency (a cut block) has nothing to say about the arrows. */}
          {wayArrows && (
            <Text size="sm" c="dimmed">
              {t("project.critical.drivenArrows")}
            </Text>
          )}
          <CriticalArrowsTable rows={arrows} />
        </>
      )}
      <Text size="sm" fw={600}>
        {t("project.critical.withSlack")}
      </Text>
      {withSlack.length === 0 ? (
        <Text c="dimmed">{t("project.critical.emptySlack")}</Text>
      ) : (
        <TableDisclosure showLabel={t("project.critical.show")} hideLabel={t("project.critical.hide")}>
          <UpstreamTable rows={rowsOf(withSlack, view.project.id, t)} label={t("project.critical.withSlackAria")} contextHeader={t("project.critical.column.project")} kindColumn stickyHeader />
        </TableDisclosure>
      )}
      {upstreamTruncated && (
        <Text size="sm" c="dimmed">
          {withSlack.length === 0 ? t("project.critical.truncatedNone") : t("project.critical.truncated", { count: withSlack.length })}
        </Text>
      )}
      {(driven.length > 0 || start.length > 0) && (
        <>
          <Text size="sm" fw={600}>
            {t("project.drives.title")}
          </Text>
          {driven.length > 0 && (
            <>
              <Text size="sm" c="dimmed">
                {t("project.drives.intro", { count: driven.length })}
              </Text>
              {view.criticalChain.drivenTruncated === true && (
                <Text size="sm" c="dimmed">
                  {t("project.drives.truncated", { count: view.criticalChain.drivenProjects?.length ?? 0 })}
                </Text>
              )}
              <DrivesTable rows={driven} projectColumn={false} />
            </>
          )}
          {start.length > 0 && (
            <>
              {/* with no milestone row the cut line (the server cut the list, start entries included) belongs here */}
              {driven.length === 0 && view.criticalChain.drivenTruncated === true && (
                <Text size="sm" c="dimmed">
                  {t("project.drives.truncated", { count: view.criticalChain.drivenProjects?.length ?? 0 })}
                </Text>
              )}
              <Text size="sm" c="dimmed">
                {t("project.drives.start", { count: start.length })}
              </Text>
              <Group gap="md">
                {start.map((project) => (
                  <EntityLink key={project.projectId} entity={{ kind: "project", id: project.projectId }} name={project.projectName} size="sm" />
                ))}
              </Group>
            </>
          )}
        </>
      )}
    </Stack>
  );
}
