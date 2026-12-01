import { inspectPublicTrackingUrl, validatePublicTrackingUrl } from "./public-inspection";
import { normalizePublicStatus } from "./status-normalizer";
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

export class GenericTrackingUrlAdapter implements SubmissionTrackerAdapter {
  readonly key: string = "generic-tracking-url";
  readonly displayName: string = "Generic public tracking URL";
  readonly supportLevel = "EXPERIMENTAL" as const;

  async canHandle(url: URL): Promise<AdapterDetection> {
    try {
      validatePublicTrackingUrl(url);
      return { canHandle: true, confidence: "MEDIUM", platformKey: this.key, reason: "Safe public HTTP(S) URL." };
    } catch {
      return { canHandle: false, confidence: "HIGH", reason: "URL is not eligible for public inspection." };
    }
  }

  async authenticate(context: AdapterContext): Promise<AuthenticationResult> {
    return { authenticated: Boolean(context.url), message: "Only public, unauthenticated metadata is inspected." };
  }

  async fetchSubmission(context: AdapterContext): Promise<SubmissionSnapshot> {
    if (!context.url) throw new TrackingUnavailableError("No tracking URL is configured.", "UNSUPPORTED", false);
    const inspection = await inspectPublicTrackingUrl(context.url);
    return {
      title: inspection.pageTitle ?? undefined,
      rawStatus: inspection.rawStatus ?? "Public page reachable; no explicit status field found",
      normalizedStatus: inspection.normalizedStatus ?? "UNKNOWN",
      confidence: inspection.statusConfidence ?? "LOW",
      observedAt: new Date(inspection.observedAt),
      sourceUrl: inspection.finalUrl,
      metadata: inspection,
    };
  }

  async fetchStatus(context: AdapterContext): Promise<SubmissionSnapshot> {
    const snapshot = await this.fetchSubmission(context);
    if (snapshot.normalizedStatus === "UNKNOWN") {
      throw new TrackingUnavailableError("The public page did not expose an explicit manuscript status.", "UNSUPPORTED", false);
    }
    return snapshot;
  }

  async fetchDeadlines(context: AdapterContext): Promise<DeadlineSnapshot[]> { void context; return []; }
  async fetchMessages(context: AdapterContext): Promise<MessageSnapshot[]> { void context; return []; }
  normalizeStatus(rawStatus: string): NormalizationResult { return normalizePublicStatus(rawStatus); }
  async healthCheck(): Promise<AdapterHealth> { return { healthy: true, checkedAt: new Date(), message: "Public URL inspection is available." }; }
}
