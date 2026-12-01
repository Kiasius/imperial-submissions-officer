import type { Owner } from "../../lib/server/store";
import type { CreateDesktopAccountInput, DesktopAccount, DesktopBulkSyncResult, DesktopDisconnectImpact, DesktopPlatformKey, DesktopSyncLog, UpdateDesktopAccountInput } from "../shared/types";
import { AccountRepository, normalizeAccountInput, platformSessionScope } from "./account-repository";
import { BrowserSessionManager } from "./browser-session-manager";
import { AuthenticatedBrowserConnector, authenticationState } from "./connectors/authenticated-browser-connector";
import type { ConnectorAccount, SubmissionPlatformConnector } from "./connectors/types";
import { isAllowedPlatformUrl } from "./credential-origin";
import { decryptPlatformCredentials, encryptPlatformCredentials } from "./secure-storage";

export class ConnectorManager {
  private readonly connectors = new Map<DesktopPlatformKey, SubmissionPlatformConnector>();
  private readonly pendingInteractiveAccounts = new Set<string>();
  private readonly accountQueues = new Map<string, Promise<unknown>>();
  private scheduler: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly repository: AccountRepository,
    private readonly browser: BrowserSessionManager,
    owner: Owner,
    private readonly onDataChanged: () => void = () => {},
  ) {
    for (const platform of ["research-square", "ssrn", "scholarone", "snapp", "editorial-manager", "taylor-francis", "mdpi"] as const) {
      this.connectors.set(platform, new AuthenticatedBrowserConnector(platform, browser, owner, repository));
    }
    this.browser.onInteractiveSettled((accountId) => void this.inspectSettledInteractivePage(accountId));
  }

  listAccounts(): DesktopAccount[] {
    return this.repository.listAccounts();
  }

  async connectAccount(input: CreateDesktopAccountInput): Promise<DesktopAccount> {
    assertConnectionUrl(input.loginUrl);
    if (input.dashboardUrl) assertConnectionUrl(input.dashboardUrl);
    const effectivePlatform = normalizeAccountInput(input).platformKey;
    assertPlatformConnectionUrl(effectivePlatform, input.loginUrl, "login");
    if (input.dashboardUrl) assertPlatformConnectionUrl(effectivePlatform, input.dashboardUrl, "dashboard");
    for (const target of input.targetUrls ?? []) {
      assertConnectionUrl(target);
      if (!platformMatchesUrl(effectivePlatform, target)) throw new Error("A target URL does not belong to the selected platform.");
    }
    const account = this.repository.createAccount(input);
    await this.saveCredentials(account.id, input.username, input.password);
    const connector = this.connector(account.platformKey);
    this.browser.resetCredentialAssistance(this.asConnectorAccount(account));
    this.pendingInteractiveAccounts.add(account.id);
    if (account.platformKey === "snapp") await this.browser.openInteractive(this.asConnectorAccount(account), this.loginTarget(account));
    else await connector.connect(this.asConnectorAccount(account));
    void this.monitorInteractiveLogin(account.id);
    return this.repository.getAccount(account.id);
  }

  async finishLogin(accountId: string): Promise<DesktopAccount> {
    let shouldSyncAfter = false;
    const result = await this.withAccountLock(accountId, async () => {
      const account = this.repository.getAccount(accountId);
      try {
        const state = await this.connector(account.platformKey).checkAuthentication(this.asConnectorAccount(account),
          account.platformKey === "snapp" ? this.loginTarget(account) : undefined);
        this.repository.setAuthState(accountId, state, state === "CONNECTED" ? null : "LOGIN_NOT_CONFIRMED",
          state === "CONNECTED" ? null : "The platform still appears to be showing a sign-in page.");
        if (state === "CONNECTED") {
          this.pendingInteractiveAccounts.delete(accountId);
          this.browser.completeInteractive(this.asConnectorAccount(this.repository.getAccount(accountId)));
          this.onDataChanged();
          shouldSyncAfter = true;
        } else {
          this.onDataChanged();
        }
      } catch (error) {
        this.repository.setAuthState(accountId, "AUTHENTICATION_FAILED", "AUTH_CHECK_FAILED", errorMessage(error));
        this.onDataChanged();
      }
      return this.repository.getAccount(accountId);
    });
    if (shouldSyncAfter) void this.syncAccount(accountId);
    return result;
  }

  async openAccount(accountId: string): Promise<void> {
    const account = this.repository.getAccount(accountId);
    await this.browser.openInteractive(this.asConnectorAccount(account),
      account.platformKey === "snapp" ? this.loginTarget(account) : account.dashboardUrl ?? account.loginUrl);
  }

  async openUrl(accountId: string, url: string): Promise<void> {
    assertConnectionUrl(url);
    const account = this.repository.getAccount(accountId);
    assertPlatformConnectionUrl(account.platformKey, url, "target");
    assertAccountSite(account, url);
    await this.browser.openInteractive(this.asConnectorAccount(account), url);
  }

  async reloginAccount(accountId: string): Promise<void> {
    const account = this.repository.getAccount(accountId);
    // ScholarOne's Cloudflare document can become a permanently blank cached
    // challenge after a failed verification. Re-login is an explicit request
    // to start over, so discard only this account's browser cache/session and
    // rebuild it from the separately encrypted credentials. Submission data is
    // untouched; destructive data removal remains exclusive to Disconnect.
    this.repository.setAuthState(accountId, "LOGIN_REQUIRED", null, null);
    this.browser.resetCredentialAssistance(this.asConnectorAccount(account));
    this.pendingInteractiveAccounts.add(accountId);
    await this.browser.openInteractive(this.asConnectorAccount(account), this.loginTarget(account), { forceReload: true });
    void this.monitorInteractiveLogin(accountId);
  }

  async updateAccount(accountId: string, input: UpdateDesktopAccountInput): Promise<DesktopAccount> {
    assertConnectionUrl(input.loginUrl);
    if (input.dashboardUrl) assertConnectionUrl(input.dashboardUrl);
    const current = this.repository.getAccount(accountId);
    assertPlatformConnectionUrl(current.platformKey, input.loginUrl, "login");
    if (input.dashboardUrl) assertPlatformConnectionUrl(current.platformKey, input.dashboardUrl, "dashboard");
    for (const target of input.targetUrls ?? []) {
      assertConnectionUrl(target);
      if (!platformMatchesUrl(current.platformKey, target)) throw new Error("A target URL does not belong to this platform account.");
    }
    const updated = this.repository.updateAccount(accountId, input);
    const credentialsChanged = await this.saveCredentials(accountId, input.username, input.password, input.clearCredentials);
    if (credentialsChanged) {
      const account = this.repository.getAccount(accountId);
      this.browser.resetCredentialAssistance(this.asConnectorAccount(account));
      if (!input.clearCredentials) {
        this.repository.setAuthState(accountId, "LOGIN_REQUIRED", null, null);
        // Updating saved credentials is not an instruction to open a publisher
        // website. Try them in the account's hidden persistent browser first. If
        // the publisher presents MFA/CAPTCHA, keep LOGIN_REQUIRED so the user can
        // choose the explicit Re-login action.
        const recovered = await this.tryBackgroundAuthentication(this.repository.getAccount(accountId)).catch(() => false);
        if (recovered) void this.syncAccount(accountId, undefined, false);
      }
    }
    return this.repository.getAccount(updated.id);
  }

  async syncAccount(
    accountId: string,
    targetUrl?: string,
    allowCredentialRecovery = true,
    options?: { suppressNotify?: boolean },
  ): Promise<DesktopSyncLog> {
    return this.withAccountLock(accountId, () =>
      this.syncAccountSerialized(accountId, targetUrl, allowCredentialRecovery, options));
  }

  private async syncAccountSerialized(
    accountId: string,
    targetUrl?: string,
    allowCredentialRecovery = true,
    options?: { suppressNotify?: boolean },
  ): Promise<DesktopSyncLog> {
    const account = this.repository.getAccount(accountId);
    if (targetUrl) {
      assertConnectionUrl(targetUrl);
      if (!platformMatchesUrl(account.platformKey, targetUrl)) throw new Error("The requested manuscript URL does not belong to this platform account.");
      assertAccountSite(account, targetUrl);
    }
    const logId = this.repository.startLog(accountId, account.platformKey);
    try {
      let skippedTerminalCount = 0;
      let targetUrls: string[] | undefined;
      if (targetUrl) {
        targetUrls = [targetUrl];
      } else if (account.platformKey === "snapp") {
        const snappTargets = this.repository.listActiveSnappTargetUrls(accountId);
        targetUrls = snappTargets.activeUrls;
        skippedTerminalCount = snappTargets.skippedTerminalCount;
        if (targetUrls.length === 0) {
          this.repository.finishJob(accountId, true);
          return this.repository.finishLog(logId, {
            outcome: "SUCCESS",
            authState: account.authState,
            stage: "COMPLETE",
            metadata: {
              skippedTerminalCount,
              reason: skippedTerminalCount > 0
                ? `Skipped ${skippedTerminalCount} already rejected, withdrawn, published, or archived SNAPP submission(s). Use Sync this on an individual URL to force a manual re-check.`
                : "No active SNAPP submission URLs are configured on this account.",
            },
          });
        }
      }
      let result = await this.connector(account.platformKey).sync(this.asConnectorAccount(account), targetUrls);
      if (result.authState === "LOGIN_REQUIRED" && allowCredentialRecovery) {
        // A saved credential is always tried in the account's hidden,
        // persistent browser profile first. A failed poll must not open a
        // visible publisher window: CAPTCHA/MFA and expired sessions are
        // surfaced in the account UI, where Re-login is an explicit action.
        const recovered = await this.tryBackgroundAuthentication(account).catch(() => false);
        if (recovered) {
          result = await this.connector(account.platformKey).sync(this.asConnectorAccount(account), targetUrls);
        }
      }
      if (result.authState !== "CONNECTED") {
        const confirmedLoginRequired = result.authState === "LOGIN_REQUIRED";
        const nextState = confirmedLoginRequired
          ? (account.authState === "CONNECTED" ? "SESSION_EXPIRED" : "LOGIN_REQUIRED")
          : account.authState;
        const errorCode = confirmedLoginRequired ? "LOGIN_REQUIRED" : "AUTH_CHECK_INCONCLUSIVE";
        const errorText = confirmedLoginRequired
          ? "The platform displayed its sign-in flow. Open the account and sign in again."
          : "The account page loaded, but this platform's authenticated dashboard could not be confirmed.";
        this.repository.setAuthState(accountId, nextState, errorCode, errorText);
        this.repository.finishJob(accountId, false);
        return this.repository.finishLog(logId, {
          outcome: confirmedLoginRequired ? "LOGIN_REQUIRED" : "FAILED", authState: nextState, stage: "AUTHENTICATION",
          errorCode, errorMessage: errorText, metadata: result.metadata,
        });
      }
      const skippedPages = Array.isArray(result.metadata?.skippedPages) ? result.metadata.skippedPages : [];
      const truncatedTargetCount = typeof result.metadata?.truncatedTargetCount === "number" ? result.metadata.truncatedTargetCount : 0;
      const isSnappPartial = account.platformKey === "snapp" && (skippedPages.length > 0 || truncatedTargetCount > 0);
      this.repository.setAuthState(accountId, "CONNECTED", null, null);
      this.repository.finishJob(accountId, !isSnappPartial);
      return this.repository.finishLog(logId, {
        outcome: isSnappPartial ? "PARTIAL" : "SUCCESS",
        authState: "CONNECTED",
        stage: "COMPLETE",
        manuscriptsFound: result.manuscriptsFound,
        matched: result.matched,
        unmatched: result.unmatched,
        statusEventsFound: result.statusEventsFound,
        statusEventsAdded: result.statusEventsAdded,
        errorCode: isSnappPartial ? "PARTIAL_SYNC" : null,
        errorMessage: isSnappPartial
          ? `SNAPP sync completed partially (${skippedPages.length} skipped target(s)${truncatedTargetCount > 0 ? `, ${truncatedTargetCount} truncated` : ""}).`
          : null,
        metadata: skippedTerminalCount > 0 ? { ...result.metadata, skippedTerminalCount } : result.metadata,
      });
    } catch (error) {
      const message = errorMessage(error);
      const authFailure = /login|sign[ -]?in|authenticat|session expired/i.test(message);
      const state = authFailure ? "SESSION_EXPIRED" : account.authState;
      if (authFailure) this.repository.setAuthState(accountId, state, "SESSION_EXPIRED", message);
      else this.repository.setAuthState(accountId, state, "SYNC_FAILED", message);
      this.repository.finishJob(accountId, false);
      return this.repository.finishLog(logId, {
        outcome: "FAILED", authState: state, stage: classifyFailureStage(message),
        errorCode: authFailure ? "SESSION_EXPIRED" : "CONNECTOR_FAILED", errorMessage: message,
      });
    } finally {
      if (!options?.suppressNotify) this.onDataChanged();
    }
  }

  async syncAccounts(accountIds: string[]): Promise<DesktopBulkSyncResult> {
    const uniqueAccountIds = [...new Set(accountIds)].slice(0, 50);
    const logs: DesktopSyncLog[] = [];
    try {
      for (const accountId of uniqueAccountIds) {
        try {
          logs.push(await this.syncAccount(accountId, undefined, true, { suppressNotify: true }));
        } catch (error) {
          // Invalid or deleted account IDs must not stop the other active
          // submissions from synchronizing. They are represented as failures in
          // the aggregate result without creating an artificial status event.
          logs.push({
            id: `bulk-error-${accountId}`, accountId, connectorKey: "bulk-sync", startedAt: Math.floor(Date.now() / 1000),
            finishedAt: Math.floor(Date.now() / 1000), outcome: "FAILED", authState: null, stage: "ACCOUNT",
            manuscriptsFound: 0, matched: 0, unmatched: 0, statusEventsFound: 0, statusEventsAdded: 0,
            errorCode: "ACCOUNT_SYNC_FAILED", errorMessage: errorMessage(error),
          });
        }
      }
    } finally {
      if (uniqueAccountIds.length > 0) this.onDataChanged();
    }
    return {
      accountsRequested: uniqueAccountIds.length,
      accountsRun: logs.length,
      succeeded: logs.filter((log) => log.outcome === "SUCCESS").length,
      loginRequired: logs.filter((log) => log.outcome === "LOGIN_REQUIRED" || log.authState === "LOGIN_REQUIRED" || log.authState === "SESSION_EXPIRED").length,
      failed: logs.filter((log) => log.outcome !== "SUCCESS" && log.outcome !== "LOGIN_REQUIRED"
        && log.authState !== "LOGIN_REQUIRED" && log.authState !== "SESSION_EXPIRED").length,
      manuscriptsFound: logs.reduce((total, log) => total + log.manuscriptsFound, 0),
      statusEventsFound: logs.reduce((total, log) => total + log.statusEventsFound, 0),
      statusEventsAdded: logs.reduce((total, log) => total + log.statusEventsAdded, 0),
      logs,
    };
  }

  updateSchedule(accountId: string, intervalMinutes: number, enabled: boolean): void {
    this.repository.updateSchedule(accountId, intervalMinutes, enabled);
    this.onDataChanged();
  }

  previewDisconnect(accountId: string): DesktopDisconnectImpact {
    return this.repository.previewDisconnect(accountId);
  }

  async disconnectAccount(accountId: string): Promise<void> {
    await this.withAccountLock(accountId, async () => {
      const account = this.repository.getAccount(accountId);
      await this.browser.clearProfile(this.asConnectorAccount(account));
      this.pendingInteractiveAccounts.delete(accountId);
      this.repository.deleteAccountAndTrackedData(accountId);
      this.onDataChanged();
    });
  }

  private withAccountLock<T>(accountId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.accountQueues.get(accountId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    const cleanup = next.finally(() => {
      if (this.accountQueues.get(accountId) === cleanup) this.accountQueues.delete(accountId);
    });
    this.accountQueues.set(accountId, cleanup);
    return next;
  }

  listLogs(accountId?: string): DesktopSyncLog[] {
    return this.repository.listLogs(accountId);
  }

  startScheduler(): void {
    if (this.scheduler) return;
    this.scheduler = setInterval(() => void this.runOneDueJob(), 60_000);
    this.scheduler.unref();
    void this.runOneDueJob();
  }

  stopScheduler(): void {
    if (this.scheduler) clearInterval(this.scheduler);
    this.scheduler = null;
    this.browser.closeAll();
  }

  async runOneDueJob(): Promise<void> {
    const accountId = this.repository.claimDueAccount();
    if (!accountId) return;
    await this.syncAccount(accountId);
  }

  private connector(platform: DesktopPlatformKey): SubmissionPlatformConnector {
    const connector = this.connectors.get(platform);
    if (!connector) throw new Error(`${platform} does not currently provide an authenticated browser connector.`);
    return connector;
  }

  private asConnectorAccount(account: DesktopAccount & { profilePartition: string }): ConnectorAccount {
    return {
      id: account.id, label: account.label, platformKey: account.platformKey, profilePartition: account.profilePartition,
      loginUrl: account.loginUrl, dashboardUrl: account.dashboardUrl,
    };
  }

  private loginTarget(account: DesktopAccount & { profilePartition: string }): string {
    if (account.platformKey !== "snapp") return account.loginUrl;
    return this.repository.listActiveSnappTargetUrls(account.id).activeUrls[0]
      ?? this.repository.listAccountTargetUrls(account.id)[0]
      ?? account.loginUrl;
  }

  private async monitorInteractiveLogin(accountId: string): Promise<void> {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      await delay(attempt === 0 ? 800 : 2_000);
      let account: DesktopAccount & { profilePartition: string };
      try { account = this.repository.getAccount(accountId); }
      catch { return; }
      const ciphertext = this.repository.getCredentialCiphertext(accountId);
      if (ciphertext) {
        const credentials = await decryptPlatformCredentials(ciphertext).catch(() => null);
        if (credentials) await this.browser.assistLogin(this.asConnectorAccount(account), credentials).catch(() => "NONE");
      }
      let state;
      try {
        state = await this.connector(account.platformKey).checkInteractiveAuthentication(this.asConnectorAccount(account));
      } catch {
        // Login pages replace their document between the email, password and
        // publisher redirect stages. A read attempted during that replacement
        // is transient and must not terminate authentication monitoring.
        continue;
      }
      if (state === "CONNECTED") {
        if (!this.pendingInteractiveAccounts.delete(accountId)) return;
        this.repository.setAuthState(accountId, "CONNECTED", null, null);
        this.browser.completeInteractive(this.asConnectorAccount(account));
        await this.syncAccount(accountId).catch(() => undefined);
        return;
      }
      // A genuine null means the researcher closed the application/window and
      // there is no authentication journey left to observe.
      if (state === null) return;
    }
  }

  private async inspectSettledInteractivePage(accountId: string): Promise<void> {
    if (!this.pendingInteractiveAccounts.has(accountId)) return;
    await delay(600);
    let account: DesktopAccount & { profilePartition: string };
    try { account = this.repository.getAccount(accountId); }
    catch { this.pendingInteractiveAccounts.delete(accountId); return; }
    const ciphertext = this.repository.getCredentialCiphertext(accountId);
    if (ciphertext) {
      const credentials = await decryptPlatformCredentials(ciphertext).catch(() => null);
      if (credentials) await this.browser.assistLogin(this.asConnectorAccount(account), credentials).catch(() => "NONE");
    }
    let state;
    try { state = await this.connector(account.platformKey).checkInteractiveAuthentication(this.asConnectorAccount(account)); }
    catch { return; }
    if (state !== "CONNECTED" || !this.pendingInteractiveAccounts.delete(accountId)) return;
    this.repository.setAuthState(accountId, "CONNECTED", null, null);
    this.browser.completeInteractive(this.asConnectorAccount(account));
    await this.syncAccount(accountId).catch(() => undefined);
  }

  private async saveCredentials(
    accountId: string,
    username?: string | null,
    password?: string | null,
    clearCredentials?: boolean,
  ): Promise<boolean> {
    if (clearCredentials) {
      this.repository.setCredentials(accountId, null, null);
      return true;
    }
    const normalizedUsername = username?.trim() ?? "";
    const normalizedPassword = password ?? "";
    if (!normalizedUsername && !normalizedPassword) return false;

    const existingCiphertext = this.repository.getCredentialCiphertext(accountId);
    let existing: { username: string; password: string } | null = null;
    if (existingCiphertext && (!normalizedUsername || !normalizedPassword)) {
      existing = await decryptPlatformCredentials(existingCiphertext).catch(() => null);
    }
    const finalUsername = normalizedUsername || existing?.username || "";
    const finalPassword = normalizedPassword || existing?.password || "";
    if (!finalPassword) return false;
    if (!finalUsername) throw new Error("A username or account email is required when saving a password.");

    const ciphertext = await encryptPlatformCredentials(finalUsername, finalPassword);
    this.repository.setCredentials(accountId, maskUsername(finalUsername), ciphertext);
    return true;
  }

  private async tryBackgroundAuthentication(account: DesktopAccount & { profilePartition: string }): Promise<boolean> {
    const ciphertext = this.repository.getCredentialCiphertext(account.id);
    if (!ciphertext) return false;
    const credentials = await decryptPlatformCredentials(ciphertext);
    const page = await this.browser.attemptBackgroundLogin(this.asConnectorAccount(account), this.loginTarget(account), credentials);
    const state = authenticationState(page);
    if (state !== "CONNECTED") return false;
    this.repository.setAuthState(account.id, "CONNECTED", null, null);
    return true;
  }
}

const delay = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function assertConnectionUrl(value: string): void {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Platform connection URLs must use standard HTTPS without embedded credentials.");
}

function assertPlatformConnectionUrl(platform: DesktopPlatformKey, value: string, kind: "login" | "dashboard" | "target"): void {
  if (!isAllowedPlatformUrl(platform, value)) {
    throw new Error(`The ${kind} URL does not belong to the selected platform.`);
  }
}

function platformMatchesUrl(platform: DesktopPlatformKey, value: string): boolean {
  return platform !== "tracking-url" && isAllowedPlatformUrl(platform, value);
}

function assertAccountSite(account: DesktopAccount, value: string): void {
  if (account.platformKey !== "scholarone" && account.platformKey !== "editorial-manager") return;
  const accountScope = platformSessionScope(account.platformKey, account.dashboardUrl ?? account.loginUrl);
  const targetScope = platformSessionScope(account.platformKey, value);
  if (!accountScope || accountScope !== targetScope) {
    throw new Error("This URL belongs to a different journal site. Open it through that journal's own account so the two cookie sessions stay isolated.");
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The connector failed without a readable error message.";
}

function classifyFailureStage(message: string): string {
  if (/ERR_|loading\s+'https?:|navigate|url|redirect|page/i.test(message)) return "NAVIGATION";
  if (/login|authenticat|session/i.test(message)) return "AUTHENTICATION";
  if (/submission.*not found|\bmatch(?:ing|ed)?\b/i.test(message)) return "MATCHING";
  if (/table|selector|status|timeline|recogniz|parse/i.test(message)) return "PARSING";
  if (/database|sqlite|constraint|write/i.test(message)) return "DATABASE_WRITE";
  return "CONNECTOR";
}

function maskUsername(value: string): string {
  if (value.includes("@")) {
    const [local, domain] = value.split("@");
    return `${local.slice(0, Math.min(2, local.length))}•••@${domain}`;
  }
  return value.length < 3 ? "•••" : `${value.slice(0, 2)}•••${value.slice(-1)}`;
}
