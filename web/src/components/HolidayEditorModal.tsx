import { useState, type FormEvent } from "react";
import { Modal, Stack, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { createPublicHoliday } from "../api/calendar";
import { ApiError } from "../api/http";
import { isValidIsoDate } from "../utils/isoDate";
import { saveErrorMessage } from "../utils/saveError";
import RegistryEditorActions from "./RegistryEditorActions";

/** The server's limit on a holiday's name (`PublicHoliday`), mirrored here. */
const MAX_NAME = 100;

/**
 * Add one public holiday (the registry shape: a "New holiday" header button opens this dialog, as People and Capacity pools do): a date and a name, nothing else (a holiday is
 * created and deleted, never edited). The submit stays off until both are valid; a date that already has a holiday (409) and every other failure read inline above the buttons,
 * never as a toast; `onSaved` receives the date so the page can show the year the new row landed in.
 */
export default function HolidayEditorModal({ onClose, onSaved }: { onClose: () => void; onSaved: (date: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const dateInvalid = date !== "" && !isValidIsoDate(date);
  const trimmed = name.trim();
  const canAdd = isValidIsoDate(date) && trimmed.length > 0 && trimmed.length <= MAX_NAME;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canAdd || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await createPublicHoliday({ date, name: trimmed });
      await onSaved(date);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 409
          ? t("calendar.duplicateDate")
          : saveErrorMessage(err, t, {
              forbidden: "calendar.error.forbidden",
              invalid: "calendar.invalid",
              failedStatus: "calendar.error.failedStatus",
              failed: "calendar.error.failed",
            }),
      );
      setSubmitting(false);
    }
  }

  return (
    <Modal closeButtonProps={{ "aria-label": t("common.action.close") }} opened onClose={onClose} title={t("calendar.newTitle")} centered>
      <form onSubmit={(event) => void save(event)} noValidate>
        <Stack>
          <TextInput
            label={t("calendar.date")}
            placeholder={t("common.dateFormatHint")}
            value={date}
            onChange={(e) => setDate(e.currentTarget.value.trim())}
            error={dateInvalid ? t("calendar.dateInvalid") : undefined}
            data-autofocus
          />
          <TextInput label={t("calendar.name")} value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={MAX_NAME} />
          <RegistryEditorActions error={error} submitting={submitting} isEdit={false} onClose={onClose} gap="sm" submitDisabled={!canAdd} />
        </Stack>
      </form>
    </Modal>
  );
}
