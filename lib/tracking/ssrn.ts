import { parseScholarOneDate } from "./scholarone-adapter";
import { normalizePublicStatus } from "./status-normalizer";
import type { BrowserScanCell } from "./browser-scan";
import type { ResearchSquareBlock, ResearchSquareLink, ResearchSquareRecord } from "./research-square";
import type { ScholarOneSubmissionCandidate } from "./scholarone-adapter";

export type ParsedSsrnScan = {
  platform: "ssrn";
  pageUrl: string;
  scanType: "ACCOUNT_LIST";
  records: ResearchSquareRecord[];
  siteCode: "ssrn";
  submissionId: null;
  submissions: ScholarOneSubmissionCandidate[];
};

export function parseSsrnScan(input: {
  pageUrl: string;
  pageText: string;
  tables?: BrowserScanCell[][][];
  links?: ResearchSquareLink[];
  blocks?: ResearchSquareBlock[];
}): ParsedSsrnScan {
  const pageUrl = validateSsrnUrl(input.pageUrl);
  if (!/my\s+papers|publicly\s+available\s+papers|abstract\s+id/i.test(input.pageText)) {
    throw new Error("SSRN is not showing the signed-in My Papers dashboard. Sign in and open My Papers, then synchronize again.");
  }
  const records = extractSsrnRows(input.tables ?? [], pageUrl);
  if (!records.length) {
    throw new Error("No SSRN paper rows were recognized. Open My Papers and wait until the paper tables are visible before synchronizing again.");
  }
  return { platform: "ssrn", pageUrl: pageUrl.toString(), scanType: "ACCOUNT_LIST", records, siteCode: "ssrn", submissionId: null, submissions: [] };
}

export function validateSsrnUrl(value: string | URL): URL {
  const url = value instanceof URL ? new URL(value) : new URL(value);
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || (hostname !== "ssrn.com" && !hostname.endsWith(".ssrn.com"))) {
    throw new Error("SSRN scanning requires a standard HTTPS page on ssrn.com.");
  }
  url.hash = "";
  return url;
}

function extractSsrnRows(tables: BrowserScanCell[][][], pageUrl: URL): ResearchSquareRecord[] {
  const records = new Map<string, ResearchSquareRecord>();
  for (const table of tables) {
    if (table.length < 2) continue;
    for (let headerIndex = 0; headerIndex < table.length; headerIndex += 1) {
      const headers = table[headerIndex].map((cell) => clean(cell.text).toLowerCase());
      const column = (pattern: RegExp) => headers.findIndex((header) => pattern.test(header));
      const idIndex = column(/abstract\s*id/);
      const titleIndex = column(/^title$|paper\s*title/);
      const dateIndex = column(/date\s*created|last\s*updated/);
      const statusIndex = column(/^status$/);
      const publicIndex = column(/public\s*view|edocument/);
      const availabilityIndex = column(/availability/);
      const viewsIndex = column(/views|downloads/);
      if (idIndex < 0 || titleIndex < 0 || statusIndex < 0) continue;
      for (const row of table.slice(headerIndex + 1)) {
        const rowText = clean(row.map((cell) => cell.text).join(" "));
        if (/abstract\s*id/i.test(rowText) && /\btitle\b/i.test(rowText) && /\bstatus\b/i.test(rowText)) break;
      const idCell = row[idIndex];
      const externalKey = clean(idCell?.lines?.[0] ?? idCell?.text ?? "").match(/\d{4,}/)?.[0] ?? "";
      const title = clean(row[titleIndex]?.text ?? "");
      const rawStatus = clean(row[statusIndex]?.lines?.[0] ?? row[statusIndex]?.text ?? "");
      if (!externalKey || !title || !rawStatus) continue;
      const dates = extractDates(row[dateIndex]);
      const createdAt = dates[0] ?? null;
      const updatedAt = dates.at(-1) ?? createdAt;
      const publicText = clean(row[publicIndex]?.text ?? "");
      const availability = clean(row[availabilityIndex]?.text ?? "");
      const metrics = clean(row[viewsIndex]?.text ?? "");
      const isPublic = /^approved$/i.test(rawStatus) && /yes/i.test(publicText);
      const normalization = normalizePublicStatus(rawStatus);
      const detailUrl = idCell?.href
        ? new URL(idCell.href, pageUrl).toString()
        : `https://papers.ssrn.com/sol3/papers.cfm?abstract_id=${externalKey}`;
      const events = [] as ResearchSquareRecord["events"];
      if (createdAt) events.push({
        title: "SSRN record created", eventDate: createdAt, kind: "PROGRESS",
        normalizedStatus: "SUBMITTED", confidence: "HIGH",
      });
      if (updatedAt) events.push({
        title: isPublic ? "SSRN preprint publicly available" : `SSRN status: ${rawStatus}`,
        eventDate: updatedAt, kind: isPublic ? "PREPRINT" : "PROGRESS",
        normalizedStatus: isPublic ? "PUBLISHED" : normalization.normalizedStatus,
        confidence: isPublic ? "EXACT" : normalization.confidence,
      });
      records.set(externalKey, {
        externalKey, title, detailUrl, journalName: null, currentRawStatus: rawStatus,
        latestProgress: [isPublic ? "Publicly available" : availability, metrics].filter(Boolean).join(" · ") || null,
        preprintDoi: null,
        events: events.filter((event, index, all) => all.findIndex((other) => other.eventDate === event.eventDate && other.title === event.title) === index),
      });
      }
    }
  }
  return [...records.values()];
}

function clean(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function extractDates(cell: BrowserScanCell | undefined): string[] {
  if (!cell) return [];
  const candidates = cell.lines?.length
    ? cell.lines
    : cell.text.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-](?:\d{2}|\d{4})|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})\b/g) ?? [cell.text];
  return candidates.map((value) => parseScholarOneDate(value)).filter((value): value is string => Boolean(value));
}
