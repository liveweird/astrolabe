-- 2.0: what a baseline freezes of the capacity pools (.claude/docs/capacity-pools.md "Baselines"). Three nullable columns on the frozen tables:
-- the split of each captured capacity period, the EFFECTIVE pool of each captured milestone (its own override, else its project's) and the
-- pool of each captured project. NULL = the baseline was taken before 2.0 = "not captured", never "General". Plain ADD COLUMNs: they fire
-- no row trigger, so the frozen tables stay frozen (V20, V33). No foreign key (a frozen copy names a pool that may be deleted since) and
-- no new header count.
-- A captured split totals 100, as the live column's CHECK says (V33's habit of mirroring the live CHECKs on the frozen copies).
ALTER TABLE baseline_capacity_periods ADD COLUMN pool_split JSONB NULL
    CONSTRAINT ck_baseline_capacity_periods_pool_split CHECK (pool_split IS NULL OR capacity_split_total(pool_split) = 100);
ALTER TABLE baseline_milestones ADD COLUMN pool_id INTEGER NULL;
ALTER TABLE baseline_projects ADD COLUMN pool_id INTEGER NULL;
