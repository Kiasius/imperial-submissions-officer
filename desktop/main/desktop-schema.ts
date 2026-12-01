import type { LocalD1Database } from "./local-database";
import { APP_NAME } from "../../lib/branding";

export const desktopSchemaVersion = 3;

const desktopSchema = `
CREATE TABLE IF NOT EXISTS platform_accounts (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform_key TEXT NOT NULL,
  label TEXT NOT NULL,
  profile_partition TEXT NOT NULL,
  login_url TEXT NOT NULL,
  dashboard_url TEXT,
  username_hint TEXT,
  credential_ciphertext BLOB,
  auth_state TEXT NOT NULL DEFAULT 'NEVER_CONFIGURED',
  last_authenticated_at INTEGER,
  last_successful_sync_at INTEGER,
  last_attempt_at INTEGER,
  last_error_code TEXT,
  last_error_message TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(owner_user_id, platform_key, label),
  UNIQUE(profile_partition),
  CHECK(auth_state IN ('CONNECTED','LOGIN_REQUIRED','SESSION_EXPIRED','AUTHENTICATION_FAILED','UNSUPPORTED','NEVER_CONFIGURED'))
);

CREATE TABLE IF NOT EXISTS sync_jobs (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform_account_id TEXT NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  connector_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  interval_minutes INTEGER NOT NULL DEFAULT 720,
  next_run_at INTEGER,
  running_since INTEGER,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(platform_account_id)
);

CREATE TABLE IF NOT EXISTS sync_logs (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform_account_id TEXT REFERENCES platform_accounts(id) ON DELETE SET NULL,
  connector_key TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  outcome TEXT NOT NULL,
  auth_state TEXT,
  stage TEXT,
  manuscripts_found INTEGER NOT NULL DEFAULT 0,
  matched INTEGER NOT NULL DEFAULT 0,
  unmatched INTEGER NOT NULL DEFAULT 0,
  status_events_found INTEGER NOT NULL DEFAULT 0,
  status_events_added INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS platform_account_targets (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform_account_id TEXT NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(platform_account_id, url)
);

CREATE TABLE IF NOT EXISTS platform_account_submission_links (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform_account_id TEXT NOT NULL REFERENCES platform_accounts(id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(owner_user_id, submission_id)
);

CREATE INDEX IF NOT EXISTS idx_platform_accounts_owner ON platform_accounts(owner_user_id, platform_key);
CREATE INDEX IF NOT EXISTS idx_sync_jobs_due ON sync_jobs(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_sync_logs_account_time ON sync_logs(platform_account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_logs_owner_time ON sync_logs(owner_user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_platform_account_targets_account ON platform_account_targets(platform_account_id);
CREATE INDEX IF NOT EXISTS idx_platform_account_submission_links_account ON platform_account_submission_links(platform_account_id);
PRAGMA user_version = 3;
`;

export function assertSupportedDesktopSchemaVersion(database: LocalD1Database): void {
  const current = Number(database.raw.pragma("user_version", { simple: true }));
  if (current > desktopSchemaVersion) {
    throw new Error(`This database was created by a newer version of ${APP_NAME} (schema ${current}).`);
  }
}

export function ensureDesktopSchema(database: LocalD1Database): void {
  assertSupportedDesktopSchemaVersion(database);
  const columns = new Set((database.raw.prepare("PRAGMA table_info(platform_accounts)").all() as Array<{ name: string }>).map((column) => column.name));
  if (columns.size > 0 && !columns.has("username_hint")) database.exec("ALTER TABLE platform_accounts ADD COLUMN username_hint TEXT");
  if (columns.size > 0 && !columns.has("credential_ciphertext")) database.exec("ALTER TABLE platform_accounts ADD COLUMN credential_ciphertext BLOB");
  database.exec(desktopSchema);
}
