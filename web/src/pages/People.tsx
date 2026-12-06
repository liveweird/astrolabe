import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button, Menu, Stack, Table, Text } from "@mantine/core";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconAddressBook, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { useAdmin } from "../auth";
import { HOME_VIEW_KEY } from "../api/home";
import { deletePerson, listPeople, type PersonListItem, type PersonResponse } from "../api/people";
import ClearableTextInput from "../components/ClearableTextInput";
import ConfirmDeleteModal from "../components/ConfirmDeleteModal";
import DestructiveMenuItem from "../components/DestructiveMenuItem";
import FilterPanel from "../components/FilterPanel";
import PageHeader from "../components/PageHeader";
import PersonEditorModal from "../components/PersonEditorModal";
import RegistryListTable from "../components/RegistryListTable";
import RowActionsMenu from "../components/RowActionsMenu";
import SortHeader from "../components/SortHeader";
import { useDeleteConfirm } from "../hooks/useDeleteConfirm";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useClampPage } from "../hooks/usePagedSort";
import { useRegistryListControls } from "../hooks/useRegistryListControls";
import { personPath } from "../utils/peopleLinks";
import { refreshQueriesAfterMutation } from "../utils/queryRefresh";
import { saveErrorMessage } from "../utils/saveError";
import EntityLink from "../components/EntityLink";

const SORT_FIELDS = ["name", "email", "updatedAt"] as const;
type SortField = (typeof SORT_FIELDS)[number];

const SETTINGS_KEY = "people";
/** Below this the table scrolls in its own region (390 px phones), never the page. */
const PEOPLE_MIN_WIDTH = 560;

/**
 * The People registry (`/people`): everyone gets the paged list, emails included (the owners and managers of the plan);
 * an ADMIN additionally creates, edits and deletes people (a modal per person — the registry shape).
 */
export default function People() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const admin = useAdmin();
  const { nameFilter, setNameFilter, debouncedName, nameFilterActive, page, setPage, pageSize, setPageSize, sortField, sortDir, sortParam, toggleSort } =
    useRegistryListControls<SortField>({ settingsKey: SETTINGS_KEY, sortFields: SORT_FIELDS, initialSortField: "name" });

  const { data, isLoading, isError, error, isPlaceholderData } = useQuery({
    queryKey: ["people", "list", page, pageSize, sortParam, debouncedName],
    queryFn: () => listPeople({ page, pageSize, sort: sortParam, name: debouncedName || undefined }),
    placeholderData: keepPreviousData,
  });
  useClampPage(page, pageSize, setPage, data, isPlaceholderData);
  // The previous (empty) answer kept while the next loads is no verdict on the new filter: a loading row, not the empty text.
  const awaitingAnswer = isPlaceholderData && data?.items.length === 0;

  // A list row carries every field of the detail, so it is the editor's target as it stands.
  const [editorTarget, setEditorTarget] = useState<PersonResponse | "new" | null>(null);
  useDialogFocus(editorTarget !== null);

  const titleRef = useRef<HTMLHeadingElement>(null);
  const remove = useDeleteConfirm<PersonListItem>({
    mutationFn: (row) => deletePerson(row.id),
    onSuccess: () => refreshQueriesAfterMutation(queryClient, ["people"], HOME_VIEW_KEY),
    successMessage: t("people.toast.deleted"),
    focusAfterDelete: titleRef,
  });

  const total = data?.total ?? 0;
  const columnCount = 4;

  return (
    <Stack gap="md">
      <PageHeader
        titleRef={titleRef}
        title={t("people.title")}
        description={t("people.intro")}
        actions={
          admin && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setEditorTarget("new")}>
              {t("people.newPerson")}
            </Button>
          )
        }
      />

      <FilterPanel activeFilterCount={nameFilterActive ? 1 : 0} storageKey={SETTINGS_KEY}>
        <ClearableTextInput
          label={t("common.field.name")}
          value={nameFilter}
          onChange={setNameFilter}
          clearLabel={t("common.filter.clearName")}
        />
      </FilterPanel>

      <RegistryListTable
        label={t("people.title")}
        errorTitle={t("people.loadFailed")}
        error={error}
        isError={isError}
        isLoading={isLoading || awaitingAnswer}
        hasData={Boolean(data) && !awaitingAnswer}
        rowCount={data?.items.length ?? 0}
        columnCount={columnCount}
        scrollMinWidth={PEOPLE_MIN_WIDTH}
        emptyIcon={IconAddressBook}
        emptyLabel={debouncedName.trim() ? t("people.noMatch") : t("people.empty")}
        header={
          <Table.Tr>
            <SortHeader field="name" label={t("common.field.name")} activeField={sortField} activeDir={sortDir} onToggle={toggleSort} />
            <SortHeader field="email" label={t("common.field.email")} activeField={sortField} activeDir={sortDir} onToggle={toggleSort} />
            <Table.Th>{t("people.column.login")}</Table.Th>
            <Table.Th aria-label={t("common.table.operations")} style={{ width: 1 }} />
          </Table.Tr>
        }
        rows={data?.items.map((person) => (
          <Table.Tr key={person.id}>
            <Table.Td>
              {/* The name is the way into the person page — a real link (the detail-link rule). */}
              <EntityLink entity={{ kind: "person", id: person.id }} name={person.name} fw={500} size="sm" />
            </Table.Td>
            <Table.Td>
              <Text size="sm" c={person.email ? undefined : "dimmed"}>
                {person.email ?? "—"}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="sm" c={person.userEmail ? undefined : "dimmed"}>
                {person.userEmail ?? "—"}
              </Text>
            </Table.Td>
            <Table.Td style={{ width: 1 }} ta="right">
              {admin && (
                <RowActionsMenu label={t("common.table.operationsAria", { name: person.name })}>
                  <Menu.Item
                    leftSection={<IconPencil size={14} />}
                    onClick={() => setEditorTarget(person)}
                    aria-label={t("common.action.editAria", { name: person.name })}
                  >
                    {t("common.action.edit")}
                  </Menu.Item>
                  <Menu.Divider />
                  <DestructiveMenuItem
                    leftSection={<IconTrash size={14} />}
                    onClick={() => remove.requestDelete(person)}
                    aria-label={t("common.action.deleteAria", { name: person.name })}
                  >
                    {t("common.action.delete")}
                  </DestructiveMenuItem>
                </RowActionsMenu>
              )}
            </Table.Td>
          </Table.Tr>
        ))}
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
      />

      {editorTarget !== null && (
        <PersonEditorModal
          target={editorTarget === "new" ? null : editorTarget}
          onClose={() => setEditorTarget(null)}
          onSaved={async (saved) => {
            setEditorTarget(null);
            await refreshQueriesAfterMutation(queryClient, ["people"], HOME_VIEW_KEY);
            // A NEW person lands on their page.
            if (saved) navigate(personPath(saved.id));
          }}
        />
      )}

      <ConfirmDeleteModal
        confirm={remove}
        title={t("people.deleteTitle")}
        errorTitle={t("people.deleteFailed")}
        errorMessage={(err) =>
          saveErrorMessage(err, t, {
            conflict: "people.deleteConflict",
            failedStatus: "common.error.actionFailedStatus",
            failed: "common.error.actionFailed",
          })
        }
        body={(person) => t("people.deleteBody", { name: person.name })}
      />
    </Stack>
  );
}
