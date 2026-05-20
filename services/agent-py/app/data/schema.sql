-- 5+ years of daily OHLCV, 复权 factor included so we can compute either raw or post-adjusted prices on read
CREATE TABLE IF NOT EXISTS daily_quotes (
  symbol      TEXT NOT NULL,
  date        DATE NOT NULL,
  open        DOUBLE,
  high        DOUBLE,
  low         DOUBLE,
  close       DOUBLE,
  volume      BIGINT,
  amount      DOUBLE,
  adj_factor  DOUBLE,
  PRIMARY KEY (symbol, date)
);

-- Quarterly + annual financials, point-in-time
CREATE TABLE IF NOT EXISTS financials (
  symbol            TEXT NOT NULL,
  report_period     DATE NOT NULL,
  announce_date     DATE NOT NULL,
  total_revenue     DOUBLE,
  net_profit        DOUBLE,
  operating_cf      DOUBLE,
  total_assets      DOUBLE,
  total_equity      DOUBLE,
  total_liab        DOUBLE,
  PRIMARY KEY (symbol, report_period)
);

-- News headlines + abstract
CREATE TABLE IF NOT EXISTS news (
  news_id      TEXT PRIMARY KEY,
  symbol       TEXT,
  publish_ts   TIMESTAMP NOT NULL,
  source       TEXT NOT NULL,
  title        TEXT NOT NULL,
  abstract     TEXT,
  url          TEXT,
  fetched_ts   TIMESTAMP NOT NULL
);
CREATE INDEX IF NOT EXISTS news_symbol_ts ON news(symbol, publish_ts);

-- Universe membership
CREATE TABLE IF NOT EXISTS universe (
  symbol       TEXT PRIMARY KEY,
  name         TEXT,
  market       TEXT,
  industry     TEXT,
  list_date    DATE,
  delist_date  DATE
);

-- Decision audit
CREATE TABLE IF NOT EXISTS decisions (
  decision_id    TEXT PRIMARY KEY,
  decision_ts    TIMESTAMP NOT NULL,
  cycle_id       TEXT NOT NULL,
  symbol         TEXT NOT NULL,
  action         TEXT NOT NULL,
  target_weight  DOUBLE,
  confidence     INTEGER,
  agent_inputs   JSON,
  agent_outputs  JSON,
  rationale      TEXT,
  human_action   TEXT,
  executed_at    TIMESTAMP,
  realized_pnl_30d DOUBLE,
  realized_pnl_90d DOUBLE,
  benchmark_pnl_30d DOUBLE,
  benchmark_pnl_90d DOUBLE,
  prompt_version TEXT NOT NULL,
  llm_models JSON
);
CREATE INDEX IF NOT EXISTS decisions_cycle ON decisions(cycle_id);
CREATE INDEX IF NOT EXISTS decisions_symbol_ts ON decisions(symbol, decision_ts);
