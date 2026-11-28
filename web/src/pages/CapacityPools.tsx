import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Box, Button, Group, Menu, Stack, Table, Text, VisuallyHidden } from "@mantine/core";
import { IconChartPie, IconPencil, IconPlus, IconStar, IconTrash } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { capacityPoolUsage, deleteCapacityPool, isCapacityPoolDefault, isCapacityPoolInUse, listCapacityPools, makeCapacityPoolDefault, type CapacityPool } from "../api/capacityPools";
import { ApiError } from "../api/http";
import { useAdmin } from "../auth";
import CapacityPoolEditorModal from "../components/CapacityPoolEditorModal";
import ConfirmDeleteModal from "../components/ConfirmDeleteModal";
import DestructiveMenuItem from "../components/DestructiveMenuItem";
import EmptyState from "../components/EmptyState";
import ErrorAlert from "../components/ErrorAlert";
import FormErrorAlert from "../components/FormErrorAlert";
import LoadingBlock from "../components/LoadingBlock";
import PageHeader from "../components/PageHeader";
import RowActionsMenu from "../components/RowActionsMenu";
import ScrollRegion from "../components/ScrollRegion";
import { useDeleteConfirm } from "../hooks/useDeleteConfirm";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { POOLS_QUERY_KEY } from "../hooks/usePools";
import { CONTENT_MAX_WIDTH } from "../utils/layout";
import { refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage } from "../utils/saveError";
import { showSuccessToast } from "../utils/toast";

/**
 * The capacity pool registry (`/capacity-pools`, the unpaged `{items}` template of the Public holidays page): every signed-in user reads the
 * list (at most 20 pools, so no paging), only an ADMIN adds, edits, makes a pool the default or deletes one. A pool has no page of its own, so the
 * name is plain text beside the gray "Default" badge. The delete's two refusals (the pool is the default; something still names it, with the
 * counts) read inline in the confirm dialog; a taken name and the cap of 20 read inline in the editor. A registry write moves no view's revision
 * and no view carries a pool's name, so it refreshes the `["capacity-pools"]` prefix only.
 */
export default function CapacityPools() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const admin = useAdmin();
  const pools = useQuery({ queryKey: POOLS_QUERY_KEY, queryFn: listCapacityPools });
  const [editorTarget, setEditorTarget] = useState<CapacityPool | "new" | null>(null);
  useDialogFocus(editorTarget !== null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [changingDefault, setChangingDefault] = useState(false);

  const refresh = () => refreshQueriesAfterMutation(queryClient, ["capacity-pools"]);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const deleteConfirm = useDeleteConfirm<CapacityPool>({
    mutationFn: async (row) => {
      try {
        await deleteCapacityPool(row.id);
      } catch (err) {
        // 404: someone else deleted it first. 409: the list may be stale (a pool made the default, a project moved away): read it again.
        if (err instanceof ApiError && (err.status === 404 || err.status === 409)) await refresh();
        throw err;
      }
    },
    onSuccess: refresh,
    successMessage: t("pools.toast.deleted"),
    focusAfterDelete: titleRef,
  });

  async function makeDefault(pool: CapacityPool) {
    if (changingDefault) return;
    setChangingDefault(true);
    setActionError(null);
    try {
      await makeCapacityPoolDefault(pool.id);
      await refresh();
      showSuccessToast(t("pools.toast.defaultChanged"));
    } catch (err) {
      // 404: someone deleted it first. The row is stale, so read the list again (the message still says it is gone).
      if (err instanceof ApiError && err.status === 404) await refresh();
      setActionError(
        saveErrorMessage(err, t, {
          forbidden: "pools.error.saveForbidden",
          notFound: "pools.error.saveGone",
          failedStatus: "pools.error.makeDefaultFailedStatus",
          failed: "pools.error.makeDefaultFailed",
        }),
      );
    } finally {
      setChangingDefault(false);
    }
  }

  function deleteErrorMessage(err: unknown): string {
    if (isCapacityPoolDefault(err)) return t("pools.delete.isDefault");
    if (isCapacityPoolInUse(err)) {
      const usage = capacityPoolUsage(err);
      return usage === null ? t("pools.delete.inUseNoCounts") : t("pools.delete.inUse", usage);
    }
    return saveErrorMessage(err, t, {
      forbidden: "pools.delete.forbidden",
      notFound: "pools.delete.gone",
      failedStatus: "pools.delete.failedStatus",
      failed: "pools.delete.failedNetwork",
    });
  }

  const rows = pools.data ?? [];

  return (
    <Stack gap="md">
      <PageHeader
        titleRef={titleRef}
        title={t("pools.title")}
        description={t(admin ? "pools.intro" : "pools.introReadOnly")}
        actions={
          admin && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setEditorTarget("new")}>
              {t("pools.newPool")}
            </Button>
          )
        }
      />

      {actionError && (
        <Stack maw={CONTENT_MAX_WIDTH}>
          <FormErrorAlert>{actionError}</FormErrorAlert>
        </Stack>
      )}
      {pools.isError && <ErrorAlert error={pools.error} title={t("pools.loadFailed")} />}

      {pools.isLoading ? (
        <LoadingBlock />
      ) : pools.data ? (
        <Box maw={CONTENT_MAX_WIDTH}>
          {rows.length > 0 ? (
            <ScrollRegion label={t("pools.tableAria")} minWidth={520}>
              <Table aria-label={t("pools.tableAria")}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>{t("common.field.name")}</Table.Th>
                    <Table.Th>{t("common.field.description")}</Table.Th>
                    {admin && (
                      <Table.Th style={{ width: 1 }}>
                        <VisuallyHidden>{t("common.table.operations")}</VisuallyHidden>
                      </Table.Th>
                    )}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {rows.map((pool) => (
                    <Table.Tr key={pool.id}>
                      <Table.Td>
                        {/* No detail page, so the name is plain text. */}
                        <Group gap="xs" wrap="nowrap">
                          <Text size="sm" fw={500} component="span">
                            {pool.name}
                          </Text>
                          {pool.isDefault && (
                            <Badge color="gray" tt="none">
                              {t("pools.defaultBadge")}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c={pool.description ? undefined : "dimmed"}>
                          {pool.description ?? "—"}
                        </Text>
                      </Table.Td>
                      {admin && (
                        <Table.Td style={{ width: 1 }} ta="right">
                          <RowActionsMenu label={t("common.table.operationsAria", { name: pool.name })}>
                            <Menu.Item leftSection={<IconPencil size={14} />} onClick={() => setEditorTarget(pool)} aria-label={t("common.action.editAria", { name: pool.name })}>
                              {t("common.action.edit")}
                            </Menu.Item>
                            {!pool.isDefault && (
                              <Menu.Item leftSection={<IconStar size={14} />} onClick={() => void makeDefault(pool)} aria-label={t("pools.makeDefaultAria", { name: pool.name })}>
                                {t("pools.makeDefault")}
                              </Menu.Item>
                            )}
                            <Menu.Divider />
                            <DestructiveMenuItem leftSection={<IconTrash size={14} />} onClick={() => deleteConfirm.requestDelete(pool)} aria-label={t("common.action.deleteAria", { name: pool.name })}>
                              {t("common.action.delete")}
                            </DestructiveMenuItem>
                          </RowActionsMenu>
                        </Table.Td>
                      )}
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollRegion>
          ) : (
            <EmptyState icon={IconChartPie} label={t("pools.empty")} />
          )}
        </Box>
      ) : null}

      {editorTarget !== null && (
        <CapacityPoolEditorModal
          target={editorTarget === "new" ? null : editorTarget}
          onClose={() => setEditorTarget(null)}
          onSaved={async () => {
            setEditorTarget(null);
            await refresh();
          }}
        />
      )}

      <ConfirmDeleteModal
        confirm={deleteConfirm}
        title={t("pools.delete.title")}
        errorTitle={t("pools.delete.failed")}
        body={(pool) => t("pools.delete.body", { name: pool.name })}
        errorMessage={deleteErrorMessage}
      />
    </Stack>
  );
}
