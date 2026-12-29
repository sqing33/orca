export const DIRECTORY_TABLES = `

CREATE TABLE IF NOT EXISTS relay_host_directory (
  user_id TEXT NOT NULL,
  relay_host_id TEXT NOT NULL,
  host_public_key_b64 TEXT NOT NULL,
  display_name TEXT NOT NULL,
  platform TEXT,
  app_version TEXT,
  enroll_enabled BIGINT NOT NULL DEFAULT 0,
  enrolled_at BIGINT NOT NULL,
  last_seen_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, relay_host_id)
);
`
