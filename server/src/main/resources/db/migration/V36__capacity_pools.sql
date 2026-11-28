-- 2.0: capacity pools (.claude/docs/capacity-pools.md). One global, ADMIN-curated list of named pools (Product, Maintenance, ...); a team's
-- capacity period splits its man-days per week between them by whole percents totalling exactly 100 (`team_capacity_periods.pool_split`, a
-- JSONB object `{"<pool id>": <percent>}`, only positive shares stored); a project names one pool (`projects.pool_id`), a milestone may
-- override it (`milestones.pool_id`, NULL = inherits the project's), and a milestone consumes its EFFECTIVE pool.
--
-- This migration REWRITES DATA. Every row, soft-deleted ones included, ends up in the seeded default pool: every project (`pool_id`), every
-- capacity period (`pool_split = {"<default id>": 100}`). Milestones keep NULL (inherit). The default pool's id is read by subselect, never
-- written as a literal.
--
-- The three SQL functions let a build that does not know the new columns (a rollback past this migration, the raw INSERTs of the tests) still
-- insert a project and a capacity period: the column DEFAULTs call them. Their bodies name `public.capacity_pools` and `pg_catalog` objects
-- only, so a pg_restore (which empties the search_path) can rebuild the defaults and the CHECK.
CREATE TABLE capacity_pools (
    id SERIAL PRIMARY KEY,
    "name" VARCHAR(100) NOT NULL,
    description VARCHAR(500) NULL,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    marked_as_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    -- The default pool is never a deleted one (the service refuses the delete first; this is the backstop).
    CONSTRAINT ck_capacity_pools_default_active CHECK (NOT (is_default AND marked_as_deleted))
);
-- A name among the ACTIVE pools, case-insensitively; a deleted pool frees its name.
CREATE UNIQUE INDEX uq_capacity_pools_name_active ON capacity_pools (LOWER("name")) WHERE NOT marked_as_deleted;
-- At most ONE active default pool (the flag is moved in two statements: clear, then set).
CREATE UNIQUE INDEX uq_capacity_pools_default_active ON capacity_pools (is_default) WHERE is_default AND NOT marked_as_deleted;

INSERT INTO capacity_pools ("name", description, is_default, created_at, updated_at)
VALUES ('General', NULL, TRUE,
        (EXTRACT(EPOCH FROM CLOCK_TIMESTAMP()) * 1000)::BIGINT, (EXTRACT(EPOCH FROM CLOCK_TIMESTAMP()) * 1000)::BIGINT);

-- The id of the ACTIVE default pool (NULL if none, which the registry never allows).
CREATE FUNCTION default_capacity_pool_id() RETURNS INTEGER LANGUAGE sql STABLE AS $$
    SELECT p.id FROM public.capacity_pools p WHERE p.is_default AND NOT p.marked_as_deleted
$$;

-- `{"<default pool id>": 100}`: the split a period gets when nothing else is said.
CREATE FUNCTION default_capacity_split() RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT pg_catalog.jsonb_build_object(p.id::TEXT, 100) FROM public.capacity_pools p WHERE p.is_default AND NOT p.marked_as_deleted
$$;

-- The total of a split: the sum of its percents when it is a JSON object whose every key is a positive integer (at most 9 digits, so it
-- stays within INTEGER) and whose every value is an integer 1..100 (written plainly, no fraction or exponent), else -1. A valid split is
-- exactly 100; the CHECK below says so.
CREATE FUNCTION capacity_split_total(split JSONB) RETURNS INTEGER LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE
        WHEN pg_catalog.jsonb_typeof(split) IS DISTINCT FROM 'object' THEN -1
        WHEN EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_each(split) e
            WHERE e.key !~ '^[1-9][0-9]{0,8}$'
               OR pg_catalog.jsonb_typeof(e.value) <> 'number'
               OR e.value::TEXT !~ '^([1-9][0-9]?|100)$'
        ) THEN -1
        ELSE (SELECT COALESCE(SUM((e.value::TEXT)::INTEGER), 0)::INTEGER FROM pg_catalog.jsonb_each(split) e)
    END
$$;

-- A project names one pool. No ON DELETE rule: pools are only soft-deleted, and the registry refuses to delete one a project uses.
ALTER TABLE projects ADD COLUMN pool_id INTEGER NULL REFERENCES capacity_pools(id);
UPDATE projects SET pool_id = (SELECT p.id FROM capacity_pools p WHERE p.is_default AND NOT p.marked_as_deleted);
ALTER TABLE projects ALTER COLUMN pool_id SET NOT NULL;
ALTER TABLE projects ALTER COLUMN pool_id SET DEFAULT default_capacity_pool_id();

-- A milestone's own pool: NULL = it inherits its project's. No backfill.
ALTER TABLE milestones ADD COLUMN pool_id INTEGER NULL REFERENCES capacity_pools(id);

-- A period's split. An absent key is 0 %. The ids are not foreign keys (a JSON key cannot be one): the service checks them under the pools'
-- row locks (CapacityPoolService.requireActivePools).
ALTER TABLE team_capacity_periods ADD COLUMN pool_split JSONB NULL;
UPDATE team_capacity_periods
   SET pool_split = pg_catalog.jsonb_build_object((SELECT p.id FROM capacity_pools p WHERE p.is_default AND NOT p.marked_as_deleted)::TEXT, 100);
ALTER TABLE team_capacity_periods ALTER COLUMN pool_split SET NOT NULL;
ALTER TABLE team_capacity_periods ALTER COLUMN pool_split SET DEFAULT default_capacity_split();
ALTER TABLE team_capacity_periods ADD CONSTRAINT ck_team_capacity_periods_pool_split CHECK (capacity_split_total(pool_split) = 100);
