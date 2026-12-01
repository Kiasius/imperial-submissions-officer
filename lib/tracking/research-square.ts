import { parseScholarOneDate } from "./scholarone-adapter";
import { normalizePublicStatus } from "./status-normalizer";

export type ResearchSquareLink = { text: string; href: string };
export type ResearchSquareBlock = { text: string; links: ResearchSquareLink[] };

export type ResearchSquareEvent = {
  title: string;
  eventDate: string;
  kind: "JOURNAL_STATUS" | "VERSION" | "PREPRINT" | "PROGRESS";
  normalizedStatus: ReturnType<typeof normalizePublicStatus>["normalizedStatus"];
  confidence: ReturnType<typeof normalizePublicStatus>["confidence"];
};

export type ResearchSquareRecord = {
  externalKey: string;
  title: string;
  detailUrl: string;
  journalName: string | null;
  currentRawStatus: string | null;
  latestProgress: string | null;
  preprintDoi: string | null;
  events: ResearchSquareEvent[];
};

export type ParsedResearchSquareScan = {
  platform: "research-square";
  pageUrl: string;
  scanType: "ACCOUNT_LIST" | "DETAIL";
  records: ResearchSquareRecord[];
};

export function parseResearchSquareScan(input: {
  pageUrl: string;
  pageTitle?: string;
  pageText: string;
  links?: ResearchSquareLink[];
  blocks?: ResearchSquareBlock[];
}): ParsedResearchSquareScan {
  const pageUrl = validateResearchSquareUrl(input.pageUrl);
  const scanType = isResearchSquareDetailUrl(pageUrl) ? "DETAIL" : "ACCOUNT_LIST";
  if (scanType === "ACCOUNT_LIST" && !/\bmy\s+articles\b/i.test(input.pageText)) {
    throw new Error("Research Square is not showing the signed-in My Articles dashboard. Sign in, open My Articles, and synchronize again.");
  }
  const records = scanType === "DETAIL"
    ? [parseDetail(input, pageUrl)]
    : parseAccountList(input, pageUrl);
  if (!records.length) {
    throw new Error("No Research Square manuscripts were recognized. Open My Articles so manuscript titles are visible, then run Open and Update again.");
  }
  return { platform: "research-square", pageUrl: pageUrl.toString(), scanType, records };
}

export function validateResearchSquareUrl(value: string | URL): URL {
  const url = value instanceof URL ? new URL(value) : new URL(value);
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (hostname !== "researchsquare.com" && !hostname.endsWith(".researchsquare.com"))) {
    throw new Error("Research Square scanning requires a standard HTTPS page on researchsquare.com.");
  }
  url.hash = "";
  return url;
}

export function researchSquareExternalKey(value: string | URL): string {
  const url = validateResearchSquareUrl(value);
  const rsId = url.pathname.match(/\b(rs-\d+)\b/i)?.[1];
  if (rsId) return rsId.toLowerCase();
  const segments = url.pathname.split("/").filter(Boolean);
  const versionIndex = segments.findIndex((segment) => /^v(?:ersion)?\d+$/i.test(segment) || /^latest$/i.test(segment));
  const identitySegments = versionIndex > 0 ? segments.slice(0, versionIndex) : segments;
  return decodeURIComponent(identitySegments.join("/")).normalize("NFKC").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 180)
    || `research-square-${stableTextHash(url.pathname)}`;
}

export function isResearchSquareDetailUrl(url: URL): boolean {
  return /\/(?:article|submission|manuscript|research|paper|progress|peer-review)(?:\/|$)/i.test(url.pathname)
    || /\brs-\d+\b/i.test(url.pathname);
}

function parseAccountList(input: { pageText: string; links?: ResearchSquareLink[]; blocks?: ResearchSquareBlock[] }, pageUrl: URL): ResearchSquareRecord[] {
  const candidates = new Map<string, ResearchSquareRecord>();
  const blocks = input.blocks?.length ? input.blocks : [{ text: input.pageText, links: input.links ?? [] }];
  for (const block of blocks) {
    const lines = cleanLines(block.text);
    for (const link of block.links) {
      let detailUrl: URL;
      try { detailUrl = validateResearchSquareUrl(new URL(link.href, pageUrl)); } catch { continue; }
      if (!isResearchSquareDetailUrl(detailUrl)) continue;
      const externalKey = researchSquareExternalKey(detailUrl);
      const title = pickTitle(link.text, lines);
      if (!title) continue;
      const currentRawStatus = labelledValue(lines, /^(?:current\s+)?(?:overall\s+)?status$/i)
        ?? findBroadStatus(lines);
      const latestProgress = labelledValue(lines, /^latest\s+progress$/i);
      const journalName = labelledValue(lines, /^(?:journal|journal\s+name|submitted\s+to)$/i)
        ?? journalFromSubmittedEvent(lines);
      const existing = candidates.get(externalKey);
      const next: ResearchSquareRecord = {
        externalKey,
        title,
        detailUrl: detailUrl.toString(),
        journalName,
        currentRawStatus,
        latestProgress,
        preprintDoi: null,
        events: [],
      };
      if (!existing || informationScore(next) > informationScore(existing)) candidates.set(externalKey, next);
    }
  }
  return [...candidates.values()];
}

function parseDetail(input: { pageTitle?: string; pageText: string; links?: ResearchSquareLink[]; blocks?: ResearchSquareBlock[] }, pageUrl: URL): ResearchSquareRecord {
  // The private timeline uses several responsive DOM layouts. The page-wide
  // innerText can omit spaces between inline status/date elements, while the
  // captured semantic blocks retain the row boundary. Parse both surfaces and
  // deduplicate them by their cleaned text.
  const lines = [...new Set([
    ...cleanLines(input.pageText),
    ...(input.blocks ?? []).flatMap((block) => cleanLines(block.text)),
  ])];
  const externalKey = researchSquareExternalKey(pageUrl);
  const labelledTitle = labelledValue(lines, /^(?:manuscript|article|submission|preprint)?\s*title$/i);
  const authorBannerIndex = lines.findIndex((line) => /^you\s+are\s+the\s+author\s+of\s+this\s+submission$/i.test(line));
  const authorBannerCandidates = authorBannerIndex >= 0 ? lines.slice(authorBannerIndex + 1, authorBannerIndex + 6) : [];
  const authorBannerStop = authorBannerCandidates.findIndex((line) => /^(?:peer\s+review\s+timeline|follow\s+the\s+progress)/i.test(line));
  const authorBannerTitleValue = clean(authorBannerCandidates.slice(0, authorBannerStop >= 0 ? authorBannerStop : 1).join(" "));
  const authorBannerTitle = looksLikeTitle(authorBannerTitleValue) ? authorBannerTitleValue : null;
  const title = labelledTitle
    ?? authorBannerTitle
    ?? pickTitle(input.pageTitle?.replace(/\s*[-|–—]\s*Research Square.*$/i, "") ?? "", lines)
    ?? `Research Square manuscript ${externalKey}`;
  const currentRawStatus = statusFromPeerReviewBanner(lines)
    ?? labelledValue(lines, /^(?:current\s+)?(?:overall\s+)?status$/i)
    ?? findBroadStatus(lines);
  const latestProgress = labelledValue(lines, /^latest\s+progress$/i);
  const preprintDoi = labelledValue(lines, /^preprint\s+doi$/i);
  const events = extractDatedEvents(lines);
  const journalName = labelledValue(lines, /^(?:journal|journal\s+name|submitted\s+to)$/i)
    ?? journalFromPeerReviewBanner(lines)
    ?? journalFromSubmittedEvent(events.map((event) => event.title));
  return { externalKey, title, detailUrl: pageUrl.toString(), journalName, currentRawStatus, latestProgress, preprintDoi, events };
}

function extractDatedEvents(lines: string[]): ResearchSquareEvent[] {
  const events = new Map<string, ResearchSquareEvent>();
  let versionContext: { title: string; eventDate: string } | null = null;
  let pendingVersionTitle: string | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/^version\s+\d+(?:\s*\(no\s+preprint\))?$/i.test(line)) {
      pendingVersionTitle = line;
      continue;
    }
    const sameLine = splitDatedLine(lines[index]);
    const nextDate = index + 1 < lines.length ? dateFromMetadataLine(lines[index + 1]) : null;
    let title = sameLine?.title ?? (nextDate ? lines[index] : null);
    const eventDate = sameLine?.eventDate ?? nextDate;
    if (!title || !eventDate || !meaningfulEventTitle(title)) {
      if (versionContext && /^this\s+version\s+was\s+not\s+preprinted$/i.test(lines[index])) {
        addEvent(events, `${versionContext.title}: This version was not preprinted`, versionContext.eventDate, "VERSION");
      }
      continue;
    }
    if (pendingVersionTitle && /^(?:created|posted)$/i.test(title)) {
      title = `${pendingVersionTitle} ${title}`;
      pendingVersionTitle = null;
    }
    const cleanedTitle = title.replace(/^[•·]\s*/, "").trim();
    const kind = classifyEvent(cleanedTitle, normalizePublicStatus(cleanedTitle).normalizedStatus);
    addEvent(events, cleanedTitle, eventDate, kind);
    if (kind === "VERSION") versionContext = { title: cleanedTitle.replace(/\s+(?:created|posted)$/i, ""), eventDate };
    if (nextDate && !sameLine) index++;
  }
  return [...events.values()].sort((left, right) => left.eventDate.localeCompare(right.eventDate));
}

function addEvent(events: Map<string, ResearchSquareEvent>, title: string, eventDate: string, forcedKind?: ResearchSquareEvent["kind"]): void {
  const normalization = normalizePublicStatus(title);
  const kind = forcedKind ?? classifyEvent(title, normalization.normalizedStatus);
  const event: ResearchSquareEvent = { title, eventDate, kind, normalizedStatus: normalization.normalizedStatus, confidence: normalization.confidence };
  events.set(`${eventDate}|${semanticEventKey(title)}|${kind}`, event);
}

function isPureDate(value: string): boolean {
  return /^(?:on\s+)?(?:\d{1,2}\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})$/i.test(value.trim());
}

function splitDatedLine(value: string): { title: string; eventDate: string } | null {
  const datePattern = "((?:\\d{1,2}\\s+[A-Za-z]{3,9},?\\s+\\d{4})|(?:[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4})|(?:\\d{4}-\\d{2}-\\d{2}))";
  // Responsive Research Square rows sometimes concatenate two inline
  // elements as "Reviewers agreedOn 05 Aug, 2026". Try this form first so a
  // generic whitespace-before-date match does not leave "On" in the title.
  // Requiring the page's capitalized "On" also prevents the suffix of a word
  // such as "consideration" from being consumed as a delimiter.
  const match = value.match(new RegExp(`^(.{3,300}?)On\\s*${datePattern}$`))
    ?? value.match(new RegExp(`^(.{3,300}?)\\s*(?:(?:—|–|\\||\\s-\\s)\\s*|\\s+on\\s+|\\s+)${datePattern}$`, "i"));
  if (!match) return null;
  const eventDate = parseScholarOneDate(match[2]);
  return eventDate ? { title: match[1].trim(), eventDate } : null;
}

function dateFromMetadataLine(value: string): string | null {
  if (isPureDate(value)) return parseScholarOneDate(value);
  const match = value.match(/^(?:invitations?\s+sent\s+on|on)\s+(.+)$/i);
  return match ? parseScholarOneDate(match[1]) : null;
}

function classifyEvent(title: string, normalizedStatus: ResearchSquareEvent["normalizedStatus"]): ResearchSquareEvent["kind"] {
  if (/^version\s+\d+\b/i.test(title)) return "VERSION";
  if (/\b(?:no\s+preprint|not\s+preprinted|was\s+not\s+preprinted)\b/i.test(title)) return "VERSION";
  if (/\b(?:preprint\s+(?:posted|published|available)|posted\s+as\s+(?:a\s+)?preprint|published\s+on\s+research\s+square)\b/i.test(title)) return "PREPRINT";
  if (normalizedStatus !== "UNKNOWN" || /\b(?:submitted\s+to|submission\s+checks?|editor|reviewers?|peer\s+review|decision|revision|accepted|rejected)\b/i.test(title)) return "JOURNAL_STATUS";
  return "PROGRESS";
}

function meaningfulEventTitle(value: string): boolean {
  if (value.length < 3 || value.length > 300 || parseScholarOneDate(value)) return false;
  return /\b(?:version|created|posted|preprint|submitted|submission|editor|invited|assigned|review\w*|revision|decision|accepted|rejected|production|checks?|progress)\b/i.test(value);
}

function pickTitle(primary: string, lines: string[]): string | null {
  const cleanedPrimary = clean(primary);
  if (looksLikeTitle(cleanedPrimary)) return cleanedPrimary;
  const labelled = labelledValue(lines, /^(?:manuscript|article|submission)?\s*title$/i);
  if (labelled && looksLikeTitle(labelled)) return labelled;
  return lines.find(looksLikeTitle) ?? null;
}

function looksLikeTitle(value: string): boolean {
  return value.length >= 18 && value.length <= 500
    && !/^(?:you\s+are\s+the\s+author\s+of\s+this\s+submission|follow\s+the\s+progress\s+of\s+your\s+submission|my\s+articles|research\s+square|latest\s+progress|peer\s+review\s+timeline|view\s+details|upload\s+new\s+version|under\s+consideration|status)$/i.test(value)
    && !parseScholarOneDate(value)
    && value.split(/\s+/).length >= 3;
}

function labelledValue(lines: string[], label: RegExp): string | null {
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (label.test(line)) return clean(lines[index + 1] ?? "") || null;
    const colon = line.match(/^(.{1,80}?):\s+(.{1,500})$/);
    if (colon && label.test(colon[1])) return clean(colon[2]) || null;
  }
  return null;
}

function journalFromSubmittedEvent(lines: string[]): string | null {
  for (const line of lines) {
    const match = line.match(/\b(?:first\s+)?submitted\s+to\s+(.{3,220}?)(?:\s+(?:on\s+)?\d{1,2}\s+[A-Za-z]{3,9}|\s*(?:—|–|\||\s-\s)\s*\d|$)/i);
    if (match) return clean(match[1]);
  }
  return null;
}

function findBroadStatus(lines: string[]): string | null {
  return lines.find((line) => /^(?:under\s+consideration|in\s+review|preprint\s+in\s+production|posted|published|withdrawn)$/i.test(line)) ?? null;
}

function statusFromPeerReviewBanner(lines: string[]): string | null {
  for (const line of lines) {
    const match = line.match(/\bthis\s+submission\s+is\s+(.{3,100}?)\s+at\s+.{3,220}$/i);
    if (match) return clean(match[1]).replace(/^[-–—:\s]+|[-–—:\s]+$/g, "");
  }
  return null;
}

function journalFromPeerReviewBanner(lines: string[]): string | null {
  for (const line of lines) {
    const match = line.match(/\bthis\s+submission\s+is\s+.{3,100}?\s+at\s+(.{3,220})$/i);
    if (match) return clean(match[1]).replace(/[.\s]+$/g, "");
  }
  return null;
}

function informationScore(record: ResearchSquareRecord): number {
  return record.title.length + (record.journalName ? 100 : 0) + (record.currentRawStatus ? 50 : 0) + (record.latestProgress ? 50 : 0);
}

function semanticEventKey(value: string): string {
  return clean(value).normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function cleanLines(value: string): string[] { return value.split(/\r?\n/).map(clean).filter(Boolean); }
function clean(value: string): string { return String(value || "").replace(/\s+/g, " ").trim().slice(0, 500); }
function stableTextHash(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index++) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return (hash >>> 0).toString(36);
}
