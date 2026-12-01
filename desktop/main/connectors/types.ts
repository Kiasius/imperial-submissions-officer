import type { DesktopAuthState, DesktopPlatformKey } from "../../shared/types";
import type { CapturedPage } from "../browser-session-manager";

export type ConnectorAccount = {
  id: string;
  label?: string;
  platformKey: DesktopPlatformKey;
  profilePartition: string;
  loginUrl: string;
  dashboardUrl: string | null;
};

export type RemoteSubmission = {
  externalId: string | null;
  title: string;
  detailUrl: string | null;
  raw: unknown;
};

export type RemoteStatusEvent = {
  rawStatus: string;
  normalizedStatus: string;
  eventDate: string | null;
  sourceUrl: string;
  rawMetadata: unknown;
};

export type ConnectorSyncResult = {
  authState: DesktopAuthState;
  pagesScanned: number;
  manuscriptsFound: number;
  matched: number;
  unmatched: number;
  statusEventsFound: number;
  statusEventsAdded: number;
  metadata: Record<string, unknown>;
};

export interface SubmissionPlatformConnector {
  readonly platform: DesktopPlatformKey;
  connect(account: ConnectorAccount): Promise<void>;
  checkAuthentication(account: ConnectorAccount, targetUrl?: string): Promise<DesktopAuthState>;
  checkInteractiveAuthentication(account: ConnectorAccount): Promise<DesktopAuthState | null>;
  listSubmissions(account: ConnectorAccount): Promise<RemoteSubmission[]>;
  fetchSubmissionDetails(account: ConnectorAccount, submission: RemoteSubmission): Promise<CapturedPage>;
  fetchTimeline(account: ConnectorAccount, submission: RemoteSubmission): Promise<RemoteStatusEvent[]>;
  sync(account: ConnectorAccount, targetUrls?: string[]): Promise<ConnectorSyncResult>;
}
