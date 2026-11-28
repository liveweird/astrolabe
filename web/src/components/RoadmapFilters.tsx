import { Select, Switch } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { RoadmapView } from "../api/roadmap";
import { ownerOptions, programOptions, workStreamOptions, type NamedId, type RoadmapFilters } from "../utils/roadmapRows";
import { usePools } from "../hooks/usePools";
import ProgramPickField from "./ProgramPickField";

const SEVERITIES = ["WARNING", "INFO"] as const;

const toOptions = (options: readonly NamedId[]) => options.map((option) => ({ value: String(option.id), label: option.name }));

/**
 * The fields of the roadmap's filter panel: work stream, team (a project matches when it has milestones on the team), owner, the flag severity (a project matches when
 * one of its flags has it), "flagged only", "unranked projects only", the pool (only while the registry holds two or more pools; the PROJECT's pool, a milestone's own pool does not count)
 * and the program pick (a multi-select, empty = every program; the key is shared with the programs page). The page keeps the state and the persistence;
 * the options come from the view, so they only offer what the plan has.
 */
export default function RoadmapFilterFields({
  view,
  filters,
  onFilters,
  pick,
  onPick,
}: {
  view: RoadmapView;
  filters: RoadmapFilters;
  onFilters: (change: Partial<RoadmapFilters>) => void;
  /** The ids of the picked programs that still exist. */
  pick: readonly number[];
  onPick: (ids: number[]) => void;
}) {
  const { t } = useTranslation();
  const { pools, multiple } = usePools();
  const idOf = (value: string | null) => (value === null ? null : Number(value));
  return (
    <>
      <ProgramPickField programs={programOptions(view)} pick={pick} onPick={onPick} />
      <Select
        label={t("roadmap.filter.workStream")}
        placeholder={t("common.state.any")}
        data={toOptions(workStreamOptions(view))}
        value={filters.workStreamId === null ? null : String(filters.workStreamId)}
        onChange={(value) => onFilters({ workStreamId: idOf(value) })}
        searchable
        clearable
        clearButtonProps={{ "aria-label": t("roadmap.filter.clearWorkStream") }}
      />
      <Select
        label={t("roadmap.filter.team")}
        placeholder={t("common.state.any")}
        data={toOptions(view.teams)}
        value={filters.teamId === null ? null : String(filters.teamId)}
        onChange={(value) => onFilters({ teamId: idOf(value) })}
        searchable
        clearable
        clearButtonProps={{ "aria-label": t("roadmap.filter.clearTeam") }}
      />
      <Select
        label={t("roadmap.filter.owner")}
        placeholder={t("common.state.any")}
        data={toOptions(ownerOptions(view))}
        value={filters.ownerPersonId === null ? null : String(filters.ownerPersonId)}
        onChange={(value) => onFilters({ ownerPersonId: idOf(value) })}
        searchable
        clearable
        clearButtonProps={{ "aria-label": t("roadmap.filter.clearOwner") }}
      />
      <Select
        label={t("roadmap.filter.severity")}
        placeholder={t("common.state.any")}
        data={SEVERITIES.map((severity) => ({ value: severity, label: t(`roadmap.flags.${severity}`) }))}
        value={filters.severity}
        onChange={(value) => onFilters({ severity: value === "WARNING" || value === "INFO" ? value : null })}
        clearable
        clearButtonProps={{ "aria-label": t("roadmap.filter.clearSeverity") }}
      />
      {multiple && (
        <Select
          label={t("roadmap.filter.pool")}
          description={t("roadmap.filter.poolHint")}
          placeholder={t("common.state.any")}
          data={pools.map((pool) => ({ value: String(pool.id), label: pool.name }))}
          value={filters.poolId === null ? null : String(filters.poolId)}
          onChange={(value) => onFilters({ poolId: idOf(value) })}
          clearable
          clearButtonProps={{ "aria-label": t("roadmap.filter.clearPool") }}
        />
      )}
      <Switch label={t("roadmap.filter.flaggedOnly")} checked={filters.flaggedOnly} onChange={(event) => onFilters({ flaggedOnly: event.currentTarget.checked })} pb={6} />
      <Switch label={t("roadmap.filter.unrankedOnly")} checked={filters.unrankedOnly} onChange={(event) => onFilters({ unrankedOnly: event.currentTarget.checked })} pb={6} />
    </>
  );
}
