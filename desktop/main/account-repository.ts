import type { LocalD1Database } from "./local-database";
import type { CreateDesktopAccountInput, DesktopAccount, DesktopAuthState, DesktopDisconnectImpact, DesktopPlatformKey, DesktopSyncLog, UpdateDesktopAccountInput } from "../shared/types";

const unix = () => Math.floor(Date.now() / 1000);
const id = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;

type AccountRow = {
  id: string; platform_key: DesktopPlatformKey; label: string; profile_partition: string; login_url: string;
  dashboard_url: string | null; auth_state: DesktopAuthState; last_authenticated_at: number | null;
  username_hint: string | null; credential_ciphertext: Buffer | null;
  last_successful_sync_at: number | null; last_attempt_at: number | null; last_error_code: string | null;
  last_error_message: string | null; interval_minutes: number | null; next_run_at: number | null; enabled: number | null;
};

type JobRow = { consecutive_failures: number };

type LogRow = {
  id: string; platform_account_id: string | null; connector_key: string; started_at: number; finished_at: number | null;
  outcome: string; auth_state: DesktopAuthState | null; stage: string | null; manuscripts_found: number; matched: number;
  unmatched: number; status_events_found: number; status_events_added: number; error_code: string | null; error_message: string | null;
};

export class AccountRepository {
  constructor(private readonly database: LocalD1Database, private readonly ownerId: string) {
    this.repairKnownAccountUrls();
    this.recoverAccountsFromTrackedSubmissions();
    this.repairSnappJournalLabels();
    this.repairCentralizedAccountSubmissionLinks();
  }

  listAccounts(): DesktopAccount[] {
    const rows = this.database.raw.prepare(`SELECT a.*, j.interval_minutes, j.next_run_at, j.enabled
      FROM platform_accounts a LEFT JOIN sync_jobs j ON j.platform_account_id = a.id
      WHERE a.owner_user_id = ? ORDER BY a.platform_key, a.label`).all(this.ownerId) as AccountRow[];
    return rows.map((row) => this.mapAccount(row));
  }

  getAccount(accountId: string): DesktopAccount & { profilePartition: string } {
    const row = this.database.raw.prepare(`SELECT a.*, j.interval_minutes, j.next_run_at, j.enabled
      FROM platform_accounts a LEFT JOIN sync_jobs j ON j.platform_account_id = a.id
      WHERE a.id = ? AND a.owner_user_id = ?`).get(accountId, this.ownerId) as AccountRow | undefined;
    if (!row) throw new Error("Platform account was not found.");
    return { ...this.mapAccount(row), profilePartition: row.profile_partition };
  }

  createAccount(input: CreateDesktopAccountInput): DesktopAccount & { profilePartition: string } {
    input = normalizeAccountInput(input);
    assertDedicatedPlatformSite(input.platformKey, input.loginUrl);
    this.assertSiteNotAlreadyConfigured(input.platformKey, input.loginUrl);
    const accountId = id("account");
    const jobId = id("syncjob");
    const scope = platformSessionScope(input.platformKey, input.loginUrl) || input.platformKey;
    const partition = `persist:submission-manager-${slug(scope)}-${accountId.replace(/[^a-z0-9-]/gi, "-").toLowerCase()}`;
    const interval = Math.max(15, Math.min(10080, input.intervalMinutes ?? 720));
    const transaction = this.database.raw.transaction(() => {
      this.database.raw.prepare(`INSERT INTO platform_accounts
        (id, owner_user_id, platform_key, label, profile_partition, login_url, dashboard_url, auth_state)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'LOGIN_REQUIRED')`)
        .run(accountId, this.ownerId, input.platformKey, input.label.trim(), partition, input.loginUrl, input.dashboardUrl ?? null);
      this.database.raw.prepare(`INSERT INTO sync_jobs
        (id, owner_user_id, platform_account_id, connector_key, interval_minutes, next_run_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(jobId, this.ownerId, accountId, input.platformKey, interval, unix() + interval * 60);
      for (const url of normalizedTargetUrls(input.platformKey, input.targetUrls ?? [], input.dashboardUrl)) {
        this.database.raw.prepare(`INSERT OR IGNORE INTO platform_account_targets
          (id, owner_user_id, platform_account_id, url) VALUES (?, ?, ?, ?)`)
          .run(id("target"), this.ownerId, accountId, url);
      }
    });
    transaction();
    return this.getAccount(accountId);
  }

  setAuthState(accountId: string, state: DesktopAuthState, errorCode?: string | null, errorMessage?: string | null): void {
    const now = unix();
    this.database.raw.prepare(`UPDATE platform_accounts SET auth_state = ?, last_attempt_at = ?,
      last_authenticated_at = CASE WHEN ? = 'CONNECTED' THEN ? ELSE last_authenticated_at END,
      last_error_code = ?, last_error_message = ?, updated_at = ? WHERE id = ? AND owner_user_id = ?`)
      .run(state, now, state, now, errorCode ?? null, errorMessage ?? null, now, accountId, this.ownerId);
  }

  updateAccount(accountId: string, input: UpdateDesktopAccountInput): DesktopAccount {
    const current = this.getAccount(accountId);
    const normalized = normalizeAccountInput({
      platformKey: current.platformKey,
      label: input.label,
      loginUrl: input.loginUrl,
      dashboardUrl: input.dashboardUrl,
    });
    assertDedicatedPlatformSite(current.platformKey, normalized.loginUrl);
    const previousScope = platformSessionScope(current.platformKey, current.loginUrl);
    const nextScope = platformSessionScope(current.platformKey, normalized.loginUrl);
    if (previousScope && nextScope && previousScope !== nextScope) {
      throw new Error("A connected journal account cannot be changed to a different journal site. Add a separate account so its cookies remain isolated.");
    }
    this.assertSiteNotAlreadyConfigured(current.platformKey, normalized.loginUrl, accountId);
    this.database.raw.prepare(`UPDATE platform_accounts SET label = ?, login_url = ?, dashboard_url = ?,
      updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
      .run(normalized.label.trim(), normalized.loginUrl, normalized.dashboardUrl ?? null, accountId, this.ownerId);
    if (input.targetUrls) this.replaceAccountTargets(accountId, current.platformKey, input.targetUrls, normalized.dashboardUrl);
    return this.getAccount(accountId);
  }

  setCredentials(accountId: string, usernameHint: string | null, ciphertext: Buffer | null): void {
    this.database.raw.prepare(`UPDATE platform_accounts SET username_hint = ?, credential_ciphertext = ?,
      updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`).run(usernameHint, ciphertext, accountId, this.ownerId);
  }

  getCredentialCiphertext(accountId: string): Buffer | null {
    const row = this.database.raw.prepare(`SELECT credential_ciphertext FROM platform_accounts
      WHERE id = ? AND owner_user_id = ?`).get(accountId, this.ownerId) as { credential_ciphertext: Buffer | null } | undefined;
    return row?.credential_ciphertext ?? null;
  }

  listAccountTargetUrls(accountId: string): string[] {
    return (this.database.raw.prepare(`SELECT url FROM platform_account_targets WHERE platform_account_id = ?
      AND owner_user_id = ? ORDER BY created_at, url`).all(accountId, this.ownerId) as Array<{ url: string }>).map((row) => row.url);
  }

  linkSubmissionsToAccount(accountId: string, submissionIds: string[]): void {
    if (!submissionIds.length) return;
    this.getAccount(accountId);
    const transaction = this.database.raw.transaction(() => {
      const ownsSubmission = this.database.raw.prepare("SELECT 1 FROM submissions WHERE id = ? AND owner_user_id = ?");
      const link = this.database.raw.prepare(`INSERT INTO platform_account_submission_links
          (id, owner_user_id, platform_account_id, submission_id) VALUES (?, ?, ?, ?)
        ON CONFLICT(owner_user_id, submission_id) DO UPDATE SET
          platform_account_id = excluded.platform_account_id, updated_at = unixepoch()`);
      for (const submissionId of [...new Set(submissionIds)]) {
        if (!ownsSubmission.get(submissionId, this.ownerId)) continue;
        link.run(id("account_submission"), this.ownerId, accountId, submissionId);
      }
    });
    transaction();
  }

  listLinkedSubmissionIds(accountId: string): string[] {
    return (this.database.raw.prepare(`SELECT submission_id FROM platform_account_submission_links
      WHERE owner_user_id = ? AND platform_account_id = ? ORDER BY created_at, submission_id`)
      .all(this.ownerId, accountId) as Array<{ submission_id: string }>).map((row) => row.submission_id);
  }

  replaceAccountTargets(accountId: string, platform: DesktopPlatformKey, values: string[], dashboardUrl?: string | null): void {
    const targets = normalizedTargetUrls(platform, values, dashboardUrl);
    const transaction = this.database.raw.transaction(() => {
      this.database.raw.prepare("DELETE FROM platform_account_targets WHERE platform_account_id = ? AND owner_user_id = ?").run(accountId, this.ownerId);
      for (const url of targets) this.database.raw.prepare(`INSERT INTO platform_account_targets
        (id, owner_user_id, platform_account_id, url) VALUES (?, ?, ?, ?)`)
        .run(id("target"), this.ownerId, accountId, url);
    });
    transaction();
  }

  updateSchedule(accountId: string, intervalMinutes: number, enabled: boolean): void {
    const interval = Math.max(15, Math.min(10080, Math.trunc(intervalMinutes)));
    this.database.raw.prepare(`UPDATE sync_jobs SET interval_minutes = ?, enabled = ?, next_run_at = ?, updated_at = unixepoch()
      WHERE platform_account_id = ? AND owner_user_id = ?`)
      .run(interval, enabled ? 1 : 0, enabled ? unix() + interval * 60 : null, accountId, this.ownerId);
  }

  claimDueAccount(): string | null {
    const now = unix();
    // A terminated app can leave a claimed job behind. Browser checks do not
    // legitimately run for a day; allow the next scheduler tick to retry it.
    this.database.raw.prepare(`UPDATE sync_jobs SET running_since = NULL, updated_at = ?
      WHERE owner_user_id = ? AND running_since IS NOT NULL AND running_since < ?`)
      .run(now, this.ownerId, now - 24 * 60 * 60);
    const job = this.database.raw.prepare(`SELECT id, platform_account_id FROM sync_jobs WHERE owner_user_id = ?
      AND enabled = 1 AND running_since IS NULL AND next_run_at IS NOT NULL AND next_run_at <= ?
      ORDER BY next_run_at LIMIT 1`).get(this.ownerId, now) as { id: string; platform_account_id: string } | undefined;
    if (!job) return null;
    const info = this.database.raw.prepare(`UPDATE sync_jobs SET running_since = ?, updated_at = ?
      WHERE id = ? AND running_since IS NULL`).run(now, now, job.id);
    return info.changes ? job.platform_account_id : null;
  }

  finishJob(accountId: string, succeeded: boolean): void {
    const account = this.getAccount(accountId);
    const job = this.database.raw.prepare(`SELECT consecutive_failures FROM sync_jobs
      WHERE platform_account_id = ? AND owner_user_id = ?`).get(accountId, this.ownerId) as JobRow | undefined;
    const failures = succeeded ? 0 : Math.min(8, (job?.consecutive_failures ?? 0) + 1);
    const next = unix() + account.intervalMinutes * 60 * (succeeded ? 1 : Math.min(8, 2 ** failures));
    this.database.raw.prepare(`UPDATE sync_jobs SET running_since = NULL, next_run_at = ?,
      consecutive_failures = CASE WHEN ? THEN 0 ELSE consecutive_failures + 1 END, updated_at = unixepoch()
      WHERE platform_account_id = ? AND owner_user_id = ?`).run(next, succeeded ? 1 : 0, accountId, this.ownerId);
    if (succeeded) this.database.raw.prepare(`UPDATE platform_accounts SET last_successful_sync_at = unixepoch(),
      last_error_code = NULL, last_error_message = NULL, updated_at = unixepoch() WHERE id = ?`).run(accountId);
  }

  startLog(accountId: string, connectorKey: string): string {
    const logId = id("synclog");
    this.database.raw.prepare(`INSERT INTO sync_logs
      (id, owner_user_id, platform_account_id, connector_key, started_at, outcome, stage)
      VALUES (?, ?, ?, ?, ?, 'RUNNING', 'AUTHENTICATION')`).run(logId, this.ownerId, accountId, connectorKey, unix());
    return logId;
  }

  finishLog(logId: string, values: Partial<{
    outcome: string; authState: DesktopAuthState; stage: string; manuscriptsFound: number; matched: number; unmatched: number;
    statusEventsFound: number; statusEventsAdded: number; errorCode: string | null; errorMessage: string | null; metadata: unknown;
  }>): DesktopSyncLog {
    this.database.raw.prepare(`UPDATE sync_logs SET finished_at = ?, outcome = ?, auth_state = ?, stage = ?,
      manuscripts_found = ?, matched = ?, unmatched = ?, status_events_found = ?, status_events_added = ?,
      error_code = ?, error_message = ?, metadata_json = ? WHERE id = ? AND owner_user_id = ?`).run(
      unix(), values.outcome ?? "SUCCESS", values.authState ?? "CONNECTED", values.stage ?? "COMPLETE",
      values.manuscriptsFound ?? 0, values.matched ?? 0, values.unmatched ?? 0,
      values.statusEventsFound ?? 0, values.statusEventsAdded ?? 0, values.errorCode ?? null,
      values.errorMessage ?? null, JSON.stringify(values.metadata ?? {}), logId, this.ownerId,
    );
    const finished = this.getLog(logId);
    // Keep per-account sync logs bounded continuously during long-running
    // sessions rather than waiting until the next application restart.
    if (finished.accountId) {
      this.database.raw.prepare(`DELETE FROM sync_logs
        WHERE owner_user_id = ? AND platform_account_id = ?
          AND id NOT IN (
            SELECT id FROM sync_logs
            WHERE owner_user_id = ? AND platform_account_id = ?
            ORDER BY started_at DESC, id DESC
            LIMIT 40
          )`).run(this.ownerId, finished.accountId, this.ownerId, finished.accountId);
    }
    return finished;
  }

  getLog(logId: string): DesktopSyncLog {
    const row = this.database.raw.prepare("SELECT * FROM sync_logs WHERE id = ? AND owner_user_id = ?")
      .get(logId, this.ownerId) as LogRow | undefined;
    if (!row) throw new Error("Sync log was not found.");
    return this.mapLog(row);
  }

  listLogs(accountId?: string): DesktopSyncLog[] {
    const rows = accountId
      ? this.database.raw.prepare("SELECT * FROM sync_logs WHERE owner_user_id = ? AND platform_account_id = ? ORDER BY started_at DESC LIMIT 100").all(this.ownerId, accountId)
      : this.database.raw.prepare("SELECT * FROM sync_logs WHERE owner_user_id = ? ORDER BY started_at DESC LIMIT 100").all(this.ownerId);
    return (rows as LogRow[]).map((row) => this.mapLog(row));
  }

  statusEventCount(): number {
    const row = this.database.raw.prepare(`SELECT COUNT(*) AS total FROM status_events e
      JOIN submissions s ON s.id = e.submission_id WHERE s.owner_user_id = ?`).get(this.ownerId) as { total: number };
    return Number(row.total ?? 0);
  }

  listSubmissionTrackingUrls(): string[] {
    const rows = this.database.raw.prepare(`SELECT tracking_url AS url FROM submissions
      WHERE owner_user_id = ? AND tracking_url IS NOT NULL
      UNION SELECT source.url AS url FROM tracking_sources source
      JOIN submissions submission ON submission.id = source.submission_id
      WHERE submission.owner_user_id = ? AND source.url IS NOT NULL`).all(this.ownerId, this.ownerId) as Array<{ url: string }>;
    return rows.map((row) => row.url);
  }

  /**
   * Returns SNAPP direct submission URLs that should be polled during an
   * account-wide or scheduled synchronization. Submissions already confirmed
   * locally as terminal (REJECTED, WITHDRAWN, PUBLISHED) or archived are
   * skipped automatically so historical rejected manuscripts cannot slow down
   * or time out syncs. Newly added URLs with no local submission row yet are
   * always included, and any individual URL can still be synced manually.
   */
  listActiveSnappTargetUrls(accountId: string): { activeUrls: string[]; skippedTerminalCount: number } {
    const snappUuid = (value: string): string | null => {
      try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        if (!["submission.springernature.com", "submission.nature.com", "editorial.springernature.com"].includes(host)) return null;
        return url.pathname.match(/\/submission-details\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase() ?? null;
      } catch { return null; }
    };
    const candidates = new Map<string, string>();
    for (const url of [...this.listAccountTargetUrls(accountId), ...this.listSubmissionTrackingUrls()]) {
      const uuid = snappUuid(url);
      if (uuid && !candidates.has(uuid)) candidates.set(uuid, url);
    }
    if (!candidates.size) return { activeUrls: [], skippedTerminalCount: 0 };

    const terminalStatuses = new Set(["REJECTED", "WITHDRAWN", "PUBLISHED"]);
    const statusByUuid = new Map<string, { hasActive: boolean; hasTerminal: boolean }>();
    const rows = this.database.raw.prepare(`
      SELECT s.tracking_url AS url, s.current_normalized_status AS status, s.archived AS archived
      FROM submissions s
      WHERE s.owner_user_id = ? AND s.tracking_url IS NOT NULL
      UNION ALL
      SELECT ts.url AS url, s.current_normalized_status AS status, s.archived AS archived
      FROM tracking_sources ts
      JOIN submissions s ON s.id = ts.submission_id
      WHERE s.owner_user_id = ? AND ts.url IS NOT NULL
    `).all(this.ownerId, this.ownerId) as Array<{ url: string; status: string | null; archived: number | null }>;

    for (const row of rows) {
      const uuid = snappUuid(row.url);
      if (!uuid) continue;
      const entry = statusByUuid.get(uuid) ?? { hasActive: false, hasTerminal: false };
      const isTerminal = Boolean(row.archived) || terminalStatuses.has(String(row.status ?? "").toUpperCase());
      if (isTerminal) entry.hasTerminal = true;
      else entry.hasActive = true;
      statusByUuid.set(uuid, entry);
    }

    const activeUrls: string[] = [];
    let skippedTerminalCount = 0;
    for (const [uuid, url] of candidates) {
      const state = statusByUuid.get(uuid);
      if (state && state.hasTerminal && !state.hasActive) {
        skippedTerminalCount += 1;
        continue;
      }
      activeUrls.push(url);
    }
    return { activeUrls, skippedTerminalCount };
  }

  deleteAccount(accountId: string): void {
    this.database.raw.prepare("DELETE FROM platform_accounts WHERE id = ? AND owner_user_id = ?").run(accountId, this.ownerId);
  }

  previewDisconnect(accountId: string): DesktopDisconnectImpact {
    const account = this.getAccount(accountId);
    const submissionIds = this.submissionIdsForAccount(account);
    if (!submissionIds.length) {
      return {
        accountId, accountLabel: account.label, submissions: 0, papers: 0,
        statusEvents: 0, deadlines: 0, correspondence: 0, journals: 0,
      };
    }
    const marks = submissionIds.map(() => "?").join(",");
    const row = this.database.raw.prepare(`SELECT
      COUNT(*) AS submissions,
      COUNT(DISTINCT manuscript_id) AS papers,
      COUNT(DISTINCT journal_id) AS journals,
      (SELECT COUNT(*) FROM status_events WHERE submission_id IN (${marks})) AS status_events,
      (SELECT COUNT(*) FROM deadlines WHERE submission_id IN (${marks})) AS deadlines,
      (SELECT COUNT(*) FROM editorial_messages WHERE submission_id IN (${marks})) AS correspondence
      FROM submissions WHERE id IN (${marks}) AND owner_user_id = ?`)
      .get(...submissionIds, ...submissionIds, ...submissionIds, ...submissionIds, this.ownerId) as {
        submissions: number; papers: number; journals: number; status_events: number; deadlines: number; correspondence: number;
      };
    return {
      accountId, accountLabel: account.label,
      submissions: Number(row.submissions ?? 0), papers: Number(row.papers ?? 0), journals: Number(row.journals ?? 0),
      statusEvents: Number(row.status_events ?? 0), deadlines: Number(row.deadlines ?? 0), correspondence: Number(row.correspondence ?? 0),
    };
  }

  deleteAccountAndTrackedData(accountId: string): DesktopDisconnectImpact {
    const impact = this.previewDisconnect(accountId);
    const account = this.getAccount(accountId);
    const submissionIds = this.submissionIdsForAccount(account);
    const affectedManuscripts = submissionIds.length
      ? (this.database.raw.prepare(`SELECT DISTINCT manuscript_id FROM submissions WHERE id IN (${submissionIds.map(() => "?").join(",")})`)
          .all(...submissionIds) as Array<{ manuscript_id: string }>).map((row) => row.manuscript_id)
      : [];
    const transaction = this.database.raw.transaction(() => {
      for (const submissionId of submissionIds) {
        this.database.raw.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'STATUS_EVENT'
          AND entity_id IN (SELECT id FROM status_events WHERE submission_id = ?)`).run(this.ownerId, submissionId);
        this.database.raw.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'SUBMISSION' AND entity_id = ?`)
          .run(this.ownerId, submissionId);
        this.database.raw.prepare("DELETE FROM manuscript_events WHERE submission_id = ?").run(submissionId);
        this.database.raw.prepare("DELETE FROM external_source_records WHERE owner_user_id = ? AND submission_id = ?").run(this.ownerId, submissionId);
        this.database.raw.prepare("DELETE FROM submissions WHERE id = ? AND owner_user_id = ?").run(submissionId, this.ownerId);
      }
      for (const manuscriptId of affectedManuscripts) {
        const remaining = this.database.raw.prepare("SELECT COUNT(*) AS total FROM submissions WHERE manuscript_id = ?")
          .get(manuscriptId) as { total: number };
        if (Number(remaining.total) === 0) {
          this.database.raw.prepare(`DELETE FROM manual_field_overrides WHERE owner_user_id = ? AND entity_type = 'MANUSCRIPT' AND entity_id = ?`)
            .run(this.ownerId, manuscriptId);
          this.database.raw.prepare("DELETE FROM manuscripts WHERE id = ? AND owner_user_id = ?").run(manuscriptId, this.ownerId);
        } else {
          this.database.raw.prepare(`UPDATE manuscripts SET current_submission_id = (
              SELECT id FROM submissions WHERE manuscript_id = ?
              ORDER BY COALESCE(submitted_at, 0) DESC, COALESCE(website_status_at, current_status_since) DESC, updated_at DESC LIMIT 1
            ), current_status = COALESCE((
              SELECT current_normalized_status FROM submissions WHERE manuscript_id = ?
              ORDER BY COALESCE(submitted_at, 0) DESC, COALESCE(website_status_at, current_status_since) DESC, updated_at DESC LIMIT 1
            ), current_status), current_submission_manually_selected = 0, updated_at = unixepoch()
            WHERE id = ? AND owner_user_id = ?`).run(manuscriptId, manuscriptId, manuscriptId, this.ownerId);
        }
      }
      this.database.raw.prepare(`INSERT INTO audit_events
        (id, owner_user_id, category, action, entity_type, entity_id, outcome, metadata_json)
        VALUES (?, ?, 'DATA', 'DISCONNECT_AND_DELETE', 'PlatformAccount', ?, 'SUCCESS', ?)`)
        .run(id("audit"), this.ownerId, accountId, JSON.stringify(impact));
      this.database.raw.prepare("DELETE FROM platform_accounts WHERE id = ? AND owner_user_id = ?").run(accountId, this.ownerId);
    });
    transaction();
    return impact;
  }

  private submissionIdsForAccount(account: DesktopAccount & { profilePartition: string }): string[] {
    if (!["scholarone", "editorial-manager", "snapp", "taylor-francis", "mdpi"].includes(account.platformKey)) return [];
    const explicitlyLinked = this.listLinkedSubmissionIds(account.id);
    if (explicitlyLinked.length) return explicitlyLinked;
    const rows = this.database.raw.prepare(`SELECT s.id, s.tracking_url, s.submission_url,
        j.submission_url AS journal_submission_url, p.key AS platform_key,
        mapping.site_key AS mapped_site_key
      FROM submissions s
      JOIN journals j ON j.id = s.journal_id
      LEFT JOIN submission_platforms p ON p.id = COALESCE(s.submission_platform_id, j.submission_platform_id)
      LEFT JOIN journal_site_mappings mapping ON mapping.owner_user_id = s.owner_user_id
        AND mapping.journal_id = s.journal_id AND mapping.platform_key = p.key
      WHERE s.owner_user_id = ?`).all(this.ownerId) as Array<{
        id: string; tracking_url: string | null; submission_url: string | null; journal_submission_url: string | null;
        platform_key: string | null; mapped_site_key: string | null;
      }>;
    const accountSite = platformSiteKey(account.platformKey, account.dashboardUrl ?? account.loginUrl);
    const targetKeys = new Set(account.targetUrls.map((url) => platformResourceKey(account.platformKey, url)).filter(Boolean));
    return rows.filter((row) => {
      if (row.platform_key !== account.platformKey) return false;
      const urls = [row.tracking_url, row.submission_url, row.journal_submission_url].filter((value): value is string => Boolean(value));
      if (account.platformKey === "snapp") {
        if (!targetKeys.size) return true;
        return urls.some((url) => targetKeys.has(platformResourceKey("snapp", url)));
      }
      if (account.platformKey === "taylor-francis" || account.platformKey === "mdpi") {
        // Older single-account databases predate explicit account/submission
        // links. Preserve that fallback only while there is one account for the
        // platform; with several accounts, guessing would let Disconnect delete
        // another account's manuscripts.
        const accountCount = this.database.raw.prepare(`SELECT COUNT(*) AS total FROM platform_accounts
          WHERE owner_user_id = ? AND platform_key = ?`).get(this.ownerId, account.platformKey) as { total: number };
        return Number(accountCount.total) === 1;
      }
      return row.mapped_site_key === accountSite
        || urls.some((url) => platformSiteKey(account.platformKey, url) === accountSite);
    }).map((row) => row.id);
  }

  private assertSiteNotAlreadyConfigured(platform: DesktopPlatformKey, loginUrl: string, exceptAccountId?: string): void {
    if (platform !== "scholarone" && platform !== "editorial-manager") return;
    const requestedScope = platformSessionScope(platform, loginUrl);
    const rows = this.database.raw.prepare(`SELECT id, login_url FROM platform_accounts
      WHERE owner_user_id = ? AND platform_key = ?`).all(this.ownerId, platform) as Array<{ id: string; login_url: string }>;
    const duplicate = rows.find((row) => row.id !== exceptAccountId && platformSessionScope(platform, row.login_url) === requestedScope);
    if (duplicate) throw new Error("This journal site already has its own saved browser session. Open or edit that account instead of sharing one cookie profile.");
  }

  private repairKnownAccountUrls(): void {
    const rows = this.database.raw.prepare(`SELECT id, platform_key, label, login_url, dashboard_url
      FROM platform_accounts WHERE owner_user_id = ?`).all(this.ownerId) as Array<{
        id: string; platform_key: DesktopPlatformKey; label: string; login_url: string; dashboard_url: string | null;
      }>;
    const update = this.database.raw.prepare(`UPDATE platform_accounts SET platform_key = ?, login_url = ?, dashboard_url = ?,
      updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`);
    for (const row of rows) {
      const normalized = normalizeAccountInput({
        platformKey: row.platform_key, label: row.label, loginUrl: row.login_url, dashboardUrl: row.dashboard_url,
      });
      if (normalized.platformKey !== row.platform_key || normalized.loginUrl !== row.login_url || normalized.dashboardUrl !== row.dashboard_url) {
        this.database.raw.transaction(() => {
          // Retain this account's cookie partition, credentials and submission links.
          update.run(normalized.platformKey, normalized.loginUrl, normalized.dashboardUrl ?? null, row.id, this.ownerId);
          this.database.raw.prepare(`UPDATE sync_jobs SET connector_key = ? WHERE platform_account_id = ? AND owner_user_id = ?`)
            .run(normalized.platformKey, row.id, this.ownerId);
        })();
      }
      if (row.platform_key === "snapp") {
        const targets = normalizedTargetUrls("snapp", normalized.targetUrls ?? [], row.dashboard_url);
        for (const url of targets) this.database.raw.prepare(`INSERT OR IGNORE INTO platform_account_targets
          (id, owner_user_id, platform_account_id, url) VALUES (?, ?, ?, ?)`)
          .run(id("target"), this.ownerId, row.id, url);
      }
    }
  }

  private recoverAccountsFromTrackedSubmissions(): void {
    const existingPlatforms = new Set((this.database.raw.prepare(`SELECT platform_key FROM platform_accounts
      WHERE owner_user_id = ?`).all(this.ownerId) as Array<{ platform_key: DesktopPlatformKey }>).map((row) => row.platform_key));
    if (!existingPlatforms.has("snapp")) {
      const targets = this.listSubmissionTrackingUrls().filter((url) => {
        try {
          const parsed = new URL(url);
          return /(?:^|\.)submission\.springernature\.com$/i.test(parsed.hostname)
            && /\/submission-details\/[0-9a-f-]{36}\/?$/i.test(parsed.pathname);
        } catch { return false; }
      });
      if (targets.length) this.createAccount({
        platformKey: "snapp",
        label: "Springer Nature / SNAPP",
        loginUrl: "https://submission.springernature.com/",
        dashboardUrl: "https://submission.springernature.com/",
        targetUrls: targets,
        intervalMinutes: 720,
      });
    }

    if (!existingPlatforms.has("editorial-manager")) {
      const sites = this.database.raw.prepare(`SELECT DISTINCT COALESCE(s.tracking_url, s.submission_url, j.submission_url) AS url,
        j.name AS label FROM submissions s JOIN journals j ON j.id = s.journal_id
        WHERE s.owner_user_id = ? AND lower(COALESCE(s.tracking_url, s.submission_url, j.submission_url, '')) LIKE '%editorialmanager.com/%'`)
        .all(this.ownerId) as Array<{ url: string | null; label: string }>;
      for (const site of sites) {
        if (!site.url) continue;
        try {
          const parsed = new URL(site.url);
          const publication = parsed.pathname.split("/").filter(Boolean)[0];
          if (!publication) continue;
          this.createAccount({
            platformKey: "editorial-manager",
            label: site.label,
            loginUrl: `${parsed.origin}/${publication}/default2.aspx`,
            dashboardUrl: `${parsed.origin}/${publication}/default2.aspx`,
            intervalMinutes: 720,
          });
        } catch { /* The original URL remains on the submission for manual repair. */ }
      }
    }
  }

  private repairSnappJournalLabels(): void {
    const rows = this.database.raw.prepare(`SELECT j.id, j.name, j.short_name FROM journals j
      JOIN submission_platforms p ON p.id = j.submission_platform_id
      WHERE j.owner_user_id = ? AND p.key = 'snapp'`).all(this.ownerId) as Array<{ id: string; name: string; short_name: string | null }>;
    const update = this.database.raw.prepare("UPDATE journals SET short_name = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?");
    for (const row of rows) {
      if (row.short_name && !/^[0-9a-f-]{32,}$/i.test(row.short_name)) continue;
      const words = row.name.match(/[A-Za-z0-9]+/g) ?? [];
      const acronym = words.filter((word) => !/^(?:and|of|the|for|in|on|a|an)$/i.test(word))
        .map((word) => word[0]).join("").toUpperCase();
      update.run(acronym.length >= 2 && acronym.length <= 12 ? acronym : row.name.slice(0, 40), row.id, this.ownerId);
    }
  }

  private repairCentralizedAccountSubmissionLinks(): void {
    // Schema 2 and earlier inferred Taylor & Francis/MDPI ownership from a
    // shared hostname. That is safe only while exactly one account exists.
    // Materialize those old relationships before a second identity is added;
    // once several accounts exist, never guess which researcher account owns
    // an unlinked row.
    for (const platform of ["taylor-francis", "mdpi"] as const) {
      const accounts = this.database.raw.prepare(`SELECT id FROM platform_accounts
        WHERE owner_user_id = ? AND platform_key = ? ORDER BY created_at`)
        .all(this.ownerId, platform) as Array<{ id: string }>;
      if (accounts.length !== 1) continue;
      const rows = this.database.raw.prepare(`SELECT s.id FROM submissions s
        JOIN journals j ON j.id = s.journal_id
        LEFT JOIN submission_platforms p ON p.id = COALESCE(s.submission_platform_id, j.submission_platform_id)
        LEFT JOIN platform_account_submission_links link ON link.owner_user_id = s.owner_user_id AND link.submission_id = s.id
        WHERE s.owner_user_id = ? AND p.key = ? AND link.id IS NULL`)
        .all(this.ownerId, platform) as Array<{ id: string }>;
      this.linkSubmissionsToAccount(accounts[0].id, rows.map((row) => row.id));
    }
  }

  private mapAccount(row: AccountRow): DesktopAccount {
    const latest = this.database.raw.prepare("SELECT * FROM sync_logs WHERE platform_account_id = ? ORDER BY started_at DESC LIMIT 1")
      .get(row.id) as LogRow | undefined;
    return {
      id: row.id, platformKey: row.platform_key, label: row.label, loginUrl: row.login_url,
      dashboardUrl: row.dashboard_url, usernameHint: row.username_hint, hasStoredCredentials: Boolean(row.credential_ciphertext),
      targetUrls: this.listAccountTargetUrls(row.id), linkedSubmissionIds: this.listLinkedSubmissionIds(row.id), authState: row.auth_state, lastAuthenticatedAt: row.last_authenticated_at,
      lastSuccessfulSyncAt: row.last_successful_sync_at, lastAttemptAt: row.last_attempt_at,
      lastErrorCode: row.last_error_code, lastErrorMessage: row.last_error_message,
      intervalMinutes: row.interval_minutes ?? 720, nextRunAt: row.next_run_at,
      enabled: row.enabled !== 0, latestLog: latest ? this.mapLog(latest) : null,
    };
  }

  private mapLog(row: LogRow): DesktopSyncLog {
    return {
      id: row.id, accountId: row.platform_account_id, connectorKey: row.connector_key,
      startedAt: row.started_at, finishedAt: row.finished_at, outcome: row.outcome,
      authState: row.auth_state, stage: row.stage, manuscriptsFound: row.manuscripts_found,
      matched: row.matched, unmatched: row.unmatched, statusEventsFound: row.status_events_found,
      statusEventsAdded: row.status_events_added, errorCode: row.error_code, errorMessage: row.error_message,
    };
  }
}

export function normalizeAccountInput(input: CreateDesktopAccountInput): CreateDesktopAccountInput {
  const login = new URL(input.loginUrl);
  // These platform-owned domains identify the connector unambiguously, even
  // when the user selected a different platform in the account form.
  if (/(?:^|\.)manuscriptcentral\.com$/i.test(login.hostname)) input = { ...input, platformKey: "scholarone" };
  else if (/(?:^|\.)editorialmanager\.com$/i.test(login.hostname)) input = { ...input, platformKey: "editorial-manager" };
  const dashboard = input.dashboardUrl ? new URL(input.dashboardUrl) : null;
  if (input.platformKey === "research-square") {
    return {
      ...input,
      loginUrl: "https://www.researchsquare.com/login?redirect=%2Fhome",
      dashboardUrl: "https://www.researchsquare.com/home",
    };
  }
  if (input.platformKey === "ssrn") {
    return {
      ...input,
      loginUrl: login.toString(),
      dashboardUrl: (dashboard ?? login).toString(),
    };
  }
  if (input.platformKey === "scholarone") {
    const source = dashboard ?? login;
    const site = source.pathname.split("/").filter(Boolean)[0]
      ?? login.pathname.split("/").filter(Boolean)[0];
    if (!site) return { ...input, loginUrl: login.toString(), dashboardUrl: (dashboard ?? login).toString() };
    // Deep Author Center/folder URLs contain transient state and hashes. Store
    // the stable journal root instead; the connector enters Author Center and
    // discovers every folder from there on each background run.
    const root = `${source.origin}/${site}`;
    return { ...input, loginUrl: root, dashboardUrl: root };
  }
  if (input.platformKey === "snapp") {
    const directDashboard = dashboard && /\/submission-details\/[0-9a-f-]{36}\/?$/i.test(dashboard.pathname)
      ? dashboard.toString()
      : null;
    return {
      ...input,
      loginUrl: "https://submission.springernature.com/",
      dashboardUrl: "https://submission.springernature.com/",
      targetUrls: [...new Set([...(input.targetUrls ?? []), ...(directDashboard ? [directDashboard] : [])])],
    };
  }
  if (input.platformKey === "taylor-francis") {
    // The live Submission Portal/Author Dashboard is rp.tandfonline.com. Old
    // submission.tandfonline.com defaults either fail DNS or lead through an
    // unrelated identity choice before reaching the account dashboard.
    return {
      ...input,
      loginUrl: "https://rp.tandfonline.com/",
      // Go straight to the authenticated Author Dashboard for background
      // checks.  The site root is only a client-side landing page; activating
      // its My Articles link with a synthetic click is unreliable in a hidden
      // Electron window and previously produced successful authentication
      // followed by an empty scrape.
      dashboardUrl: "https://rp.tandfonline.com/dashboard/",
    };
  }
  if (input.platformKey === "editorial-manager") {
    const source = dashboard ?? login;
    const publication = source.pathname.split("/").filter(Boolean)[0];
    const isGeneric = !publication || /^(default|login)/i.test(publication);
    if (!isGeneric) {
      return { ...input, loginUrl: login.toString(), dashboardUrl: `${source.origin}/${publication}/default2.aspx` };
    }
  }
  return input;
}

function normalizedTargetUrls(platform: DesktopPlatformKey, values: string[], dashboardUrl?: string | null): string[] {
  if (platform !== "snapp") return [];
  const candidates = [...values, ...(dashboardUrl ? [dashboardUrl] : [])];
  const result = new Set<string>();
  for (const value of candidates) {
    try {
      const url = new URL(value.trim());
      if (url.protocol !== "https:" || !/\/submission-details\/[0-9a-f-]{36}\/?$/i.test(url.pathname)) continue;
      if (!/(?:^|\.)submission\.springernature\.com$/i.test(url.hostname)) continue;
      url.search = ""; url.hash = "";
      result.add(url.toString().replace(/\/$/, ""));
    } catch { /* Invalid target URLs are ignored here and validated by the manager. */ }
  }
  return [...result];
}

function platformSiteKey(platform: DesktopPlatformKey, value: string): string {
  try {
    const url = new URL(value);
    const firstPath = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    if (platform === "scholarone" || platform === "editorial-manager") return firstPath;
    return url.hostname.toLowerCase();
  } catch { return ""; }
}

export function platformSessionScope(platform: DesktopPlatformKey, value: string): string {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    const firstPath = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    if (platform === "scholarone" || platform === "editorial-manager") {
      return firstPath ? `${platform}:${hostname}:${firstPath}` : "";
    }
    return `${platform}:${hostname}`;
  } catch { return ""; }
}

function assertDedicatedPlatformSite(platform: DesktopPlatformKey, value: string): void {
  if (platform === "scholarone" && !platformSessionScope(platform, value)) {
    throw new Error("Choose a specific ScholarOne journal URL such as https://mc.manuscriptcentral.com/<journal-code>. Each journal needs its own saved cookie session.");
  }
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 72) || "account";
}

function platformResourceKey(platform: DesktopPlatformKey, value: string): string {
  try {
    const url = new URL(value);
    if (platform === "snapp") {
      return url.pathname.match(/\/submission-details\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase() ?? "";
    }
    return `${platformSiteKey(platform, value)}:${url.pathname.toLowerCase()}`;
  } catch { return ""; }
}
