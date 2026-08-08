-- JanusLabs — product discovery store.
--
-- Written for SQLite so the tool runs locally with no setup, but shaped so the
-- move to Postgres is a migration rather than a rewrite: no SQLite-only column
-- types, explicit foreign keys, and an organisation_id column already present
-- on every tenant-owned row (single-tenant today, populated with 'local').

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS discovery_runs (
  id                TEXT PRIMARY KEY,
  organisation_id   TEXT NOT NULL DEFAULT 'local',
  input_url         TEXT NOT NULL,
  final_url         TEXT,
  host              TEXT,
  status            TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed')),
  error             TEXT,
  model_used        TEXT,
  extractor_version TEXT NOT NULL,
  started_at        TEXT NOT NULL,
  finished_at       TEXT
);

-- Raw evidence. Append-only at the database level, not by convention:
-- the triggers below refuse UPDATE and DELETE regardless of what opens the file.
CREATE TABLE IF NOT EXISTS fetched_pages (
  id           TEXT PRIMARY KEY,
  run_id       TEXT NOT NULL REFERENCES discovery_runs(id),
  url          TEXT NOT NULL,
  final_url    TEXT NOT NULL,
  role         TEXT NOT NULL,
  status_code  INTEGER,
  content_type TEXT,
  bytes        INTEGER,
  title        TEXT,
  raw_html     TEXT NOT NULL,
  fetched_at   TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS fetched_pages_no_update
BEFORE UPDATE ON fetched_pages
BEGIN
  SELECT RAISE(ABORT, 'fetched_pages is append-only: raw evidence cannot be modified');
END;

CREATE TRIGGER IF NOT EXISTS fetched_pages_no_delete
BEFORE DELETE ON fetched_pages
BEGIN
  SELECT RAISE(ABORT, 'fetched_pages is append-only: raw evidence cannot be deleted');
END;

CREATE TABLE IF NOT EXISTS product_records (
  id                TEXT PRIMARY KEY,
  organisation_id   TEXT NOT NULL DEFAULT 'local',
  run_id            TEXT NOT NULL REFERENCES discovery_runs(id),
  input_url         TEXT NOT NULL,
  final_url         TEXT NOT NULL,
  host              TEXT NOT NULL,
  product_name      TEXT,
  brand             TEXT,
  category          TEXT,
  summary           TEXT,
  gaps              TEXT NOT NULL DEFAULT '[]',
  model_used        TEXT,
  extractor_version TEXT NOT NULL,
  created_at        TEXT NOT NULL
);

-- Derived data. Human corrections are stored alongside the machine output,
-- never over it: `value` is what extraction produced and is never rewritten.
CREATE TABLE IF NOT EXISTS facts (
  id                  TEXT PRIMARY KEY,
  record_id           TEXT NOT NULL REFERENCES product_records(id),
  fact_group          TEXT NOT NULL,
  label               TEXT NOT NULL,
  value               TEXT NOT NULL,
  method              TEXT NOT NULL,
  confidence          TEXT NOT NULL,
  source_url          TEXT,
  evidence            TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  corrected_value     TEXT,
  reviewer_note       TEXT,
  reviewed_at         TEXT,
  created_at          TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS facts_preserve_original
BEFORE UPDATE OF value, method, source_url, evidence ON facts
BEGIN
  SELECT RAISE(ABORT, 'the original extracted value is immutable: write corrected_value instead');
END;

CREATE TABLE IF NOT EXISTS competitors (
  id                  TEXT PRIMARY KEY,
  record_id           TEXT NOT NULL REFERENCES product_records(id),
  name                TEXT NOT NULL,
  domain              TEXT,
  rationale           TEXT,
  confidence          TEXT NOT NULL,
  method              TEXT NOT NULL,
  source_url          TEXT,
  evidence            TEXT,
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS site_pages (
  id             TEXT PRIMARY KEY,
  record_id      TEXT NOT NULL REFERENCES product_records(id),
  url            TEXT NOT NULL,
  role           TEXT NOT NULL,
  title          TEXT,
  discovered_via TEXT NOT NULL,
  fetched        INTEGER NOT NULL DEFAULT 0,
  status_code    INTEGER
);

CREATE INDEX IF NOT EXISTS idx_facts_record ON facts(record_id);
CREATE INDEX IF NOT EXISTS idx_competitors_record ON competitors(record_id);
CREATE INDEX IF NOT EXISTS idx_site_pages_record ON site_pages(record_id);
CREATE INDEX IF NOT EXISTS idx_pages_run ON fetched_pages(run_id);
CREATE INDEX IF NOT EXISTS idx_records_created ON product_records(created_at DESC);
