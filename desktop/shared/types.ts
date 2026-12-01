export type DesktopAuthState =
  | "CONNECTED"
  | "LOGIN_REQUIRED"
  | "SESSION_EXPIRED"
  | "AUTHENTICATION_FAILED"
  | "UNSUPPORTED"
  | "NEVER_CONFIGURED";

export type DesktopPlatformKey = "research-square" | "ssrn" | "scholarone" | "snapp" | "editorial-manager" | "taylor-francis" | "mdpi" | "tracking-url";

export type DesktopAccount = {
  id: string;
  platformKey: DesktopPlatformKey;
  label: string;
  loginUrl: string;
  dashboardUrl: string | null;
  usernameHint: string | null;
  hasStoredCredentials: boolean;
  targetUrls: string[];
  linkedSubmissionIds?: string[];
  authState: DesktopAuthState;
  lastAuthenticatedAt: number | null;
  lastSuccessfulSyncAt: number | null;
  lastAttemptAt: number | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  intervalMinutes: number;
  nextRunAt: number | null;
  enabled: boolean;
  latestLog: DesktopSyncLog | null;
};

export type DesktopSyncLog = {
  id: string;
  accountId: string | null;
  connectorKey: string;
  startedAt: number;
  finishedAt: number | null;
  outcome: string;
  authState: DesktopAuthState | null;
  stage: string | null;
  manuscriptsFound: number;
  matched: number;
  unmatched: number;
  statusEventsFound: number;
  statusEventsAdded: number;
  errorCode: string | null;
  errorMessage: string | null;
};

export type DesktopBulkSyncResult = {
  accountsRequested: number;
  accountsRun: number;
  succeeded: number;
  loginRequired: number;
  failed: number;
  manuscriptsFound: number;
  statusEventsFound: number;
  statusEventsAdded: number;
  logs: DesktopSyncLog[];
};

export type DesktopDisconnectImpact = {
  accountId: string;
  accountLabel: string;
  submissions: number;
  papers: number;
  statusEvents: number;
  deadlines: number;
  correspondence: number;
  journals: number;
};

export type CreateDesktopAccountInput = {
  platformKey: DesktopPlatformKey;
  label: string;
  loginUrl: string;
  dashboardUrl?: string | null;
  intervalMinutes?: number;
  username?: string | null;
  password?: string | null;
  targetUrls?: string[];
};

export type UpdateDesktopAccountInput = Pick<CreateDesktopAccountInput,
  "label" | "loginUrl" | "dashboardUrl" | "username" | "password" | "targetUrls"> & {
  clearCredentials?: boolean;
};

export type DesktopBridge = {
  onDataChanged?: (callback: () => void) => () => void;
  isDesktop: true;
  edition: "standard" | "test";
  getDashboard(): Promise<unknown>;
  runAction(payload: Record<string, unknown>): Promise<unknown>;
  importBackup(document: unknown): Promise<unknown>;
  exportBackup(): Promise<{ path: string | null }>;
  listAccounts(): Promise<DesktopAccount[]>;
  connectAccount(input: CreateDesktopAccountInput): Promise<DesktopAccount>;
  updateAccount(accountId: string, input: UpdateDesktopAccountInput): Promise<DesktopAccount>;
  finishLogin(accountId: string): Promise<DesktopAccount>;
  openAccount(accountId: string): Promise<void>;
  openUrl(accountId: string, url: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  openUserGuide(): Promise<void>;
  syncAccount(accountId: string, targetUrl?: string): Promise<DesktopSyncLog>;
  syncAccounts(accountIds: string[]): Promise<DesktopBulkSyncResult>;
  reloginAccount(accountId: string): Promise<void>;
  previewDisconnect(accountId: string): Promise<DesktopDisconnectImpact>;
  disconnectAccount(accountId: string): Promise<void>;
  updateSchedule(accountId: string, intervalMinutes: number, enabled: boolean): Promise<void>;
  listSyncLogs(accountId?: string): Promise<DesktopSyncLog[]>;
};
