import { useMemo, useState } from "react";
import { Alert, Checkbox, Modal, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { changeCapacityPeriodPoolSplit, type CapacityPeriod } from "../api/teams";
import { usePools } from "../hooks/usePools";
import { percentsOfPeriod, splitIsValid, toShares, type Percents } from "../utils/poolSplit";
import { saveErrorMessage } from "../utils/saveError";
import { showSuccessToast } from "../utils/toast";
import { manDaysText } from "../utils/formatNumber";
import PoolSplitFields from "./PoolSplitFields";
import RegistryEditorActions from "./RegistryEditorActions";

/**
 * Change one capacity period's split between the pools and nothing else (`PUT /capacity-periods/{id}/pool-split`): the same percent fields as the
 * period dialog, plus "Also apply to the N later periods" (`laterCount`, counted from the page's list; the box is absent when there are none). The
 * period's source is never touched, so on a Flow row the dialog says it stays Flow's. The page offers it only with the view's `can.editCapacity`;
 * the server's guard is the rule. Every failure reads inline; a 400 is a refused split (not 100 %, or a pool deleted since).
 */
export default function CapacitySplitModal({
  period,
  laterCount,
  onClose,
  onSaved,
}: {
  period: CapacityPeriod;
  /** How many of the team's listed periods start after this one. */
  laterCount: number;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { pools } = usePools();
  const activeIds = useMemo(() => pools.map((pool) => pool.id), [pools]);
  const [typed, setTyped] = useState<Percents | null>(null);
  const [applyToLater, setApplyToLater] = useState(false);
  const [refused, setRefused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const percents = typed ?? percentsOfPeriod(period, activeIds);
  const stale = period.pools.filter((share) => !activeIds.includes(share.poolId));

  async function save() {
    // The split is saved as shown, even untouched: a period's stored split may name a pool that is gone, which the server refuses and this dialog repairs.
    if (!splitIsValid(percents)) {
      setRefused(true);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await changeCapacityPeriodPoolSplit(period.id, { pools: toShares(percents), applyToLater: laterCount > 0 && applyToLater });
      showSuccessToast(t("teams.view.toast.splitSaved"));
      await onSaved();
    } catch (err) {
      setError(
        saveErrorMessage(err, t, {
          forbidden: "teams.view.saveForbidden",
          notFound: "teams.view.saveGone",
          invalid: "teams.view.split.saveInvalid",
          failedStatus: "common.error.saveFailedStatus",
          failed: "common.error.saveFailedNetwork",
        }),
      );
      setSubmitting(false);
    }
  }

  return (
    <Modal closeButtonProps={{ "aria-label": t("common.action.close") }} opened onClose={onClose} title={t("teams.view.split.changeTitle")} centered>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        noValidate
      >
        <Stack>
          <Text size="sm" c="dimmed">
            {t("teams.view.split.changeIntro", { date: period.effectiveFrom, md: manDaysText(t, period.mdPerWeek) })}
          </Text>
          {period.source === "FLOW" && (
            <Alert color="gray" variant="light" role="note">
              {t("teams.view.split.flowNote")}
            </Alert>
          )}
          <PoolSplitFields
            pools={pools}
            value={percents}
            onChange={(next) => {
              setTyped(next);
              setRefused(false);
            }}
            stale={stale}
            error={refused && !splitIsValid(percents) ? t("teams.view.split.mustAdd") : null}
          />
          {laterCount > 0 && <Checkbox checked={applyToLater} onChange={(event) => setApplyToLater(event.currentTarget.checked)} label={t("teams.view.split.applyToLater", { count: laterCount })} />}
          <RegistryEditorActions error={error} submitting={submitting} isEdit onClose={onClose} gap="sm" />
        </Stack>
      </form>
    </Modal>
  );
}
