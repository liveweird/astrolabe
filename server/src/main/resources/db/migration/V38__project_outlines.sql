-- Project outlines (2.1.0): a breakdown tree per project whose leaves carry an estimate and a priority and are assigned to an ordered list of
-- milestone entries (or to "won't do"); an explicit apply turns the list into the project's milestones and freezes a version.
-- `project_outlines` is the editable DRAFT, one row per project, created by its first save and NEVER deleted (it stays inert under a
-- soft-deleted project). It is NOT plan state: a draft save takes no plan lock and moves no plan revision; `revision` is the outline's own
-- counter (the compare-and-set of the whole-document PUT). `document` is the tree and the list as the application serialised them
-- (StoredOutline: the nodes as a flat list in document order with a level each, so a cycle or an orphan cannot be written) and `format`
-- names that shape (the application's STORED_OUTLINE_FORMAT, whose decoder must keep reading every row written under it).
-- `outline_versions` is the FROZEN history: one row per apply, never updated or deleted - the triggers at the end enforce it at the
-- database (UPDATE, DELETE and TRUNCATE; V20's pattern, its own function because V20's message says "baseline"). A version carries no
-- foreign key to a live milestone or team: it reads the same whatever happens to them afterwards; only the project and the login that
-- applied it are referenced.
CREATE TABLE outline_versions (
    id SERIAL PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id),
    number INTEGER NOT NULL CONSTRAINT ck_outline_versions_number CHECK (number >= 1),
    outline_revision BIGINT NOT NULL CONSTRAINT ck_outline_versions_outline_revision CHECK (outline_revision >= 1),
    plan_revision BIGINT NOT NULL CONSTRAINT ck_outline_versions_plan_revision CHECK (plan_revision >= 1),   -- the revision the apply left behind
    format SMALLINT NOT NULL CONSTRAINT ck_outline_versions_format CHECK (format >= 1),
    document JSONB NOT NULL CONSTRAINT ck_outline_versions_document CHECK (jsonb_typeof(document) = 'object'),
    node_count INTEGER NOT NULL CONSTRAINT ck_outline_versions_node_count CHECK (node_count >= 0),
    leaf_count INTEGER NOT NULL CONSTRAINT ck_outline_versions_leaf_count CHECK (leaf_count >= 0),
    entry_count INTEGER NOT NULL CONSTRAINT ck_outline_versions_entry_count CHECK (entry_count >= 0),
    created_count INTEGER NOT NULL CONSTRAINT ck_outline_versions_created_count CHECK (created_count >= 0),
    updated_count INTEGER NOT NULL CONSTRAINT ck_outline_versions_updated_count CHECK (updated_count >= 0),
    total_md NUMERIC(12, 2) NOT NULL CONSTRAINT ck_outline_versions_total_md CHECK (total_md >= 0),
    wont_do_md NUMERIC(12, 2) NOT NULL CONSTRAINT ck_outline_versions_wont_do_md CHECK (wont_do_md >= 0),
    created_by_user_id BIGINT NULL REFERENCES users(id),
    created_at BIGINT NOT NULL,
    CONSTRAINT uq_outline_versions_project_number UNIQUE (project_id, number),
    CONSTRAINT uq_outline_versions_project_id UNIQUE (project_id, id)      -- the target of the draft's composite FK: a version of ANOTHER project cannot be named
);

CREATE TABLE project_outlines (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id),
    revision BIGINT NOT NULL CONSTRAINT ck_project_outlines_revision CHECK (revision >= 1),
    applied_revision BIGINT NULL CONSTRAINT ck_project_outlines_applied_revision CHECK (applied_revision >= 1),   -- the outline revision of the last apply
    applied_version_id INTEGER NULL,
    format SMALLINT NOT NULL CONSTRAINT ck_project_outlines_format CHECK (format >= 1),
    document JSONB NOT NULL CONSTRAINT ck_project_outlines_document CHECK (jsonb_typeof(document) = 'object'),
    node_count INTEGER NOT NULL CONSTRAINT ck_project_outlines_node_count CHECK (node_count >= 0),
    entry_count INTEGER NOT NULL CONSTRAINT ck_project_outlines_entry_count CHECK (entry_count >= 0),
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    updated_by_user_id BIGINT NULL REFERENCES users(id),
    CONSTRAINT ck_project_outlines_applied CHECK ((applied_revision IS NULL) = (applied_version_id IS NULL)),
    CONSTRAINT fk_project_outlines_applied_version FOREIGN KEY (project_id, applied_version_id) REFERENCES outline_versions (project_id, id)
);

CREATE FUNCTION forbid_outline_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'outline versions are frozen (% on %)', TG_OP, TG_TABLE_NAME; END $$;
CREATE TRIGGER trg_outline_versions_frozen BEFORE UPDATE OR DELETE ON outline_versions FOR EACH ROW EXECUTE FUNCTION forbid_outline_version_change();
-- A row trigger does not fire on TRUNCATE: the statement-level twin closes that door.
CREATE TRIGGER trg_outline_versions_no_truncate BEFORE TRUNCATE ON outline_versions FOR EACH STATEMENT EXECUTE FUNCTION forbid_outline_version_change();
