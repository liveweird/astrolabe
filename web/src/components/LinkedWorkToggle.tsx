import { Button } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";

/**
 * The team page's "Linked work" toggle of the timeline's `toolbar` slot (2.4.0): a button (`aria-pressed`, filled while on) like the Critical-path toggle, adding a dimmed row for every other
 * team's milestone or whole project linked to this team's work. The page owns the choice (`useLinkedWork`, remembered in the browser, off by default); it is not locked by a write or a proposal,
 * since it changes no request, only which rows are drawn.
 */
export default function LinkedWorkToggle({ shown, onChange }: { shown: boolean; onChange: (next: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Button size={TOOLBAR_CONTROL_SIZE} variant={shown ? "filled" : "default"} aria-pressed={shown} onClick={() => onChange(!shown)}>
      {t("timeline.linkedToggle")}
    </Button>
  );
}
