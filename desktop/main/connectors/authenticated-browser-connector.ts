import { parseBrowserScan } from "../../../lib/tracking/browser-scan";
import { importBrowserScan, type Owner } from "../../../lib/server/store";
import type { DesktopAuthState, DesktopPlatformKey } from "../../shared/types";
import type { BrowserSessionManager, CapturedPage } from "../browser-session-manager";
import { authenticationState } from "./authentication-state";
import { editorialManagerKnownFolderLinks } from "./editorial-manager-folders";
import type { AccountRepository } from "../account-repository";
import type { ConnectorAccount, ConnectorSyncResult, RemoteStatusEvent, RemoteSubmission, SubmissionPlatformConnector } from "./types";

export { authenticationState } from "./authentication-state";

const folderPattern = /submitted manuscripts|manuscripts with decisions|submissions? with (?:a )?decisions?|submissions? being processed|submissions? sent back|submissions? waiting|incomplete submissions?|manuscripts? (?:awaiting|needing) revision|revisions? (?:sent back|waiting|being processed|submitted|declined)|declined revisions?|completed manuscripts?|my articles|active submissions?|returned submissions?|peer review timeline|submission history|status history|show history|view history|under processing|website online|rejected(?:\s*\/\s*withdrawn\s*\/\s*archived)?|withdrawn|archived|completed|view details|expand|publicly available papers|privately available papers|papers being processed|incomplete papers|inactive papers|withdrawn papers/i;

export class AuthenticatedBrowserConnector implements SubmissionPlatformConnector {
  constructor(
    readonly platform: Exclude<DesktopPlatformKey, "tracking-url">,
    private readonly browser: BrowserSessionManager,
    private readonly owner: Owner,
    private readonly repository: AccountRepository,
  ) {}

  async connect(account: ConnectorAccount): Promise<void> {
    await this.browser.openInteractive(account, account.loginUrl);
  }

  async checkAuthentication(account: ConnectorAccount, targetUrl?: string): Promise<DesktopAuthState> {
    const page = await this.browser.capture(account, targetUrl ?? account.dashboardUrl ?? account.loginUrl);
    const state = authenticationState(page);
    if (state === "CONNECTED") await this.browser.flushProfile(account);
    return state;
  }

  async checkInteractiveAuthentication(account: ConnectorAccount): Promise<DesktopAuthState | null> {
    const page = await this.browser.captureInteractive(account);
    if (!page) return null;
    const state = authenticationState(page);
    if (state === "CONNECTED") await this.browser.flushProfile(account);
    return state;
  }

  async listSubmissions(account: ConnectorAccount): Promise<RemoteSubmission[]> {
    const page = await this.browser.capture(account, account.dashboardUrl ?? account.loginUrl);
    const parsed = parseBrowserScan(page);
    if (parsed.platform === "research-square" || parsed.platform === "ssrn") {
      return parsed.records.map((record) => ({ externalId: record.externalKey, title: record.title, detailUrl: record.detailUrl, raw: record }));
    }
    return parsed.submissions.map((candidate) => ({
      externalId: candidate.externalSubmissionId ?? null,
      title: candidate.title,
      detailUrl: candidate.trackingUrl ?? null,
      raw: candidate,
    }));
  }

  async fetchSubmissionDetails(account: ConnectorAccount, submission: RemoteSubmission): Promise<CapturedPage> {
    if (!submission.detailUrl) throw new Error("The platform did not expose a manuscript detail URL.");
    return this.browser.capture(account, submission.detailUrl);
  }

  async fetchTimeline(account: ConnectorAccount, submission: RemoteSubmission): Promise<RemoteStatusEvent[]> {
    const page = await this.fetchSubmissionDetails(account, submission);
    const parsed = parseBrowserScan(page);
    if (parsed.platform === "research-square" || parsed.platform === "ssrn") {
      return parsed.records.flatMap((record) => record.events.map((event) => ({
        rawStatus: event.title, normalizedStatus: event.normalizedStatus,
        eventDate: event.eventDate, sourceUrl: record.detailUrl, rawMetadata: event,
      })));
    }
    return parsed.submissions.flatMap((candidate) => candidate.statusHistory.map((event) => ({
      rawStatus: event.rawStatus, normalizedStatus: event.normalizedStatus,
      eventDate: event.statusChangedAt, sourceUrl: page.pageUrl, rawMetadata: event,
    })));
  }

  async sync(account: ConnectorAccount, targetUrls: string[] = []): Promise<ConnectorSyncResult> {
    const MAX_TARGETS = 200;
    const allUniqueTargets = [...new Map(targetUrls.map((url) => [targetIdentity(url), url])).values()];
    const uniqueTargets = allUniqueTargets.slice(0, MAX_TARGETS);
    const truncatedTargetCount = Math.max(0, allUniqueTargets.length - uniqueTargets.length);
    const pages: Array<CapturedPage & { expectedUrl?: string }> = [];
    const seen = new Set<string>();
    const skippedPages: Array<{ url: string; reason: string }> = [];
    const targetResults: Array<{ url: string; captured: boolean; historyVisible?: boolean; journalDatesVisible?: number; parsedHistoryEvents?: number; reason?: string }> = [];
    let entry: CapturedPage | null = null;
    if (this.platform === "snapp") {
      if (!uniqueTargets.length) return emptyResult("CONNECTED");
      // Capture the first target once and reuse it for both authentication and
      // parsing instead of loading the first SNAPP manuscript page twice.
      const firstTarget = uniqueTargets[0];
      const firstPage = await this.browser.capture(account, firstTarget);
      const authState = authenticationState(firstPage);
      if (authState !== "CONNECTED") return emptyResult(authState, authDiagnostics(firstPage));
      await this.browser.flushProfile(account);

      const recordSnappPage = (target: string, page: CapturedPage) => {
        const pageWithExpected = { ...page, expectedUrl: target };
        const historyText = page.pageText.match(/submission\s+status\s+history([\s\S]*)/i)?.[1] ?? "";
        const parsedPage = parseBrowserScan(pageWithExpected);
        pages.push(pageWithExpected);
        targetResults.push({
          url: target,
          captured: true,
          historyVisible: /submission\s+status\s+history/i.test(page.pageText),
          journalDatesVisible: [...historyText.matchAll(/\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}\b/gi)].length,
          parsedHistoryEvents: parsedPage.platform === "research-square" || parsedPage.platform === "ssrn"
            ? parsedPage.records.reduce((total, record) => total + record.events.length, 0)
            : parsedPage.submissions.reduce((total, submission) => total + submission.statusHistory.length, 0),
        });
      };

      seen.add(targetIdentity(firstTarget));
      try {
        recordSnappPage(firstTarget, firstPage);
      } catch (error) {
        const reason = readableError(error);
        skippedPages.push({ url: firstTarget, reason });
        targetResults.push({ url: firstTarget, captured: false, reason });
      }
      for (const target of uniqueTargets.slice(1)) {
        const identity = targetIdentity(target);
        if (seen.has(identity)) continue;
        seen.add(identity);
        try {
          const page = await this.browser.capture(account, target);
          // Re-verify authentication on every subsequent SNAPP target page so a
          // mid-batch session timeout is surfaced immediately rather than hidden.
          const pageAuth = authenticationState(page);
          if (pageAuth !== "CONNECTED") {
            return emptyResult(pageAuth, {
              ...authDiagnostics(page),
              failedTargetUrl: target,
              targetResults,
              skippedPages,
              truncatedTargetCount,
            });
          }
          recordSnappPage(target, page);
        } catch (error) {
          const reason = readableError(error);
          skippedPages.push({ url: target, reason });
          targetResults.push({ url: target, captured: false, reason });
        }
      }
    } else {
      // Reuse the single authenticated landing capture instead of navigating to
      // the journal root twice. On ScholarOne, hitting the bare site root a
      // second time frequently drops back to the sign-in screen.
      const landingUrl = account.dashboardUrl ?? account.loginUrl;
      entry = await this.browser.capture(account, landingUrl);
      let authState = authenticationState(entry);
      if (authState === "AUTHENTICATION_FAILED") {
        // An inconclusive capture usually indicates a slow iframe (e.g.
        // Editorial Manager's default2.aspx) or an unhydrated SPA shell. Do one
        // forced reload before surfacing AUTH_CHECK_INCONCLUSIVE.
        entry = await this.browser.capture(account, landingUrl, { forceReload: true });
        authState = authenticationState(entry);
      }
      if (authState !== "CONNECTED") return emptyResult(authState, authDiagnostics(entry));
      await this.browser.flushProfile(account);
      pages.push(entry);
      seen.add(entry.pageUrl);
    }
    // SNAPP targets are explicit per-manuscript detail URLs whose Show history
    // dialog is already handled inside preparePlatformPage; do not re-crawl
    // synthetic button links on SNAPP pages.
    const relatedLinks = this.platform === "snapp"
      ? []
      : pages.flatMap((page) => page.links
        .filter((link) => folderPattern.test(link.text) && sameProvider(page.pageUrl, link.href))).slice(0, 30);
    // When a single-paper sync specifies an explicit target URL on a non-SNAPP
    // platform (e.g. an Editorial Manager folder or Research Square detail URL),
    // visit that target explicitly instead of discarding it.
    if (this.platform !== "snapp" && entry && uniqueTargets.length > 0) {
      for (const explicitTarget of uniqueTargets.slice().reverse()) {
        if (sameProvider(entry.pageUrl, explicitTarget)
          && !seen.has(explicitTarget)
          && !relatedLinks.some((link) => link.href === explicitTarget)) {
          relatedLinks.unshift({ text: "Explicit sync target", href: explicitTarget });
        }
      }
    }
    if (this.platform === "editorial-manager") {
      // Editorial Manager commonly exposes Author folders as JavaScript form
      // actions. Capture and activate those links when possible, but also probe
      // the two publication-scoped routes that contain active and completed
      // submissions. An explicit zero on the Author Main Menu suppresses an
      // unnecessary request; an unknown count is still safely probed.
      for (const folder of entry ? editorialManagerKnownFolderLinks(entry.pageUrl, entry.pageText) : []) {
        if (!relatedLinks.some((link) => link.href === folder.href)) relatedLinks.unshift(folder);
      }
    }
    // Walk folder links breadth-first. ScholarOne commonly exposes Decisions
    // and revision stages only after opening a second-level Author submenu.
    for (let linkIndex = 0; linkIndex < relatedLinks.length && pages.length < 30; linkIndex++) {
      const link = relatedLinks[linkIndex];
      if (seen.has(link.href)) continue;
      seen.add(link.href);
      try {
        const page = await this.browser.capture(account, link.href);
        pages.push(page);
        for (const nested of page.links) {
          if (relatedLinks.length >= 60) break;
          if (folderPattern.test(nested.text) && sameProvider(page.pageUrl, nested.href)
            && !seen.has(nested.href) && !relatedLinks.some((item) => item.href === nested.href)) {
            relatedLinks.push(nested);
          }
        }
      } catch (error) {
        skippedPages.push({ url: link.href, reason: readableError(error) });
      }
    }
    let manuscriptsFound = 0;
    let matched = 0;
    let unmatched = 0;
    let statusEventsFound = 0;
    let statusEventsAdded = 0;
    let parsedPages = 0;
    const parsedSubmissionDiagnostics: Array<{
      id: string; status: string; statusDate: string | null;
      history: Array<{ status: string; date: string | null }>;
    }> = [];
    for (const page of pages) {
      let parsed: ReturnType<typeof parseBrowserScan>;
      try {
        parsed = parseBrowserScan(page);
      } catch (error) {
        skippedPages.push({ url: page.pageUrl, reason: readableError(error) });
        continue;
      }
      let result: {
        message?: string; submissionIds?: string[]; found?: number; imported?: number; updated?: number; statusEventsAdded?: number;
      };
      try {
        result = await importBrowserScan(this.owner, page, { platformAccountId: account.id }) as {
          message?: string; submissionIds?: string[]; found?: number; imported?: number; updated?: number; statusEventsAdded?: number;
        };
      } catch (error) {
        skippedPages.push({ url: page.pageUrl, reason: readableError(error) });
        continue;
      }
      parsedPages++;
      if (parsed.platform === "research-square" || parsed.platform === "ssrn") {
        manuscriptsFound += parsed.records.length;
        statusEventsFound += parsed.records.reduce((total, record) => total + record.events.length, 0);
      } else {
        manuscriptsFound += parsed.submissions.length;
        statusEventsFound += parsed.submissions.reduce((total, candidate) => total + candidate.statusHistory.length, 0);
        parsedSubmissionDiagnostics.push(...parsed.submissions.map((candidate) => ({
          id: candidate.externalSubmissionId,
          status: candidate.rawStatus,
          statusDate: candidate.statusChangedAt,
          history: candidate.statusHistory.map((event) => ({ status: event.rawStatus, date: event.statusChangedAt })),
        })));
      }
      this.repository.linkSubmissionsToAccount(account.id, result.submissionIds ?? []);
      const message = result?.message ?? "";
      if (parsed.platform === "research-square" || parsed.platform === "ssrn") {
        const pageMatched = result.updated ?? 0;
        matched += pageMatched;
        unmatched += Math.max(0, (result.found ?? parsed.records.length) - pageMatched);
      } else {
        matched += numberFromMessage(message, /(?:updated|linked|matched|imported)\D+(\d+)/gi);
        unmatched += numberFromMessage(message, /(?:unmatched|review)\D+(\d+)/gi);
      }
      statusEventsAdded += typeof result.statusEventsAdded === "number"
        ? result.statusEventsAdded
        : numberFromMessage(message, /reconciled\D+(\d+)\s+dated/gi);
    }
    if (parsedPages === 0) {
      throw new Error(skippedPages[0]?.reason ?? "No submission page could be read from the authenticated account.");
    }
    if (this.platform === "research-square") {
      if (!entry) return emptyResult("AUTHENTICATION_FAILED");
      const parsed = parseBrowserScan(entry);
      if (parsed.platform === "research-square") {
        for (const record of parsed.records.filter((item) => item.detailUrl).slice(0, 20)) {
          if (seen.has(record.detailUrl)) continue;
          seen.add(record.detailUrl);
          const detail = await this.browser.capture(account, record.detailUrl);
          pages.push(detail);
          const detailParsed = parseBrowserScan(detail);
          if (detailParsed.platform === "research-square") {
            statusEventsFound += detailParsed.records.reduce((total, item) => total + item.events.length, 0);
          }
          const detailResult = await importBrowserScan(this.owner, detail, { platformAccountId: account.id }) as { message?: string; submissionIds?: string[]; statusEventsAdded?: number };
          this.repository.linkSubmissionsToAccount(account.id, detailResult.submissionIds ?? []);
          statusEventsAdded += typeof detailResult.statusEventsAdded === "number"
            ? detailResult.statusEventsAdded
            : numberFromMessage(detailResult?.message ?? "", /reconciled\D+(\d+)\s+dated/gi);
          // A journal-submission timeline and its public preprint are separate
          // Research Square surfaces. When My Articles explicitly says Posted,
          // read the public citation page too so the actual preprint title,
          // DOI/date metadata and the journal workflow remain distinct.
          if (/\bposted|published\b/i.test(record.currentRawStatus ?? "")) {
            const publicUrl = `https://www.researchsquare.com/article/${record.externalKey}/v1`;
            if (!seen.has(publicUrl)) {
              seen.add(publicUrl);
              try {
                const publicPage = await this.browser.capture(account, publicUrl);
                pages.push(publicPage);
                const publicResult = await importBrowserScan(this.owner, publicPage, { platformAccountId: account.id }) as { message?: string; submissionIds?: string[]; statusEventsAdded?: number };
                this.repository.linkSubmissionsToAccount(account.id, publicResult.submissionIds ?? []);
                statusEventsAdded += typeof publicResult.statusEventsAdded === "number"
                  ? publicResult.statusEventsAdded
                  : numberFromMessage(publicResult?.message ?? "", /reconciled\D+(\d+)\s+dated/gi);
              } catch (error) {
                skippedPages.push({ url: publicUrl, reason: readableError(error) });
              }
            }
          }
        }
      }
    }
    return {
      authState: "CONNECTED", pagesScanned: pages.length, manuscriptsFound,
      matched, unmatched, statusEventsFound, statusEventsAdded,
      metadata: {
        visitedUrls: [...seen],
        skippedPages,
        targetResults,
        truncatedTargetCount,
        parsedSubmissions: parsedSubmissionDiagnostics,
      },
    };
  }
}

function targetIdentity(value: string): string {
  try {
    const url = new URL(value);
    const snappId = url.pathname.match(/\/submission-details\/([0-9a-f-]{36})/i)?.[1];
    if (snappId) return `snapp:${snappId.toLowerCase()}`;
    url.hash = "";
    return url.toString();
  } catch { return value; }
}

function readableError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function emptyResult(authState: DesktopAuthState, metadata: Record<string, unknown> = {}): ConnectorSyncResult {
  return { authState, pagesScanned: 0, manuscriptsFound: 0, matched: 0, unmatched: 0, statusEventsFound: 0, statusEventsAdded: 0, metadata };
}

function authDiagnostics(page: CapturedPage): Record<string, unknown> {
  return {
    pageUrl: page.pageUrl,
    pageTitle: page.pageTitle,
    pageTextLength: page.pageText.length,
    linkCount: page.links.length,
    loginSignals: page.loginSignals,
  };
}

function sameProvider(left: string, right: string): boolean {
  try {
    const leftHost = new URL(left).hostname.split(".").slice(-2).join(".");
    const rightHost = new URL(right).hostname.split(".").slice(-2).join(".");
    return leftHost === rightHost;
  } catch { return false; }
}

function numberFromMessage(message: string, pattern: RegExp): number {
  let total = 0;
  for (const match of message.matchAll(pattern)) total += Number(match[1] ?? 0);
  return total;
}
