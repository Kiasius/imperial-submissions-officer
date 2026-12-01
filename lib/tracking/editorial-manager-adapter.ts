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

const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 1_048_576;

export type EditorialManagerSession = {
  platform: "editorial-manager";
  origin: string;
  journalCode: string;
  cookies: Record<string, string>;
  usernameHint: string;
  verifiedAt: string;
  expiresAt: string;
};

export type EditorialManagerConnectionResult = {
  session: EditorialManagerSession;
  publicationName: string;
  submissions: EditorialManagerSubmissionCandidate[];
  scanSummary: string;
  message: string;
};

export type EditorialManagerSubmissionCandidate = {
  externalSubmissionId: string;
  externalSubmissionIdSource: "PLATFORM" | "DERIVED";
  title: string;
  initialSubmittedAt: string | null;
  statusChangedAt: string | null;
  rawStatus: string;
  normalizedStatus: SubmissionSnapshot["normalizedStatus"];
  confidence: SubmissionSnapshot["confidence"];
  trackingUrl: string;
  folder: string;
};

export type EditorialManagerInspection = {
  rawStatus: string | null;
  normalizedStatus: SubmissionSnapshot["normalizedStatus"] | null;
  confidence: SubmissionSnapshot["confidence"] | null;
  observedAt: string;
  finalUrl: string;
  pageTitle: string | null;
  externalSubmissionId: string | null;
  statusChangedAt: string | null;
  matchedSubmissionId: boolean;
  sessionRefreshed: boolean;
  session: EditorialManagerSession;
};

export function shouldAutoApplyEditorialManagerStatus(
  inspection: EditorialManagerInspection,
  currentRawStatus: string,
  currentNormalizedStatus: string,
): boolean {
  return Boolean(
    inspection.externalSubmissionId
    && inspection.matchedSubmissionId
    && inspection.rawStatus
    && inspection.normalizedStatus
    && inspection.normalizedStatus !== "UNKNOWN"
    && (inspection.confidence === "EXACT" || inspection.confidence === "HIGH")
    && (inspection.rawStatus !== currentRawStatus || inspection.normalizedStatus !== currentNormalizedStatus),
  );
}

type FetchLike = typeof fetch;
type CookieJar = Map<string, string>;

export type EditorialManagerAuthorFolder = {
  label: string;
  url: URL;
  count: number | null;
  source: "PAGE_LINK" | "KNOWN_ROUTE";
};

type EditorialManagerScanAttempt = {
  label: string;
  count: number | null;
  outcome: "ROWS_FOUND" | "NO_ROWS" | "RETURNED_TO_LOGIN" | "REQUEST_FAILED";
  rowsFound: number;
  pageTitle: string | null;
  columnLabels: string[];
  structure: string;
};

const AUTHOR_FOLDER_DEFINITIONS = [
  { label: "Submissions Being Processed", knownRoute: "auth_pendSubmissions.asp?currentPage=1" },
  { label: "Revisions Being Processed" },
  { label: "Submissions Needing Revision" },
  // Many Editorial Manager themes render this as a JavaScript-only menu
  // action. The publication-scoped route is stable even when no href appears
  // in the captured DOM, so retain it as the same kind of bounded fallback as
  // Submissions Being Processed.
  { label: "Submissions with a Decision", knownRoute: "auth_decSubmissions.asp?currentPage=1" },
  { label: "Submissions Sent Back to Author" },
  { label: "Revisions Sent Back to Author" },
  { label: "Submissions in Production" },
] as const;

export class EditorialManagerAdapter implements SubmissionTrackerAdapter {
  readonly key = "editorial-manager";
  readonly displayName = "Editorial Manager";
  readonly supportLevel = "SUPPORTED" as const;

  async canHandle(url: URL): Promise<AdapterDetection> {
    try {
      const site = parseEditorialManagerSite(url);
      return { canHandle: true, confidence: "HIGH", platformKey: this.key, reason: `Editorial Manager publication ${site.journalCode}.` };
    } catch {
      return { canHandle: false, confidence: "HIGH", reason: "Not an approved Editorial Manager publication URL." };
    }
  }

  async authenticate(context: AdapterContext): Promise<AuthenticationResult> {
    return {
      authenticated: Boolean(context.credentialReference),
      requiresUserAction: context.credentialReference ? undefined : "SIGN_IN",
      message: context.credentialReference ? "An encrypted Editorial Manager session is available." : "Connect an Editorial Manager author account.",
    };
  }

  async fetchSubmission(): Promise<SubmissionSnapshot> {
    throw new TrackingUnavailableError("Use the authenticated Editorial Manager tracking workflow.", "UNSUPPORTED", false);
  }

  async fetchStatus(context: AdapterContext): Promise<SubmissionSnapshot> {
    void context;
    throw new TrackingUnavailableError("The server must resolve the encrypted session before an Editorial Manager check.", "AUTH_REQUIRED", false);
  }

  async fetchDeadlines(): Promise<DeadlineSnapshot[]> { return []; }
  async fetchMessages(): Promise<MessageSnapshot[]> { return []; }
  normalizeStatus(rawStatus: string): NormalizationResult { return normalizePublicStatus(rawStatus); }
  async healthCheck(): Promise<AdapterHealth> { return { healthy: true, checkedAt: new Date(), message: "Editorial Manager publication login flow is configured for live verification." }; }
}

export async function connectEditorialManagerAccount(
  loginUrl: string,
  username: string,
  password: string,
  fetchImpl: FetchLike = fetch,
): Promise<EditorialManagerConnectionResult> {
  if (!username.trim() || !password) throw new Error("Editorial Manager username and password are required.");
  const site = parseEditorialManagerSite(new URL(loginUrl));
  const jar: CookieJar = new Map();
  const loginPageUrl = new URL(`/${site.journalCode}/login.ashx`, site.origin);
  const loginPage = await requestEditorialManager(loginPageUrl, { method: "GET" }, jar, site, fetchImpl);

  if (!/name=["']username["']/i.test(loginPage.html) || !/name=["']password["']/i.test(loginPage.html)) {
    if (/hdnSsoLoginEnabled[\s\S]{0,120}value=["']True["']/i.test(loginPage.html)) {
      throw new TrackingUnavailableError("This publication requires single sign-on. Password verification is not available.", "AUTH_REQUIRED", false);
    }
    throw new TrackingUnavailableError("The Editorial Manager login form could not be verified safely.", "TEMPORARY_FAILURE", true);
  }

  const body = new URLSearchParams({
    username: username.trim(),
    password,
    role: "author",
    ignoreWarning: "0",
    orcid: "",
    orcidAuthenticated: "0",
    orcidLogin: "0",
    initiateAscoLogin: "False",
  });
  const actionUrl = new URL(`/${site.journalCode}/LoginAction.ashx`, site.origin);
  const loginResult = await requestEditorialManager(actionUrl, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      origin: site.origin,
      referer: loginPageUrl.toString(),
    },
    body: body.toString(),
  }, jar, site, fetchImpl);

  const verificationUrl = new URL(`/${site.journalCode}/default2.aspx`, site.origin);
  const verification = isAuthenticatedEditorialManagerPage(loginResult.html)
    ? loginResult
    : await requestEditorialManager(verificationUrl, { method: "GET" }, jar, site, fetchImpl);

  if (!isAuthenticatedEditorialManagerPage(verification.html)) {
    if (isLoginPage(verification.html) || /loginError|invalid.{0,40}(username|password)|unable to log in/i.test(loginResult.html)) {
      throw new TrackingUnavailableError("Editorial Manager rejected the username or password.", "AUTH_REQUIRED", false);
    }
    throw new TrackingUnavailableError("Editorial Manager did not provide a verifiable author session. No credential was saved.", "TEMPORARY_FAILURE", true);
  }

  const discovery = await discoverEditorialManagerSubmissionsFromMainMenu(verification, jar, site, fetchImpl);
  const submissions = discovery.submissions;
  const scanSummary = formatEditorialManagerScanSummary(discovery.foldersDetected, discovery.attempts);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 12 * 60 * 60_000);
  const session: EditorialManagerSession = {
    platform: "editorial-manager",
    origin: site.origin,
    journalCode: site.journalCode,
    cookies: Object.fromEntries(jar),
    usernameHint: maskUsername(username.trim()),
    verifiedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
  return {
    session,
    publicationName: extractPublicationName(verification.html) ?? extractPublicationName(loginPage.html) ?? site.journalCode.toUpperCase(),
    submissions,
    scanSummary,
    message: submissions.length
      ? `Editorial Manager author account connected and ${submissions.length} submission${submissions.length === 1 ? "" : "s"} found.`
      : `Editorial Manager author account connected, but no submission rows were recognized. ${scanSummary}`,
  };
}

export function extractEditorialManagerSubmissions(html: string, trackingUrl: string, folder: string): EditorialManagerSubmissionCandidate[] {
  const discovered = new Map<string, EditorialManagerSubmissionCandidate>();
  const globalRows = extractInnermostTableRows(html).map(extractCellDetails).filter((row) => row.length > 0);
  collectCandidatesFromRows(globalRows, trackingUrl, folder, discovered);

  // Some Editorial Manager themes render a row as labelled cards instead of a
  // conventional table. The attributes retain the column meaning, so use them
  // when no shared header row is present.
  for (const row of globalRows) {
    const idCell = row.find((cell) => isIdHeader(cell.label) || /(?:manuscript|submission|article).*(?:number|no\.?|#|id)/i.test(cell.attributes));
    const statusCell = row.find((cell) => isStatusHeader(cell.label) || /(?:current|submission)[-_\s]*(?:status)/i.test(cell.attributes));
    const titleCell = row.find((cell) => isTitleHeader(cell.label) || /(?:manuscript|submission|article)[-_\s]*title/i.test(cell.attributes));
    const submittedCell = row.find((cell) => isSubmittedDateHeader(cell.label) || /(?:initial[-_\s]*)?date[-_\s]*submitted/i.test(cell.attributes));
    const statusDateCell = row.find((cell) => isStatusDateHeader(cell.label) || /status[-_\s]*date/i.test(cell.attributes));
    addEditorialManagerCandidate(
      discovered,
      idCell?.text,
      titleCell?.text,
      statusCell?.text,
      trackingUrl,
      folder,
      undefined,
      submittedCell?.text,
      statusDateCell?.text,
    );
  }
  return [...discovered.values()];
}

function extractInnermostTableRows(html: string): string[] {
  const rows: Array<{ start: number; html: string }> = [];
  const stack: Array<{ start: number; hasNestedRow: boolean }> = [];
  for (const match of html.matchAll(/<\/?tr\b[^>]*>/gi)) {
    const tag = match[0];
    const index = match.index ?? 0;
    if (!/^<\/tr/i.test(tag)) {
      if (stack.length) stack[stack.length - 1].hasNestedRow = true;
      stack.push({ start: index, hasNestedRow: false });
      continue;
    }
    const row = stack.pop();
    if (!row || row.hasNestedRow) continue;
    rows.push({ start: row.start, html: html.slice(row.start, index + tag.length) });
  }
  return rows.sort((left, right) => left.start - right.start).map((row) => row.html);
}

function collectCandidatesFromRows(
  rows: ExtractedCell[][],
  trackingUrl: string,
  folder: string,
  discovered: Map<string, EditorialManagerSubmissionCandidate>,
): void {
  for (let headerRowIndex = 0; headerRowIndex < rows.length; headerRowIndex++) {
    const headers = rows[headerRowIndex].map(semanticCellHeader);
    const idIndex = headers.findIndex(isIdHeader);
    const statusIndex = headers.findIndex(isStatusHeader);
    if (idIndex < 0 || statusIndex < 0) continue;
    const titleIndex = headers.findIndex(isTitleHeader);
    const submittedIndex = headers.findIndex(isSubmittedDateHeader);
    const statusDateIndex = headers.findIndex(isStatusDateHeader);
    for (let rowIndex = headerRowIndex + 1; rowIndex < Math.min(rows.length, headerRowIndex + 101); rowIndex++) {
      const cells = rows[rowIndex];
      if (cells.some((cell) => isIdHeader(cell.text)) && cells.some((cell) => isStatusHeader(cell.text))) break;
      if (cells.length <= Math.max(idIndex, statusIndex)) continue;
      addEditorialManagerCandidate(
        discovered,
        extractExternalIdFromCell(cells[idIndex]) ?? extractExternalIdFromRow(cells),
        titleIndex >= 0 ? cells[titleIndex]?.text : undefined,
        cells[statusIndex]?.text,
        trackingUrl,
        folder,
        [titleIndex >= 0 ? cells[titleIndex]?.text : "", submittedIndex >= 0 ? cells[submittedIndex]?.text : ""].filter(Boolean).join("|"),
        submittedIndex >= 0 ? cells[submittedIndex]?.text : undefined,
        statusDateIndex >= 0 ? cells[statusDateIndex]?.text : undefined,
      );
    }
  }
}

function addEditorialManagerCandidate(
  discovered: Map<string, EditorialManagerSubmissionCandidate>,
  externalIdValue: string | undefined,
  titleValue: string | undefined,
  statusValue: string | undefined,
  trackingUrl: string,
  folder: string,
  derivedIdentitySeed?: string,
  initialSubmittedAtValue?: string,
  statusChangedAtValue?: string,
): void {
  const platformSubmissionId = extractExternalSubmissionId(externalIdValue ?? "");
  const externalSubmissionId = platformSubmissionId ?? (derivedIdentitySeed ? createDerivedEditorialManagerId(trackingUrl, derivedIdentitySeed) : undefined);
  const rawStatus = statusValue?.trim();
  if (!externalSubmissionId || !rawStatus || externalSubmissionId.length > 200 || rawStatus.length > 160) return;
  if (!/[0-9]/.test(externalSubmissionId)) return;
  const normalized = normalizePublicStatus(rawStatus);
  const title = titleValue?.trim();
  discovered.set(externalSubmissionId.toLowerCase(), {
    externalSubmissionId,
    externalSubmissionIdSource: platformSubmissionId ? "PLATFORM" : "DERIVED",
    title: title && title.length <= 500 ? title : externalSubmissionId,
    initialSubmittedAt: parseEditorialManagerDate(initialSubmittedAtValue ?? ""),
    statusChangedAt: parseEditorialManagerDate(statusChangedAtValue ?? ""),
    rawStatus,
    normalizedStatus: normalized.normalizedStatus,
    confidence: normalized.confidence === "EXACT" ? "HIGH" : normalized.confidence,
    trackingUrl,
    folder,
  });
}

function createDerivedEditorialManagerId(trackingUrl: string, seed: string): string {
  const seedParts = seed.split("|");
  const possibleDate = seedParts.at(-1) ?? "";
  const normalizedDate = parseEditorialManagerDate(possibleDate);
  if (normalizedDate) seedParts[seedParts.length - 1] = normalizedDate;
  let identityNamespace = trackingUrl;
  let journalCode = "EM";
  try {
    const site = parseEditorialManagerSite(new URL(trackingUrl));
    journalCode = site.journalCode.toUpperCase();
    identityNamespace = `${site.origin}/${site.journalCode.toLowerCase()}`;
  } catch { /* The caller already validated the page URL; retain the URL fallback. */ }
  let hash = 0x811c9dc5;
  for (const character of `${identityNamespace}|${cleanText(seedParts.join("|")).toLowerCase()}`) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `EM-${journalCode}-AUTO-${hash.toString(16).toUpperCase().padStart(8, "0")}`;
}

function isIdHeader(value: string): boolean {
  return /(?:manuscript|submission|article).*(?:number|no\.?|#|id)|^(?:number|no\.?|id)$/i.test(cleanText(value));
}

function isStatusHeader(value: string): boolean {
  const normalized = cleanText(value);
  return (/\b(?:current\s+|submission\s+)?status\b/i.test(normalized)
    || /^(?:decision|decision\s+term|final\s+disposition)$/i.test(normalized))
    && !isStatusDateHeader(normalized);
}

function isTitleHeader(value: string): boolean {
  return /\b(?:manuscript|submission|article)?\s*title\b/i.test(cleanText(value));
}

function isSubmittedDateHeader(value: string): boolean {
  return /\b(?:initial\s+)?date\s+submitted\b/i.test(cleanText(value));
}

function isStatusDateHeader(value: string): boolean {
  return /\bstatus\s+date\b|\bdecision\s+date\b|\bdate\s+decisioned\b|^decisioned$/i.test(cleanText(value));
}

export function parseEditorialManagerDate(value: string): string | null {
  const normalized = cleanText(value).replace(/\b(?:at|on)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  const monthNames: Record<string, number> = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9,
    sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };
  let year: number;
  let month: number;
  let day: number;
  let match = normalized.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = normalized.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})\s*,?\s*(\d{4})\b/);
    if (match) {
      day = Number(match[1]); month = monthNames[match[2].toLowerCase()] ?? 0; year = Number(match[3]);
    } else {
      match = normalized.match(/\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})\b/i);
      if (match) {
        month = monthNames[match[1].toLowerCase()] ?? 0; day = Number(match[2]); year = Number(match[3]);
      } else {
        match = normalized.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
        if (!match) return null;
        const first = Number(match[1]);
        const second = Number(match[2]);
        year = Number(match[3]);
        // Editorial Manager's English pages commonly use month/day/year. If
        // either component makes the order unambiguous, honour that instead.
        [month, day] = first > 12 ? [second, first] : second > 12 ? [first, second] : [first, second];
      }
    }
  }
  if (!isValidCalendarDate(year, month, day)) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function semanticCellHeader(cell: ExtractedCell): string {
  return [cell.text, cell.label, cell.attributes].filter(Boolean).join(" ");
}

function extractExternalSubmissionId(value: string): string | undefined {
  const normalized = cleanText(value);
  if (!normalized || normalized.length > 500) return undefined;
  const commonId = normalized.match(/\b[A-Z][A-Z0-9]{1,14}(?:-[A-Z0-9]{1,18}){1,6}\b/i)?.[0];
  if (commonId && /\d/.test(commonId)) return commonId;
  if (normalized.length <= 200 && /\d/.test(normalized)) return normalized;
  return undefined;
}

async function discoverEditorialManagerSubmissionsFromMainMenu(
  mainMenu: { html: string; url: string },
  jar: CookieJar,
  site: { origin: string; journalCode: string },
  fetchImpl: FetchLike,
): Promise<{ submissions: EditorialManagerSubmissionCandidate[]; foldersDetected: EditorialManagerAuthorFolder[]; attempts: EditorialManagerScanAttempt[] }> {
  const discovered = new Map<string, EditorialManagerSubmissionCandidate>();
  const attempts: EditorialManagerScanAttempt[] = [];
  for (const candidate of extractEditorialManagerSubmissions(mainMenu.html, mainMenu.url, "Author Main Menu")) {
    discovered.set(candidate.externalSubmissionId.toLowerCase(), candidate);
  }
  const folders = identifyEditorialManagerAuthorFolders(mainMenu.html, mainMenu.url, site).slice(0, 8);
  for (const folder of folders) {
    try {
      const page = await requestEditorialManager(folder.url, { method: "GET" }, jar, site, fetchImpl);
      if (isLoginPage(page.html) && !isAuthenticatedEditorialManagerPage(page.html)) {
        attempts.push({ label: folder.label, count: folder.count, outcome: "RETURNED_TO_LOGIN", rowsFound: 0, pageTitle: extractTitle(page.html), columnLabels: extractEditorialManagerColumnLabels(page.html), structure: extractEditorialManagerStructureFingerprint(page.html) });
        continue;
      }
      const candidates = extractEditorialManagerSubmissions(page.html, page.url, folder.label);
      attempts.push({
        label: folder.label,
        count: folder.count,
        outcome: candidates.length ? "ROWS_FOUND" : "NO_ROWS",
        rowsFound: candidates.length,
        pageTitle: extractTitle(page.html),
        columnLabels: extractEditorialManagerColumnLabels(page.html),
        structure: extractEditorialManagerStructureFingerprint(page.html),
      });
      for (const candidate of candidates) {
        discovered.set(candidate.externalSubmissionId.toLowerCase(), candidate);
      }
    } catch {
      attempts.push({ label: folder.label, count: folder.count, outcome: "REQUEST_FAILED", rowsFound: 0, pageTitle: null, columnLabels: [], structure: "request failed before a page structure was available" });
    }
  }
  return { submissions: [...discovered.values()], foldersDetected: folders, attempts };
}

function extractEditorialManagerColumnLabels(html: string): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
    const attributes = cleanAttribute(match[1] ?? "");
    const text = cleanText(match[2] ?? "");
    const looksLikeHeader = /^th$/i.test(match[0].slice(1, 3))
      || /(?:head|column|label)/i.test(attributes)
      || isIdHeader(text)
      || isTitleHeader(text)
      || isStatusHeader(text);
    if (!looksLikeHeader || !text || text.length > 80) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    labels.push(text);
    if (labels.length === 8) break;
  }
  return labels;
}

function extractEditorialManagerStructureFingerprint(html: string): string {
  const rows = extractInnermostTableRows(html).map(extractCellDetails).filter((row) => row.length > 0);
  const rowShapes = rows.slice(0, 8).map((row) => row.map((cell) => {
    const semantic = semanticCellHeader(cell);
    if (isIdHeader(semantic)) return "I";
    if (isTitleHeader(semantic)) return "T";
    if (isStatusHeader(semantic)) return "S";
    if (!cell.text) return "_";
    if (/\d/.test(cell.text)) return "D";
    return "V";
  }).join("")).join("/");
  const visibleText = cleanText(html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " "));
  const idLikeValues = new Set((visibleText.match(/\b[A-Z][A-Z0-9]{1,14}(?:-[A-Z0-9]{1,18}){1,6}\b/gi) ?? []).filter((value) => /\d/.test(value)));
  const iframeCount = (html.match(/<iframe\b/gi) ?? []).length;
  const dynamicMarker = /(?:DataTable|ajax|XMLHttpRequest|fetch\s*\(|gridview|submissionGrid)/i.test(html) ? "yes" : "no";
  return `${rows.length} table row${rows.length === 1 ? "" : "s"}; row shapes ${rowShapes || "none"}; ${idLikeValues.size} ID-like value${idLikeValues.size === 1 ? "" : "s"}; ${iframeCount} iframe${iframeCount === 1 ? "" : "s"}; dynamic-grid marker ${dynamicMarker}`;
}

function formatEditorialManagerScanSummary(folders: EditorialManagerAuthorFolder[], attempts: EditorialManagerScanAttempt[]): string {
  if (!folders.length) return "Scan detail: no non-empty Author folder link or known Editorial Manager folder route was detected on the Main Menu.";
  const details = attempts.map((attempt) => {
    const count = attempt.count === null ? "count unknown" : `menu count ${attempt.count}`;
    if (attempt.outcome === "ROWS_FOUND") return `${attempt.label} (${count}): ${attempt.rowsFound} row${attempt.rowsFound === 1 ? "" : "s"} recognized`;
    if (attempt.outcome === "RETURNED_TO_LOGIN") return `${attempt.label} (${count}): journal returned to the sign-in page`;
    if (attempt.outcome === "REQUEST_FAILED") return `${attempt.label} (${count}): folder request failed`;
    const columns = attempt.columnLabels.length ? `; visible columns: ${attempt.columnLabels.join(", ")}` : "; no recognizable column labels";
    const title = attempt.pageTitle ? `; page: ${attempt.pageTitle}` : "";
    return `${attempt.label} (${count}): page loaded but 0 rows recognized${columns}${title}; structure: ${attempt.structure}`;
  });
  return `Scan detail: ${details.join(" | ") || `${folders.length} folder${folders.length === 1 ? "" : "s"} detected but none could be opened`}.`;
}

export function identifyEditorialManagerAuthorFolders(
  html: string,
  baseUrl: string,
  site: { origin: string; journalCode: string },
): EditorialManagerAuthorFolder[] {
  const links: EditorialManagerAuthorFolder[] = [];
  const seen = new Set<string>();
  const pageText = cleanText(html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " "));
  const counts = new Map<string, number | null>();
  for (const definition of AUTHOR_FOLDER_DEFINITIONS) {
    const pattern = new RegExp(`${escapeRegExp(definition.label)}\\s*\\((\\d+)\\)`, "i");
    const countMatch = pageText.match(pattern);
    counts.set(definition.label, countMatch ? Number(countMatch[1]) : null);
  }

  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const anchorText = cleanText(match[2] ?? "");
    const definition = AUTHOR_FOLDER_DEFINITIONS.find((item) => anchorText.toLowerCase().includes(item.label.toLowerCase()));
    if (!definition) continue;
    const count = counts.get(definition.label) ?? null;
    if (count === 0) continue;
    const rawHref = cleanAttribute(match[1] ?? "");
    const embeddedPath = rawHref.match(/["']([^"']+\.(?:aspx|asp|ashx)(?:\?[^"']*)?)["']/i)?.[1];
    const href = rawHref.startsWith("javascript:") ? embeddedPath : rawHref;
    if (!href) continue;
    let url: URL;
    try { url = new URL(href, baseUrl); }
    catch { continue; }
    try { assertSamePublication(url, site); }
    catch { continue; }
    if (seen.has(url.toString())) continue;
    seen.add(url.toString());
    links.push({ label: definition.label, url, count, source: "PAGE_LINK" });
  }

  // Editorial Manager exposes this Author folder at the same server-rendered
  // route inside each publication. Keep the publication boundary and only add
  // it when the folder is not explicitly empty. This also covers landing pages
  // and JavaScript-only Main Menu links.
  for (const definition of AUTHOR_FOLDER_DEFINITIONS) {
    if (!("knownRoute" in definition) || !definition.knownRoute) continue;
    const count = counts.get(definition.label) ?? null;
    // A publication can return an authenticated landing/role page from default2.aspx
    // instead of the Author Main Menu even though the Author folder session is
    // ready. The user-confirmed folder route is therefore probed directly when
    // its count is unknown; an explicit zero on a real menu still suppresses it.
    if (count === 0) continue;
    const url = new URL(`/${site.journalCode}/${definition.knownRoute}`, site.origin);
    if (seen.has(url.toString())) continue;
    seen.add(url.toString());
    links.push({ label: definition.label, url, count, source: "KNOWN_ROUTE" });
  }
  return links;
}

type ExtractedCell = { text: string; label: string; attributes: string; machineValues: string[] };

function extractCellDetails(rowHtml: string): ExtractedCell[] {
  return [...rowHtml.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)].map((match) => {
    const attributes = cleanAttribute(match[1] ?? "");
    const innerMarkup = match[2] ?? "";
    const label = cleanAttribute(attributes.match(/(?:data-label|aria-label|headers)=["']([^"']+)["']/i)?.[1] ?? "");
    const machineValues = [...`${attributes} ${innerMarkup}`.matchAll(/\b(?:value|data-value|data-order|data-search|title|aria-label|href)=["']([^"']+)["']/gi)]
      .map((valueMatch) => decodeMachineValue(valueMatch[1] ?? ""))
      .filter(Boolean)
      .slice(0, 20);
    return { text: cleanText(innerMarkup), label, attributes, machineValues };
  });
}

function decodeMachineValue(value: string): string {
  const cleaned = cleanAttribute(value);
  try { return decodeURIComponent(cleaned.replace(/\+/g, " ")); }
  catch { return cleaned; }
}

function extractExternalIdFromCell(cell: ExtractedCell | undefined): string | undefined {
  if (!cell) return undefined;
  return extractExternalSubmissionId(cell.text)
    ?? cell.machineValues.map(extractStrictExternalSubmissionId).find((value): value is string => Boolean(value));
}

function extractExternalIdFromRow(cells: ExtractedCell[]): string | undefined {
  return cells.flatMap((cell) => cell.machineValues).map(extractStrictExternalSubmissionId).find((value): value is string => Boolean(value));
}

function extractStrictExternalSubmissionId(value: string): string | undefined {
  const normalized = cleanText(value);
  const commonId = normalized.match(/\b[A-Z][A-Z0-9]{1,14}(?:-[A-Z0-9]{1,18}){1,6}\b/i)?.[0];
  return commonId && /\d/.test(commonId) ? commonId : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanAttribute(value: string): string {
  return value.replace(/&amp;/gi, "&").replace(/&#39;/gi, "'").replace(/&quot;/gi, "\"").trim();
}

export async function inspectEditorialManagerSubmission(
  session: EditorialManagerSession,
  trackingUrl: string,
  externalSubmissionId?: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<EditorialManagerInspection> {
  const site = parseEditorialManagerSite(new URL(trackingUrl));
  if (site.origin !== session.origin || site.journalCode !== session.journalCode) {
    throw new TrackingUnavailableError("The selected account belongs to a different Editorial Manager publication.", "AUTH_REQUIRED", false);
  }
  const jar: CookieJar = new Map(Object.entries(session.cookies));
  const response = await requestEditorialManager(new URL(trackingUrl), { method: "GET" }, jar, site, fetchImpl);
  if (isLoginPage(response.html) && !isAuthenticatedEditorialManagerPage(response.html)) {
    throw new TrackingUnavailableError("The Editorial Manager session has expired. Reconnect the account.", "AUTH_REQUIRED", false);
  }
  const listedCandidate = externalSubmissionId
    ? extractEditorialManagerSubmissions(response.html, response.url, "Tracked Author folder")
      .find((candidate) => candidate.externalSubmissionId.toLowerCase() === externalSubmissionId.toLowerCase())
    : undefined;
  const rawStatus = listedCandidate?.rawStatus ?? extractEditorialManagerStatus(response.html, externalSubmissionId ?? undefined);
  const normalized = listedCandidate
    ? { normalizedStatus: listedCandidate.normalizedStatus, confidence: listedCandidate.confidence }
    : rawStatus ? normalizePublicStatus(rawStatus) : null;
  const matchedSubmissionId = Boolean(
    listedCandidate
    || (externalSubmissionId && response.html.toLowerCase().includes(externalSubmissionId.toLowerCase())),
  );
  return {
    rawStatus,
    normalizedStatus: normalized?.normalizedStatus ?? null,
    confidence: listedCandidate?.confidence ?? (normalized ? (normalized.confidence === "EXACT" ? "HIGH" : normalized.confidence) : null),
    observedAt: new Date().toISOString(),
    finalUrl: response.url,
    pageTitle: extractTitle(response.html),
    externalSubmissionId: externalSubmissionId ?? null,
    statusChangedAt: listedCandidate?.statusChangedAt ?? null,
    matchedSubmissionId,
    sessionRefreshed: Object.keys(Object.fromEntries(jar)).some((name) => session.cookies[name] !== jar.get(name)),
    session: { ...session, cookies: Object.fromEntries(jar), verifiedAt: new Date().toISOString() },
  };
}

export async function discoverEditorialManagerAccountSubmissions(
  session: EditorialManagerSession,
  fetchImpl: FetchLike = fetch,
): Promise<{ session: EditorialManagerSession; publicationName: string; submissions: EditorialManagerSubmissionCandidate[]; scanSummary: string }> {
  const site = { origin: session.origin, journalCode: session.journalCode };
  const jar: CookieJar = new Map(Object.entries(session.cookies));
  const mainMenuUrl = new URL(`/${site.journalCode}/default2.aspx`, site.origin);
  const mainMenu = await requestEditorialManager(mainMenuUrl, { method: "GET" }, jar, site, fetchImpl);
  if (isLoginPage(mainMenu.html) && !isAuthenticatedEditorialManagerPage(mainMenu.html)) {
    throw new TrackingUnavailableError("The Editorial Manager session has expired. Reconnect the account.", "AUTH_REQUIRED", false);
  }
  const discovery = await discoverEditorialManagerSubmissionsFromMainMenu(mainMenu, jar, site, fetchImpl);
  return {
    session: { ...session, cookies: Object.fromEntries(jar), verifiedAt: new Date().toISOString() },
    publicationName: extractPublicationName(mainMenu.html) ?? site.journalCode.toUpperCase(),
    submissions: discovery.submissions,
    scanSummary: formatEditorialManagerScanSummary(discovery.foldersDetected, discovery.attempts),
  };
}

export function parseEditorialManagerSite(url: URL): { origin: string; journalCode: string } {
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    throw new Error("Editorial Manager URLs must use standard HTTPS without embedded credentials.");
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname !== "editorialmanager.com" && !hostname.endsWith(".editorialmanager.com")) {
    throw new Error("Only editorialmanager.com publication URLs are accepted.");
  }
  const journalCode = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
  if (!journalCode || !/^[a-z0-9-]{2,30}$/.test(journalCode)) throw new Error("The Editorial Manager publication code is missing or invalid.");
  return { origin: url.origin, journalCode };
}

export function extractEditorialManagerStatus(html: string, externalSubmissionId?: string): string | null {
  const searchArea = externalSubmissionId
    ? windowAfter(html, externalSubmissionId, 6_000)
    : html;
  const patterns = [
    /(?:Current\s+Status|Submission\s+Status|Status)\s*<\/[^>]+>\s*<[^>]+>\s*([^<]{2,160})</i,
    /(?:Current\s+Status|Submission\s+Status|Status)\s*[:-]\s*<[^>]*>\s*([^<]{2,160})</i,
    /(?:Current\s+Status|Submission\s+Status|Status)\s*[:-]\s*([^<\r\n]{2,160})/i,
  ];
  for (const pattern of patterns) {
    const match = searchArea.match(pattern);
    const candidate = match?.[1] ? cleanText(match[1]) : "";
    if (candidate && candidate.length <= 120 && normalizePublicStatus(candidate).normalizedStatus !== "UNKNOWN") return candidate;
  }
  const knownStatus = searchArea.match(/\b(Required Reviews Completed|Decision in Process|Decision Pending|Under Review|Reviewer Invited|With Editor|Editor Assigned|Technical Check|Revision Required|Minor Revision|Major Revision|Revision Submitted|Accept(?:ed)?|Reject(?:ed)?|Submitted)\b/i)?.[1];
  return knownStatus ? cleanText(knownStatus) : null;
}

function isAuthenticatedEditorialManagerPage(html: string): boolean {
  return /id=["']loggedOutUserDiv["'][^>]*style=["'][^"']*display\s*:\s*none/i.test(html)
    || /id=["']authorizedCount["'][^>]*value=["'][1-9]\d*["']/i.test(html)
    || /(?:id=["']Logout["']|>\s*Log\s*Out\s*<)/i.test(html) && !/name=["']password["']/i.test(html);
}

function isLoginPage(html: string): boolean {
  return /name=["']loginForm["']/i.test(html) && /name=["']password["']/i.test(html);
}

async function requestEditorialManager(
  initialUrl: URL,
  init: RequestInit,
  jar: CookieJar,
  site: { origin: string; journalCode: string },
  fetchImpl: FetchLike,
): Promise<{ html: string; url: string; status: number }> {
  let url = initialUrl;
  let requestInit = init;
  for (let redirect = 0; redirect <= 5; redirect++) {
    assertSamePublication(url, site);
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
      throw new TrackingUnavailableError(error instanceof Error && error.name === "AbortError" ? "Editorial Manager timed out." : "Editorial Manager could not be reached.", "TEMPORARY_FAILURE", true);
    } finally { clearTimeout(timer); }
    collectCookies(response.headers, jar);
    const location = response.headers.get("location");
    if (location && response.status >= 300 && response.status < 400) {
      if (redirect === 5) throw new TrackingUnavailableError("Editorial Manager redirected too many times.", "TEMPORARY_FAILURE", true);
      url = new URL(location, url);
      requestInit = { method: "GET", headers: { referer: initialUrl.toString() } };
      continue;
    }
    const html = await boundedText(response);
    if (response.status === 401 || response.status === 403) throw new TrackingUnavailableError("Editorial Manager denied the request or requires additional verification.", "BLOCKED", false);
    if (response.status === 429 || response.status >= 500) throw new TrackingUnavailableError("Editorial Manager is temporarily unavailable.", "TEMPORARY_FAILURE", true);
    if (!response.ok) throw new TrackingUnavailableError(`Editorial Manager returned HTTP ${response.status}.`, "TEMPORARY_FAILURE", true);
    return { html, url: url.toString(), status: response.status };
  }
  throw new TrackingUnavailableError("Editorial Manager request did not complete.", "TEMPORARY_FAILURE", true);
}

async function boundedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("Editorial Manager returned an oversized page.", "BLOCKED", false);
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new TrackingUnavailableError("Editorial Manager returned an oversized page.", "BLOCKED", false);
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

function splitSetCookie(value: string | null): string[] {
  if (!value) return [];
  return value.split(/,(?=\s*[!#$%&'*+.^_`|~0-9A-Za-z-]+=)/);
}

function cookieHeader(jar: CookieJar): string {
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

function assertSamePublication(url: URL, site: { origin: string; journalCode: string }): void {
  const current = parseEditorialManagerSite(url);
  if (current.origin !== site.origin || current.journalCode !== site.journalCode) {
    throw new TrackingUnavailableError("Editorial Manager redirected outside the selected publication.", "BLOCKED", false);
  }
}

function windowAfter(html: string, needle: string, radius: number): string {
  const index = html.toLowerCase().indexOf(needle.toLowerCase());
  return index < 0 ? "" : html.slice(index, Math.min(html.length, index + needle.length + radius));
}

function cleanText(value: string): string {
  return value.replace(/<[^>]+>/g, " ")
    .replace(/&#(x?[0-9a-f]+);?/gi, (_match, code: string) => {
      const numeric = code.toLowerCase().startsWith("x") ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10);
      try { return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : " "; } catch { return " "; }
    })
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&#39;/g, "'").replace(/&quot;/gi, "\"")
    .replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
}

function extractPublicationName(html: string): string | null {
  const match = html.match(/id=["']journalName["'][^>]*>([\s\S]{1,240}?)<\//i);
  return match?.[1] ? cleanText(match[1]) : null;
}

function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]{1,240}?)<\/title>/i);
  return match?.[1] ? cleanText(match[1]) : null;
}

function maskUsername(username: string): string {
  if (username.length <= 2) return "••";
  if (username.includes("@")) {
    const [local, domain] = username.split("@");
    return `${local.slice(0, 2)}•••@${domain}`;
  }
  return `${username.slice(0, 2)}•••${username.slice(-1)}`;
}
