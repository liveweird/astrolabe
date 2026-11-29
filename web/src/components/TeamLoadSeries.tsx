import { useId } from "react";
import { Group, Select, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { LoadSeriesState } from "../hooks/useLoadSeries";
import { involvesPools } from "../utils/poolLoad";
import { TOOLBAR_CONTROL_SIZE } from "../utils/toolbarSize";

const TOTAL = "total" as const;

/**
 * The team page's load picker (2.0, in the Timeline's `toolbar` slot): a labelled `Select` over "Total" and each pool in play, which switches the weekly load strip
 * between the team's total and one pool's load against that pool's share. It is outside the strip because the strip's row is `aria-hidden` and decorative. Drawn
 * only while the weeks shown have two or more pools in play (`involvesPools`); with one pool the page is as it was. Its choice is `useLoadSeries`'.
 */
export default function TeamLoadSeries({ state }: { state: LoadSeriesState }) {
  const { t } = useTranslation();
  const id = useId();
  if (!involvesPools(state.choices)) return null;
  const options = [{ value: TOTAL, label: t("pools.load.total") }, ...state.choices.map((poolId) => ({ value: String(poolId), label: state.nameOf(poolId) }))];
  const shown = state.series === TOTAL ? TOTAL : String(state.series);
  const pick = (value: string | null) => state.setSeries(value === null || value === TOTAL ? TOTAL : Number(value));
  return (
    <Group gap={6} wrap="nowrap" data-print="hide">
      <Text component="label" htmlFor={id} size={TOOLBAR_CONTROL_SIZE} fw={500}>
        {t("pools.load.pickerLabel")}
      </Text>
      <Select
        id={id}
        size={TOOLBAR_CONTROL_SIZE}
        w={120}
        comboboxProps={{ width: "max-content" }}
        allowDeselect={false}
        data={options}
        value={shown}
        title={options.find((option) => option.value === shown)?.label}
        onChange={pick}
      />
    </Group>
  );
}
