import type {
  AdapterContext,
  AdapterDetection,
  AdapterHealth,
  AuthenticationResult,
  DeadlineSnapshot,
  MessageSnapshot,
  NormalizationResult,
  SubmissionSnapshot,
  SubmissionTrackerAdapter,
} from "./types";
import { TrackingUnavailableError } from "./types";

export class ManualAdapter implements SubmissionTrackerAdapter {
  readonly key = "manual";
  readonly displayName = "Manual tracking";
  readonly supportLevel = "SUPPORTED" as const;

  async canHandle(url: URL): Promise<AdapterDetection> {
    void url;
    return {
      canHandle: true,
      confidence: "LOW",
      platformKey: "manual",
      reason: "Manual tracking is the safe fallback for every URL.",
    };
  }

  async authenticate(context: AdapterContext): Promise<AuthenticationResult> {
    void context;
    return { authenticated: true, message: "No platform credential is required." };
  }

  async fetchSubmission(context: AdapterContext): Promise<SubmissionSnapshot> {
    void context;
    throw this.unavailable();
  }

  async fetchStatus(context: AdapterContext): Promise<SubmissionSnapshot> {
    void context;
    throw this.unavailable();
  }

  async fetchDeadlines(context: AdapterContext): Promise<DeadlineSnapshot[]> {
    void context;
    return [];
  }

  async fetchMessages(context: AdapterContext): Promise<MessageSnapshot[]> {
    void context;
    return [];
  }

  normalizeStatus(rawStatus: string): NormalizationResult {
    return { rawStatus, normalizedStatus: "UNKNOWN", confidence: "MANUAL" };
  }

  async healthCheck(): Promise<AdapterHealth> {
    return { healthy: true, checkedAt: new Date(), message: "Manual entry is available." };
  }

  private unavailable() {
    return new TrackingUnavailableError(
      "Automatic retrieval is not available for manual tracking.",
      "UNSUPPORTED",
      false,
    );
  }
}
