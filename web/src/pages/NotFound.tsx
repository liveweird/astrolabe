import { Stack } from "@mantine/core";
import { useTranslation } from "react-i18next";
import PageHeader from "../components/PageHeader";

/**
 * The authenticated catch-all (v2.22.0) — before it, an unmatched URL matched no route at
 * all, so the Shell layout never mounted and the user got a completely blank document.
 * Registered as the last `path="*"` child of the Shell route; deliberately not feature-gated.
 * The way back is the header's "← Back to home" above the title, the same place as on a record's not-found state (`RecordLoadState`).
 */
export default function NotFound() {
  const { t } = useTranslation();
  return (
    <Stack gap="md">
      <PageHeader title={t("common.notFound.title")} facts={t("common.notFound.message")} backTo={{ to: "/", label: t("common.notFound.backHome") }} />
    </Stack>
  );
}
