import { useMemo } from "react";
import type { ReactNode } from "react";
import { Anchor, Select } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { usePools } from "../hooks/usePools";

/**
 * A pick of one capacity pool, over the ONE cached registry read. The value is a pool id; `emptyLabel` adds a leading option that means "none"
 * (the milestone's "Same as the project (X)": value null) and makes the pick optional, without it a pool is required and there is no clear button.
 * While the read has failed the field says so with a "Try again" link instead of staying disabled. The registry is global and small (at most 20), so the options are not searchable. The
 * caller decides WHEN to show it (a dialog shows pool fields
 * only when the registry holds two or more pools: `usePools().multiple`).
 */
export default function PoolSelect({
  label,
  value,
  onChange,
  emptyLabel,
  description,
  error,
  disabled,
}: {
  label: string;
  value: number | null;
  onChange: (poolId: number | null) => void;
  emptyLabel?: string;
  description?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { pools, settled, failed, refetch } = usePools();
  const options = useMemo(
    () => [...(emptyLabel === undefined ? [] : [{ value: "", label: emptyLabel }]), ...pools.map((pool) => ({ value: String(pool.id), label: pool.name }))],
    [pools, emptyLabel],
  );
  return (
    <Select
      label={label}
      description={description}
      error={
        error ??
        (failed && (
          <>
            {t("pools.loadFailed")}{" "}
            <Anchor component="button" type="button" size="xs" onClick={() => void refetch()}>
              {t("pools.retry")}
            </Anchor>
          </>
        ))
      }
      data={options}
      value={value === null ? (emptyLabel === undefined ? null : "") : String(value)}
      onChange={(picked) => onChange(picked === null || picked === "" ? null : Number(picked))}
      allowDeselect={false}
      disabled={disabled || (!settled && !failed)}
    />
  );
}
