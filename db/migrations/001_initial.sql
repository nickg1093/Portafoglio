-- Portafoglio: migration 001. Apply once to an empty SQLite database.
-- Decimal inputs are canonical decimal TEXT (not REAL); NULL != '0'.
-- Dates are ISO civil dates, timestamps UTC ISO-8601. Import/API must validate both.
-- No default fiscal assumptions, fabricated balances or credentials are seeded.
PRAGMA foreign_keys = ON;
BEGIN IMMEDIATE;
CREATE TABLE import_batches (
  id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE CHECK(length(sha256)=64),
  imported_at TEXT NOT NULL
) STRICT;
-- Preserve selected source cells and cached results for later reconciliation; exclude secrets.
CREATE TABLE import_rows (
  batch_id INTEGER NOT NULL REFERENCES import_batches(id), sheet TEXT NOT NULL,
  row_no INTEGER NOT NULL CHECK(row_no>0), input_json TEXT NOT NULL CHECK(json_valid(input_json)),
  cached_json TEXT NOT NULL CHECK(json_valid(cached_json)), PRIMARY KEY(batch_id,sheet,row_no)
) STRICT;
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, intermediary TEXT, currency TEXT NOT NULL,
  opening_balance TEXT, opening_date TEXT, notes TEXT
) STRICT;
CREATE TABLE instruments (
  id INTEGER PRIMARY KEY, ticker TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  isin_held TEXT, isin_quote TEXT, instrument_type TEXT NOT NULL, asset_class TEXT,
  quotation TEXT NOT NULL CHECK(quotation IN ('Unità','% nominale')), currency TEXT NOT NULL,
  fx_manual TEXT, nominal_unit TEXT, intermediary TEXT, exchange_code TEXT, market_url TEXT,
  manual_price TEXT, manual_price_date TEXT, structure TEXT, coupon_rate TEXT,
  coupons_per_year INTEGER, maturity_date TEXT, accrual_start TEXT, issue_price TEXT,
  loyalty_rate TEXT, early_redemption_date TEXT, base_index TEXT, manual_index_ratio TEXT,
  buy_commission TEXT, sell_commission TEXT, whitelist_share TEXT, ter TEXT, target_weight TEXT
) STRICT;
CREATE INDEX instruments_isin_quote ON instruments(isin_quote);
CREATE INDEX instruments_isin_held ON instruments(isin_held);
CREATE TABLE movements (
  id INTEGER PRIMARY KEY, operation_date TEXT NOT NULL, sequence_no INTEGER NOT NULL CHECK(sequence_no>=0),
  settlement_date TEXT, instrument_id INTEGER REFERENCES instruments(id),
  account_id INTEGER REFERENCES accounts(id), operation TEXT NOT NULL,
  quantity TEXT, price TEXT, amount_eur TEXT, accrued_eur TEXT, commission_eur TEXT,
  tobin_eur TEXT, fx_rate TEXT, actual_tax_eur TEXT, notes TEXT, index_ratio TEXT, issue_discount_eur TEXT,
  import_batch_id INTEGER REFERENCES import_batches(id), source_row INTEGER,
  UNIQUE(operation_date,sequence_no), UNIQUE(import_batch_id,source_row),
  CHECK((import_batch_id IS NULL AND source_row IS NULL) OR
        (import_batch_id IS NOT NULL AND source_row IS NOT NULL AND source_row>0))
) STRICT;
CREATE INDEX movements_instrument_date ON movements(instrument_id,operation_date,sequence_no);
CREATE INDEX movements_account_date ON movements(account_id,operation_date,sequence_no);
-- Balance observations are not deposits or opening balances: reconciliation is a later step.
CREATE TABLE account_balances (
  id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id),
  as_of_date TEXT, balance TEXT NOT NULL, source TEXT NOT NULL,
  import_batch_id INTEGER REFERENCES import_batches(id)
) STRICT;
CREATE TABLE allocation_targets (
  asset_class TEXT PRIMARY KEY, name TEXT NOT NULL, target_weight TEXT NOT NULL
) STRICT;
CREATE TABLE coupon_plans (
  instrument_id INTEGER NOT NULL REFERENCES instruments(id), date_from TEXT NOT NULL,
  date_to TEXT NOT NULL, annual_rate TEXT NOT NULL, notes TEXT,
  PRIMARY KEY(instrument_id,date_from), CHECK(date_to>date_from)
) STRICT;
CREATE TABLE inflation_indices (
  series TEXT NOT NULL CHECK(series IN ('FOI','HICP')), month TEXT NOT NULL,
  base INTEGER NOT NULL, value TEXT NOT NULL, source TEXT, notes TEXT,
  PRIMARY KEY(series,month,base)
) STRICT;
CREATE TABLE index_rebases (
  series TEXT NOT NULL CHECK(series IN ('FOI','HICP')), base INTEGER NOT NULL,
  factor TEXT NOT NULL, PRIMARY KEY(series,base)
) STRICT;
-- Keep parameters and type/year-specific fiscal rules dated; unknown effective dates stay NULL.
CREATE TABLE parameters (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL, valid_from TEXT, valid_to TEXT,
  value TEXT NOT NULL, source TEXT,
  CHECK(valid_to IS NULL OR valid_from IS NULL OR valid_to>valid_from)
) STRICT;
CREATE UNIQUE INDEX parameters_version ON parameters(key,coalesce(valid_from,''));
CREATE TABLE tax_rules (
  id INTEGER PRIMARY KEY, rule_type TEXT NOT NULL, subject TEXT NOT NULL,
  valid_from TEXT, valid_to TEXT, rate TEXT, income_nature TEXT, source TEXT,
  CHECK(valid_to IS NULL OR valid_from IS NULL OR valid_to>valid_from)
) STRICT;
CREATE UNIQUE INDEX tax_rules_version ON tax_rules(rule_type,subject,coalesce(valid_from,''));
CREATE TABLE tax_opening_losses (
  id INTEGER PRIMARY KEY, intermediary TEXT, origin_year INTEGER NOT NULL,
  expiry_year INTEGER NOT NULL CHECK(expiry_year>=origin_year), as_of_date TEXT,
  residual TEXT NOT NULL, import_batch_id INTEGER REFERENCES import_batches(id)
) STRICT;
CREATE TABLE calendar_events (
  id INTEGER PRIMARY KEY, instrument_id INTEGER NOT NULL REFERENCES instruments(id),
  payment_date TEXT NOT NULL, event_type TEXT NOT NULL, gross_rate TEXT, notes TEXT,
  source TEXT NOT NULL, import_batch_id INTEGER REFERENCES import_batches(id), source_row INTEGER,
  UNIQUE(import_batch_id,source_row)
) STRICT;
CREATE INDEX calendar_payment ON calendar_events(payment_date,instrument_id);
-- Historical records imported as observations, not synthetic trades.
CREATE TABLE portfolio_snapshots (
  id INTEGER PRIMARY KEY, as_of_date TEXT NOT NULL, securities_value TEXT,
  cash_value TEXT, net_invested TEXT, unrealized_gain TEXT, notes TEXT,
  source TEXT NOT NULL, import_batch_id INTEGER REFERENCES import_batches(id), source_row INTEGER,
  UNIQUE(import_batch_id,source_row)
) STRICT;
CREATE TABLE legacy_closed_positions (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, isin TEXT, opening_date TEXT, closing_date TEXT,
  invested TEXT, proceeds TEXT, net_result TEXT, total_return TEXT, irr TEXT,
  import_batch_id INTEGER NOT NULL REFERENCES import_batches(id), source_row INTEGER NOT NULL,
  UNIQUE(import_batch_id,source_row)
) STRICT;
CREATE TABLE market_quotes (
  id INTEGER PRIMARY KEY, isin TEXT NOT NULL, source TEXT NOT NULL,
  observed_at TEXT, fetched_at TEXT NOT NULL, price TEXT NOT NULL, currency TEXT,
  previous_close TEXT, metadata_json TEXT CHECK(metadata_json IS NULL OR json_valid(metadata_json))
) STRICT;
CREATE INDEX market_quotes_latest ON market_quotes(isin,fetched_at DESC);
CREATE TABLE fx_quotes (
  id INTEGER PRIMARY KEY, currency TEXT NOT NULL, source TEXT NOT NULL,
  observed_at TEXT, fetched_at TEXT NOT NULL, units_per_eur TEXT NOT NULL
) STRICT;
CREATE INDEX fx_quotes_latest ON fx_quotes(currency,fetched_at DESC);
CREATE TABLE watchlist (
  isin TEXT PRIMARY KEY, notes TEXT
) STRICT;
-- Reserved storage for the later security phase; no private keys or sessions in this migration.
CREATE TABLE devices (
  credential_id TEXT PRIMARY KEY, public_key BLOB NOT NULL, sign_count INTEGER NOT NULL CHECK(sign_count>=0),
  name TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT, metadata_json TEXT
) STRICT;
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY, occurred_at TEXT NOT NULL, actor TEXT,
  entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL,
  before_json TEXT CHECK(before_json IS NULL OR json_valid(before_json)),
  after_json TEXT CHECK(after_json IS NULL OR json_valid(after_json))
) STRICT;
PRAGMA user_version = 1;
COMMIT;
