import { useTranslation } from "react-i18next";
import { Box, Button, Popover, Stack, Text } from "@mantine/core";
import { IconKeyboard } from "@tabler/icons-react";
import { OUTLINE_KEY_HELP } from "../utils/outlineKeys";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";

/** The keys of the outline's tree as a popover (`outlines-web.md` "The keys"): one line each, the keys and what they do. */
export default function OutlineKeyHelp() {
  const { t } = useTranslation();
  return (
    <Popover position="bottom-end" width={440} shadow="md" withArrow>
      <Popover.Target>
        <Button variant="default" size={TOOLBAR_CONTROL_SIZE} leftSection={<IconKeyboard size={14} />}>
          {t("outline.keys.button")}
        </Button>
      </Popover.Target>
      <Popover.Dropdown aria-label={t("outline.keys.aria")}>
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
