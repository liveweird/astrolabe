import { useState } from "react";
import { Modal, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { createCapacityPool, isCapacityPoolLimit, isCapacityPoolNameTaken, updateCapacityPool, type CapacityPool, type CapacityPoolBody } from "../api/capacityPools";
import { descriptionRule, nameRule } from "../utils/formRules";
import { saveErrorMessage } from "../utils/saveError";
import { showSuccessToast } from "../utils/toast";
import RegistryEditorActions from "./RegistryEditorActions";
import RegistryMetadataFields from "./RegistryMetadataFields";

// Server limits (teams/CapacityPool.kt) mirrored client-side.
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;

type PoolFormValues = { name: string; description: string };

/** The wire body: a blank description travels as null (the server stores NULL, never ""); a PUT is a full replace. */
function toBody(values: PoolFormValues): CapacityPoolBody {
  const description = values.description.trim();
  return { name: values.name.trim(), description: description === "" ? null : description };
}

/**
 * Create (target null) / edit (target set) a capacity pool — the shared registry field block (name, description), nothing else: the default
 * flag moves through the row menu's "Make default". A taken name (409) marks the name field; the cap of 20 pools (409) and every other failure
 * read inline above the buttons, never as a toast.
 */
export default function CapacityPoolEditorModal({
  target,
  onClose,
  onSaved,
}: {
  target: CapacityPool | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm<PoolFormValues>({
    initialValues: { name: target?.name ?? "", description: target?.description ?? "" },
    validate: {
      name: nameRule(t, "pools.validation.nameLength", MAX_NAME_LENGTH),
      description: descriptionRule(t, "pools.validation.descriptionLength", MAX_DESCRIPTION_LENGTH),
    },
  });

  async function save(values: PoolFormValues) {
    setError(null);
    setSubmitting(true);
    try {
      if (target) {
        await updateCapacityPool(target.id, toBody(values));
        showSuccessToast(t("pools.toast.saved"));
      } else {
        await createCapacityPool(toBody(values));
        showSuccessToast(t("pools.toast.created"));
      }
      await onSaved();
    } catch (err) {
      if (isCapacityPoolNameTaken(err)) form.setFieldError("name", t("pools.error.nameTaken"));
      else if (isCapacityPoolLimit(err)) setError(t("pools.error.limit"));
      else {
        setError(
          saveErrorMessage(err, t, {
            forbidden: "pools.error.saveForbidden",
            notFound: "pools.error.saveGone",
            invalid: "pools.error.saveInvalid",
            failedStatus: "common.error.saveFailedStatus",
            failed: "common.error.saveFailedNetwork",
          }),
        );
      }
      setSubmitting(false);
    }
  }

  return (
    <Modal closeButtonProps={{ "aria-label": t("common.action.close") }} opened onClose={onClose} title={target ? t("pools.editTitle") : t("pools.createTitle")} centered>
      <form onSubmit={form.onSubmit(save)} noValidate>
        <Stack>
          <RegistryMetadataFields
            nameMaxLength={MAX_NAME_LENGTH}
            descriptionMaxLength={MAX_DESCRIPTION_LENGTH}
            descriptionLength={form.values.description.length}
            nameInputProps={form.getInputProps("name")}
            descriptionInputProps={form.getInputProps("description")}
          />
          <RegistryEditorActions error={error} submitting={submitting} isEdit={Boolean(target)} onClose={onClose} gap="sm" />
        </Stack>
      </form>
    </Modal>
  );
}
