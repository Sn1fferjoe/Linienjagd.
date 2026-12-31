CREATE TABLE IF NOT EXISTS preferences(
  owner TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  rev INTEGER NOT NULL,
  data TEXT
);
CREATE TABLE IF NOT EXISTS assist_sessions(
  id TEXT PRIMARY KEY,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS assist_expiry ON assist_sessions(expires);
