import { useTranslation } from "react-i18next";
import { Badge, Checkbox, Group, NativeSelect, Table, Text } from "@mantine/core";
import type { TFunction } from "i18next";
import type { JiraImportItem } from "../api/jira";
import { manDaysText } from "../utils/formatNumber";
import { infoText, reasonText } from "../utils/jiraImportText";
import { hasOwnerChoice, isMatchRow, type MatchChange } from "../utils/jiraImport";
import JiraKeyLink from "./JiraKeyLink";
import JiraImportRowMatch from "./JiraImportRowMatch";
import type { VirtualRowProps } from "./JiraImportVirtualTable";
import PersonSelect from "./PersonSelect";
import type { PickedOption } from "./SearchPicker";

/**
 * One fixed height for every preview row (the virtualiser's contract). The tallest cell is the details one: a 30 px team select, a dates line
 * that may wrap to two lines, one info line. Clamped text stays whole in the DOM (and in its `title`).
 */
export const IMPORT_ROW_HEIGHT = 88;

export type TeamOption = { value: string; label: string };

const levelKey = (level: JiraImportItem["level"]) => `jira.mapping.level.${level.toLowerCase() as "program" | "project" | "milestone"}` as const;

/** Where a CREATE lands / what a BIND links to, in words. Absent for a SKIP row. */
function landingText(item: JiraImportItem, t: TFunction): string | null {
  if (item.action === "BIND") return item.target ? t("jira.import.row.linksTo", { name: item.target.nodeName }) : null;
  if (item.action !== "CREATE") return null;
  if (item.level === "PROGRAM" || !item.parent) return t("jira.import.row.underStream");
  const key = item.parent.kind === "NEW_ROW" ? "jira.import.row.underNew" : item.parent.kind === "DEFAULT" ? "jira.import.row.underDefault" : "jira.import.row.underExisting";
  return t(key, { name: item.parent.nodeName });
}

/** Dates and the converted estimate on one line; "—" when the row has neither (a redacted or non-milestone row), so no cell is ever blank. */
function figuresText(item: JiraImportItem, t: TFunction, copyDates: boolean): string {
  const parts: string[] = [];
  if (item.startDate && item.endDate) {
    // A project row's dates are the target window it will be created with (1.14), a milestone's the span it will be scheduled on.
    parts.push(t(item.level === "PROJECT" ? "jira.import.row.targetWindow" : "jira.import.row.dates", { start: item.startDate, end: item.endDate }));
  }
  else if (item.level === "MILESTONE" && item.action === "CREATE") parts.push(t(copyDates ? "jira.import.row.noDates" : "jira.import.row.datesOff"));
  if (item.action === "CREATE" && item.level === "MILESTONE" && item.estimateMd != null) parts.push(manDaysText(t, item.estimateMd));
  return parts.length > 0 ? parts.join(" · ") : "—";
}

function ActionCell({
  item,
  blocker,
  change,
  locked,
  onMatch,
  t,
}: {
  item: JiraImportItem;
  blocker: JiraImportItem | undefined;
  change: MatchChange | undefined;
  locked: boolean;
  onMatch: (change: MatchChange | null) => void;
  t: TFunction;
}) {
  const skip = item.action === "SKIP";
  // Orange = something to look at; an item that is simply already linked is not a warning.
  const color = blocker || (skip && item.reason !== "ALREADY_BOUND") ? "orange" : "gray";
  const label = blocker
    ? t("jira.import.action.notImported")
    : item.action === "CREATE"
      ? t("jira.import.action.create")
      : item.action === "BIND"
        ? t("jira.import.action.bind")
        : t("jira.import.action.skip");
  const note = blocker
    ? t("jira.import.row.parentUnticked", { key: blocker.issueKey })
    : skip && item.reason
      ? reasonText(item.reason, t, item.target?.nodeName)
      : null;
  // A match row (1.15) keeps the fixed row height: the badge and the match button share one line, and the match sentence and this note are ONE line each.
  const matchRow = change !== undefined || isMatchRow(item);
  return (
    <>
      <Group gap={6} wrap="nowrap">
        {/* The badge is the part that gives way (min-width 0, an ellipsis, the full label in its title) so a long label never pushes the match button out of the cell. */}
        <Badge color={color} variant={item.action === "CREATE" ? "outline" : "light"} tt="none" miw={0} title={label}>
          {label}
        </Badge>
        <JiraImportRowMatch part="button" item={item} change={change} disabled={locked} onChange={onMatch} />
      </Group>
      {note !== null && (
        <Text size="xs" c={blocker ? undefined : "dimmed"} lineClamp={matchRow ? 1 : 3} title={note}>
          {note}
        </Text>
      )}
      <JiraImportRowMatch part="line" item={item} change={change} disabled={locked} onChange={onMatch} />
    </>
  );
}

function DetailsCell({
  item,
  copyDates,
  teams,
  teamId,
  onTeam,
  owner,
  ownerPicked,
  onOwner,
  locked,
  t,
}: {
  item: JiraImportItem;
  copyDates: boolean;
  teams: readonly TeamOption[] | null;
  teamId: number | null;
  onTeam: (teamId: number) => void;
  owner: PickedOption | null;
  ownerPicked: boolean;
  onOwner: (owner: PickedOption | null) => void;
  /** A call is in flight: the per-row controls wait (an edit made now would be lost when the next preview replaces the step). */
  locked: boolean;
  t: TFunction;
}) {
  const figures = figuresText(item, t, copyDates);
  const infos = item.infos.map((info) => infoText(info, t)).join(" · ");
  // The row's own team is always an option: a team outside the list the page loaded must not display as another one.
  const own = item.team;
  const teamOptions =
    item.action === "CREATE" && item.level === "MILESTONE" && own != null && teams !== null
      ? teams.some((team) => team.value === String(own.id))
        ? teams
        : [...teams, { value: String(own.id), label: own.name }]
      : null;
  return (
    <>
      {teamOptions !== null && (
        <NativeSelect
          size="xs"
          disabled={locked}
          aria-label={t("jira.import.row.teamAria", { key: item.issueKey })}
          data={teamOptions as TeamOption[]}
          value={String(teamId ?? item.team?.id)}
          onChange={(event) => onTeam(Number(event.currentTarget.value))}
        />
      )}
      {owner !== null && hasOwnerChoice(item) && (
        <PersonSelect
          compact
          disabled={locked}
          clearable={ownerPicked}
          label={t("jira.import.row.ownerAria", { key: item.issueKey })}
          placeholder={t("plan.pickOwner")}
          clearLabel={t("jira.import.row.ownerReset")}
          picked={owner}
          onPick={onOwner}
        />
      )}
      {teamOptions === null && item.team && (
        <Text size="xs" lineClamp={1}>
          {t(item.team.rule === "MATCHED" ? "jira.import.row.teamMatched" : "jira.import.row.teamDefault", { name: item.team.name })}
        </Text>
      )}
      <Text size="xs" lineClamp={2} title={figures}>
        {figures}
      </Text>
      {infos !== "" && (
        <Text size="xs" c="dimmed" lineClamp={1} title={infos}>
          {infos}
        </Text>
      )}
    </>
  );
}

/**
 * One preview row. A SKIP row has no checkbox (a dash stands in) and says why in words; an unticked row that lands under an unticked
 * parent says so (`blocker`) before the user submits. The name falls back to the key: a non-admin's SKIP row arrives with an empty summary
 * and `name` = key, and a cell must never be blank. Under an active import filter a non-admin's SKIP row arrives with NO key (null, a blank
 * name and a synthetic `hidden-n` id): the key cell shows a "Hidden" placeholder and the name cell a dash. A milestone's team is a `NativeSelect` (the row's own override, sent as
 * `overrides.teamId`); a program or project row that would be CREATED has a compact owner picker (`owner`: the row's own pick, else the dialog's
 * owner; sent as `overrides.ownerPersonId` only when it differs; clearing it goes back to the dialog's owner); everything is clamped to the fixed row height.
 */
export default function JiraImportRow({
  item,
  siteUrl,
  copyDates,
  ticked,
  blocker,
  teams,
  teamId,
  onTick,
  onTeam,
  owner,
  ownerPicked,
  onOwner,
  matchChange,
  locked,
  onMatch,
  rowProps,
}: {
  item: JiraImportItem;
  siteUrl: string;
  copyDates: boolean;
  ticked: boolean;
  blocker: JiraImportItem | undefined;
  teams: readonly TeamOption[] | null;
  teamId: number | null;
  onTick: (on: boolean) => void;
  onTeam: (teamId: number) => void;
  owner: PickedOption | null;
  /** The row has its OWN pick (so there is something to clear); otherwise it shows the dialog's owner and offers no clear button. */
  ownerPicked: boolean;
  onOwner: (owner: PickedOption | null) => void;
  /** The pending change to this row's suggested match (1.15), if any; `onMatch(null)` takes it back. */
  matchChange: MatchChange | undefined;
  /** A call is in flight: the row's match buttons wait. */
  locked: boolean;
  onMatch: (change: MatchChange | null) => void;
  rowProps: VirtualRowProps;
}) {
  const { t } = useTranslation();
  const name = item.name.trim() === "" ? (item.issueKey ?? "—") : item.name;
  const landing = landingText(item, t);
  const typeLevel = item.typeName ? t("jira.import.row.typeAs", { type: item.typeName, level: t(levelKey(item.level)).toLowerCase() }) : t(levelKey(item.level));
  return (
    <Table.Tr {...rowProps}>
      <Table.Td w={44}>
        {item.action === "SKIP" ? (
          <span aria-hidden="true">–</span>
        ) : (
          <Checkbox checked={ticked} disabled={locked} onChange={(event) => onTick(event.currentTarget.checked)} aria-label={t("jira.import.preview.rowAria", { key: item.issueKey })} />
        )}
      </Table.Td>
      <Table.Td w={150}>
        <Text size="sm" fw={500}>
          {item.issueKey === null ? (
            <Text span c="dimmed" title={t("jira.import.row.keyHiddenHint")}>
              {t("jira.import.row.keyHidden")}
            </Text>
          ) : (
            <JiraKeyLink issueKey={item.issueKey} siteUrl={siteUrl} />
          )}
        </Text>
        <Text size="xs" c="dimmed" lineClamp={1} title={typeLevel}>
          {typeLevel}
        </Text>
      </Table.Td>
      <Table.Td>
        <Text size="sm" fw={500} lineClamp={1} title={name}>
          {name}
        </Text>
        <Text size="xs" c="dimmed" lineClamp={2} title={landing ?? undefined}>
          {landing ?? "—"}
        </Text>
      </Table.Td>
      <Table.Td w={250}>
        <ActionCell item={item} blocker={blocker} change={matchChange} locked={locked} onMatch={onMatch} t={t} />
      </Table.Td>
      <Table.Td w={280}>
        <DetailsCell item={item} copyDates={copyDates} teams={teams} teamId={teamId} onTeam={onTeam} owner={owner} ownerPicked={ownerPicked} onOwner={onOwner} locked={locked} t={t} />
      </Table.Td>
    </Table.Tr>
  );
}
