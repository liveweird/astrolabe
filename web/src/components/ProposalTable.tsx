import { Badge, Checkbox, Group, Stack, Table, Text, VisuallyHidden } from "@mantine/core";
import { Trans, useTranslation } from "react-i18next";
import type { ScheduleProposalMove, ScheduleProposalUnplaced } from "../api/teams";
import classes from "../theme.module.css";
import {
  changeSentence,
  endpointText,
  linksAtMove,
  linkTotals,
  newlyScheduledCount,
  PROPOSAL_HORIZON_WEEKS,
  requiredEdge,
  type LinkAtMove,
  type ProposalContent,
  type ScheduleCheckState,
} from "../utils/scheduleProposal";
import { involvesPools, poolsNamedBy } from "../utils/poolLoad";
import { usePoolLabel } from "../hooks/usePoolLabel";
import PoolName from "./PoolName";
import ScrollRegion from "./ScrollRegion";
import EntityLink from "./EntityLink";

/** The part of the ticked-subset check the table words: it is on its way, or it failed. */
type ProposalCheckNote = Pick<ScheduleCheckState, "pending" | "failed">;

const NO_WRAP = { whiteSpace: "nowrap" } as const;
const TABLE_MAX_HEIGHT = 420;
const COLUMNS = 6;

/** The summary line and the link badges: the figures of the whole proposal; the red badge is what the proposal would newly break. */
function Summary({ proposal, check }: { proposal: ProposalContent; check?: ProposalCheckNote }) {
  const { t } = useTranslation();
  const { newlyViolated, stillViolated } = linkTotals(proposal.dependencies);
  const figures = [
    t("teams.proposal.summary.moves", { count: proposal.moves.length }),
    t("teams.proposal.summary.newly", { count: newlyScheduledCount(proposal.moves) }),
    t("teams.proposal.summary.stay", { count: proposal.unchanged.length }),
    t("teams.proposal.summary.unplaced", { count: proposal.unplaced.length }),
    // 1.7: the pinned milestones the proposal keeps on their dates (they are in neither the moves nor the stays).
    ...(proposal.pinned.length > 0 ? [t("teams.proposal.summary.pinnedCount", { count: proposal.pinned.length })] : []),
  ].join(" · ");
  return (
    <Stack gap={4}>
      <Group gap="sm" align="center">
        <Text size="sm">{figures}</Text>
        {newlyViolated > 0 && (
          <Badge color="red" tt="none" miw="max-content">
            {t("teams.proposal.badge.violated", { count: newlyViolated })}
          </Badge>
        )}
        {stillViolated > 0 && (
          <Badge color="gray" tt="none" miw="max-content">
            {t("teams.proposal.badge.stillViolated", { count: stillViolated })}
          </Badge>
        )}
      </Group>
      {proposal.pinned.length > 0 && (
        <Text size="sm" c="dimmed">
          {t("teams.proposal.summary.pinned", { count: proposal.pinned.length })}
        </Text>
      )}
      {/* Visible only: the verdicts are the proposal's own (all moves accepted) while the ticked subset's check is on its way or has failed. */}
      {check?.failed ? (
        <Text size="sm" c="dimmed">
          {t("teams.proposal.checkFailed")}
        </Text>
      ) : (
        check?.pending && (
          <Text size="sm" c="dimmed">
            {t("teams.proposal.checking")}
          </Text>
        )
      )}
    </Stack>
  );
}

/** The "Pool: X" line of a move: drawn only once the pool's name is known (never a bare "Pool:" while the registry is on its way). */
function PoolLine({ poolId }: { poolId: number }) {
  const { t } = useTranslation();
  const label = usePoolLabel(poolId);
  return label === null ? null : (
    <Text size="xs" c="dimmed">
      {t("pools.factLine")} {label}
    </Text>
  );
}

/**
 * The milestone's name (a link to it on its project's page) with its project as the way into the project page (the team timeline's own links, same accessible names).
 * `poolId` (2.0, only while the block names two or more pools) adds a small "Pool: X" line: the pool the milestone's load counts against.
 */
function MilestoneCell({ id, name, projectId, projectName, live, poolId }: { id: number; name: string; projectId: number; projectName: string; live: boolean; poolId?: number }) {
  return (
    <Stack gap={0}>
      <EntityLink entity={{ kind: "milestone", id, projectId }} name={name} size="sm" fw={500} current={!live} />
      <EntityLink entity={{ kind: "project", id: projectId }} name={projectName} size="xs" current={!live} />
      {poolId !== undefined && <PoolLine poolId={poolId} />}
    </Stack>
  );
}

const VIOLATION_KEYS = {
  successor: { start: "teams.proposal.links.violatesSuccessorStart", end: "teams.proposal.links.violatesSuccessorEnd" },
  predecessor: { start: "teams.proposal.links.violatesPredecessorStart", end: "teams.proposal.links.violatesPredecessorEnd" },
} as const;

/** "would violate: Web › Checkout page must start on 2042-02-26 or later" (start or end by the link type) in red with a red badge. */
function ViolatedLink({ entry }: { entry: LinkAtMove }) {
  const { t } = useTranslation();
  const name = endpointText(entry.other);
  const date = entry.link.check.requiredDate ?? "–";
  return (
    <Group gap={6} align="flex-start" wrap="nowrap">
      <Badge color="red" tt="none" miw="max-content">
        {t("teams.proposal.links.badge")}
      </Badge>
      <Text size="sm" className={classes.proposalViolation}>
        {t(VIOLATION_KEYS[entry.thisIsPredecessor ? "successor" : "predecessor"][requiredEdge(entry.link.type)], { name, date })}
      </Text>
    </Group>
  );
}

/** The Links cell of a move: the links it newly breaks (red) and the violated ones it mends (gray); nothing when none changes. */
function LinksCell({ proposal, move }: { proposal: ProposalContent; move: ScheduleProposalMove }) {
  const { t } = useTranslation();
  const { violates, resolves } = linksAtMove(proposal.dependencies, move);
  return (
    <Stack gap={4}>
      {violates.map((entry) => (
        <ViolatedLink key={entry.link.id} entry={entry} />
      ))}
      {resolves.map((entry) => (
        <Text key={entry.link.id} size="sm" c="dimmed">
          {t("teams.proposal.links.resolves", { name: endpointText(entry.other) })}
        </Text>
      ))}
    </Stack>
  );
}

function MoveRow({
  proposal,
  move,
  checked,
  disabled,
  live,
  withPool,
  onToggle,
}: {
  proposal: ProposalContent;
  move: ScheduleProposalMove;
  checked: boolean;
  disabled: boolean;
  live: boolean;
  withPool: boolean;
  onToggle: (milestoneId: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <Table.Tr>
      <Table.Td>
        <Checkbox checked={checked} disabled={disabled} onChange={() => onToggle(move.milestoneId)} aria-label={t("teams.proposal.acceptRowAria", { name: move.name })} />
      </Table.Td>
      <Table.Td>
        <MilestoneCell id={move.milestoneId} name={move.name} projectId={move.projectId} projectName={move.projectName} live={live} poolId={withPool ? move.poolId : undefined} />
      </Table.Td>
      <Table.Td style={NO_WRAP}>{move.from === null ? t("teams.proposal.unscheduled") : t("teams.proposal.span", { start: move.from.start, end: move.from.end })}</Table.Td>
      <Table.Td style={NO_WRAP}>
        {t("teams.proposal.span", { start: move.to.start, end: move.to.end })}
        <Text size="xs" c="dimmed">
          {t("teams.proposal.days", { count: move.workingDays })}
        </Text>
      </Table.Td>
      <Table.Td>{changeSentence(move, t)}</Table.Td>
      <Table.Td>
        <LinksCell proposal={proposal} move={move} />
      </Table.Td>
    </Table.Tr>
  );
}

/** The milestones the proposal could not place, each with the reason in words (naming the pool while the block names two or more); they have no checkbox (there is nothing to accept). */
/** The reason of an unplaced row naming its pool: the sentence without the pool until the pool's name is known. Only drawn while the block names two or more pools (it reads the registry). */
function PooledReason({ entry, asOf }: { entry: ScheduleProposalUnplaced; asOf: string }) {
  const { t } = useTranslation();
  const named = usePoolLabel(entry.poolId) !== null;
  const values = { date: asOf, weeks: PROPOSAL_HORIZON_WEEKS };
  if (!named) return <>{t(`teams.proposal.unplaced.${entry.reason}`, values)}</>;
  return <Trans i18nKey={`teams.proposal.unplaced.${entry.reason}_POOL`} values={values} components={{ pool: <PoolName poolId={entry.poolId} /> }} />;
}

function UnplacedRows({ unplaced, asOf, live, withPool }: { unplaced: readonly ScheduleProposalUnplaced[]; asOf: string; live: boolean; withPool: boolean }) {
  const { t } = useTranslation();
  return (
    <Table.Tbody>
      <Table.Tr>
        <Table.Th colSpan={COLUMNS} scope="rowgroup">
          {t("teams.proposal.unplaced.title")}
        </Table.Th>
      </Table.Tr>
      {unplaced.map((entry) => (
        <Table.Tr key={entry.milestoneId}>
          <Table.Td aria-hidden />
          <Table.Td>
            <MilestoneCell id={entry.milestoneId} name={entry.name} projectId={entry.projectId} projectName={entry.projectName} live={live} />
          </Table.Td>
          <Table.Td colSpan={COLUMNS - 2}>
            {withPool ? <PooledReason entry={entry} asOf={asOf} /> : t(`teams.proposal.unplaced.${entry.reason}`, { date: asOf, weeks: PROPOSAL_HORIZON_WEEKS })}
          </Table.Td>
        </Table.Tr>
      ))}
    </Table.Tbody>
  );
}

/**
 * The table of a proposal (v0.8; extracted in 1.8 so the cross-team page composes one per team): the summary line with the link badges,
 * the moves (a checkbox per move, "Accept all" in the header, indeterminate while only some of THESE moves are ticked) and the milestones
 * that could not be placed. Controlled, with no actions of its own: the owner holds the selection and the buttons. `check` words the
 * state of the ticked-subset check under the summary; the server decided every date and every link verdict.
 */
export default function ProposalTable({
  proposal,
  selected,
  applying,
  onToggle,
  onSelectAll,
  onSelectNone,
  check,
  label,
  live = true,
}: {
  proposal: ProposalContent;
  selected: ReadonlySet<number>;
  applying: boolean;
  onToggle: (milestoneId: number) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  check?: ProposalCheckNote;
  /** The table's accessible name; several tables on one page (the cross-team sections) each name their team. */
  label?: string;
  /** False for a saved run the plan has moved on from: its milestones and projects may be gone, so their names are text, not links. */
  live?: boolean;
}) {
  const { t } = useTranslation();
  const total = proposal.moves.length;
  // Counted over THIS table's moves: a selection held for several tables (the cross-team page) is wider than one table.
  const ticked = proposal.moves.filter((move) => selected.has(move.milestoneId)).length;
  const all = total > 0 && ticked === total;
  const name = label ?? t("teams.proposal.tableAria");
  // 2.0: the pool is named only while this block's moves and unplaced rows name two or more pools; with one pool the table is as it was.
  const withPool = involvesPools(poolsNamedBy([...proposal.moves, ...proposal.unplaced]));
  return (
    <>
      <Summary proposal={proposal} check={check} />
      <ScrollRegion label={name} minWidth={920} maxHeight={TABLE_MAX_HEIGHT}>
        <Table aria-label={name} stickyHeader>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>
                <VisuallyHidden>{t("teams.proposal.column.accept")}</VisuallyHidden>
                <Checkbox
                  checked={all}
                  indeterminate={ticked > 0 && !all}
                  disabled={total === 0 || applying}
                  onChange={all ? onSelectNone : onSelectAll}
                  aria-label={t("teams.proposal.acceptAll")}
                />
              </Table.Th>
              <Table.Th>{t("teams.proposal.column.milestone")}</Table.Th>
              <Table.Th>{t("teams.proposal.column.current")}</Table.Th>
              <Table.Th>{t("teams.proposal.column.proposed")}</Table.Th>
              <Table.Th>{t("teams.proposal.column.change")}</Table.Th>
              <Table.Th>{t("teams.proposal.column.links")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {proposal.moves.map((move) => (
              <MoveRow key={move.milestoneId} proposal={proposal} move={move} checked={selected.has(move.milestoneId)} disabled={applying} live={live} withPool={withPool} onToggle={onToggle} />
            ))}
          </Table.Tbody>
          {proposal.unplaced.length > 0 && <UnplacedRows unplaced={proposal.unplaced} asOf={proposal.asOf} live={live} withPool={withPool} />}
        </Table>
      </ScrollRegion>
    </>
  );
}
