import {
  extractScholarOneSubmissions,
  parseScholarOneDate,
  parseScholarOneSite,
  type PlatformStatusDateEvidence,
  type ScholarOneSubmissionCandidate,
} from "./scholarone-adapter";
import {
  extractEditorialManagerSubmissions,
  parseEditorialManagerDate,
  parseEditorialManagerSite,
} from "./editorial-manager-adapter";
import {
  parseResearchSquareScan,
  type ParsedResearchSquareScan,
  type ResearchSquareBlock,
  type ResearchSquareLink,
} from "./research-square";
import { normalizePublicStatus } from "./status-normalizer";
import { parseSsrnScan, type ParsedSsrnScan } from "./ssrn";

export type BrowserScanCell = { text: string; lines?: string[]; href?: string | null };
export type BrowserScanPlatform = "scholarone" | "snapp" | "editorial-manager" | "research-square" | "ssrn" | "taylor-francis" | "mdpi";
export type BrowserScanPayload = {
  platform: BrowserScanPlatform;
  pageUrl: string;
  expectedUrl?: string;
  accountKey?: string;
  pageTitle?: string;
  pageText: string;
  tables: BrowserScanCell[][][];
  links: ResearchSquareLink[];
  blocks: ResearchSquareBlock[];
  submissionId?: string;
  manuscriptId?: string;
  capturedAt?: string;
};

export type ParsedJournalBrowserScan = {
  platform: "scholarone" | "snapp" | "editorial-manager" | "taylor-francis" | "mdpi";
  pageUrl: string;
  publicationName: string;
  siteCode: string;
  submissionId: string | null;
  submissions: ScholarOneSubmissionCandidate[];
};
export type ParsedBrowserScan = ParsedJournalBrowserScan | ParsedResearchSquareScan | ParsedSsrnScan;

export function parseBrowserScanPayload(input: unknown): BrowserScanPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("The browser scan is missing or invalid.");
  const record = input as Record<string, unknown>;
  if (!(["scholarone", "snapp", "editorial-manager", "research-square", "ssrn", "taylor-francis", "mdpi"] as unknown[]).includes(record.platform)) throw new Error("The browser scan platform is invalid.");
  const pageUrl = limitedString(record.pageUrl, "Page URL", 2_048, true);
  const expectedUrl = limitedString(record.expectedUrl, "Expected URL", 2_048, false);
  const accountKey = limitedString(record.accountKey, "Account label", 120, false);
  const pageTitle = limitedString(record.pageTitle, "Page title", 500, false);
  const pageText = limitedString(record.pageText, "Visible page text", 120_000, true);
  const submissionId = limitedString(record.submissionId, "Submission", 120, false);
  const manuscriptId = limitedString(record.manuscriptId, "Manuscript", 120, false);
  const capturedAt = limitedString(record.capturedAt, "Capture time", 80, false);
  const tables = sanitizeTables(record.tables);
  const links = sanitizeLinks(record.links);
  const blocks = sanitizeBlocks(record.blocks);
  return { platform: record.platform as BrowserScanPlatform, pageUrl, expectedUrl, accountKey, pageTitle, pageText, tables, links, blocks, submissionId, manuscriptId, capturedAt };
}

export function parseBrowserScan(input: BrowserScanPayload): ParsedBrowserScan {
  const pageUrl = new URL(input.pageUrl);
  if (pageUrl.protocol !== "https:" || pageUrl.username || pageUrl.password) throw new Error("The scanned journal page must use HTTPS.");
  if (input.platform === "scholarone") return parseScholarOneBrowserScan(input, pageUrl);
  if (input.platform === "snapp") return parseSnappBrowserScan(input, pageUrl);
  if (input.platform === "editorial-manager") return parseEditorialManagerBrowserScan(input, pageUrl);
  if (input.platform === "taylor-francis") return parseTaylorFrancisBrowserScan(input, pageUrl);
  if (input.platform === "mdpi") return parseMdpiBrowserScan(input, pageUrl);
  if (input.platform === "ssrn") return parseSsrnScan(input);
  return parseResearchSquareScan(input);
}

function parseScholarOneBrowserScan(input: BrowserScanPayload, pageUrl: URL): ParsedJournalBrowserScan {
  const site = parseScholarOneSite(pageUrl);
  if (input.expectedUrl) {
    const expected = parseScholarOneSite(new URL(input.expectedUrl));
    if (expected.siteCode !== site.siteCode) throw new Error("The scan came from a different ScholarOne journal.");
  }
  const html = input.tables.map((table) => `<table>${table.map((row) => `<tr>${row.map((cell) => {
    const content = (cell.lines?.length ? cell.lines : [cell.text]).map(escapeHtml).join("<br>");
    return `<td>${cell.href ? `<a href="${escapeAttribute(cell.href)}">${content}</a>` : content}</td>`;
  }).join("")}</tr>`).join("")}</table>`).join("");
  const submissions = extractScholarOneSubmissions(html, pageUrl.toString(), "Browser-verified ScholarOne page");
  if (!submissions.length) {
    throw new Error("No ScholarOne submission rows were found. Open Author Center, then Submitted Manuscripts, and run the scanner there.");
  }
  return {
    platform: "scholarone",
    pageUrl: pageUrl.toString(),
    publicationName: scholarOnePublicationName(input.pageTitle, site.siteCode),
    siteCode: site.siteCode,
    submissionId: input.submissionId ?? null,
    submissions,
  };
}

function parseTaylorFrancisBrowserScan(input: BrowserScanPayload, pageUrl: URL): ParsedJournalBrowserScan {
  if (!/(?:^|\.)tandfonline\.com$|(?:^|\.)taylorandfrancis\.com$/i.test(pageUrl.hostname)) {
    throw new Error("This is not a Taylor & Francis Submission Portal page.");
  }
  const submissions = extractSemanticPlatformRows(input, "taylor-francis");
  if (!submissions.length) {
    throw new Error("Taylor & Francis account connected, but no submission rows were recognized. Open My Articles and wait for the article list to finish loading before synchronizing again.");
  }
  return {
    platform: "taylor-francis", pageUrl: pageUrl.toString(), publicationName: "Taylor & Francis Submission Portal",
    siteCode: "submission-portal", submissionId: input.submissionId ?? null, submissions,
  };
}

function parseMdpiBrowserScan(input: BrowserScanPayload, pageUrl: URL): ParsedJournalBrowserScan {
  if (!/(?:^|\.)mdpi\.com$/i.test(pageUrl.hostname)) throw new Error("This is not an MDPI SuSy manuscript page.");
  const submissions = extractSemanticPlatformRows(input, "mdpi");
  return {
    platform: "mdpi", pageUrl: pageUrl.toString(), publicationName: "MDPI",
    siteCode: "susy", submissionId: input.submissionId ?? null, submissions,
  };
}

function extractSemanticPlatformRows(input: BrowserScanPayload, platform: "taylor-francis" | "mdpi"): ScholarOneSubmissionCandidate[] {
  const results: ScholarOneSubmissionCandidate[] = [];
  const selectedSection = input.pageText.match(/Selected submission section\s*\n([^\n]{2,120})/i)?.[1]?.trim() ?? "";
  for (const table of input.tables) {
    if (table.length < 2) continue;
    const headers = table[0].map((cell) => cleanLine(cell.text).toLowerCase());
    const column = (patterns: RegExp[]) => headers.findIndex((header) => patterns.some((pattern) => pattern.test(header)));
    const idIndex = column([/^submission$/, /submission\s*id/, /manuscript\s*(?:id|number)/]);
    const titleIndex = column([/^title$/, /manuscript\s*title/, /article\s*title/]);
    const journalIndex = column([/^journal$/, /journal\s*(?:name|title)/]);
    const statusIndex = column([/^status$/, /manuscript\s*status/, /current\s*status/]);
    const submittedIndex = column([/submission\s*date/, /date\s*submitted/, /^submitted$/]);
    const updatedIndex = column([/last\s*updated/, /status\s*date/, /decision\s*date/, /^updated$/]);
    const sectionIndex = column([/section/, /special\s*issue/]);
    const chargesIndex = column([/charges?|fees?|apc/]);
    if (titleIndex < 0 || (idIndex < 0 && statusIndex < 0)) continue;
    for (const row of table.slice(1)) {
      const value = (index: number) => index >= 0 ? cleanLine(row[index]?.text ?? "") : "";
      const title = value(titleIndex);
      const externalSubmissionId = value(idIndex);
      const rawStatus = value(statusIndex) || selectedSection || inferStatusFromText(row.map((cell) => cell.text).join(" "));
      if (!title || !externalSubmissionId || !rawStatus) continue;
      // Taylor & Francis returns deleted upload attempts in the account
      // metadata alongside real manuscripts. They are editor-workspace traces,
      // not submissions, and must not become papers in the tracker.
      if (platform === "taylor-francis" && /^deleted$/i.test(rawStatus.trim())) continue;
      const normalization = normalizePublicStatus(rawStatus);
      const submittedAt = parseScholarOneDate(value(submittedIndex));
      const statusChangedAt = parseScholarOneDate(value(updatedIndex)) ?? submittedAt;
      const trackingUrl = row.map((cell) => cell.href).find(Boolean) ?? input.pageUrl;
      results.push({
        externalSubmissionId, externalSubmissionAliases: [externalSubmissionId], title,
        journalName: value(journalIndex) || null, sectionName: value(sectionIndex) || null,
        charges: value(chargesIndex) || null, initialSubmittedAt: submittedAt,
        statusChangedAt, statusDateSource: value(updatedIndex) ? "JOURNAL" : submittedAt ? "SUBMISSION" : "INFERRED",
        rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence,
        trackingUrl, folder: platform === "mdpi" ? "MDPI Submitted Manuscripts" : "Taylor & Francis My Articles",
        statusHistory: [{ rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence,
          statusChangedAt, statusDateSource: value(updatedIndex) ? "JOURNAL" : submittedAt ? "SUBMISSION" : "INFERRED" }],
      });
    }
  }
  // Both portals also use responsive cards. Parse their labelled visible text
  // when the table projection is absent (for example on a narrow window).
  if (!results.length) {
    const cardBlocks = [...input.blocks, ...semanticPageTextBlocks(input.pageText)];
    for (const block of cardBlocks.filter((candidate, index, all) =>
      all.findIndex((other) => other.text === candidate.text) === index)) {
      const unscopedLines = block.text.split(/\r?\n|\s{2,}/).map(cleanLine).filter(Boolean);
      const cardStart = unscopedLines.findIndex((line, index) => isSemanticCardStart(unscopedLines, index));
      const nextCardStart = cardStart < 0 ? -1 : unscopedLines.findIndex((line, index) => index > cardStart && isSemanticCardStart(unscopedLines, index));
      const lines = cardStart < 0 ? unscopedLines : unscopedLines.slice(cardStart, nextCardStart < 0 ? undefined : nextCardStart);
      const externalSubmissionId = labelledValue(lines, /^(?:submission\s*(?:id|number)|manuscript\s*(?:id|number))$/i)
        ?? labelledValue(lines, /^submission$/i);
      const title = labelledValue(lines, /^(?:manuscript\s*)?title$/i);
      const rawStatus = labelledValue(lines, /^(?:current\s*)?(?:manuscript\s*)?status$/i) || selectedSection;
      if (!externalSubmissionId || !title || !rawStatus) continue;
      if (platform === "taylor-francis" && /^deleted$/i.test(rawStatus.trim())) continue;
      const journalName = labelledValue(lines, /^journal(?:\s*name)?$/i);
      const sectionName = labelledValue(lines, /^(?:section|special\s*issue|section\s*\/\s*special\s*issue)$/i);
      const charges = labelledValue(lines, /^(?:charges?|fees?|apc)$/i);
      const labelledSubmittedAt = parseScholarOneDate(labelledValue(lines, /^(?:submission\s*date|date\s*submitted)$/i) ?? "");
      const explicitUpdated = labelledValue(lines, /^(?:last\s*updated|status\s*date|decision\s*date)$/i);
      const normalization = normalizePublicStatus(rawStatus);
      const visibleHistory = extractSemanticDatedStatusPairs(lines);
      const submittedAt = labelledSubmittedAt ?? (platform === "taylor-francis"
        ? visibleHistory.filter((event) => /^(?:manuscript\s+)?submitted$/i.test(event.rawStatus.trim()))
          .map((event) => event.statusChangedAt).filter((date): date is string => Boolean(date)).sort()[0] ?? null
        : null);
      const matchingHistory = [...visibleHistory].reverse().find((event) =>
        cleanLine(event.rawStatus).toLowerCase() === cleanLine(rawStatus).toLowerCase()
        || event.normalizedStatus === normalization.normalizedStatus);
      // Keep status/date association inside this submission card. The T&F
      // dashboard only expands one card at a time; searching the whole page
      // can otherwise assign that card's dated event to every collapsed card
      // that happens to share the same terminal status (for example Rejected).
      const adjacentJournalDate = dateAdjacentToStatus(block.text, rawStatus);
      const latestHistoryDate = visibleHistory.map((event) => event.statusChangedAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
      const statusChangedAt = parseScholarOneDate(explicitUpdated ?? "") ?? matchingHistory?.statusChangedAt ?? adjacentJournalDate ?? latestHistoryDate ?? submittedAt;
      const exactJournalDate = parseScholarOneDate(explicitUpdated ?? "") ?? matchingHistory?.statusChangedAt ?? adjacentJournalDate;
      const currentEvent = { rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence,
        statusChangedAt, statusDateSource: exactJournalDate
          ? "JOURNAL" as const
          : latestHistoryDate ? "INFERRED" as const
          : submittedAt ? "SUBMISSION" as const : "INFERRED" as const };
      results.push({ externalSubmissionId, externalSubmissionAliases: [externalSubmissionId], title, journalName, sectionName, charges,
        initialSubmittedAt: submittedAt, statusChangedAt, statusDateSource: exactJournalDate
          ? "JOURNAL" : submittedAt ? "SUBMISSION" : "INFERRED",
        rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence,
        trackingUrl: block.links[0]?.href ?? input.pageUrl, folder: platform === "mdpi" ? "MDPI Submitted Manuscripts" : "Taylor & Francis My Articles",
        statusHistory: [...visibleHistory, currentEvent].filter((event, index, all) => all.findIndex((other) =>
          other.rawStatus.trim().toLowerCase() === event.rawStatus.trim().toLowerCase()
          && other.statusChangedAt === event.statusChangedAt) === index) });
    }
  }
  return consolidateSemanticCandidates(results);
}

function dateAdjacentToStatus(text: string, rawStatus: string): string | null {
  const date = String.raw`\b\d{1,2}[\s/-]+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|\d{1,2})[\s/-]+\d{2,4}\b`;
  const status = rawStatus.trim().split(/\s+/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(String.raw`\s+`);
  if (!status) return null;
  const values: string[] = [];
  for (const pattern of [
    new RegExp(`(${date})\\s*(?:on\\s*)?${status}`, "gi"),
    new RegExp(`${status}\\s*(?:on\\s*)?(${date})`, "gi"),
  ]) {
    for (const match of text.matchAll(pattern)) {
      const parsed = parseScholarOneDate(match[1] ?? "");
      if (parsed) values.push(parsed);
    }
  }
  return values.sort().at(-1) ?? null;
}

function semanticPageTextBlocks(pageText: string): BrowserScanPayload["blocks"] {
  const lines = pageText.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const starts: number[] = [];
  for (let index = 0; index < lines.length; index++) {
    if (isSemanticCardStart(lines, index)) starts.push(index);
  }
  return starts.map((start, position) => ({
    text: lines.slice(start, starts[position + 1] ?? lines.length).join("\n"),
    links: [],
  }));
}

function isSemanticCardStart(lines: string[], index: number): boolean {
  if (!/^submission$/i.test(lines[index] ?? "") || !/^[a-z0-9-]{4,}$/i.test(lines[index + 1] ?? "")) return false;
  const lookahead = lines.slice(index + 2, index + 20);
  return lookahead.some((line) => /^title$/i.test(line))
    && lookahead.some((line) => /^journal$/i.test(line))
    && lookahead.some((line) => /^status$/i.test(line));
}

function extractSemanticDatedStatusPairs(lines: string[]): ScholarOneSubmissionCandidate["statusHistory"] {
  const history: ScholarOneSubmissionCandidate["statusHistory"] = [];
  for (let index = 0; index < lines.length; index++) {
    const date = parseScholarOneDate(lines[index]);
    if (!date) continue;
    // The live T&F timeline normally renders either “19 July 2026 With
    // Editor” on one line or the date followed by the status on the next
    // line. Prefer those layouts before considering the preceding line,
    // which is often the prior event or a section heading.
    const inlineCandidate = lines[index].replace(/\b\d{1,2}[\s/-]+(?:[A-Za-z]{3,9}|\d{1,2})[\s/-]+\d{2,4}\b/i, "");
    const nextCandidate = lines[index + 1] ?? "";
    const previousCandidate = lines[index - 1] ?? "";
    const adjacentCandidates = /^(?:status|decision date|status date|last updated|submission date|date submitted)\b/i.test(nextCandidate)
      ? [previousCandidate, nextCandidate]
      : [nextCandidate, previousCandidate];
    for (const rawCandidate of [inlineCandidate, ...adjacentCandidates]) {
      const rawStatus = cleanLine(rawCandidate.replace(/^(?:status|event)\s*:?\s*/i, ""));
      if (!rawStatus
        || parseScholarOneDate(rawStatus)
        || /^(?:peer review|submission progress|timeline|history)$/i.test(rawStatus)
        || /^(?:completed|in progress|sent back (?:completed|in progress))$/i.test(rawStatus)
        || /^(?:status|date|decision|decision date|last updated|status date|submission date|date submitted|created|submitted)\s*:?$/i.test(rawStatus)
        || /^(?:charges?|fees?|apc|journal(?:\s*name)?|(?:manuscript\s*)?title|(?:submission|manuscript)\s*(?:id|number))\b/i.test(rawStatus)) continue;
      const normalization = normalizePublicStatus(rawStatus);
      // A dated publisher event remains part of the submission history even
      // when the normalizer has not learned that platform wording yet.
      history.push({ rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence,
        statusChangedAt: date, statusDateSource: "JOURNAL" });
      break;
    }
  }
  return history;
}

function consolidateSemanticCandidates(candidates: ScholarOneSubmissionCandidate[]): ScholarOneSubmissionCandidate[] {
  const consolidated = new Map<string, ScholarOneSubmissionCandidate>();
  for (const candidate of candidates) {
    const key = candidate.externalSubmissionId.trim().toLowerCase();
    const previous = consolidated.get(key);
    if (!previous) {
      consolidated.set(key, candidate);
      continue;
    }
    const previousDate = previous.statusChangedAt ?? previous.initialSubmittedAt ?? "";
    const candidateDate = candidate.statusChangedAt ?? candidate.initialSubmittedAt ?? "";
    const newest = candidateDate >= previousDate ? candidate : previous;
    const oldest = newest === candidate ? previous : candidate;
    const history = [...oldest.statusHistory, ...newest.statusHistory]
      .filter((event, index, all) => all.findIndex((other) =>
        other.rawStatus.trim().toLowerCase() === event.rawStatus.trim().toLowerCase()
        && other.statusChangedAt === event.statusChangedAt) === index)
      .sort((left, right) => (left.statusChangedAt ?? "").localeCompare(right.statusChangedAt ?? ""));
    consolidated.set(key, {
      ...newest,
      // API observations may supply dates without a title. Keep the actual
      // dashboard title independently of which observation has the newest date.
      title: /^Taylor & Francis submission\s+\S+$/i.test(newest.title.trim())
        && !/^Taylor & Francis submission\s+\S+$/i.test(oldest.title.trim()) ? oldest.title : newest.title,
      externalSubmissionAliases: [...new Set([...previous.externalSubmissionAliases, ...candidate.externalSubmissionAliases])],
      journalName: newest.journalName ?? oldest.journalName,
      sectionName: newest.sectionName ?? oldest.sectionName,
      charges: newest.charges ?? oldest.charges,
      initialSubmittedAt: [previous.initialSubmittedAt, candidate.initialSubmittedAt].filter((value): value is string => Boolean(value)).sort()[0] ?? null,
      statusHistory: history,
    });
  }
  return [...consolidated.values()];
}

function inferStatusFromText(text: string): string {
  const candidates = text.split(/\r?\n|\s{2,}/).map(cleanLine).filter((line) => line.length < 160);
  return candidates.find((line) => normalizePublicStatus(line).normalizedStatus !== "UNKNOWN") ?? "Unknown";
}

function parseSnappBrowserScan(input: BrowserScanPayload, pageUrl: URL): ParsedJournalBrowserScan {
  const hostname = pageUrl.hostname.toLowerCase();
  if (hostname !== "submission.springernature.com" && hostname !== "submission.nature.com" && hostname !== "editorial.springernature.com") {
    throw new Error("Run the SNAPP scanner on the Springer Nature submission details page, after sign-in.");
  }
  const externalSubmissionId = pageUrl.pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1]
    ?? (input.expectedUrl ? new URL(input.expectedUrl).pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1] : undefined);
  if (!externalSubmissionId) throw new Error("The SNAPP submission ID was not found in this details URL.");
  if (input.expectedUrl) {
    const expectedId = new URL(input.expectedUrl).pathname.match(/\/submission-details\/([a-z0-9-]{16,})/i)?.[1];
    if (expectedId && expectedId.toLowerCase() !== externalSubmissionId.toLowerCase()) throw new Error("The scan came from a different SNAPP submission.");
  }

  const lines = input.pageText.split(/\r?\n/).map(cleanLine).filter(Boolean);
  const statusHistory = extractSnappStatusHistory(lines);
  const labelledStatus = labelledValue(lines, /^(?:current\s+)?status(?:\s+in\s+editorial\s+process)?$/i);
  const recognizedStatus = findRecognizedStatus(lines);
  const latestHistory = statusHistory.at(-1);
  const explicitCurrent = labelledStatus && normalizePublicStatus(labelledStatus).normalizedStatus !== "UNKNOWN" ? labelledStatus : null;
  const rawStatus = explicitCurrent ?? latestHistory?.rawStatus ?? recognizedStatus ?? labelledStatus;
  if (!rawStatus) throw new Error("No explicit submission status was visible. Open the SNAPP submission details panel and run the scanner again.");
  const normalization = normalizePublicStatus(rawStatus);
  const title = labelledValue(lines, /^(?:manuscript|article|submission)\s+title$/i)
    ?? labelledValue(lines, /^title$/i)
    ?? `Springer Nature submission ${externalSubmissionId}`;
  const publicationName = labelledValue(lines, /^(?:journal|publication|journal\s+name)$/i)
    ?? snappPublicationName(input.pageTitle);
  const submitted = labelledValue(lines, /^(?:(?:date\s+)?submitted|submission\s+date)$/i)
    ?? datedWorkflowValue(lines, /\b(?:submission\s+received|submitted|date\s+submitted|submission\s+date)\b/i);
  const statusDate = labelledValue(lines, /^(?:status\s+date|last\s+updated|status\s+updated|updated\s+on)$/i)
    ?? datedWorkflowValue(lines, /\b(?:status|updated|decision|review(?:er|ing)?|revision|editor|technical\s+check)\b/i);
  const currentHistoryEvent = [...statusHistory].reverse().find((event) =>
    cleanLine(event.rawStatus).toLowerCase() === cleanLine(rawStatus).toLowerCase()
    || event.normalizedStatus === normalization.normalizedStatus);
  const submittedDate = parseScholarOneDate(submitted ?? undefined) ?? statusHistory[0]?.statusChangedAt ?? null;
  const explicitStatusDate = parseScholarOneDate(statusDate ?? undefined);
  const currentStatusDate = currentHistoryEvent?.statusChangedAt
    ?? explicitStatusDate
    ?? latestHistory?.statusChangedAt
    ?? submittedDate;
  const currentStatusDateSource: PlatformStatusDateEvidence = currentHistoryEvent?.statusChangedAt
    ? "JOURNAL"
    : explicitStatusDate || latestHistory?.statusChangedAt
      ? "JOURNAL"
      : submittedDate
        ? "SUBMISSION"
        : "INFERRED";
  return {
    platform: "snapp",
    pageUrl: pageUrl.toString(),
    publicationName,
    siteCode: externalSubmissionId,
    submissionId: input.submissionId ?? null,
    submissions: [{
      externalSubmissionId,
      externalSubmissionAliases: [externalSubmissionId],
      title,
      initialSubmittedAt: submittedDate,
      statusChangedAt: currentStatusDate,
      statusDateSource: currentStatusDateSource,
      rawStatus,
      normalizedStatus: normalization.normalizedStatus,
      confidence: normalization.confidence,
      trackingUrl: pageUrl.toString(),
      folder: "Browser-verified SNAPP details",
      statusHistory: statusHistory.length ? statusHistory : [{
        rawStatus,
        normalizedStatus: normalization.normalizedStatus,
        confidence: normalization.confidence,
        statusChangedAt: currentStatusDate,
        statusDateSource: currentStatusDateSource,
      }],
    }],
  };
}

function parseEditorialManagerBrowserScan(input: BrowserScanPayload, pageUrl: URL): ParsedJournalBrowserScan {
  const site = parseEditorialManagerSite(pageUrl);
  if (input.expectedUrl) {
    const expected = parseEditorialManagerSite(new URL(input.expectedUrl));
    if (expected.journalCode !== site.journalCode) throw new Error("The scan came from a different Editorial Manager journal.");
  }
  const html = tablesAsHtml(input.tables);
  const editorialRows = extractEditorialManagerSubmissions(html, pageUrl.toString(), "Browser-verified Editorial Manager page");
  const submissions: ScholarOneSubmissionCandidate[] = editorialRows.map((candidate) => ({
    externalSubmissionId: candidate.externalSubmissionId,
    externalSubmissionAliases: [candidate.externalSubmissionId],
    title: candidate.title,
    initialSubmittedAt: candidate.initialSubmittedAt,
    statusChangedAt: candidate.statusChangedAt,
    rawStatus: candidate.rawStatus,
    normalizedStatus: candidate.normalizedStatus,
    confidence: candidate.confidence,
    trackingUrl: candidate.trackingUrl,
    folder: candidate.folder,
    statusHistory: [{
      rawStatus: candidate.rawStatus,
      normalizedStatus: candidate.normalizedStatus,
      confidence: candidate.confidence,
      statusChangedAt: candidate.statusChangedAt,
    }],
  }));
  if (!submissions.length && input.submissionId) {
    const lines = input.pageText.split(/\r?\n/).map(cleanLine).filter(Boolean);
    const rawStatus = labelledValue(lines, /^(?:current\s+)?status$/i) ?? findRecognizedStatus(lines);
    if (rawStatus) {
      const normalization = normalizePublicStatus(rawStatus);
      const statusDate = labelledValue(lines, /^(?:status\s+date|last\s+updated|decisioned)$/i);
      const submitted = labelledValue(lines, /^(?:initial\s+date\s+submitted|date\s+submitted|submitted)$/i);
      const externalId = labelledValue(lines, /^(?:manuscript|submission)\s+(?:number|id)$/i) ?? `browser-${site.journalCode}`;
      submissions.push({
        externalSubmissionId: externalId,
        externalSubmissionAliases: [externalId],
        title: labelledValue(lines, /^(?:manuscript\s+)?title$/i) ?? input.pageTitle ?? `Editorial Manager submission ${externalId}`,
        initialSubmittedAt: parseEditorialManagerDate(submitted ?? ""),
        statusChangedAt: parseEditorialManagerDate(statusDate ?? ""),
        rawStatus,
        normalizedStatus: normalization.normalizedStatus,
        confidence: normalization.confidence,
        trackingUrl: pageUrl.toString(),
        folder: "Browser-verified Editorial Manager detail",
        statusHistory: [{ rawStatus, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence, statusChangedAt: parseEditorialManagerDate(statusDate ?? "") }],
      });
    }
  }
  if (!submissions.length) throw new Error("No Editorial Manager submission information was recognized. Open the Author submission list or the manuscript detail page, then scan again.");
  const publicationName = editorialManagerPublicationName(input.pageTitle, input.pageText, site.journalCode);
  return { platform: "editorial-manager", pageUrl: pageUrl.toString(), publicationName, siteCode: site.journalCode, submissionId: input.submissionId ?? null, submissions };
}

function editorialManagerPublicationName(pageTitle: string | undefined, pageText: string, journalCode: string): string {
  const welcomeMatch = pageText.match(/Welcome\s+to\s+Editorial\s+Manager\s+for\s+([^\r\n]{2,240})/i);
  if (welcomeMatch?.[1]) {
    const welcomeName = cleanLine(welcomeMatch[1].split(/\s{2,}|\t|•/)[0] ?? "");
    if (welcomeName) return welcomeName;
  }
  const titleName = cleanLine(pageTitle ?? "").replace(/\s*[-|–—].*Editorial Manager.*$/i, "").trim();
  if (titleName && !/^Editorial Manager(?:®)?$/i.test(titleName)) return titleName;
  return journalCode.toUpperCase();
}

function sanitizeTables(value: unknown): BrowserScanCell[][][] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 25).map((table) => {
    if (!Array.isArray(table)) return [];
    return table.slice(0, 200).map((row) => {
      if (!Array.isArray(row)) return [];
      return row.slice(0, 25).map((cell) => {
        if (!cell || typeof cell !== "object" || Array.isArray(cell)) return { text: "" };
        const record = cell as Record<string, unknown>;
        // BrowserSessionManager already bounds captured cells to 4,000
        // characters. Keep that same limit here: legacy dashboards such as
        // SSRN place a long explanatory paragraph in a table cell before the
        // real data header, and rejecting that harmless cell would discard the
        // entire account scan.
        const text = limitedString(record.text, "Table cell", 4_000, false) ?? "";
        const lines = Array.isArray(record.lines)
          ? record.lines.slice(0, 30).map((line) => limitedString(line, "Table cell line", 500, false)).filter((line): line is string => Boolean(line))
          : undefined;
        const href = limitedString(record.href, "Table link", 2_048, false);
        if (!href) return { text, lines };
        try {
          const url = new URL(href);
          return url.protocol === "https:" || url.protocol === "http:" ? { text, lines, href: url.toString() } : { text, lines };
        } catch { return { text, lines }; }
      });
    });
  });
}

function sanitizeLinks(value: unknown): ResearchSquareLink[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 500).flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    const text = limitedString(record.text, "Link text", 500, false) ?? "";
    const href = limitedString(record.href, "Link URL", 2_048, false);
    if (!href) return [];
    try { const url = new URL(href); return url.protocol === "https:" ? [{ text, href: url.toString() }] : []; } catch { return []; }
  });
}

function sanitizeBlocks(value: unknown): ResearchSquareBlock[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 300).flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const record = item as Record<string, unknown>;
    const rawText = typeof record.text === "string" ? record.text.trim().slice(0, 4_000) : record.text;
    const text = limitedString(rawText, "Visible page section", 4_000, false) ?? "";
    const links = sanitizeLinks(record.links);
    return text || links.length ? [{ text, links }] : [];
  });
}

function tablesAsHtml(tables: BrowserScanCell[][][]): string {
  return tables.map((table) => `<table>${table.map((row) => `<tr>${row.map((cell) => {
    const content = (cell.lines?.length ? cell.lines : [cell.text]).map(escapeHtml).join("<br>");
    return `<td>${cell.href ? `<a href="${escapeAttribute(cell.href)}">${content}</a>` : content}</td>`;
  }).join("")}</tr>`).join("")}</table>`).join("");
}

function limitedString(value: unknown, label: string, maximum: number, required: true): string;
function limitedString(value: unknown, label: string, maximum: number, required: false): string | undefined;
function limitedString(value: unknown, label: string, maximum: number, required: boolean): string | undefined {
  if (value === undefined || value === null || value === "") {
    if (required) throw new Error(`${label} is required.`);
    return undefined;
  }
  if (typeof value !== "string") throw new Error(`${label} is invalid.`);
  const normalized = value.trim();
  if (!normalized && required) throw new Error(`${label} is required.`);
  if (normalized.length > maximum) throw new Error(`${label} is too long.`);
  return normalized || undefined;
}

function labelledValue(lines: string[], label: RegExp): string | null {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (label.test(line)) return cleanLine(lines[index + 1] ?? "") || null;
    const colon = line.match(/^(.{1,60}?):\s+(.{1,500})$/);
    if (colon && label.test(colon[1])) return cleanLine(colon[2]) || null;
    // Responsive cards sometimes render “Label value” as one accessible text
    // line without punctuation. Probe every reasonable word boundary and only
    // accept the prefix when it exactly matches the requested field label.
    const words = line.split(/\s+/);
    for (let boundary = 1; boundary < Math.min(words.length, 8); boundary++) {
      const possibleLabel = words.slice(0, boundary).join(" ");
      if (label.test(possibleLabel)) return cleanLine(words.slice(boundary).join(" ")) || null;
    }
  }
  return null;
}

function findRecognizedStatus(lines: string[]): string | null {
  for (const line of lines) {
    if (line.length < 3 || line.length > 120) continue;
    const normalization = normalizePublicStatus(line);
    if (normalization.normalizedStatus !== "UNKNOWN" && !/^(?:submission|manuscript|status|submitted)$/i.test(line)) return line;
  }
  return null;
}

export function extractSnappStatusHistory(lines: string[]): ScholarOneSubmissionCandidate["statusHistory"] {
  const heading = lines.findIndex((line) => /^submission\s+status\s+history$/i.test(line));
  if (heading < 0) return [];
  const history: ScholarOneSubmissionCandidate["statusHistory"] = [];
  const end = Math.min(lines.length, heading + 80);
  for (let index = heading + 1; index < end; index++) {
    if (/^close$/i.test(lines[index])) continue;
    const sameLineDate = lines[index].match(/\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}\b/i)?.[0];
    const separatedOn = /^on$/i.test(lines[index + 1] ?? "");
    const adjacentDate = separatedOn ? lines[index + 2] : lines[index + 1];
    const statusChangedAt = parseScholarOneDate(sameLineDate ?? adjacentDate);
    if (!statusChangedAt) continue;
    const rawStatus = lines[index]
      .replace(sameLineDate ?? /$^/, "")
      .replace(/\s+on\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!rawStatus || rawStatus.length > 200 || parseScholarOneDate(rawStatus)) continue;
    const normalization = normalizePublicStatus(rawStatus);
    if (normalization.normalizedStatus === "UNKNOWN" && !/\b(?:revision|amendment|editor|review|submission|technical)\b/i.test(rawStatus)) continue;
    history.push({
      rawStatus,
      normalizedStatus: normalization.normalizedStatus,
      confidence: normalization.confidence,
      statusChangedAt,
      statusDateSource: "JOURNAL",
    });
    if (!sameLineDate) index += separatedOn ? 2 : 1;
  }
  return history
    .map((event, order) => ({ event, order, timestamp: event.statusChangedAt ? Date.parse(`${event.statusChangedAt}T00:00:00Z`) : Number.MAX_SAFE_INTEGER }))
    .sort((left, right) => left.timestamp - right.timestamp || left.order - right.order)
    .map(({ event }) => event);
}

function datedWorkflowValue(lines: string[], context: RegExp): string | null {
  let latest: string | null = null;
  for (let index = 0; index < lines.length; index++) {
    if (!context.test(lines[index]) || /deadline|due\s+date|copyright|privacy|terms/i.test(lines[index])) continue;
    for (const candidate of [lines[index], lines[index + 1] ?? "", lines[index - 1] ?? ""]) {
      const parsed = parseScholarOneDate(candidate);
      if (parsed && (!latest || parsed > latest)) latest = parsed;
    }
  }
  return latest;
}

function scholarOnePublicationName(title: string | undefined, siteCode: string): string {
  const candidate = cleanLine(title ?? "")
    .replace(/\s*[-|–—]\s*ScholarOne(?:\s+Manuscripts)?(?:\s*[-|–—].*)?$/i, "")
    .replace(/^ScholarOne(?:\s+Manuscripts)?\s*[-|–—]\s*/i, "")
    .trim();
  return candidate && !/^ScholarOne(?:\s+Manuscripts)?$/i.test(candidate)
    && !/author\s+(?:center|dashboard)|submitted\s+manuscripts?/i.test(candidate)
    ? candidate
    : siteCode.toUpperCase();
}

function snappPublicationName(title: string | undefined): string {
  const candidate = cleanLine(title ?? "").replace(/\s*[-|–—]\s*Springer\s+Nature.*$/i, "").trim();
  return candidate && !/submission\s+details|log\s*in|sign\s*in/i.test(candidate) ? candidate : "Springer Nature Snapp";
}

function cleanLine(value: string): string { return value.replace(/\s+/g, " ").trim().slice(0, 500); }
function escapeHtml(value: string): string { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"); }
function escapeAttribute(value: string): string { return escapeHtml(value); }
