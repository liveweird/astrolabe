import { useTranslation } from "react-i18next";
import { Button, Group, List, Stack, Text, Title } from "@mantine/core";
import type { OutlineBlocker, ProjectOutline } from "../api/outline";
import { outlineEntryLabel, type OutlineFocusRequest } from "../utils/outlineTree";

/**
 * What keeps the outline from being applied (`outlines.md` "Web"): the server's blockers of the saved draft, each worded with the name of the leaf or entry it
 * concerns and, where there is one, a button that moves the focus to that row (an item hidden under a fold is opened first, by the page).
 */
export default function OutlineMissing({ outline, onShow }: { outline: ProjectOutline; onShow: (request: Pick<OutlineFocusRequest, "kind" | "key">) => void }) {
  const { t } = useTranslation();
  const { preview } = outline;
  const nodeNames = new Map(outline.nodes.map((node) => [node.key, node.name]));
  const entryNames = new Map(outline.entries.map((entry) => [entry.key, outlineEntryLabel(entry, t("outline.milestones.gone"))]));
  const total = preview.blockerCounts.reduce((sum, item) => sum + item.count, 0);

  const nameOf = (blocker: OutlineBlocker): string =>
    (blocker.nodeKey == null ? entryNames.get(blocker.entryKey ?? "") : nodeNames.get(blocker.nodeKey)) ?? t("outline.missing.unnamed");
  const target = (blocker: OutlineBlocker): Pick<OutlineFocusRequest, "kind" | "key"> | null =>
    blocker.nodeKey != null ? { kind: "node", key: blocker.nodeKey } : blocker.entryKey != null ? { kind: "entry", key: blocker.entryKey } : null;

  return (
    <Stack gap="xs">
      <Title order={3} size="h4">
        {t("outline.missing.heading")}
      </Title>
      {preview.ready ? (
        <Text size="sm" role="note">
          {t("outline.missing.ready")}
        </Text>
      ) : (
        <>
          <List listStyleType="none" spacing="xs" aria-label={t("outline.missing.aria")}>
            {preview.blockers.map((blocker) => {
              const sentence = t(`outline.missing.kind.${blocker.kind}`, { name: nameOf(blocker) });
              const place = target(blocker);
              return (
                <List.Item key={`${blocker.kind}:${blocker.nodeKey ?? blocker.entryKey ?? ""}`}>
                  <Group gap="sm" wrap="nowrap" align="flex-start">
                    <Text size="sm">{sentence}</Text>
                    {place !== null && (
                      <Button variant="default" size="compact-xs" aria-label={t("outline.missing.showAria", { what: sentence })} onClick={() => onShow(place)}>
                        {t("outline.missing.show")}
                      </Button>
                    )}
                  </Group>
                </List.Item>
              );
            })}
          </List>
          {preview.blockersTruncated && (
            <Text size="sm" c="dimmed">
              {t("outline.missing.cut", { shown: preview.blockers.length, total })}
            </Text>
          )}
        </>
      )}
    </Stack>
  );
}
