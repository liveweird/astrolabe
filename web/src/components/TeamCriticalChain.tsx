import { Stack, Text, Title } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TeamCriticalChain as ChainBlock, TeamView } from "../api/teams";
import { criticalArrowRows } from "../utils/teamChain";
import { drivenRows } from "../utils/drives";
import { shownChain } from "../utils/drivenChain";
import CriticalArrowsTable from "./CriticalArrowsTable";
import DrivesTable from "./DrivesTable";

/**
 * The note under the timeline's title while the toggle is on (`id` is what the toggle's `aria-describedby` names): the figures are toward each milestone's
 * OWN project's end, what the dimmed rows are and why an outlined bar may show slack; when the server cut the chain at its cap, the list of projects the team's milestones
 * drive (2.5.0) or the way to their ends (2.9.0, `drivenChain`), a dimmed line says that too.
 */
export function TeamCriticalNote({ id, chain }: { id: string; chain: ChainBlock | undefined }) {
  const { t } = useTranslation();
  return (
    <>
      <Text size="sm" c="dimmed" id={id}>
        {t("teams.view.criticalNote")}
      </Text>
      {chain?.truncated === true && (
        <Text size="sm" c="dimmed">
          {t("teams.view.chain.truncated", { count: chain.members.length })}
        </Text>
      )}
      {chain?.drivenTruncated === true && (
        <Text size="sm" c="dimmed">
          {t("teams.view.drives.truncated", { count: chain.drivenProjects?.length ?? 0 })}
        </Text>
      )}
      {chain?.drivenChain?.truncated === true && (
        <Text size="sm" c="dimmed">
          {t("teams.view.chain.drivenTruncated")}
        </Text>
      )}
    </>
  );
}

/**
 * The Critical chain section of the team page (1.27, mounted only while the critical-path toggle is on and the page has a critical arrow or, since 2.5.0, a milestone that drives
 * another project's end): the ACCESSIBLE surface of the critical arrows, which are `aria-hidden` decoration. One sentence with the number of ghost rows the chain added, a dimmed line when the
 * server cut the chain at its cap, and - behind a disclosure - one table row per critical dependency of the chain: predecessor and successor each with their
 * project and team as links, the type and the lag. The rows are the team's own critical links and the block's (`criticalArrowRows`), the way toward a driven project's
 * end included (2.9.0: its own sentence and cut line). With a milestone that drives another project's
 * end (`drivenRows`) a second table follows, "Drives other projects" (`DrivesTable`), with its own sentence and, when the server cut the list, the cut line. Information only;
 * nothing moves; with neither the page has no section. `chain` is `undefined` while the document is the plain one on its way.
 */
export default function TeamCriticalChain({ view, chain }: { view: Pick<TeamView, "dependencies" | "scheduled">; chain: ChainBlock | undefined }) {
  const { t } = useTranslation();
  const rows = criticalArrowRows(view, chain);
  const driven = drivenRows(view, chain);
  if (rows.length === 0 && driven.length === 0) return null;
  const memberCount = chain?.members.length ?? 0;
  // The rows the way toward a driven project's end adds to the chain's own (2.9.0): `shownChain` merges the two lists, one row per kind + id.
  const drivenCount = (shownChain(chain)?.members.length ?? 0) - memberCount;
  // The chain has no member of its own but the way has: the way's sentence stands alone ("more" would count from nothing, and the table is not only this team's own milestones).
  const wayOnly = memberCount === 0 && drivenCount > 0;
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("teams.view.chain.title")}
      </Title>
      {/* Nothing is said of a chain that has not arrived: the plain document is on screen, with the team's own critical links alone.
          With no arrow the chain's sentences name a table that is not there. */}
      {chain !== undefined && rows.length > 0 && !wayOnly && (
        <Text size="sm" c="dimmed">
          {memberCount === 0 ? t("teams.view.chain.introNone") : t("teams.view.chain.intro", { count: memberCount })}
        </Text>
      )}
      {chain?.truncated === true && rows.length > 0 && (
        <Text size="sm" c="dimmed">
          {t("teams.view.chain.truncated", { count: memberCount })}
        </Text>
      )}
      {chain !== undefined && rows.length > 0 && drivenCount > 0 && (
        <Text size="sm" c="dimmed">
          {t(wayOnly ? "teams.view.chain.drivenIntroOnly" : "teams.view.chain.drivenIntro", { count: drivenCount })}
        </Text>
      )}
      {chain?.drivenChain?.truncated === true && rows.length > 0 && (
        <Text size="sm" c="dimmed">
          {t("teams.view.chain.drivenTruncated")}
        </Text>
      )}
      {rows.length > 0 && <CriticalArrowsTable rows={rows} />}
      {driven.length > 0 && (
        <>
          <Text size="sm" c="dimmed">
            {t("teams.view.drives.intro", { count: driven.length })}
          </Text>
          {chain?.drivenTruncated === true && (
            <Text size="sm" c="dimmed">
              {t("teams.view.drives.truncated", { count: chain.drivenProjects?.length ?? 0 })}
            </Text>
          )}
          <DrivesTable rows={driven} />
        </>
      )}
    </Stack>
  );
}
