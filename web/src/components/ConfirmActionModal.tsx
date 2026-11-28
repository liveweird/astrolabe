import type { ReactNode } from "react";
import { Button, Group, Modal, Stack, Text, type MantineColor } from "@mantine/core";
import { useTranslation } from "react-i18next";

/**
 * The shared confirm-before-acting modal (Lettuce's, ported with the feature-flags bulk
 * actions): a message plus a neutral cancel and a confirm button whose `loading` blocks
 * cancel/close while the action runs. Labels arrive already translated — they differ per
 * flow. `error` is an optional inline failure (a FormErrorAlert) shown between the message and
 * the buttons. Row-deletion flows paired with useDeleteConfirm keep using ConfirmDeleteModal.
 */
export default function ConfirmActionModal({
  opened,
  onClose,
  title,
  message,
  error,
  cancelLabel,
  confirmLabel,
  onConfirm,
  loading = false,
  confirmColor = "red",
  onClosed,
}: {
  opened: boolean;
  onClose: () => void;
  title: string;
  message: ReactNode;
  error?: ReactNode;
  cancelLabel: string;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  confirmColor?: MantineColor;
  /** Called when the dialog has FINISHED leaving (its exit transition is over): the point from which a focus moved by the caller is not taken back by the dialog's focus return. */
  onClosed?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal closeButtonProps={{ "aria-label": t("common.action.close") }}
      opened={opened}
      onClose={() => {
        if (!loading) onClose();
      }}
      title={title}
      centered
      onExitTransitionEnd={onClosed}
    >
      <Stack gap="md">
        <Text>{message}</Text>
        {error}
        <Group justify="flex-end" gap="sm">
          <Button variant="default" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button color={confirmColor} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
