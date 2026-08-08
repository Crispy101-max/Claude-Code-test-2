-- Janus schema, version 1.
--
-- Design rule (CLAUDE.md, "Raw evidence is preserved"): raw_responses is
-- append-only. Derived and corrected values live in other tables so the
-- original provider output can always be reconstructed.
--
-- The append-only guarantee is enforced by database triggers, not by
-- application discipline, so it holds no matter which process opens the file.
--
-- Legal deletion / retention is the documented exception. It is deliberately
-- NOT implemented as a command in this build: performing it requires explicitly
-- dropping the guard triggers, doing the authorised deletion, recording it, and
-- recreating the triggers. That must be an authorised, logged, reviewed
-- operation, not a flag on a CLI.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- meta ----

CREATE TABLE IF NOT EXISTS schema_meta (
    key         TEXT PRIMARY KEY,
    value       TEXT NOT NULL
);

-- ------------------------------------------------------------- clients ----

CREATE TABLE IF NOT EXISTS clients (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    slug            TEXT    NOT NULL UNIQUE,
    name            TEXT    NOT NULL,
    url             TEXT    NOT NULL,
    category        TEXT    NOT NULL,
    config_path     TEXT,
    config_checksum TEXT,
    created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE TABLE IF NOT EXISTS competitors (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name        TEXT    NOT NULL,
    url         TEXT,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE (client_id, name)
);

-- ------------------------------------------------------- prompt panels ----
-- A panel is a versioned set of questions. kind='client' panels belong to one
-- client; kind='canary' panels are global controls and have client_id NULL.

CREATE TABLE IF NOT EXISTS prompt_panels (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id   INTEGER REFERENCES clients(id) ON DELETE CASCADE,
    kind        TEXT    NOT NULL CHECK (kind IN ('client', 'canary')),
    version     INTEGER NOT NULL,
    checksum    TEXT    NOT NULL,
    source_path TEXT,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    CHECK ((kind = 'canary' AND client_id IS NULL)
        OR (kind = 'client' AND client_id IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_panel_client_version
    ON prompt_panels (client_id, kind, version) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_panel_canary_version
    ON prompt_panels (kind, version) WHERE client_id IS NULL;

CREATE TABLE IF NOT EXISTS prompts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    panel_id    INTEGER NOT NULL REFERENCES prompt_panels(id) ON DELETE CASCADE,
    ref         TEXT    NOT NULL,
    text        TEXT    NOT NULL,
    intent      TEXT    NOT NULL,
    source      TEXT    NOT NULL DEFAULT 'generated',
    status      TEXT    NOT NULL DEFAULT 'active',
    position    INTEGER NOT NULL,
    UNIQUE (panel_id, ref)
);

CREATE INDEX IF NOT EXISTS idx_prompts_panel ON prompts (panel_id);

-- ------------------------------------------------------------ runs --------

CREATE TABLE IF NOT EXISTS runs (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id    INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    panel_id     INTEGER REFERENCES prompt_panels(id) ON DELETE SET NULL,
    status       TEXT    NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','running','completed','failed','cancelled')),
    provider     TEXT,
    model        TEXT,
    config_json  TEXT,
    started_at   TEXT,
    finished_at  TEXT,
    error        TEXT,
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_runs_client ON runs (client_id, created_at);

-- --------------------------------------------------- raw responses --------
-- WRITE-ONCE. Insert only. See the triggers below.
--
-- (run_id, prompt_id, sample_index) is unique so a retried run cannot create a
-- duplicate sample for work that already succeeded.

CREATE TABLE IF NOT EXISTS raw_responses (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id              INTEGER NOT NULL REFERENCES runs(id) ON DELETE RESTRICT,
    prompt_id           INTEGER NOT NULL REFERENCES prompts(id) ON DELETE RESTRICT,
    sample_index        INTEGER NOT NULL,
    provider            TEXT    NOT NULL,
    model_requested     TEXT,
    model_returned      TEXT,
    requested_at        TEXT,
    completed_at        TEXT,
    response_text       TEXT,
    raw_payload         TEXT,
    usage_json          TEXT,
    cost_micros         INTEGER,
    latency_ms          INTEGER,
    provider_request_id TEXT,
    stop_reason         TEXT,
    success             INTEGER NOT NULL DEFAULT 1 CHECK (success IN (0, 1)),
    error               TEXT,
    captured_at         TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE (run_id, prompt_id, sample_index)
);

CREATE INDEX IF NOT EXISTS idx_raw_responses_run ON raw_responses (run_id);

CREATE TRIGGER IF NOT EXISTS raw_responses_no_update
BEFORE UPDATE ON raw_responses
BEGIN
    SELECT RAISE(ABORT,
        'raw_responses is write-once: update refused. Store corrections in a derived table.');
END;

CREATE TRIGGER IF NOT EXISTS raw_responses_no_delete
BEFORE DELETE ON raw_responses
BEGIN
    SELECT RAISE(ABORT,
        'raw_responses is write-once: delete refused. Legal deletion is a separate, authorised procedure.');
END;

-- -------------------------------------------------------- citations -------
-- Derived from raw_responses by the extraction module. Re-extraction inserts a
-- new set tagged with a new extractor_version rather than editing evidence.

CREATE TABLE IF NOT EXISTS citations (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    raw_response_id   INTEGER NOT NULL REFERENCES raw_responses(id) ON DELETE RESTRICT,
    url               TEXT    NOT NULL,
    canonical_url     TEXT,
    domain            TEXT,
    title             TEXT,
    position          INTEGER,
    extractor_version TEXT    NOT NULL,
    created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_citations_response ON citations (raw_response_id);
CREATE INDEX IF NOT EXISTS idx_citations_domain   ON citations (domain);
