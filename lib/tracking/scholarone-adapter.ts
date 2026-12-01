import { GenericTrackingUrlAdapter } from "./generic-adapter";
import { detectPlatform } from "./platform-detection";
import { normalizePublicStatus } from "./status-normalizer";
import { canonicalPlatformManuscriptId, scholarOneRevisionNumber } from "../submission-identity";
import type { AdapterContext, AdapterDetection, AuthenticationResult, SubmissionSnapshot } from "./types";
import { TrackingUnavailableError } from "./types";

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 1_048_576;

type FetchLike = typeof fetch;
type CookieJar = Map<string, string>;

export type ScholarOneSession = {
  platform: "scholarone";
  origin: string;
  siteCode: string;
  cookies: Record<string, string>;
  usernameHint: string;
  verifiedAt: string;
  expiresAt: string;
};

export type ScholarOneSubmissionCandidate = {
  externalSubmissionId: string;
  externalSubmissionAliases: string[];
  title: string;
  initialSubmittedAt: string | null;
  statusChangedAt: string | null;
  statusDateSource?: PlatformStatusDateEvidence;
  rawStatus: string;
  normalizedStatus: SubmissionSnapshot["normalizedStatus"];
  confidence: SubmissionSnapshot["confidence"];
  trackingUrl: string;
  folder: string;
  journalName?: string | null;
  sectionName?: string | null;
  charges?: string | null;
  statusHistory: Array<{
    rawStatus: string;
    normalizedStatus: SubmissionSnapshot["normalizedStatus"];
    confidence: SubmissionSnapshot["confidence"];
    statusChangedAt: string | null;
    statusDateSource?: PlatformStatusDateEvidence;
  }>;
};

export type PlatformStatusDateEvidence = "JOURNAL" | "SUBMISSION" | "INFERRED";

export type ScholarOneConnectionResult = {
  session: ScholarOneSession;
  publicationName: string;
  submissions: ScholarOneSubmissionCandidate[];
  scanSummary: string;
  message: string;
};

type ScholarOnePage = { html: string; url: string; status: number };

export class ScholarOneAdapter extends GenericTrackingUrlAdapter {
  readonly key = "scholarone-url";
  readonly displayName = "ScholarOne Manuscripts";

  async canHandle(url: URL): Promise<AdapterDetection> {
    const detection = detectPlatform(url);
    return detection.key === "scholarone"
      ? { canHandle: true, confidence: "HIGH", platformKey: "scholarone", reason: detection.reason }
      : { canHandle: false, confidence: "HIGH", reason: "Not a recognized ScholarOne URL." };
  }

  async authenticate(context: AdapterContext): Promise<AuthenticationResult> {
    return {
      authenticated: Boolean(context.credentialReference),
      requiresUserAction: context.credentialReference ? undefined : "SIGN_IN",
      message: context.credentialReference
        ? "An encrypted ScholarOne author session is available."
        : "Connect the journal's ScholarOne author account to scan Submitted Manuscripts.",
    };
  }
}

export function parseScholarOneSite(url: URL): { origin: string; siteCode: string; baseUrl: string } {
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("ScholarOne URLs must use standard HTTPS without embedded credentials.");
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname !== "manuscriptcentral.com" && !hostname.endsWith(".manuscriptcentral.com") && !hostname.includes("scholarone")) {
    throw new Error("Only recognized ScholarOne journal URLs are accepted.");
  }
  const siteCode = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
  if (!siteCode || !/^[a-z0-9_-]{2,80}$/.test(siteCode)) throw new Error("The ScholarOne journal code is missing or invalid.");
  return { origin: url.origin, siteCode, baseUrl: `${url.origin}/${siteCode}` };
}

export async function connectScholarOneAccount(
  loginUrl: string,
  username: string,
  password: string,
  fetchImpl: FetchLike = fetch,
): Promise<ScholarOneConnectionResult> {
  if (!username.trim() || !password) throw new Error("ScholarOne username and password are required.");
  const site = parseScholarOneSite(new URL(loginUrl));
  const jar: CookieJar = new Map();
  const landing = await requestScholarOne(new URL(site.baseUrl), { method: "GET" }, jar, site, fetchImpl);
  assertNotBrowserChallenge(landing.html);

  const form = extractLoginForm(landing.html, new URL(landing.url));
  if (!form) {
    if (isAuthenticatedScholarOnePage(landing.html)) {
      return buildConnection(site, jar, username, landing, fetchImpl, extractPublicationName(landing.html));
    }
    throw new TrackingUnavailableError(
      "This ScholarOne journal did not expose a standard username/password form. Open the journal sign-in page if it uses ORCID, SSO, MFA, or browser verification.",
      "AUTH_REQUIRED",
      false,
    );
  }

  const body = new URLSearchParams(form.hiddenFields);
  body.set(form.usernameField, username.trim());
  body.set(form.passwordField, password);
  if (form.submitField) body.set(form.submitField.name, form.submitField.value);
  const loginResult = await requestScholarOne(form.action, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: site.origin,
      referer: landing.url,
    },
    body: body.toString(),
  }, jar, site, fetchImpl);

  if (!isAuthenticatedScholarOnePage(loginResult.html)) {
    if (extractLoginForm(loginResult.html, new URL(loginResult.url)) || /invalid|incorrect|failed|not recognized|try again/i.test(cleanText(loginResult.html).slice(0, 8_000))) {
      throw new TrackingUnavailableError("ScholarOne rejected the username or password.", "AUTH_REQUIRED", false);
    }
    throw new TrackingUnavailableError(
      "ScholarOne did not provide a verifiable Author session. The journal may require ORCID, SSO, MFA, CAPTCHA, or browser verification.",
      "AUTH_REQUIRED",
      false,
    );
  }
  return buildConnection(site, jar, username, loginResult, fetchImpl, extractPublicationName(landing.html));
}

async function buildConnection(
  site: { origin: string; siteCode: string; baseUrl: string },
  jar: CookieJar,
  username: string,
  authenticatedPage: ScholarOnePage,
  fetchImpl: FetchLike,
  publicationNameHint: string | null,
): Promise<ScholarOneConnectionResult> {
  const discovery = await discoverFromAuthenticatedPage(authenticatedPage, jar, site, fetchImpl);
  const now = new Date();
  const session: ScholarOneSession = {
    platform: "scholarone",
    origin: site.origin,
    siteCode: site.siteCode,
    cookies: Object.fromEntries(jar),
    usernameHint: maskUsername(username.trim()),
    verifiedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 12 * 60 * 60_000).toISOString(),
  };
  return {
    session,
    publicationName: extractPublicationName(authenticatedPage.html) ?? publicationNameHint ?? site.siteCode.toUpperCase(),
    submissions: discovery.submissions,
    scanSummary: discovery.scanSummary,
    message: discovery.submissions.length
      ? `ScholarOne Author account connected and ${discovery.submissions.length} submitted manuscript${discovery.submissions.length === 1 ? "" : "s"} found.`
      : `ScholarOne Author account connected, but no Submitted Manuscripts rows were recognized. ${discovery.scanSummary}`,
  };
}

export async function discoverScholarOneAccountSubmissions(
  session: ScholarOneSession,
  fetchImpl: FetchLike = fetch,
): Promise<{ session: ScholarOneSession; publicationName: string; submissions: ScholarOneSubmissionCandidate[]; scanSummary: string }> {
  const site = { origin: session.origin, siteCode: session.siteCode, baseUrl: `${session.origin}/${session.siteCode}` };
  const jar: CookieJar = new Map(Object.entries(session.cookies));
  const landing = await requestScholarOne(new URL(site.baseUrl), { method: "GET" }, jar, site, fetchImpl);
  if (!isAuthenticatedScholarOnePage(landing.html)) {
    throw new TrackingUnavailableError("The ScholarOne session has expired. Reconnect the journal account.", "AUTH_REQUIRED", false);
  }
  const discovery = await discoverFromAuthenticatedPage(landing, jar, site, fetchImpl);
  return {
    session: { ...session, cookies: Object.fromEntries(jar), verifiedAt: new Date().toISOString() },
    publicationName: extractPublicationName(landing.html) ?? site.siteCode.toUpperCase(),
    submissions: discovery.submissions,
    scanSummary: discovery.scanSummary,
  };
}

async function discoverFromAuthenticatedPage(
  initial: ScholarOnePage,
  jar: CookieJar,
  site: { origin: string; siteCode: string; baseUrl: string },
  fetchImpl: FetchLike,
): Promise<{ submissions: ScholarOneSubmissionCandidate[]; scanSummary: string }> {
  const pages: Array<{ label: string; page: ScholarOnePage }> = [{ label: "Authenticated landing page", page: initial }];
  let working = initial;
  const authorLink = findSameSiteLink(initial.html, new URL(initial.url), /author\s+(?:center|centre|dashboard)/i, site);
  if (authorLink && authorLink.toString() !== initial.url) {
    working = await requestScholarOne(authorLink, { method: "GET", headers: { referer: initial.url } }, jar, site, fetchImpl);
    if (!isAuthenticatedScholarOnePage(working.html)) throw new TrackingUnavailableError("ScholarOne returned to sign-in while opening Author Center.", "AUTH_REQUIRED", false);
    pages.push({ label: "Author Center", page: working });
  }

  const folderPatterns = [
    /submitted\s+manuscripts?/i,
    /manuscripts?\s+with\s+(?:a\s+)?decision/i,
    /manuscripts?\s+(?:awaiting|needing)\s+revision/i,
    /submissions?\s+being\s+processed/i,
    /submissions?\s+sent\s+back/i,
    /submissions?\s+waiting/i,
    /incomplete\s+submissions?/i,
    /revised\s+manuscripts?/i,
    /revisions?\s+(?:sent\s+back|waiting|being\s+processed|submitted|declined)/i,
    /declined\s+revisions?/i,
  ];
  const seen = new Set(pages.map(({ page }) => page.url));
  const folderSources = [working];
  for (let sourceIndex = 0; sourceIndex < folderSources.length && pages.length < 20; sourceIndex++) {
    const sourcePage = folderSources[sourceIndex];
    for (const pattern of folderPatterns) {
      const link = findSameSiteLink(sourcePage.html, new URL(sourcePage.url), pattern, site);
      if (!link || seen.has(link.toString()) || pages.length >= 20) continue;
      const page = await requestScholarOne(link, { method: "GET", headers: { referer: sourcePage.url } }, jar, site, fetchImpl);
      if (!isAuthenticatedScholarOnePage(page.html)) throw new TrackingUnavailableError("ScholarOne returned to sign-in while opening an Author submission folder.", "AUTH_REQUIRED", false);
      const label = pattern.source.startsWith("submitted\\s+manuscripts")
        ? "Submitted Manuscripts"
        : pattern.source.includes("decision")
          ? "Manuscripts with Decisions"
          : cleanText(pattern.source.replaceAll("\\s+", " ").replaceAll("?", ""));
      pages.push({ label, page });
      folderSources.push(page);
      seen.add(page.url);
    }
  }

  const found = new Map<string, ScholarOneSubmissionCandidate>();
  for (const { label, page } of pages) {
    for (const candidate of extractScholarOneSubmissions(page.html, page.url, label)) {
      const key = candidate.externalSubmissionId.toLowerCase();
      const existing = found.get(key);
      found.set(key, existing ? mergeScholarOneCandidates(existing, candidate) : candidate);
    }
  }
  return {
    submissions: [...found.values()],
    scanSummary: `${pages.length} authenticated page${pages.length === 1 ? "" : "s"} scanned (${pages.map(({ label }) => label).join(", ")}).`,
  };
}

export function extractScholarOneSubmissions(html: string, pageUrl: string, folder = "Submitted Manuscripts"): ScholarOneSubmissionCandidate[] {
  const rows = html.match(/<tr\b[^>]*>[\s\S]{0,25000}?<\/tr>/gi) ?? [];
  const cells = rows.map((row) => Array.from(row.matchAll(/<(th|td)\b([^>]*)>([\s\S]{0,6000}?)<\/\1>/gi)).map((match) => ({
    text: cleanText(match[3]),
    lines: cleanTextLines(match[3]),
    html: match[3],
    attributes: match[2],
  })));
  const found = new Map<string, ScholarOneSubmissionCandidate>();
  for (let headerIndex = 0; headerIndex < cells.length; headerIndex++) {
    const headers = cells[headerIndex].map((cell) => semanticHeader(cell.text, cell.attributes));
    const idIndex = headers.findIndex(isIdHeader);
    const statusIndex = headers.findIndex(isStatusHeader);
    if (idIndex < 0 || statusIndex < 0) continue;
    const titleIndex = headers.findIndex(isTitleHeader);
    const actionIndex = headers.findIndex((value) => /^action\b/.test(value));
    const createdIndex = headers.findIndex((value) => /^(?:date\s+)?created\b/.test(value));
    const submittedIndex = headers.findIndex(isSubmittedHeader);
    const statusDateIndex = headers.findIndex(isStatusDateHeader);
    for (let rowIndex = headerIndex + 1; rowIndex < Math.min(cells.length, headerIndex + 101); rowIndex++) {
      const row = cells[rowIndex];
      if (row.length <= Math.max(idIndex, statusIndex)) continue;
      const visibleSubmissionId = extractScholarOneId(row[idIndex]?.text ?? "") ?? extractScholarOneId(row.map((cell) => `${cell.text} ${cell.attributes} ${cell.html}`).join(" "));
      if (!visibleSubmissionId) continue;
      const statusDate = statusDateIndex >= 0 ? parseScholarOneDate(row[statusDateIndex]?.text) : null;
      const submittedDate = submittedIndex >= 0 ? parseScholarOneDate(row[submittedIndex]?.text) : null;
      const createdDate = createdIndex >= 0 ? parseScholarOneDate(row[createdIndex]?.text) : null;
      const fallbackStatusDate = statusDate ?? submittedDate ?? createdDate;
      const fallbackStatusDateSource: PlatformStatusDateEvidence = statusDate
        ? "JOURNAL"
        : submittedDate
          ? "SUBMISSION"
          : createdDate
            ? "JOURNAL"
            : "INFERRED";
      const rowIdentityText = row.map((cell) => `${cell.text} ${cell.attributes} ${cell.html}`).join(" ");
      const rowSubmissionIds = extractAllScholarOneIds(rowIdentityText);
      const revisionContext = [visibleSubmissionId, ...rowSubmissionIds].some((value) => scholarOneRevisionNumber(value) > 0);
      const statusHistory = extractScholarOneStatusHistory(
        [
          ...(row[statusIndex]?.lines ?? []),
          ...(actionIndex >= 0 ? row[actionIndex]?.lines ?? [] : []),
        ],
        statusDate,
        fallbackStatusDate,
        fallbackStatusDateSource,
        statusDateIndex >= 0 && /decision/.test(headers[statusDateIndex] ?? ""),
        submittedDate ?? createdDate,
        submittedDate ? "SUBMISSION" : createdDate ? "JOURNAL" : "INFERRED",
        revisionContext,
      );
      // A submission can appear in several ScholarOne Author folders and a
      // single row can include both a prior decision and a later revision
      // action.  The publisher's latest displayed update date determines the
      // current state; DOM/folder order is only a tie-breaker.
      const currentStatus = latestScholarOneStatus(statusHistory);
      if (!currentStatus) continue;
      const externalSubmissionId = canonicalPlatformManuscriptId("scholarone", visibleSubmissionId);
      const aliases = new Set([visibleSubmissionId, externalSubmissionId]);
      for (const candidateId of rowSubmissionIds) {
        if (canonicalPlatformManuscriptId("scholarone", candidateId).toLowerCase() === externalSubmissionId.toLowerCase()) aliases.add(candidateId);
      }
      const title = titleIndex >= 0 ? cleanScholarOneTitle(row[titleIndex]?.text ?? "") : "";
      const rowUrl = row.map((cell) => extractHref(cell.html, new URL(pageUrl))).find(Boolean) ?? pageUrl;
      const candidate: ScholarOneSubmissionCandidate = {
        externalSubmissionId,
        externalSubmissionAliases: [...aliases],
        title: title || `ScholarOne submission ${externalSubmissionId}`,
        initialSubmittedAt: submittedDate,
        statusChangedAt: currentStatus.statusChangedAt,
        statusDateSource: currentStatus.statusDateSource,
        rawStatus: currentStatus.rawStatus,
        normalizedStatus: currentStatus.normalizedStatus,
        confidence: currentStatus.confidence,
        trackingUrl: rowUrl,
        folder,
        statusHistory,
      };
      const key = externalSubmissionId.toLowerCase();
      const existing = found.get(key);
      found.set(key, existing ? mergeScholarOneCandidates(existing, candidate) : candidate);
    }
  }
  return [...found.values()];
}

function mergeScholarOneCandidates(
  left: ScholarOneSubmissionCandidate,
  right: ScholarOneSubmissionCandidate,
): ScholarOneSubmissionCandidate {
  const selected = candidateRecency(right) >= candidateRecency(left) ? right : left;
  const other = selected === right ? left : right;
  const history = new Map<string, ScholarOneSubmissionCandidate["statusHistory"][number]>();
  for (const event of [...left.statusHistory, ...right.statusHistory]) {
    history.set(`${event.rawStatus.toLowerCase()}|${event.statusChangedAt ?? "unknown"}`, event);
  }
  const aliases = [...new Set([...left.externalSubmissionAliases, ...right.externalSubmissionAliases])];
  const latestRevisionSubmissionDate = Math.max(0, ...aliases.map(scholarOneRevisionNumber)) > 0
    ? latestDate(left.initialSubmittedAt, right.initialSubmittedAt)
    : null;
  const mergedHistory = [...history.values()].map((event) => {
    if (event.normalizedStatus !== "REVISION_SUBMITTED" || !latestRevisionSubmissionDate) return event;
    if (event.statusDateSource === "JOURNAL" && event.statusChangedAt) return event;
    return { ...event, statusChangedAt: latestRevisionSubmissionDate, statusDateSource: "SUBMISSION" as const };
  }).sort((a, b) => (a.statusChangedAt ?? "9999").localeCompare(b.statusChangedAt ?? "9999"));
  const selectedHistoryEvent = [...mergedHistory].reverse().find((event) =>
    event.rawStatus.toLowerCase() === selected.rawStatus.toLowerCase()
    || event.normalizedStatus === selected.normalizedStatus);
  return {
    ...selected,
    title: selected.title.startsWith("ScholarOne submission ") && !other.title.startsWith("ScholarOne submission ") ? other.title : selected.title,
    initialSubmittedAt: earliestDate(left.initialSubmittedAt, right.initialSubmittedAt),
    externalSubmissionAliases: aliases,
    statusChangedAt: selectedHistoryEvent?.statusChangedAt ?? selected.statusChangedAt,
    statusDateSource: selectedHistoryEvent?.statusDateSource ?? selected.statusDateSource,
    statusHistory: mergedHistory,
  };
}

function candidateRecency(candidate: ScholarOneSubmissionCandidate): number {
  const submitted = candidate.initialSubmittedAt ? Date.parse(`${candidate.initialSubmittedAt}T12:00:00Z`) : 0;
  const status = candidate.statusChangedAt ? Date.parse(`${candidate.statusChangedAt}T12:00:00Z`) : 0;
  // Do not let an .R1 alias permanently outrank a newer publisher update from
  // another Author folder. ScholarOne's Last Updated / Decisioned date is the
  // authoritative ordering signal for the current row.
  return Math.max(status, submitted);
}

function latestScholarOneStatus(
  history: ScholarOneSubmissionCandidate["statusHistory"],
): ScholarOneSubmissionCandidate["statusHistory"][number] | undefined {
  return history.reduce<ScholarOneSubmissionCandidate["statusHistory"][number] | undefined>((latest, event) => {
    if (!latest) return event;
    const latestAt = latest.statusChangedAt ? Date.parse(`${latest.statusChangedAt}T12:00:00Z`) : 0;
    const eventAt = event.statusChangedAt ? Date.parse(`${event.statusChangedAt}T12:00:00Z`) : 0;
    if (eventAt !== latestAt) return eventAt > latestAt ? event : latest;
    const confidenceRank = { EXACT: 5, HIGH: 4, MEDIUM: 3, LOW: 2, MANUAL: 6 } as const;
    const latestKnown = latest.normalizedStatus !== "UNKNOWN";
    const eventKnown = event.normalizedStatus !== "UNKNOWN";
    if (latestKnown !== eventKnown) return eventKnown ? event : latest;
    return confidenceRank[event.confidence] >= confidenceRank[latest.confidence] ? event : latest;
  }, undefined);
}

function earliestDate(left: string | null, right: string | null): string | null {
  if (!left) return right;
  if (!right) return left;
  return left.localeCompare(right) <= 0 ? left : right;
}

function latestDate(left: string | null, right: string | null): string | null {
  if (!left) return right;
  if (!right) return left;
  return left.localeCompare(right) >= 0 ? left : right;
}

export function parseScholarOneDate(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = cleanText(value).replace(/^(?:on|as\s+of)\s+/i, "");
  const iso = cleaned.match(/\b(19\d{2}|20\d{2})-(0?[1-9]|1[0-2])-([0-3]?\d)\b/);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const months: Record<string, number> = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
  const dayFirst = cleaned.match(/\b([0-3]?\d)[\s-]+([A-Za-z]{3,9})[\s,-]+(19\d{2}|20\d{2})\b/);
  if (dayFirst) return validDate(Number(dayFirst[3]), months[dayFirst[2].toLowerCase()], Number(dayFirst[1]));
  const monthFirst = cleaned.match(/\b([A-Za-z]{3,9})\s+([0-3]?\d)\s*,?\s*(19\d{2}|20\d{2})\b/);
  if (monthFirst) return validDate(Number(monthFirst[3]), months[monthFirst[1].toLowerCase()], Number(monthFirst[2]));
  const numeric = cleaned.match(/\b(0?[1-9]|1[0-2])\/([0-3]?\d)\/(19\d{2}|20\d{2})\b/);
  return numeric ? validDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2])) : null;
}

function validDate(year: number, month: number | undefined, day: number): string | null {
  if (!month || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function extractLoginForm(html: string, baseUrl: URL): { action: URL; usernameField: string; passwordField: string; hiddenFields: URLSearchParams; submitField: { name: string; value: string } | null } | null {
  for (const formMatch of html.matchAll(/<form\b([^>]*)>([\s\S]{0,100000}?)<\/form>/gi)) {
    const formAttributes = formMatch[1];
    const formHtml = formMatch[2];
    const inputs = Array.from(formHtml.matchAll(/<input\b([^>]*)>/gi)).map((match) => parseAttributes(match[1]));
    const password = inputs.find((input) => (input.type ?? "").toLowerCase() === "password" && input.name);
    if (!password?.name) continue;
    const username = inputs.find((input) => input.name && /user|login|email|account/i.test(input.name) && ["", "text", "email"].includes((input.type ?? "").toLowerCase()))
      ?? inputs.find((input) => input.name && ["", "text", "email"].includes((input.type ?? "").toLowerCase()));
    if (!username?.name) continue;
    const actionValue = attribute(formAttributes, "action") || baseUrl.toString();
    let action: URL;
    try { action = new URL(decodeEntities(actionValue), baseUrl); }
    catch { continue; }
    const hiddenFields = new URLSearchParams();
    for (const input of inputs) if ((input.type ?? "").toLowerCase() === "hidden" && input.name) hiddenFields.append(input.name, input.value ?? "");
    const submit = inputs.find((input) => (input.type ?? "").toLowerCase() === "submit" && input.name);
    return { action, usernameField: username.name, passwordField: password.name, hiddenFields, submitField: submit?.name ? { name: submit.name, value: submit.value ?? "Login" } : null };
  }
  return null;
}

function parseAttributes(value: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of value.matchAll(/([\w:-]+)\s*=\s*(?:["']([^"']*)["']|([^\s>]+))/g)) result[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? "");
  return result;
}

function isAuthenticatedScholarOnePage(html: string): boolean {
  const text = cleanText(html).slice(0, 80_000);
  return !/<input\b[^>]*type=["']password["']/i.test(html)
    && /\b(log\s*out|sign\s*out|author\s+(?:center|centre|dashboard)|submitted\s+manuscripts?)\b/i.test(text);
}

function assertNotBrowserChallenge(html: string): void {
  if (/cf-chl-|challenge-platform|Just a moment|Enable JavaScript and cookies to continue/i.test(html)) {
    throw new TrackingUnavailableError("ScholarOne requires browser verification for this journal. Open the journal sign-in page and use manual tracking if the verification cannot be shared.", "BLOCKED", false);
  }
}

async function requestScholarOne(
  initialUrl: URL,
  init: RequestInit,
  jar: CookieJar,
  site: { origin: string; siteCode: string },
  fetchImpl: FetchLike,
): Promise<ScholarOnePage> {
  let url = initialUrl;
  let requestInit = init;
  for (let redirect = 0; redirect <= 5; redirect++) {
    assertSameSite(url, site);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        ...requestInit,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          accept: "text/html,application/xhtml+xml",
          "accept-language": "en-GB,en;q=0.9",
          "cache-control": "no-cache",
          "user-agent": USER_AGENT,
          ...(jar.size ? { cookie: cookieHeader(jar) } : {}),
          ...Object.fromEntries(new Headers(requestInit.headers)),
        },
      });
    } catch (error) {
      throw new TrackingUnavailableError(error instanceof Error && error.name === "AbortError" ? "ScholarOne timed out." : "ScholarOne could not be reached.", "TEMPORARY_FAILURE", true);
    } finally { clearTimeout(timer); }
    collectCookies(response.headers, jar);
    const location = response.headers.get("location");
    if (location && response.status >= 300 && response.status < 400) {
      if (redirect === 5) throw new TrackingUnavailableError("ScholarOne redirected too many times.", "TEMPORARY_FAILURE", true);
      url = new URL(location, url);
      requestInit = { method: "GET", headers: { referer: initialUrl.toString() } };
      continue;
    }
    const html = await boundedText(response);
    if (response.status === 401 || response.status === 403) {
      throw new TrackingUnavailableError("ScholarOne requires browser verification or additional sign-in for this journal.", "BLOCKED", false);
    }
    if (response.status === 429 || response.status >= 500) throw new TrackingUnavailableError("ScholarOne is temporarily unavailable.", "TEMPORARY_FAILURE", true);
    if (!response.ok) throw new TrackingUnavailableError(`ScholarOne returned HTTP ${response.status}.`, "TEMPORARY_FAILURE", true);
    assertNotBrowserChallenge(html);
    return { html, url: url.toString(), status: response.status };
  }
  throw new TrackingUnavailableError("ScholarOne request did not complete.", "TEMPORARY_FAILURE", true);
}

async function boundedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("ScholarOne returned an oversized page.", "BLOCKED", false);
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("ScholarOne returned an oversized page.", "BLOCKED", false);
  return text;
}

function collectCookies(headers: Headers, jar: CookieJar): void {
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const values = getSetCookie ? getSetCookie.call(headers) : splitSetCookie(headers.get("set-cookie"));
  for (const value of values) {
    const first = value.split(";", 1)[0];
    const separator = first.indexOf("=");
    if (separator <= 0) continue;
    const name = first.slice(0, separator).trim();
    const cookieValue = first.slice(separator + 1).trim();
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) continue;
    if (!cookieValue || /max-age=0/i.test(value)) jar.delete(name);
    else jar.set(name, cookieValue);
  }
}

function splitSetCookie(value: string | null): string[] { return value ? value.split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/) : []; }
function cookieHeader(jar: CookieJar): string { return [...jar].map(([name, value]) => `${name}=${value}`).join("; "); }

function assertSameSite(url: URL, site: { origin: string; siteCode: string }): void {
  const parsed = parseScholarOneSite(url);
  if (parsed.origin !== site.origin || parsed.siteCode !== site.siteCode) {
    throw new TrackingUnavailableError("ScholarOne redirected outside the selected journal site.", "BLOCKED", false);
  }
}

function findSameSiteLink(html: string, baseUrl: URL, labelPattern: RegExp, site: { origin: string; siteCode: string }): URL | null {
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]{0,1000}?)<\/a>/gi)) {
    const label = cleanText(match[2]);
    if (!labelPattern.test(label)) continue;
    const href = attribute(match[1], "href") ?? attribute(match[1], "data-href") ?? match[1].match(/(?:location(?:\.href)?|window\.open)\s*\(?\s*["']([^"']+)["']/i)?.[1];
    if (!href || /^(?:javascript:|#)/i.test(href)) continue;
    try {
      const url = new URL(decodeEntities(href), baseUrl);
      assertSameSite(url, site);
      return url;
    } catch { /* Skip customized cross-site navigation. */ }
  }
  return null;
}

function extractHref(html: string, baseUrl: URL): string | null {
  const href = html.match(/<a\b[^>]*href=["']([^"']+)["']/i)?.[1];
  if (!href || /^(?:javascript:|#)/i.test(href)) return null;
  try { return new URL(decodeEntities(href), baseUrl).toString(); }
  catch { return null; }
}

function semanticHeader(text: string, attributes: string): string { return cleanText(`${text} ${attributes}`).replace(/\s+/g, " ").toLowerCase(); }
function isIdHeader(value: string): boolean { return /(?:manuscript|submission|article|paper).*(?:id|number|no\.?|#)|^(?:id|number|no\.?)$/.test(value); }
function isTitleHeader(value: string): boolean { return /(?:manuscript|submission|article|paper)?\s*title/.test(value); }
function isStatusHeader(value: string): boolean { return /^(?:current\s+)?(?:manuscript\s+|submission\s+)?status\b/.test(value) && !/date/.test(value); }
function isSubmittedHeader(value: string): boolean { return /(?:date\s+)?submitted|submission\s+date/.test(value) && !/status/.test(value); }
function isStatusDateHeader(value: string): boolean { return /status.*date|date.*status|last.*updated|decisioned|decision.*date|date.*decision/.test(value); }
function extractScholarOneStatusHistory(
  lines: string[],
  columnStatusDate: string | null,
  fallbackStatusDate: string | null,
  fallbackStatusDateSource: PlatformStatusDateEvidence,
  columnDateIsDecision: boolean,
  submissionFallbackDate: string | null,
  submissionFallbackDateSource: PlatformStatusDateEvidence,
  revisionContext = false,
): ScholarOneSubmissionCandidate["statusHistory"] {
  const entries: ScholarOneSubmissionCandidate["statusHistory"] = [];
  for (const line of lines) {
    if (!line || /^(?:contact\s+journal|adm\s*:.*|view\s+(?:submission|decision\s+letter)|decision\s+letter|create\s+(?:a\s+)?revision|edit\s+submission|delete\s+submission)$/i.test(line)) continue;
    // ScholarOne can append file-retention operations to rows in
    // “Manuscripts with Decisions”. They are useful audit metadata, but they
    // are not editorial workflow states and must not outrank a Reject/Accept
    // decision merely because the files were archived later.
    if (isScholarOneFileArchiveOperation(line) || isScholarOneDeadlineMetadata(line) || isScholarOneRevisionDraftOperation(line)) continue;
    const embeddedDate = parseScholarOneDate(line);
    const rawStatus = line
      .replace(/\s*\((?:[0-3]?\d[-\s]+[A-Za-z]{3,9}[-\s,]+(?:19|20)\d{2}|[A-Za-z]{3,9}\s+[0-3]?\d,?\s+(?:19|20)\d{2})\)\s*$/i, "")
      .replace(/\s*\([A-Za-z][A-Za-z0-9]*(?:[-_/][A-Za-z0-9.]+){1,8}\)\s*$/i, "")
      .trim();
    if (!rawStatus || rawStatus.length > 200) continue;
    const normalization = /^initial\s+checklist$/i.test(rawStatus)
      ? {
          rawStatus,
          normalizedStatus: revisionContext ? "REVISION_SUBMITTED" as const : "TECHNICAL_CHECK" as const,
          confidence: "MEDIUM" as const,
          ruleId: revisionContext ? "scholarone-revision-initial-checklist" : "scholarone-initial-checklist",
        }
      : normalizePublicStatus(rawStatus);
    // Raw publisher wording is evidence even before a normalization rule is
    // known. Keep it as UNKNOWN/LOW instead of dropping the row entirely; the
    // dashboard can display the exact wording and a later rule can improve it.
    const applicableColumnDate = columnDateIsDecision && normalization.normalizedStatus === "REVISION_SUBMITTED"
      ? null
      : columnStatusDate;
    const applicableFallbackDate = columnDateIsDecision && normalization.normalizedStatus === "REVISION_SUBMITTED"
      ? submissionFallbackDate
      : fallbackStatusDate;
    const applicableFallbackSource = columnDateIsDecision && normalization.normalizedStatus === "REVISION_SUBMITTED"
      ? submissionFallbackDateSource
      : fallbackStatusDateSource;
    entries.push({
      rawStatus,
      normalizedStatus: normalization.normalizedStatus,
      confidence: normalization.confidence,
      statusChangedAt: embeddedDate ?? applicableColumnDate ?? applicableFallbackDate,
      statusDateSource: embeddedDate || applicableColumnDate ? "JOURNAL" : applicableFallbackDate ? applicableFallbackSource : "INFERRED",
    });
  }
  const deduplicated = new Map<string, ScholarOneSubmissionCandidate["statusHistory"][number]>();
  for (const entry of entries) {
    // On a submitted revision ScholarOne can display both the Author action
    // and its internal checklist stage for the same dated transition. Keep
    // the explicit author-facing event so one revision does not become two
    // timeline nodes. If the action is absent, Initial Checklist remains a
    // useful revision-submitted observation in its own right.
    if (revisionContext && /^initial\s+checklist$/i.test(entry.rawStatus)
      && entries.some((candidate) => candidate.normalizedStatus === "REVISION_SUBMITTED"
        && !/^initial\s+checklist$/i.test(candidate.rawStatus)
        && candidate.statusChangedAt === entry.statusChangedAt)) continue;
    const key = `${entry.rawStatus.toLowerCase()}|${entry.statusChangedAt ?? "unknown"}`;
    if (!deduplicated.has(key)) deduplicated.set(key, entry);
  }
  return [...deduplicated.values()];
}

function isScholarOneFileArchiveOperation(value: string): boolean {
  const line = cleanText(value);
  return /^(?:files?\s+archived|archiv(?:e|ed|ing)(?:\s+(?:files?))?\s+(?:completed|complete|started|requested)(?:\s+on)?\b)/i.test(line);
}

function isScholarOneDeadlineMetadata(value: string): boolean {
  const line = cleanText(value);
  // ScholarOne places revision deadlines such as “Due on: 21-Sep-2026” in
  // the same row/action area as the editorial decision. The date is useful as
  // a deadline, but the label is not a workflow status and must never outrank
  // the accompanying Major/Minor Revision decision.
  return parseScholarOneDate(line) !== null
    && /^(?:(?:revision|resubmission)\s+)?(?:due(?:\s+on)?|deadline)(?:\s+on)?\s*:?\s*/i.test(line);
}

function isScholarOneRevisionDraftOperation(value: string): boolean {
  // This is an Author Center action/draft indicator, not the editorial
  // decision. The accompanying Major/Minor Revision row remains authoritative.
  return /^(?:a\s+)?revision\s+has\s+been\s+(?:started|created)\b/i.test(cleanText(value));
}

function cleanScholarOneTitle(value: string): string {
  let title = cleanText(value);
  for (let pass = 0; pass < 2; pass += 1) {
    title = title
      .replace(/\s+Files?\s+Archived\s*$/i, "")
      .replace(/\s+View\s+Submission\s*$/i, "")
      .trim();
  }
  return title;
}

function extractScholarOneId(value: string): string | null {
  const decoded = decodeEntities(value);
  const parameter = decoded.match(/(?:manuscript|submission|document)(?:id|number|no)?[=:]\s*([A-Za-z0-9][A-Za-z0-9._/-]{2,100})/i)?.[1];
  const visible = extractAllScholarOneIds(decoded)[0];
  return (parameter ?? visible)?.replace(/[),.;]+$/, "") ?? null;
}

function extractAllScholarOneIds(value: string): string[] {
  const decoded = decodeEntities(value);
  const results = new Set<string>();
  for (const match of decoded.matchAll(/\b(?=[A-Za-z0-9._/-]{3,100}\b)(?=[A-Za-z0-9._/-]*\d)[A-Za-z][A-Za-z0-9.]*(?:[-_/][A-Za-z0-9.]+){1,8}\b/g)) {
    const candidate = match[0].replace(/[),.;]+$/, "");
    if (/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[-_/]\d{4}$/i.test(candidate)) continue;
    results.add(candidate);
  }
  return [...results];
}

function extractPublicationName(html: string): string | null {
  const candidates = [
    html.match(/<h1\b[^>]*>([\s\S]{1,500}?)<\/h1>/i)?.[1],
    html.match(/<title\b[^>]*>([\s\S]{1,500}?)<\/title>/i)?.[1],
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const cleaned = cleanText(candidate).replace(/\s*[-|:]?\s*ScholarOne Manuscripts.*$/i, "").trim();
    if (cleaned && !/^welcome$/i.test(cleaned)) return cleaned.slice(0, 200);
  }
  return null;
}

function maskUsername(username: string): string {
  if (username.length <= 2) return "••";
  if (username.includes("@")) {
    const [local, domain] = username.split("@");
    return `${local.slice(0, 2)}•••@${domain}`;
  }
  return `${username.slice(0, 2)}•••${username.slice(-1)}`;
}

function attribute(value: string, name: string): string | null {
  const match = value.match(new RegExp(`\\b${name}\\s*=\\s*(?:["']([^"']*)["']|([^\\s>]+))`, "i"));
  return match ? decodeEntities(match[1] ?? match[2] ?? "") : null;
}

function decodeEntities(value: string): string {
  return value.replace(/&amp;/gi, "&").replace(/&quot;/gi, "\"").replace(/&#39;|&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&#(\d+);/g, (_match, code: string) => String.fromCharCode(Number(code)));
}

function cleanText(value: string): string { return decodeEntities(value.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim(); }
function cleanTextLines(value: string): string[] {
  const withBreaks = value
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/td|\/th)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(withBreaks).replace(/\u00a0/g, " ").split(/\r?\n/).map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}
