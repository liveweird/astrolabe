import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Group,
  Menu,
  NativeSelect,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import type { OutlineEntry, OutlinePreview } from "../api/outline";
import { useAfterMenuClose } from "../hooks/useAfterMenuClose";
import type { OutlineEntryEditor } from "../hooks/useOutlineEntries";
import { refOf } from "../utils/entityLinks";
import { OUTLINE_MAX_NAME } from "../utils/outlineEdit";
import { fromCenti, toCenti } from "../utils/outlineTotals";
import { outlineEntryLabel } from "../utils/outlineTree";
import { formatMd } from "../utils/timelineLoad";
import DestructiveMenuItem from "./DestructiveMenuItem";
import EntityLink from "./EntityLink";
import RowActionsMenu from "./RowActionsMenu";
import classes from "../theme.module.css";

const SHRINK = { whiteSpace: "nowrap" } as const;

/** "M 10 · S 4 · C 2" (and "no priority 0.75" when some leaves have none): the parts are abbreviations that name themselves. */
function Figures({ entry }: { entry: OutlineEntry }) {
  const { t } = useTranslation();
  const { must, should, could, none } = entry.byPriority;
  const parts = [
    { key: "MUST", md: must },
    { key: "SHOULD", md: should },
    { key: "COULD", md: could },
  ] as const;
  return (
    <Text size="sm" style={SHRINK}>
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && " · "}
          <abbr title={t(`outline.priority.${part.key}`)}>
            {t(`outline.priority.${part.key}Short`)}
          </abbr>{" "}
          {formatMd(part.md)}
        </span>
      ))}
      {none > 0 &&
        ` · ${t("outline.priority.none").toLowerCase()} ${formatMd(none)}`}
    </Text>
  );
}

/** The entry's team: a linked milestone's own, else (a new entry) the team its create names. */
function teamOf(
  entry: OutlineEntry,
  creates: OutlinePreview["creates"],
): { id: number | null; name: string | null } {
  if (entry.milestone !== null)
    return { id: entry.milestone.teamId, name: entry.milestone.teamName };
  const create = creates.find((candidate) => candidate.entryKey === entry.key);
  return { id: create?.teamId ?? entry.teamId, name: create?.teamName ?? null };
}

/** What the owner chain edits on an entry: its name (a new milestone's, or a linked one's pending rename), a new one's team, its place in the list, its removal. */
export interface EntryEditing {
  editor: OutlineEntryEditor;
  teams: readonly { id: number; name: string }[];
  index: number;
  count: number;
  /** The entry whose row takes the focus when this one is removed: the one below, else the one above, else none. */
  neighbour: string | null;
  /** Puts the focus on an entry's row (after a move, a removal or a link); null is "no row left": the form that adds a milestone. */
  focusRow: (key: string | null) => void;
}

function EntryName({
  entry,
  editing,
}: {
  entry: OutlineEntry;
  editing: EntryEditing;
}) {
  const { t } = useTranslation();
  const shown = outlineEntryLabel(entry, "");
  return (
    <TextInput
      key={shown}
      size="xs"
      aria-label={t("outline.entries.nameAria", { name: shown })}
      defaultValue={shown}
      maxLength={OUTLINE_MAX_NAME}
      onBlur={(event) => {
        const field = event.currentTarget;
        // A name the list refuses (blank, or unchanged once cleaned) puts the shown name back.
        if (
          field.value !== shown &&
          !editing.editor.rename(entry.key, field.value)
        )
          field.value = shown;
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        else if (event.key === "Escape") {
          event.currentTarget.value = shown;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function EntryTeam({
  entry,
  editing,
}: {
  entry: OutlineEntry;
  editing: EntryEditing;
}) {
  const { t } = useTranslation();
  const label = outlineEntryLabel(entry, "");
  return (
    <NativeSelect
      size="xs"
      aria-label={t("outline.entries.teamAria", { name: label })}
      value={entry.teamId === null ? "" : String(entry.teamId)}
      data={[
        { value: "", label: t("outline.entries.chooseTeam") },
        ...editing.teams.map((team) => ({
          value: String(team.id),
          label: team.name,
        })),
      ]}
      onChange={(event) =>
        editing.editor.setTeam(
          entry.key,
          event.currentTarget.value === ""
            ? null
            : Number(event.currentTarget.value),
        )
      }
    />
  );
}

function EntryMenu({
  entry,
  editing,
}: {
  entry: OutlineEntry;
  editing: EntryEditing;
}) {
  const { t } = useTranslation();
  const { editor, index, count, focusRow } = editing;
  const label = outlineEntryLabel(entry, t("outline.milestones.gone"));
  // The action runs once the menu has finished closing: Mantine's focus return to the kebab would otherwise undo the focus it sets (or find the row removed).
  const { later, closed } = useAfterMenuClose();
  const move = (direction: -1 | 1) => {
    if (editor.move(entry.key, direction)) focusRow(entry.key);
  };
  const remove = () => {
    if (editor.remove(entry.key)) focusRow(editing.neighbour);
  };
  return (
    <RowActionsMenu
      label={t("outline.entries.menuAria", { name: label })}
      onClosed={closed}
    >
      <Menu.Item disabled={index === 0} onClick={later(() => move(-1))}>
        {t("outline.entries.up")}
      </Menu.Item>
      <Menu.Item disabled={index === count - 1} onClick={later(() => move(1))}>
        {t("outline.entries.down")}
      </Menu.Item>
      <Menu.Divider />
      <DestructiveMenuItem onClick={later(remove)}>
        {t("outline.entries.remove")}
      </DestructiveMenuItem>
    </RowActionsMenu>
  );
}

/** One entry of the list: its name, team, figures by priority and total; with `editing` the name and (a new entry's) team are fields and the last cell is its menu. */
export default function OutlineEntryRow({
  entry,
  preview,
  editing,
}: {
  entry: OutlineEntry;
  preview: OutlinePreview;
  editing: EntryEditing | null;
}) {
  const { t } = useTranslation();
  const team = teamOf(entry, preview.creates);
  // Hundredths, like the server: 0.1 + 0.2 is 0.3 and equals a plan figure of 0.3.
  const total =
    toCenti(entry.byPriority.must) +
    toCenti(entry.byPriority.should) +
    toCenti(entry.byPriority.could) +
    toCenti(entry.byPriority.none);
  const plan =
    entry.milestone === null ? null : toCenti(entry.milestone.estimateMd);
  const kept = preview.kept.some(
    (item) => item.entryKey === entry.key && item.reason === "NOTHING_ASSIGNED",
  );
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (
      editing === null ||
      event.target !== event.currentTarget ||
      !event.altKey ||
      !event.shiftKey
    )
      return;
    const direction =
      event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (direction === 0) return;
    event.preventDefault();
    if (editing.editor.move(entry.key, direction)) editing.focusRow(entry.key);
  };
  return (
    <Table.Tr
      data-entry-key={entry.key}
      tabIndex={-1}
      className={classes.outlineStop}
      onKeyDown={onKeyDown}
    >
      <Table.Td>
        {editing !== null && !entry.gone ? (
          <Group gap="xs" wrap="nowrap">
            <EntryName entry={entry} editing={editing} />
            {entry.milestoneId === null && (
              <Badge>{t("outline.milestones.isNew")}</Badge>
            )}
          </Group>
        ) : (
          <Group gap="xs" wrap="wrap">
            <Text size="sm">
              {outlineEntryLabel(entry, t("outline.milestones.gone"))}
            </Text>
            {entry.milestoneId === null && (
              <Badge>{t("outline.milestones.isNew")}</Badge>
            )}
            {entry.gone && (
              <Badge color="orange">{t("outline.milestones.gone")}</Badge>
            )}
          </Group>
        )}
        {entry.name !== null &&
          entry.milestone !== null &&
          entry.name !== entry.milestone.name && (
            <Text size="xs" c="dimmed">
              {t("outline.milestones.renamedFrom", {
                name: entry.milestone.name,
              })}
            </Text>
          )}
      </Table.Td>
      <Table.Td>
        {editing !== null && entry.milestoneId === null ? (
          <EntryTeam entry={entry} editing={editing} />
        ) : team.name === null ? (
          t("outline.milestones.teamUnknown")
        ) : (
          <EntityLink entity={refOf("team", team.id)} name={team.name} />
        )}
      </Table.Td>
      <Table.Td>
        <Figures entry={entry} />
      </Table.Td>
      <Table.Td ta="right">
        <Text size="sm">{formatMd(fromCenti(total))}</Text>
        {kept ? (
          <Text size="xs" c="dimmed">
            {t("outline.milestones.kept")}
          </Text>
        ) : (
          plan !== null &&
          plan !== total && (
            <Text size="xs" c="dimmed">
              {t("outline.milestones.inPlan", {
                md: formatMd(fromCenti(plan)),
              })}
            </Text>
          )
        )}
      </Table.Td>
      {editing !== null && (
        <Table.Td style={{ width: 1 }} ta="right">
          <EntryMenu entry={entry} editing={editing} />
        </Table.Td>
      )}
    </Table.Tr>
  );
}
