import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Anchor, Stack, Table, Title } from "@mantine/core";
import { IconHistory } from "@tabler/icons-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { listOutlineVersions, outlineVersionsKey } from "../api/outline";
import { PAGE_SIZE_OPTIONS, useClampPage } from "../hooks/usePagedSort";
import { refOf } from "../utils/entityLinks";
import { formatDateTime } from "../utils/formatDate";
import { outlineVersionPath } from "../utils/outlineLinks";
import { formatMd } from "../utils/formatNumber";
import EmptyState from "./EmptyState";
import EntityLink from "./EntityLink";
import ErrorAlert from "./ErrorAlert";
import LoadingBlock from "./LoadingBlock";
import PaginationBar from "./PaginationBar";
import ScrollRegion from "./ScrollRegion";

/**
 * The outline's versions (`outlines-web.md` "Web"): every apply froze one, newest first, paged. A reader sees them too. A row opens the frozen version
 * (`/projects/:id/outline/versions/:versionId`): its tree, what the apply did and what changed since.
 */
export default function OutlineVersions({ projectId }: { projectId: number }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZE_OPTIONS[0]);
  const query = useQuery({
    queryKey: outlineVersionsKey(projectId, page, pageSize),
    queryFn: () => listOutlineVersions(projectId, page, pageSize),
    placeholderData: keepPreviousData,
  });
  const versions = query.data;
  useClampPage(page, pageSize, setPage, versions, query.isPlaceholderData);
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("outline.versions.heading")}
      </Title>
      {query.isError && versions === undefined && <ErrorAlert error={query.error} />}
      {query.isLoading && <LoadingBlock />}
      {versions !== undefined && versions.total === 0 && (
        <EmptyState icon={IconHistory} label={t("outline.versions.empty")} />
      )}
      {versions !== undefined && versions.total > 0 && (
        <>
          <ScrollRegion label={t("outline.versions.aria")} minWidth={640}>
            <Table aria-label={t("outline.versions.aria")}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{t("outline.versions.version")}</Table.Th>
                  <Table.Th>{t("outline.versions.appliedOn")}</Table.Th>
                  <Table.Th>{t("outline.versions.by")}</Table.Th>
                  <Table.Th ta="right">{t("outline.versions.created")}</Table.Th>
                  <Table.Th ta="right">{t("outline.versions.updated")}</Table.Th>
                  <Table.Th ta="right">{t("outline.versions.total")}</Table.Th>
                  <Table.Th ta="right">{t("outline.versions.wontDo")}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {versions.items.map((version) => (
                  <Table.Tr key={version.id}>
                    <Table.Td>
                      <Anchor component={RouterLink} to={outlineVersionPath(projectId, version.id)} size="sm">
                        {t("outline.versions.number", { number: version.number })}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{formatDateTime(version.createdAt)}</Table.Td>
                    <Table.Td>
                      {version.createdBy === null ? t("outline.versions.byGone") : <EntityLink entity={refOf("person", version.createdBy.personId)} name={version.createdBy.name} />}
                    </Table.Td>
                    <Table.Td ta="right">{version.createdCount}</Table.Td>
                    <Table.Td ta="right">{version.updatedCount}</Table.Td>
                    <Table.Td ta="right">{formatMd(t, version.totalMd)}</Table.Td>
                    <Table.Td ta="right">{formatMd(t, version.wontDoMd)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollRegion>
          <PaginationBar total={versions.total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </>
      )}
    </Stack>
  );
}
