import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { List, Stack, Table, Text } from "@mantine/core";
import type { ProjectOutline } from "../api/outline";
import { outlineBlockerWords } from "../utils/outlineBlockers";
import { formatMd, manDaysText } from "../utils/formatNumber";
import classes from "../theme.module.css";
import FormErrorAlert from "./FormErrorAlert";

/** One titled part of the preview: its label and a table (or list) named after it. */
function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Text size="sm" fw={600}>
        {label}
      </Text>
      {children}
    </Stack>
  );
}

/**
 * The server's verdict on the saved draft, as the apply dialog shows it (`outlines-web.md` "Web"): what an apply would create, update (name and estimate, from and to)
 * and keep, the project's milestones the list does not name (left alone), what is set aside, and the fixed promises (dates never change). A draft with blockers
 * shows them instead of the confirm button's way: the dialog hides Confirm while `preview.ready` is false.
 */
export default function OutlineApplyPreview({ outline }: { outline: ProjectOutline }) {
  const { t } = useTranslation();
  const { preview, unlisted } = outline;
  const words = outlineBlockerWords(outline, t);
  const total = preview.blockerCounts.reduce((sum, item) => sum + item.count, 0);
  return (
    <Stack gap="sm">
      {!preview.ready && (
        <FormErrorAlert title={t("outline.apply.blockedTitle")}>
          <List listStyleType="disc" size="sm" aria-label={t("outline.missing.aria")}>
            {preview.blockers.map((blocker) => {
              const { sentence } = words(blocker);
              return <List.Item key={`${blocker.kind}:${blocker.nodeKey ?? blocker.entryKey ?? ""}`}>{sentence}</List.Item>;
            })}
          </List>
          {preview.blockersTruncated && (
            <Text size="sm" mt="xs">
              {t("outline.missing.cut", { shown: preview.blockers.length, total })}
            </Text>
          )}
        </FormErrorAlert>
      )}
      {preview.creates.length > 0 && (
        <Part label={t("outline.apply.creates", { n: preview.creates.length })}>
          <Table aria-label={t("outline.apply.createsAria")}>
            <Table.Tbody>
              {preview.creates.map((create) => (
                <Table.Tr key={create.entryKey} className={classes.previewRow}>
                  <Table.Td>{create.name}</Table.Td>
                  <Table.Td>{create.teamName ?? t("outline.milestones.teamUnknown")}</Table.Td>
                  <Table.Td ta="right" className={classes.noBreak}>{manDaysText(t, create.estimateMd)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Part>
      )}
      {preview.updates.length > 0 && (
        <Part label={t("outline.apply.updates", { n: preview.updates.length })}>
          <Table aria-label={t("outline.apply.updatesAria")}>
            <Table.Tbody>
              {preview.updates.map((update) => (
                <Table.Tr key={update.entryKey} className={classes.previewRow}>
                  <Table.Td>{update.nameTo === null ? update.nameFrom : t("outline.apply.change", { from: update.nameFrom, to: update.nameTo })}</Table.Td>
                  <Table.Td ta="right" className={classes.noBreak}>
                    {update.estimateTo === null
                      ? manDaysText(t, update.estimateFrom)
                      : t("outline.apply.change", { from: formatMd(t, update.estimateFrom), to: manDaysText(t, update.estimateTo) })}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Part>
      )}
      {preview.kept.length > 0 && (
        <Part label={t("outline.apply.kept", { n: preview.kept.length })}>
          <Table aria-label={t("outline.apply.keptAria")}>
            <Table.Tbody>
              {preview.kept.map((kept) => (
                <Table.Tr key={kept.entryKey} className={classes.previewRow}>
                  <Table.Td>{kept.name}</Table.Td>
                  <Table.Td>{t(`outline.apply.keptReason.${kept.reason}`)}</Table.Td>
                  <Table.Td ta="right" className={classes.noBreak}>{manDaysText(t, kept.estimateMd)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Part>
      )}
      {unlisted.length > 0 && (
        <Part label={t("outline.apply.unlisted", { n: unlisted.length })}>
          <Text size="sm">{t("outline.apply.unlistedNote")}</Text>
          <List size="sm" aria-label={t("outline.apply.unlistedAria")}>
            {unlisted.map((milestone) => (
              <List.Item key={milestone.id}>{milestone.name}</List.Item>
            ))}
          </List>
          {outline.unlistedTruncated && (
            <Text size="sm" c="dimmed">
              {t("outline.milestones.unlistedCut", { count: unlisted.length })}
            </Text>
          )}
        </Part>
      )}
      {preview.totals.wontDoMd > 0 && <Text size="sm">{t("outline.apply.wontDo", { md: manDaysText(t, preview.totals.wontDoMd) })}</Text>}
      <Text size="sm" c="dimmed">
        {t("outline.apply.dates")} {t("outline.apply.neverDeletes")} {t("outline.apply.jira")}
      </Text>
    </Stack>
  );
}
