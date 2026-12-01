-- 9.R.2a: additive schema, offline staging only until consumers support v3.
PRAGMA foreign_keys=ON;
BEGIN IMMEDIATE;
CREATE TABLE financial_intermediaries (
 id INTEGER PRIMARY KEY,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 reference TEXT,
 source TEXT NOT NULL CHECK(length(trim(source))>0),
 UNIQUE(name)
) STRICT;
CREATE TABLE fiscal_relationships (
 id INTEGER PRIMARY KEY,
 intermediary_id INTEGER NOT NULL REFERENCES financial_intermediaries(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 regime TEXT NOT NULL CHECK(regime IN ('amministrato','dichiarativo','gestito','unknown')),
 source TEXT NOT NULL CHECK(length(trim(source))>0),
 UNIQUE(id,intermediary_id), UNIQUE(intermediary_id,name)
) STRICT;
CREATE TABLE securities_deposits (
 id INTEGER PRIMARY KEY,
 intermediary_id INTEGER NOT NULL REFERENCES financial_intermediaries(id),
 fiscal_relationship_id INTEGER,
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 160),
 source TEXT NOT NULL CHECK(length(trim(source))>0),
 FOREIGN KEY(fiscal_relationship_id,intermediary_id) REFERENCES fiscal_relationships(id,intermediary_id),
 UNIQUE(id,intermediary_id), UNIQUE(intermediary_id,name)
) STRICT;
CREATE TABLE cash_account_relationships (
 account_id INTEGER PRIMARY KEY REFERENCES accounts(id),
 intermediary_id INTEGER NOT NULL REFERENCES financial_intermediaries(id),
 fiscal_relationship_id INTEGER,
 source TEXT NOT NULL CHECK(length(trim(source))>0),
 FOREIGN KEY(fiscal_relationship_id,intermediary_id) REFERENCES fiscal_relationships(id,intermediary_id)
) STRICT;
-- Explicit custody evidence bound to a movement revision. NULL/absent = unknown.
-- No assignment by ticker, broker name, existing account or current holding.
CREATE TABLE movement_custody (
 movement_id INTEGER PRIMARY KEY REFERENCES movements(id),
 deposit_id INTEGER NOT NULL REFERENCES securities_deposits(id),
 movement_revision TEXT NOT NULL CHECK(length(movement_revision)=64 AND movement_revision NOT GLOB '*[^0-9a-f]*'),
 source TEXT NOT NULL CHECK(length(trim(source))>0),
 recorded_at TEXT NOT NULL
) STRICT;
CREATE INDEX movement_custody_deposit ON movement_custody(deposit_id,movement_id);
CREATE INDEX securities_deposits_fiscal ON securities_deposits(fiscal_relationship_id);
PRAGMA user_version=3;
COMMIT;
