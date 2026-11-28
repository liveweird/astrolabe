import { Fragment, useRef, useState } from "react";
import { Badge, Button, Group, Menu, Stack, Table, Text, Title } from "@mantine/core";
import { IconGauge, IconPencil, IconPercentage, IconPlus, IconTrash } from "@tabler/icons-react";
import { useQueryClient } from "@tanstack/react-query";
import { Trans, useTranslation } from "react-i18next";
import { deleteCapacityPeriod, type CapacityPeriod, type TeamView } from "../api/teams";
import { useDeleteConfirm } from "../hooks/useDeleteConfirm";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { usePools } from "../hooks/usePools";
import { refreshFlowCapacity } from "../utils/flowRefresh";
import { formatMd } from "../utils/formatNumber";
import { saveErrorMessage } from "../utils/saveError";
import CapacityPeriodModal from "./CapacityPeriodModal";
import CapacitySplitModal from "./CapacitySplitModal";
import ConfirmDeleteModal from "./ConfirmDeleteModal";
import DestructiveMenuItem from "./DestructiveMenuItem";
import EmptyState from "./EmptyState";
import PoolName from "./PoolName";
import RowActionsMenu from "./RowActionsMenu";
import ScrollRegion from "./ScrollRegion";
import TeamBaselineCapacity from "./TeamBaselineCapacity";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";

type Editor = { kind: "create" } | { kind: "edit"; period: CapacityPeriod } | { kind: "split"; period: CapacityPeriod };

/**
 * The team's Capacity section: its periods (the date each takes effect, man-days per week, the optional WIP limit — "—" when none),
 * oldest first as the server lists them. This table is where the limits are READ (the weekly load carries only the verdicts). Adding,
 * editing and deleting are the view's `can.editCapacity` (the team's manager or an ADMIN) — the server's guard is the rule. Capacity is
 * team data, not plan state: a write refreshes the view (`["plan"]`) and bumps no revision. `readOnly` hides Add/Edit/Delete and the empty-state hint
 * and unmounts an open editor or delete confirm while a schedule proposal is open or being requested (a capacity change would void the
 * proposal's premise: the manager discards first). 2.0: a "Split" column ("Product 75 % (7.50) · Maintenance 25 % (2.50)", the server's per-pool
 * man-days) appears only when a listed period splits between two or more pools, and the row menu's "Change split…" (only while the registry holds
 * two or more pools) opens `CapacitySplitModal`, which keeps a Flow period Flow's.
 */
export default function TeamCapacity({ view, readOnly = false }: { view: TeamView; readOnly?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  useDialogFocus(editor !== null);
  const { periods } = view.capacity;
  const canEdit = view.team.can.editCapacity;
  const { multiple } = usePools();
  const showSplit = periods.some((period) => period.pools.length >= 2);
  const refresh = () => refreshFlowCapacity(queryClient);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const removal = useDeleteConfirm<CapacityPeriod>({
    mutationFn: (period) => deleteCapacityPeriod(period.id),
    onSuccess: refresh,
    successMessage: t("teams.view.toast.periodDeleted"),
    focusAfterDelete: headingRef,
  });
  // A proposal opening (or being requested) closes whatever was open: the editor and the delete confirm are not rendered while read-only,
  // and they must not come back on their own when it is over.
  if (readOnly && (editor !== null || removal.target !== null)) {
    if (editor !== null) setEditor(null);
    removal.cancelDelete();
  }
  return (
    <Stack gap="xs">
      <Group gap="sm" align="center" justify="space-between">
        <Title order={3} size="h4" ref={headingRef} tabIndex={-1}>
          {t("teams.view.capacityTitle")}
        </Title>
        {canEdit && !readOnly && (
          <Button variant="default" size={TOOLBAR_CONTROL_SIZE} leftSection={<IconPlus size={14} />} onClick={() => setEditor({ kind: "create" })}>
            {t("teams.view.action.addPeriod")}
          </Button>
        )}
      </Group>
      {periods.length === 0 ? (
        <EmptyState icon={IconGauge} label={t("teams.view.noCapacity")} hint={readOnly ? undefined : t(canEdit ? "teams.view.noCapacityHint" : "teams.view.noCapacityHintReadOnly")} />
      ) : (
        <>
          <Text size="sm" c="dimmed">
            {t("teams.view.capacityIntro")}
          </Text>
          <ScrollRegion label={t("teams.view.capacityAria")} minWidth={520}>
            <Table aria-label={t("teams.view.capacityAria")}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("teams.view.period.effectiveFrom")}</Table.Th>
                  <Table.Th>{t("teams.view.period.mdPerWeek")}</Table.Th>
                  <Table.Th>{t("teams.view.period.wipLimit")}</Table.Th>
                  {showSplit && <Table.Th>{t("teams.view.split.column")}</Table.Th>}
                  <Table.Th aria-label={t("common.table.operations")} style={{ width: 1 }} />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {periods.map((period) => (
                  <Table.Tr key={period.id}>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {period.effectiveFrom}
                        {period.source === "FLOW" && (
                          <Badge color="gray" tt="none" title={period.flowSprintName ?? undefined}>
                            {t("teams.view.period.sourceFlow")}
                          </Badge>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>{formatMd(period.mdPerWeek)}</Table.Td>
                    <Table.Td>{period.wipLimit ?? "—"}</Table.Td>
                    {showSplit && (
                      <Table.Td>
                        {period.pools.map((share, index) => (
                          <Fragment key={share.poolId}>
                            {index > 0 && " · "}
                            <Text span inherit style={{ whiteSpace: "nowrap" }}>
                              <Trans
                                i18nKey="teams.view.split.item"
                                values={{ percent: share.percent, md: formatMd(share.mdPerWeek) }}
                                components={{ pool: <PoolName poolId={share.poolId} /> }}
                              />
                            </Text>
                          </Fragment>
                        ))}
                      </Table.Td>
                    )}
                    <Table.Td style={{ width: 1 }} ta="right">
                      {canEdit && !readOnly && (
                        <RowActionsMenu label={t("common.table.operationsAria", { name: period.effectiveFrom })}>
                          <Menu.Item
                            leftSection={<IconPencil size={14} />}
                            onClick={() => setEditor({ kind: "edit", period })}
                            aria-label={t("teams.view.action.editPeriod", { date: period.effectiveFrom })}
                          >
                            {t("common.action.edit")}
                          </Menu.Item>
                          {multiple && (
                            <Menu.Item
                              leftSection={<IconPercentage size={14} />}
                              onClick={() => setEditor({ kind: "split", period })}
                              aria-label={t("teams.view.split.changeAria", { date: period.effectiveFrom })}
                            >
                              {t("teams.view.split.change")}
                            </Menu.Item>
                          )}
                          <DestructiveMenuItem
                            leftSection={<IconTrash size={14} />}
                            onClick={() => removal.requestDelete(period)}
                            aria-label={t("teams.view.action.deletePeriod", { date: period.effectiveFrom })}
                          >
                            {t("common.action.delete")}
                          </DestructiveMenuItem>
                        </RowActionsMenu>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollRegion>
        </>
      )}
      {/* 1.26: the capacity the picked baseline froze ("was"), read-only, under the current periods. */}
      {view.baseline !== undefined && <TeamBaselineCapacity baseline={view.baseline} />}
      {editor?.kind === "split" && !readOnly && (
        <CapacitySplitModal
          period={editor.period}
          laterCount={periods.filter((other) => other.effectiveFrom > editor.period.effectiveFrom).length}
          onClose={() => setEditor(null)}
          onSaved={async () => {
            setEditor(null);
            await refresh();
          }}
        />
      )}
      {(editor?.kind === "create" || editor?.kind === "edit") && !readOnly && (
        <CapacityPeriodModal
          teamId={view.team.id}
          target={editor.kind === "edit" ? editor.period : null}
          periods={periods}
          onClose={() => setEditor(null)}
          onSaved={async () => {
            setEditor(null);
            await refresh();
          }}
        />
      )}
      {!readOnly && (
        <ConfirmDeleteModal
          confirm={removal}
          title={t("teams.view.period.deleteTitle")}
          errorTitle={t("teams.view.period.deleteFailed")}
          errorMessage={(error) =>
            saveErrorMessage(error, t, {
              forbidden: "teams.view.saveForbidden",
              notFound: "teams.view.saveGone",
              failedStatus: "common.error.actionFailedStatus",
              failed: "common.error.actionFailed",
            })
          }
          body={(period) => t("teams.view.period.deleteBody", { date: period.effectiveFrom })}
        />
      )}
    </Stack>
  );
}
