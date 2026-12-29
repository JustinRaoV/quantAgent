PRAGMA journal_mode=DELETE;
BEGIN IMMEDIATE;
PRAGMA application_id=1363234354;
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE log(id INTEGER PRIMARY KEY,ts TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL);
CREATE TABLE accounts(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, currency TEXT NOT NULL,
  created TEXT NOT NULL
);
CREATE TABLE instruments(
  symbol TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
  currency TEXT NOT NULL, maturity TEXT, watching INTEGER DEFAULT 1,
  created TEXT NOT NULL
);
CREATE TABLE entries(
  id INTEGER PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts(id), day TEXT NOT NULL,
  kind TEXT NOT NULL, symbol TEXT REFERENCES instruments(symbol),
  amount TEXT, quantity TEXT, price TEXT, cost TEXT, fee TEXT NOT NULL,
  destination INTEGER REFERENCES accounts(id), received TEXT,
  note TEXT NOT NULL, ref TEXT NOT NULL, created TEXT NOT NULL,
  voided TEXT, void_reason TEXT, UNIQUE(account,ref)
);
CREATE INDEX entries_order ON entries(day,id);
CREATE TABLE marks(
  id INTEGER PRIMARY KEY, symbol TEXT NOT NULL, day TEXT NOT NULL, price TEXT NOT NULL,
  source TEXT NOT NULL, url TEXT, fetched TEXT NOT NULL,
  manual INTEGER NOT NULL, voided TEXT,
  UNIQUE(symbol,day,source,fetched,price)
);
CREATE INDEX marks_by_date ON marks(symbol,day,manual,id);
CREATE TABLE documents(
  id INTEGER PRIMARY KEY, symbol TEXT REFERENCES instruments(symbol),
  kind TEXT NOT NULL, day TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL,
  url TEXT, source TEXT NOT NULL, fetched TEXT NOT NULL, ref TEXT NOT NULL UNIQUE
);
CREATE INDEX documents_recent ON documents(symbol,kind,day);
CREATE TABLE tasks(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, request TEXT NOT NULL,
  schedule TEXT NOT NULL, next_run TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  created TEXT NOT NULL, archived TEXT
);
CREATE TABLE runs(
  id TEXT PRIMARY KEY, request TEXT NOT NULL, state TEXT NOT NULL,
  created TEXT NOT NULL, started TEXT, finished TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  ready TEXT NOT NULL, task_id INTEGER REFERENCES tasks(id), slot TEXT,
  parent TEXT REFERENCES runs(id), engine TEXT, plan TEXT, report TEXT, error TEXT,
  UNIQUE(task_id, slot)
);
CREATE INDEX queued ON runs(state,ready);
CREATE TABLE steps(
  id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, label TEXT NOT NULL, args TEXT NOT NULL,
  state TEXT NOT NULL, started TEXT NOT NULL, finished TEXT, result TEXT
);
CREATE INDEX steps_by_run ON steps(run_id,id);
CREATE TABLE notes(
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, symbol TEXT,
  content TEXT NOT NULL, created TEXT NOT NULL,
  run_id TEXT REFERENCES runs(id), review TEXT, outcome TEXT,
  closed TEXT, archived TEXT, ref TEXT UNIQUE, context TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE alerts(
  id INTEGER PRIMARY KEY, key TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  level TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL,
  run_id TEXT REFERENCES runs(id), seen TEXT, resolved TEXT
);
CREATE UNIQUE INDEX open_alerts ON alerts(key) WHERE resolved IS NULL;
PRAGMA user_version=1;
COMMIT;
