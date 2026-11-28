import { useTranslation } from "react-i18next";
import { Box, Button, Popover, Stack, Text } from "@mantine/core";
import { IconKeyboard } from "@tabler/icons-react";
import { OUTLINE_KEY_HELP } from "../utils/outlineKeys";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";

/** The keys of the outline's tree as a popover (`outlines-web.md` "The keys"): one line each, the keys and what they do. */
export default function OutlineKeyHelp() {
  const { t } = useTranslation();
  // `size` caps the dropdown at the room the viewport leaves it; the dropdown then scrolls inside.
  return (
    <Popover position="bottom-end" width={440} shadow="md" withArrow middlewares={{ shift: true, flip: true, size: { padding: 16 } }} trapFocus returnFocus>
      <Popover.Target>
        <Button variant="default" size={TOOLBAR_CONTROL_SIZE} leftSection={<IconKeyboard size={14} />}>
          {t("outline.keys.button")}
        </Button>
      </Popover.Target>
      {/* The dropdown takes the focus on open (`trapFocus`: it has nothing tabbable inside, so the trap lands on it) and gives it back on Escape (`returnFocus`),
          so the keyboard can scroll the capped list (axe scrollable-region-focusable). Mantine names it by the button ("Keyboard", `aria-labelledby`). */}
      <Popover.Dropdown tabIndex={0} style={{ overflowY: "auto" }}>
        <Stack gap={6} component="dl" m={0}>
          {OUTLINE_KEY_HELP.map((line) => (
            <Box key={line.keys}>
              <Text component="dt" size="sm" fw={600}>
                {t(line.keys)}
              </Text>
              <Text component="dd" size="sm" m={0}>
                {t(line.does)}
              </Text>
            </Box>
          ))}
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
