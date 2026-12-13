import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge, Group, Stack, Switch, Table, Text, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { getOutlineVersionChanges, outlineChangesKey, type OutlineChanges, type OutlineEntryChange, type OutlineNodeChange } from "../api/outline";
import { formatMd } from "../utils/formatNumber";
import ErrorAlert from "./ErrorAlert";
import LoadingBlock from "./LoadingBlock";
import OutlineFigures from "./OutlineFigures";
import ScrollRegion from "./ScrollRegion";

const NOTHING = "—";

/** The name of an item or entry: the draft's, else the version's, else "(no name)" (a side the item is not on is null). */
const nameOf = (side: { nameFrom: string | null; nameTo: string | null }, t: TFunction) => side.nameTo ?? side.nameFrom ?? t("outline.missing.unnamed");

/** One side of a change in words: the version's value, an arrow, the draft's. */
const change = (t: TFunction, from: string, to: string) => t("outline.apply.change", { from, to });

/** How an item differs, one sentence per kind (a side the item is not on reads as a dash). */
function nodeDetails(c: OutlineNodeChange, t: TFunction, label: (key: string) => string): string[] {
  const md = (value: number | null) => (value === null ? NOTHING : formatMd(t, value));
  const priority = (value: OutlineNodeChange["priorityFrom"]) => (value == null ? t("outline.priority.none") : t(`outline.priority.${value}`));
  const place = (side: OutlineNodeChange["assignmentFrom"]) => (side == null ? NOTHING : side.wontDo ? t("outline.tree.wontDo") : side.entryKey == null ? t("outline.tree.notAssigned") : label(side.entryKey));
  return c.kinds.map((kind) => {
    switch (kind) {
      case "RENAMED":
        return t("outline.changes.renamed", { text: change(t, c.nameFrom as string, c.nameTo as string) });
      case "ESTIMATE":
        return t("outline.changes.estimate", { text: change(t, md(c.estimateFrom), md(c.estimateTo)) });
      case "PRIORITY":
        return t("outline.changes.priority", { text: change(t, priority(c.priorityFrom), priority(c.priorityTo)) });
      case "ASSIGNMENT":
        return t("outline.changes.assignment", { text: change(t, place(c.assignmentFrom), place(c.assignmentTo)) });
      case "ADDED":
        return t("outline.changes.added");
      case "REMOVED":
        return t("outline.changes.removed");
      case "MOVED":
        return t("outline.changes.moved");
    }
  });
}

function Side({ total, figures }: { total: number | null; figures: OutlineEntryChange["figuresFrom"] }) {
  const { t } = useTranslation();
  if (total === null || figures === null) return <Text size="sm">{NOTHING}</Text>;
  return (
    <>
      <Text size="sm">{formatMd(t, total)}</Text>
      <OutlineFigures figures={figures} />
    </>
  );
}

function ChangesBody({ changes }: { changes: OutlineChanges }) {
  const { t } = useTranslation();
  const [changedOnly, setChangedOnly] = useState(true);
  const labels = new Map(changes.entries.map((entry) => [entry.key, nameOf(entry, t)]));
  const label = (key: string) => labels.get(key) ?? NOTHING;
  const entries = changedOnly ? changes.entries.filter((entry) => entry.kinds.length > 0) : changes.entries;
  return (
    <Stack gap="sm">
      <Group justify="space-between" wrap="wrap">
        <Text size="sm" role="status">
          {changes.unchanged ? t("outline.changes.unchanged") : t("outline.changes.since")}
        </Text>
        <Switch label={t("outline.changes.changedOnly")} checked={changedOnly} onChange={(event) => setChangedOnly(event.currentTarget.checked)} />
      </Group>
      {changes.nodes.length > 0 && (
        <ScrollRegion label={t("outline.changes.itemsAria")} minWidth={560}>
          <Table aria-label={t("outline.changes.itemsAria")}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("outline.changes.item")}</Table.Th>
                <Table.Th>{t("outline.changes.what")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {changes.nodes.map((node) => (
                <Table.Tr key={node.key}>
                  <Table.Td>{nameOf(node, t)}</Table.Td>
                  <Table.Td>
                    {nodeDetails(node, t, label).map((text) => (
                      <Text key={text} size="sm">
                        {text}
                      </Text>
                    ))}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollRegion>
      )}
      {entries.length > 0 && (
        <ScrollRegion label={t("outline.changes.entriesAria")} minWidth={640}>
          <Table aria-label={t("outline.changes.entriesAria")}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("outline.milestones.name")}</Table.Th>
                <Table.Th>{t("outline.changes.what")}</Table.Th>
                <Table.Th>{t("outline.changes.then")}</Table.Th>
                <Table.Th>{t("outline.changes.now")}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {entries.map((entry) => (
                <Table.Tr key={entry.key}>
                  <Table.Td>{entry.kinds.includes("RENAMED") ? change(t, entry.nameFrom as string, entry.nameTo as string) : nameOf(entry, t)}</Table.Td>
                  <Table.Td>
                    {entry.kinds.length === 0 ? (
                      <Text size="sm" c="dimmed">
                        {t("outline.changes.same")}
                      </Text>
                    ) : (
                      <Group gap={4}>
                        {entry.kinds.map((kind) => (
                          <Badge key={kind} color="gray">
                            {t(`outline.changes.entryKind.${kind}`)}
                          </Badge>
                        ))}
                      </Group>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Side total={entry.totalFromMd} figures={entry.figuresFrom} />
                  </Table.Td>
                  <Table.Td>
                    <Side total={entry.totalToMd} figures={entry.figuresTo} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollRegion>
      )}
    </Stack>
  );
}

/**
 * "Changes since" (`outlines-web.md` "Web"): this version against the project's CURRENT draft, by key. The items that differ say how (added, removed, renamed, estimate,
 * priority, assignment, moved); the list entries then and now with their man-days by priority, "Changed only" (on by default) hiding the ones that did not move.
 */
export default function OutlineVersionChanges({ versionId }: { versionId: number }) {
  const { t } = useTranslation();
  const query = useQuery({ queryKey: outlineChangesKey(versionId), queryFn: () => getOutlineVersionChanges(versionId) });
  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("outline.changes.heading")}
      </Title>
      {query.isLoading && <LoadingBlock />}
      {query.isError && <ErrorAlert error={query.error} />}
      {query.data !== undefined && <ChangesBody changes={query.data} />}
    </Stack>
  );
}
