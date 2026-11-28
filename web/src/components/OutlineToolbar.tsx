import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ActionIcon, Alert, Button, Group, Stack, Text } from "@mantine/core";
import { IconArrowBackUp, IconArrowForwardUp, IconArrowDown, IconArrowUp, IconIndentDecrease, IconIndentIncrease, IconPlus, IconSubtask } from "@tabler/icons-react";
import type { OutlineDraft } from "../hooks/useOutlineDraft";
import type { OutlineEditor } from "../hooks/useOutlineEditor";
import { indent, moveDown, moveUp, outdent } from "../utils/outlineEdit";
import { saveErrorMessage } from "../utils/saveError";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";
import FormErrorAlert from "./FormErrorAlert";
import OutlineKeyHelp from "./OutlineKeyHelp";

/** The words of a failed save; a 409 has its own notice. */
const SAVE_ERRORS = { forbidden: "outline.save.error.forbidden", notFound: "outline.save.error.gone", invalid: "outline.save.error.invalid", failed: "outline.save.error.generic" } as const;

/**
 * The editing toolbar (`outlines-web.md` "The keys"): add an item or a sub-item, indent, outdent, move, undo and redo, the keys' help and the save state. The buttons act on
 * the row the focus last sat in (`editor.current`); the key help and every command are also on the keyboard. `data-save-state` is what tests wait on, never time.
 */
export default function OutlineToolbar({ editor, draft, onReload }: { editor: OutlineEditor; draft: OutlineDraft; onReload: () => void }) {
  const { t } = useTranslation();
  const key = editor.current?.key ?? null;
  const can = useMemo(
    () => ({
      indent: key !== null && indent(draft.doc, key) !== null,
      outdent: key !== null && outdent(draft.doc, key) !== null,
      up: key !== null && moveUp(draft.doc, key) !== null,
      down: key !== null && moveDown(draft.doc, key) !== null,
    }),
    [draft.doc, key],
  );
  const button = (label: string, icon: ReactNode, onClick: () => void, enabled: boolean) => (
    <ActionIcon aria-label={label} title={label} disabled={!enabled} onClick={onClick}>
      {icon}
    </ActionIcon>
  );
  return (
    <Stack gap="xs">
      <Group gap="xs" wrap="wrap" role="toolbar" aria-label={t("outline.toolbar.aria")}>
        <Button variant="default" size={TOOLBAR_CONTROL_SIZE} leftSection={<IconPlus size={14} />} data-outline-add onClick={() => editor.addBelow(key)}>
          {t("outline.toolbar.add")}
        </Button>
        <Button variant="default" size={TOOLBAR_CONTROL_SIZE} leftSection={<IconSubtask size={14} />} disabled={key === null} onClick={() => key !== null && editor.addSub(key)}>
          {t("outline.toolbar.addChild")}
        </Button>
        {button(t("outline.toolbar.indent"), <IconIndentIncrease size={16} />, () => key !== null && editor.move("indent", key), can.indent)}
        {button(t("outline.toolbar.outdent"), <IconIndentDecrease size={16} />, () => key !== null && editor.move("outdent", key), can.outdent)}
        {button(t("outline.toolbar.up"), <IconArrowUp size={16} />, () => key !== null && editor.move("up", key), can.up)}
        {button(t("outline.toolbar.down"), <IconArrowDown size={16} />, () => key !== null && editor.move("down", key), can.down)}
        {button(t("outline.toolbar.undo"), <IconArrowBackUp size={16} />, editor.undo, draft.canUndo)}
        {button(t("outline.toolbar.redo"), <IconArrowForwardUp size={16} />, editor.redo, draft.canRedo)}
        <OutlineKeyHelp />
        <Text size="sm" c="dimmed" data-save-state={draft.state} ms="auto">
          {t(`outline.save.${draft.state}`)}
        </Text>
      </Group>
      {draft.state === "stale" && (
        <Alert color="orange" variant="light" role="note">
          <Group justify="space-between" gap="sm" wrap="nowrap">
            <Text size="sm">{t("outline.save.staleNote")}</Text>
            <Button size={TOOLBAR_CONTROL_SIZE} variant="default" onClick={onReload}>
              {t("outline.save.reload")}
            </Button>
          </Group>
        </Alert>
      )}
      {draft.state === "failed" && (
        <FormErrorAlert>
          <Group justify="space-between" gap="sm" wrap="nowrap">
            <Text size="sm">{saveErrorMessage(draft.error, t, SAVE_ERRORS)}</Text>
            <Button size={TOOLBAR_CONTROL_SIZE} variant="default" onClick={onReload}>
              {t("outline.save.reload")}
            </Button>
          </Group>
        </FormErrorAlert>
      )}
    </Stack>
  );
}
