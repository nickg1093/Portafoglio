-- Fase 8. Cache separabile; le tabelle importate in 001 restano intatte.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
CREATE TABLE market_observations (
 kind TEXT NOT NULL CHECK(kind IN ('price','fx','index','rebase','coefficient')),
 series_key TEXT NOT NULL, period TEXT NOT NULL, source TEXT NOT NULL,
 value TEXT NOT NULL, unit TEXT NOT NULL, observed_at TEXT,
 fetched_at TEXT NOT NULL, quality TEXT NOT NULL CHECK(quality IN ('verified','provisional')),
 metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
 PRIMARY KEY(kind,series_key,period,source)
) STRICT, WITHOUT ROWID;
CREATE INDEX market_observations_latest ON market_observations(kind,series_key,period DESC);
CREATE TABLE market_sync_state (
 task_key TEXT PRIMARY KEY, last_attempt TEXT NOT NULL, last_success TEXT,
 retry_after TEXT, failures INTEGER NOT NULL DEFAULT 0 CHECK(failures>=0),
 error_code TEXT, cursor TEXT
) STRICT;
CREATE TABLE market_source_status (
 source TEXT PRIMARY KEY, next_allowed_at TEXT NOT NULL
) STRICT;
CREATE TABLE valuation_checkpoints (
 scope TEXT NOT NULL, movement_key TEXT NOT NULL, mode TEXT NOT NULL CHECK(mode IN ('gross','net')),
 value TEXT NOT NULL, valuation_date TEXT NOT NULL, source TEXT NOT NULL,
 quality TEXT NOT NULL CHECK(quality IN ('verified','provisional')),
 PRIMARY KEY(scope,movement_key,mode)
) STRICT;
PRAGMA user_version=2;
COMMIT;
