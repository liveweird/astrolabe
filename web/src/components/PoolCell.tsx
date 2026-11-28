import { Group, Text, VisuallyHidden } from "@mantine/core";
import { useTranslation } from "react-i18next";
import PoolName from "./PoolName";

/**
 * The Pool column's cell of a milestone row (2.0): the effective pool's name, and, for a milestone that overrides its project's pool
 * (`own`), the word "own" after it (dimmed: the theme's AA-checked ink) with its full phrase for assistive technology and as the title. The mark is text, never colour.
 */
export default function PoolCell({ poolId, own }: { poolId: number; own: boolean }) {
  const { t } = useTranslation();
  return (
    <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
      <Text component="span" size="sm" truncate>
        <PoolName poolId={poolId} />
      </Text>
      {own && (
        <Text component="span" size="xs" c="dimmed" title={t("pools.ownTitle")}>
          <span aria-hidden="true">{t("pools.own")}</span>
          <VisuallyHidden>{t("pools.ownTitle")}</VisuallyHidden>
        </Text>
      )}
    </Group>
  );
}
