import type { NormalizedStatus } from "../../db/schema";

export type TrackingConfidence = "EXACT" | "HIGH" | "MEDIUM" | "LOW" | "MANUAL";
export type AdapterSupport = "SUPPORTED" | "EXPERIMENTAL" | "MANUAL_ONLY" | "BROKEN" | "UNKNOWN";

export type AdapterContext = {
  submissionId: string;
  url?: string | null;
  credentialReference?: string | null;
  signal?: AbortSignal;
};

export type AdapterDetection = {
  canHandle: boolean;
  confidence: Exclude<TrackingConfidence, "MANUAL">;
  platformKey?: string;
  reason: string;
};

export type AuthenticationResult = {
  authenticated: boolean;
  expiresAt?: Date;
  requiresUserAction?: "SIGN_IN" | "MFA" | "CAPTCHA" | "SESSION_REFRESH";
  message?: string;
};

export type SubmissionSnapshot = {
  externalSubmissionId?: string;
  title?: string;
  journalName?: string;
  rawStatus: string;
  normalizedStatus: NormalizedStatus;
  confidence: TrackingConfidence;
  observedAt: Date;
  sourceUrl?: string;
  metadata: Record<string, unknown>;
};

export type DeadlineSnapshot = {
  type: "REVISION" | "TECHNICAL_CHECK" | "PROOF" | "OTHER";
  dueAt: Date;
  rawLabel?: string;
  confidence: TrackingConfidence;
};

export type MessageSnapshot = {
  externalId?: string;
  subject?: string;
  sender?: string;
  receivedAt?: Date;
  bodyText: string;
};

export type AdapterHealth = {
  healthy: boolean;
  checkedAt: Date;
  diagnosticCode?: string;
  message?: string;
};

export type NormalizationResult = {
  rawStatus: string;
  normalizedStatus: NormalizedStatus;
  confidence: TrackingConfidence;
  ruleId?: string;
};

export interface SubmissionTrackerAdapter {
  readonly key: string;
  readonly displayName: string;
  readonly supportLevel: AdapterSupport;

  canHandle(url: URL): Promise<AdapterDetection>;
  authenticate(context: AdapterContext): Promise<AuthenticationResult>;
  fetchSubmission(context: AdapterContext): Promise<SubmissionSnapshot>;
  fetchStatus(context: AdapterContext): Promise<SubmissionSnapshot>;
  fetchDeadlines(context: AdapterContext): Promise<DeadlineSnapshot[]>;
  fetchMessages(context: AdapterContext): Promise<MessageSnapshot[]>;
  normalizeStatus(rawStatus: string): NormalizationResult;
  healthCheck(): Promise<AdapterHealth>;
}

export class TrackingUnavailableError extends Error {
  constructor(
    message: string,
    readonly code: "AUTH_REQUIRED" | "BLOCKED" | "UNSUPPORTED" | "TEMPORARY_FAILURE",
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "TrackingUnavailableError";
  }
}
