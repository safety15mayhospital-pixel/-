-- HMAC-keyed rolling windows for login and registration throttling.
-- Raw IP addresses and email addresses are never stored in this table.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY CHECK (length(bucket_key) = 43),
  window_started_at INTEGER NOT NULL CHECK (window_started_at >= 0),
  attempts INTEGER NOT NULL DEFAULT 1 CHECK (attempts >= 1)
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_window
  ON auth_rate_limits(window_started_at);
