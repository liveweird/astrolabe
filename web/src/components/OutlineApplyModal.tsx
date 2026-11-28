import { useEffect, useRef } from "react";
import { Link as RouterLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Alert, Anchor, Button, Group, Modal, Stack, Text } from "@mantine/core";
import type { useOutlineApply } from "../hooks/useOutlineApply";
import { outlineVersionPath } from "../utils/outlineLinks";
import FormErrorAlert from "./FormErrorAlert";
import OutlineApplyPreview from "./OutlineApplyPreview";
import { InlineLoading } from "./LoadingBlock";
import classes from "../theme.module.css";

/**
 * The apply dialog (`outlines-web.md` "Web"), the WAI-ARIA modal dialog: Mantine's own `role="dialog"`, `aria-modal`, title label, focus trap and Escape; the focus
 * returns to the opener. When what it shows changes (the preview arrived, was reloaded after a 409, the apply is done) the focus moves to the lead sentence, so
 * a screen reader hears the new state. Confirm is there only while the server says the draft is ready; a blocked draft lists its blockers and offers Close.
 * The button row is sticky (`dialogFooter`): a long preview scrolls under it, so Apply is never below the fold.
 */
export default function OutlineApplyModal({ projectId, apply }: { projectId: number; apply: ReturnType<typeof useOutlineApply> }) {
  const { t } = useTranslation();
  const { phase, outline, notice, failure, result } = apply;
  const lead = useRef<HTMLParagraphElement>(null);
  const settled = phase === "preview" || phase === "done" || phase === "unsaved" || phase === "loadFailed";
  useEffect(() => {
    if (settled) lead.current?.focus();
  }, [settled, notice, outline]);

  const preview = outline?.preview;
  const busy = phase === "applying";
  const confirmable = (phase === "preview" && preview?.ready === true) || busy;
  const leadText =
    phase === "done" && result !== null
      ? t("outline.apply.done", { number: result.version.number, created: result.created.length, updated: result.updatedIds.length })
      : phase === "unsaved"
        ? t("outline.apply.unsaved")
        : phase === "loadFailed"
          ? t("outline.apply.loadFailed")
          : preview === undefined
            ? ""
            : t("outline.apply.summary", { creates: preview.creates.length, updates: preview.updates.length, kept: preview.kept.length });

  return (
    <Modal
      opened={phase !== "closed"}
      onClose={apply.close}
      closeOnEscape={!busy}
      closeOnClickOutside={!busy}
      withCloseButton={!busy && phase !== "done"}
      closeButtonProps={{ "aria-label": t("common.action.close") }}
      title={t("outline.apply.title")}
      size="lg"
      centered
    >
      <Stack gap="md">
        {(phase === "preparing" || busy) && (
          <InlineLoading label={t(busy ? "outline.apply.applying" : "outline.apply.preparing")} size="sm" />
        )}
        {phase === "preview" && notice !== null && (
          <Alert color="orange" variant="light" role="alert">
            {t(`outline.apply.notice.${notice}`)}
          </Alert>
        )}
        {settled && (
          <Text size="sm" fw={500} tabIndex={-1} ref={lead}>
            {leadText}
          </Text>
        )}
        {failure !== null && <FormErrorAlert>{failure}</FormErrorAlert>}
        {(phase === "preview" || busy) && outline !== null && <OutlineApplyPreview outline={outline} />}
        {phase === "done" && result !== null && (
          <Anchor component={RouterLink} to={outlineVersionPath(projectId, result.version.id)} size="sm" underline="always" onClick={apply.close}>
            {t("outline.apply.openVersion", { number: result.version.number })}
          </Anchor>
        )}
        <Group justify="flex-end" gap="sm" className={classes.dialogFooter}>
          {(phase === "preview" || phase === "loadFailed" || phase === "unsaved") && (
            <Button variant="default" onClick={apply.reload}>
              {t(phase === "preview" ? "outline.apply.reload" : "outline.apply.retry")}
            </Button>
          )}
          <Button variant="default" onClick={apply.close} disabled={busy}>
            {phase === "done" ? t("common.action.close") : t("common.action.cancel")}
          </Button>
          {confirmable && (
            <Button onClick={() => void apply.confirm()} loading={busy}>
              {t("outline.apply.confirm")}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
