import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ActionIcon, Kbd, Text, UnstyledButton } from "@mantine/core";
import { useOs } from "@mantine/hooks";
import { Spotlight, type SpotlightActionGroupData } from "@mantine/spotlight";
import { IconActivity, IconSearch } from "@tabler/icons-react";
import { useAdmin } from "../auth";
import { TutorialContext } from "./tutorialContext";
import { ACCOUNT_NAV, visibleSections } from "../utils/navigation";
import { setTelemetryPanelOpen, useTelemetryPanelOpen } from "../hooks/useTelemetryPanel";
import { palette, paletteStore } from "../utils/commandPalette";
import { filterPaletteActions } from "../utils/paletteFilter";
import classes from "../theme.module.css";

/**
 * The command palette: ⌘K / Ctrl K, or the search-looking trigger in the header. One group —
 * every page the session may see (the same nav model as the sidebar plus the account leaves),
 * matched client-side by folded label or keyword, a name match first (`utils/paletteFilter.ts`). Renders BOTH the trigger and the Spotlight, mounted
 * once in the shell header. No `highlightQuery`: it splits a label into `<mark>` + text
 * fragments, and tests/e2e locate results by their full name.
 */
export default function CommandPalette() {
  const { t } = useTranslation();
  const admin = useAdmin();
  const navigate = useNavigate();
  const os = useOs();
  const [query, setQuery] = useState("");
  const telemetryOpen = useTelemetryPanelOpen();
  const tutorials = useContext(TutorialContext);

  const go = (to: string) => {
    palette.close();
    navigate(to);
  };

  const pages: SpotlightActionGroupData = {
    group: t("appShell.palette.groupPages"),
    actions: [...visibleSections(admin).flatMap((section) => section.items), ...ACCOUNT_NAV].map((leaf) => {
      const Icon = leaf.icon;
      return {
        id: `page:${leaf.to}`,
        label: t(leaf.label),
        keywords: leaf.keywords ? [...leaf.keywords] : undefined,
        leftSection: <Icon size={18} stroke={1.5} />,
        onClick: () => go(leaf.to),
      };
    }),
  };
  // Actions: the ADMIN-only toggle of the telemetry panel (the same flag as the account menu's item).
  const actions: SpotlightActionGroupData = {
    group: t("appShell.palette.groupActions"),
    actions: [
      {
        id: "action:telemetry-panel",
        label: t(telemetryOpen ? "telemetry.palette.hide" : "telemetry.palette.show"),
        keywords: t("telemetry.palette.keywords").split(" "),
        leftSection: <IconActivity size={18} stroke={1.5} />,
        onClick: () => {
          palette.close();
          setTelemetryPanelOpen(!telemetryOpen);
        },
      },
    ],
  };
  const shortcut = os === "macos" ? "⌘ K" : "Ctrl K";
  return (
    <>
      {/* No aria-label on the wide trigger: its name is its visible words (WCAG 2.5.3 Label in Name); only the icon-only one needs a label. */}
      <UnstyledButton className={classes.paletteTrigger} visibleFrom="sm" onClick={palette.open} data-tour="search">
        <IconSearch size={16} />
        <Text component="span" size="sm" inherit>
          {t("appShell.palette.placeholder")}
        </Text>
        <Kbd size="xs">{shortcut}</Kbd>
      </UnstyledButton>
      <ActionIcon hiddenFrom="sm" size="lg" aria-label={t("appShell.palette.open")} onClick={palette.open} data-tour="search">
        <IconSearch size={18} />
      </ActionIcon>
      <Spotlight
        store={paletteStore}
        shortcut={tutorials?.active ? null : "mod + K"}
        query={query}
        onQueryChange={setQuery}
        actions={admin ? [pages, actions] : [pages]}
        filter={filterPaletteActions}
        nothingFound={t("appShell.palette.nothingFound")}
        scrollable
        maxHeight={420}
        searchProps={{
          leftSection: <IconSearch size={18} stroke={1.5} />,
          placeholder: t("appShell.palette.placeholder"),
        }}
      />
    </>
  );
}
