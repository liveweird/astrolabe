import { useTranslation } from "react-i18next";
import { Button, Group, List, Stack, Text, Title } from "@mantine/core";
import type { ProjectOutline } from "../api/outline";
import { outlineBlockerWords } from "../utils/outlineBlockers";
import type { OutlineFocusRequest } from "../utils/outlineTree";

/**
 * What keeps the outline from being applied (`outlines-web.md` "Web"): the server's blockers of the saved draft, each worded with the name of the leaf or entry it
 * concerns and, where there is one, a button that moves the focus to that row (an item hidden under a fold is opened first, by the page).
 */
export default function OutlineMissing({ outline, onShow }: { outline: ProjectOutline; onShow: (request: Pick<OutlineFocusRequest, "kind" | "key">) => void }) {
  const { t } = useTranslation();
  const { preview } = outline;
  const words = outlineBlockerWords(outline, t);
  const total = preview.blockerCounts.reduce((sum, item) => sum + item.count, 0);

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
              const { sentence, target: place } = words(blocker);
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
