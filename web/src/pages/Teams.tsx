import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button, Select, Stack, Text } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconPlus, IconUsersGroup } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAdmin } from "../auth";
import { getTeamLoadView, TEAM_LOAD_KEY, type TeamLoadRow } from "../api/teamLoad";
import { deleteTeam, getTeam, type TeamResponse } from "../api/teams";
import ClearableTextInput from "../components/ClearableTextInput";
import ConfirmDeleteModal from "../components/ConfirmDeleteModal";
import EmptyState from "../components/EmptyState";
import ErrorAlert from "../components/ErrorAlert";
import FilterPanel from "../components/FilterPanel";
import LoadingBlock from "../components/LoadingBlock";
import PageHeader from "../components/PageHeader";
import type { SortDir } from "../components/SortHeader";
import TeamEditorModal from "../components/TeamEditorModal";
import TeamsTable, { TeamsFacts } from "../components/TeamsTable";
import { useDeleteConfirm } from "../hooks/useDeleteConfirm";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { FILTER_DEBOUNCE_MS } from "../hooks/usePagedSort";
import { useStoredState } from "../hooks/useStoredState";
import { useTeamColours } from "../hooks/useTeamColours";
import { refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage } from "../utils/saveError";
import { teamPath } from "../utils/teamLinks";
import { isTeamSortField, nextSort, sortTeams, type TeamSortField } from "../utils/teamLoadSort";
import { isNarrowing, parseTeamLoadFilter, teamLoadFilterParams, teamsKept } from "../utils/teamLoadFilters";

const CHOICES = ["all", "overloaded", "wip", "any"] as const;
type Choice = (typeof CHOICES)[number];

const isSortDir = (value: unknown) => value === "asc" || value === "desc";

/**
 * The Teams page (`/teams`, 1.32: the Team load page folded into it): ONE table of every team with its manager, milestones, the ones not scheduled and
 * its overloaded, over-WIP and without-capacity weeks, from the one unpaged `GET /views/team-load` (at most 200 rows, `truncated` says so; the colour
 * comes from the cached teams read, no view names it). Everyone reads it; an ADMIN also creates, edits and deletes teams (a modal per team, the row's kebab).
 * "Show" (`?warning=`) lives in the URL (a change `replace`s the entry, so Home's two capacity badges, the old `/team-load` address, a reload and Back all
 * restore the view); the Name filter is page state (as you type, not in the URL, not remembered). The filters only hide rows: the facts line always shows the
 * document's totals, and "Showing N of M teams" says when the table is narrower than the document. The weeks behind the warning figures are on each team's
 * page (1.36: the badges of a row link to its weekly load table, `teamWeeklyLoadPath`; the "Weeks with a warning" section of 1.21 is gone). Every column
 * sorts (`utils/teamLoadSort.ts`; the field and the direction are remembered per browser, not in the URL), by default the name, the document's order.
 */
export default function Teams() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const admin = useAdmin();
  const [params, setParams] = useSearchParams();
  const filter = parseTeamLoadFilter(params);
  const [name, setName] = useState("");
  const [sortField, setSortField] = useStoredState<TeamSortField>("teams.sortField", "name", isTeamSortField);
  const [sortDir, setSortDir] = useStoredState<SortDir>("teams.sortDir", "asc", isSortDir);
  const { data, isLoading, isError, error } = useQuery({ queryKey: TEAM_LOAD_KEY, queryFn: getTeamLoadView });
  const colours = useTeamColours();

  // The editor takes the DETAIL shape (it prefills from it); the document's row only has the summary, so Edit fetches the team first - through the
  // detail query key, so the page shares the cache.
  const [editorTarget, setEditorTarget] = useState<TeamResponse | "new" | null>(null);
  // Edit opens after the fetch, long after the click ended: `claim` takes the row menu's kebab in the click itself.
  const { claim } = useDialogFocus(editorTarget !== null);
  async function openEditor(row: TeamLoadRow) {
    const team = await claim(queryClient.fetchQuery({ queryKey: ["teams", "detail", row.id], queryFn: () => getTeam(row.id) }));
    setEditorTarget(team);
  }
  // A team write moves the team (the cached teams reads) and every plan view that shows it: this page's document, Home, the team page.
  const refreshAfterWrite = () => refreshQueriesAfterMutation(queryClient, ["teams"], ["plan"]);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const remove = useDeleteConfirm<TeamLoadRow>({
    mutationFn: (row) => deleteTeam(row.id),
    onSuccess: refreshAfterWrite,
    successMessage: t("teams.toast.deleted"),
    focusAfterDelete: titleRef,
  });

  const choose = (choice: Choice) => setParams(teamLoadFilterParams({ ...filter, warning: choice === "all" ? undefined : choice }), { replace: true });
  const all = data?.teams ?? [];
  const narrowing = { warning: filter.warning, name };
  const kept = teamsKept(all, narrowing);
  const rows = sortTeams(kept, sortField, sortDir);
  const onSort = (field: TeamSortField) => {
    const next = nextSort({ field: sortField, dir: sortDir }, field);
    setSortField(next.field);
    setSortDir(next.dir);
  };
  // Only the ANNOUNCED count waits for typing to pause (the rows follow every keystroke); an emptied name is announced at once.
  const [settledName] = useDebouncedValue(name.trim(), FILTER_DEBOUNCE_MS);
  const announced = { warning: filter.warning, name: name.trim() === "" ? "" : settledName };
  // An empty list is a claim about a READ: made only from an answer, never over a failed refresh.
  const settled = data !== undefined && !isError;

  return (
    <Stack gap="md">
      <PageHeader
        titleRef={titleRef}
        title={t("teams.title")}
        description={t("teams.intro")}
        actions={
          admin && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setEditorTarget("new")}>
              {t("teams.newTeam")}
            </Button>
          )
        }
      />

      <FilterPanel activeFilterCount={(name.trim() === "" ? 0 : 1) + (filter.warning === undefined ? 0 : 1)} storageKey="teams">
        <ClearableTextInput label={t("common.field.name")} value={name} onChange={setName} clearLabel={t("common.filter.clearName")} />
        <Select
          label={t("teamLoad.filter.warning")}
          data={CHOICES.map((choice) => ({ value: choice, label: t(`teamLoad.warning.${choice}`) }))}
          value={filter.warning ?? "all"}
          onChange={(selected) => selected !== null && choose(selected as Choice)}
          allowDeselect={false}
        />
      </FilterPanel>

      {isError && <ErrorAlert error={error} title={t("teams.loadFailed")} />}
      {isLoading && <LoadingBlock />}
      {data && (
        <Stack gap={4}>
          <TeamsFacts totals={data.totals} />
          <Text size="sm" c="dimmed" role="status">
            {isNarrowing(announced) ? t("teams.shownOf", { shown: teamsKept(all, announced).length, count: all.length }) : null}
          </Text>
        </Stack>
      )}

      {settled && data.totals.teams === 0 && <EmptyState icon={IconUsersGroup} label={t("teams.empty")} />}
      {settled && !data.truncated && data.totals.teams > 0 && rows.length === 0 && (
        <Stack gap="sm" align="center">
          <EmptyState icon={IconUsersGroup} label={t("teams.noMatch")} />
          <Button
            variant="default"
            size="compact-sm"
            onClick={() => {
              setName("");
              choose("all");
            }}
          >
            {t("teamLoad.showAll")}
          </Button>
        </Stack>
      )}
      {data && rows.length > 0 && (
        <TeamsTable
          rows={rows}
          colours={colours}
          admin={admin}
          sortField={sortField}
          sortDir={sortDir}
          onSort={onSort}
          onEdit={(row) => void openEditor(row)}
          onDelete={remove.requestDelete}
        />
      )}
      {data?.truncated && (
        <Text size="sm" c="dimmed">
          {t("teamLoad.truncated", { count: data.teams.length })}
        </Text>
      )}

      {editorTarget !== null && (
        <TeamEditorModal
          target={editorTarget === "new" ? null : editorTarget}
          onClose={() => setEditorTarget(null)}
          onSaved={async (saved) => {
            setEditorTarget(null);
            await refreshAfterWrite();
            // A NEW team lands on its page.
            if (saved) navigate(teamPath(saved.id));
          }}
        />
      )}

      <ConfirmDeleteModal
        confirm={remove}
        title={t("teams.deleteTitle")}
        errorTitle={t("teams.deleteFailed")}
        errorMessage={(err) =>
          saveErrorMessage(err, t, {
            conflict: "teams.deleteConflict",
            failedStatus: "common.error.actionFailedStatus",
            failed: "common.error.actionFailed",
          })
        }
        body={(team) => t("teams.deleteBody", { name: team.name })}
      />
    </Stack>
  );
}
