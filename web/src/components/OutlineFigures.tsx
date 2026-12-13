import { useTranslation } from "react-i18next";
import { Text } from "@mantine/core";
import type { OutlineFigures as Figures } from "../api/outline";
import { formatMd } from "../utils/formatNumber";

/** "M 10 · S 4 · C 2" (and "no priority 0.75" when some leaves have none): the parts are abbreviations that name themselves. */
export default function OutlineFigures({ figures }: { figures: Figures }) {
  const { t } = useTranslation();
  const { must, should, could, none } = figures;
  const parts = [
    { key: "MUST", md: must },
    { key: "SHOULD", md: should },
    { key: "COULD", md: could },
  ] as const;
  return (
    <Text size="sm" style={{ whiteSpace: "nowrap" }}>
      {parts.map((part, index) => (
        <span key={part.key}>
          {index > 0 && " · "}
          <abbr title={t(`outline.priority.${part.key}`)}>{t(`outline.priority.${part.key}Short`)}</abbr> {formatMd(t, part.md)}
        </span>
      ))}
      {none > 0 && ` · ${t("outline.priority.none").toLowerCase()} ${formatMd(t, none)}`}
    </Text>
  );
}
