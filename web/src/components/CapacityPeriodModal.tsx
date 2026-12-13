import { useMemo, useState } from "react";
import { Alert, Modal, NumberInput, Stack } from "@mantine/core";
import { useForm } from "@mantine/form";
import { useTranslation } from "react-i18next";
import { ApiError } from "../api/http";
import { changeCapacityPeriodPoolSplit, createCapacityPeriod, updateCapacityPeriod, type CapacityPeriod } from "../api/teams";
import {
  capacityFormValidation,
  capacitySaveErrorMessage,
  EMPTY_CAPACITY_FORM,
  fromCapacityPeriod,
  onlySplitChanged,
  toCapacityBody,
  type CapacityFormValues,
} from "../utils/capacityForm";
import { usePools } from "../hooks/usePools";
import { percentsInForce, percentsOfPeriod, toShares } from "../utils/poolSplit";
import { decimalSeparatorOf } from "../utils/formatNumber";
import { showSuccessToast } from "../utils/toast";
import PlanDateInput from "./PlanDateInput";
import PoolSplitFields from "./PoolSplitFields";
import RegistryEditorActions from "./RegistryEditorActions";

/**
 * Add (target null) / edit (target set) one capacity period of a team: the date it takes effect (ANY calendar day — a weekend date
 * applies from the next working day), man-days per week, and an optional WIP limit (empty = no limit). The page offers it only with
 * the view's `can.editCapacity`; the server's guard is the rule. A 409 is "another period starts on this date" and marks the date
 * field; everything else is an inline alert. While the registry holds two or more pools the dialog also shows the split between them
 * (`PoolSplitFields`): an edit shows the period's own, a new period the one in force just before its date (from `periods`, the team's periods
 * on the page). The split travels only when the user changed it, so an omitted one is kept (edit) or inherited (new).
 */
export default function CapacityPeriodModal({
  teamId,
  target,
  periods,
  onClose,
  onSaved,
}: {
  teamId: number;
  target: CapacityPeriod | null;
  /** The team's periods as the page lists them: a new period's split starts from the one before its date. */
  periods: readonly CapacityPeriod[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { pools, multiple, defaultId } = usePools();
  const activeIds = useMemo(() => pools.map((pool) => pool.id), [pools]);
  // What the split block shows until the user types: the period's own split, or the one a new period would inherit at its date.
  const shownAt = (date: string | null) => (target ? percentsOfPeriod(target, activeIds) : percentsInForce(periods, date, activeIds, defaultId));
  const form = useForm<CapacityFormValues>({
    initialValues: target ? fromCapacityPeriod(target) : EMPTY_CAPACITY_FORM,
    validate: capacityFormValidation(t, shownAt),
  });
  const shown = shownAt(form.values.effectiveFrom);
  const splitError = typeof form.errors.percents === "string" ? form.errors.percents : null;

  async function save(values: CapacityFormValues) {
    setError(null);
    setSubmitting(true);
    try {
      const sent = multiple ? values : { ...values, percents: null };
      const body = toCapacityBody(sent, shown);
      // A Flow period whose split alone changed goes through the split write: the full PUT would make it hand-entered (the import would let go of it).
      const splitOnly = target?.source === "FLOW" && sent.percents !== null && onlySplitChanged(sent, target, shown);
      if (target && splitOnly) await changeCapacityPeriodPoolSplit(target.id, { pools: toShares(sent.percents ?? {}), applyToLater: false });
      else if (target) await updateCapacityPeriod(target.id, body);
      else await createCapacityPeriod(teamId, body);
      showSuccessToast(t(splitOnly ? "teams.view.toast.splitSaved" : target ? "teams.view.toast.periodUpdated" : "teams.view.toast.periodAdded"));
      await onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        form.setFieldError("effectiveFrom", t("teams.view.period.dateTaken"));
      } else {
        setError(capacitySaveErrorMessage(err, t, multiple));
      }
      setSubmitting(false);
    }
  }

  return (
    <Modal
      closeButtonProps={{ "aria-label": t("common.action.close") }}
      opened
      onClose={onClose}
      title={target ? t("teams.view.period.editTitle") : t("teams.view.period.createTitle")}
      centered
    >
      <form onSubmit={form.onSubmit(save)} noValidate>
        <Stack>
          {target?.source === "FLOW" && (
            <Alert color="gray" variant="light" role="note">
              {target.flowSprintName ? t("flow.capacity.manualOnEdit", { sprint: target.flowSprintName }) : t("flow.capacity.manualOnEditNoSprint")}
            </Alert>
          )}
          <PlanDateInput
            label={t("teams.view.period.effectiveFrom")}
            description={t("teams.view.period.effectiveFromHint")}
            data-autofocus
            {...form.getInputProps("effectiveFrom")}
          />
          <NumberInput
            label={t("teams.view.period.mdPerWeek")}
            description={t("teams.view.period.mdPerWeekHint")}
            min={0}
            max={999999.99}
            step={0.5}
            decimalScale={2}
            decimalSeparator={decimalSeparatorOf(t)}
            allowNegative={false}
            clampBehavior="none"
            {...form.getInputProps("mdPerWeek")}
          />
          <NumberInput
            label={t("teams.view.period.wipLimit")}
            description={t("teams.view.period.wipLimitHint")}
            min={1}
            max={99}
            step={1}
            allowDecimal={false}
            allowNegative={false}
            clampBehavior="none"
            {...form.getInputProps("wipLimit")}
          />
          {multiple && (
            <PoolSplitFields
              pools={pools}
              value={form.values.percents ?? shown}
              onChange={(next) => form.setFieldValue("percents", next)}
              stale={target?.pools.filter((share) => !activeIds.includes(share.poolId))}
              error={splitError}
            />
          )}
          <RegistryEditorActions error={error} submitting={submitting} isEdit={Boolean(target)} onClose={onClose} gap="sm" />
        </Stack>
      </form>
    </Modal>
  );
}
