import type { ReactNode } from "react";
import { Center, Group, Loader, Text, type MantineSize, type MantineSpacing } from "@mantine/core";
import { useTranslation } from "react-i18next";

/**
 * The one loading spinner (v1.19.0) — the route fallback, the edit pages' load state, the
 * registries, the Hierarchy/Graph and the history all render this instead of their own
 * `Center`/`Loader` pairing. Named for assistive tech; sized small by default so it reads as
 * an in-place state, not an interstitial.
 */
export default function LoadingBlock({
  py = "xl",
  size = "sm",
  mih,
}: {
  py?: MantineSpacing;
  size?: MantineSize;
  mih?: number;
}) {
  const { t } = useTranslation();
  return (
    <Center py={py} mih={mih}>
      <Loader size={size} role="status" aria-label={t("common.loading")} />
    </Center>
  );
}

/**
 * The spinner beside a sentence, for a busy state that sits in a row of its own ("Saving...", "Reading Jira...", "Applying..."): the group is the one
 * `role="status"` and the sentence its name, so the spinner itself says nothing twice. `dimmed` is for a state in a heading row; `children` is what
 * goes after the sentence (a "Stop" button).
 */
export function InlineLoading({ label, size = "xs", dimmed = false, children }: { label: string; size?: MantineSize; dimmed?: boolean; children?: ReactNode }) {
  return (
    <Group gap={size === "xs" ? 6 : "sm"} role="status">
      <Loader size={size} />
      <Text size="sm" c={dimmed ? "dimmed" : undefined}>
        {label}
      </Text>
      {children}
    </Group>
  );
}
