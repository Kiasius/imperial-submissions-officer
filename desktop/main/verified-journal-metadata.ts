import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { XinruiSubcategory, XinruiTier } from "../../lib/journal-ranking";
import type { LocalD1Database } from "./local-database";

export type Quartile = `Q${1 | 2 | 3 | 4}`;
export type XinruiMetadata = {
  provider: "新锐期刊分区表";
  source: string;
  year: number;
  tier: XinruiTier;
  category: string;
  categoryEn: string;
  top: boolean;
  subcategories: XinruiSubcategory[];
  retrievedAt: string;
};
export type VerifiedJournal = {
  names: string[];
  issn: string | null;
  eissn: string | null;
  indexes: string[];
  ranking: {
    provider: "Journal Citation Reports";
    source: string;
    releaseYear: number;
    dataYear: number;
    jif: number | null;
    quartile: Quartile | null;
    category?: string;
    categoryRank?: string;
    categories?: Array<{ name: string; edition: string; jifQuartile: string | null; rank: string | null }>;
    supportingSources?: string[];
    verificationNote?: string;
    xinrui?: XinruiMetadata;
    retrievedAt: string;
  };
};
export type LocalJournalCatalogue = {
  journals: VerifiedJournal[];
  siteAliases?: Record<string, string>;
};

const EMPTY_CATALOGUE: LocalJournalCatalogue = { journals: [], siteAliases: {} };

/**
 * Load an optional user-supplied local journal metadata catalogue from the
 * application's private data directory. No proprietary third-party ranking
 * database is bundled with the repository or prebuilt releases.
 */
export function loadLocalJournalCatalogue(dataDirectory?: string): LocalJournalCatalogue {
  if (!dataDirectory) return EMPTY_CATALOGUE;
  const cataloguePath = path.join(dataDirectory, "journal-catalogue.json");
  if (!existsSync(cataloguePath)) return EMPTY_CATALOGUE;
  try {
    const raw = JSON.parse(readFileSync(cataloguePath, "utf8")) as unknown;
    return normalizeLocalJournalCatalogue(raw);
  } catch {
    return EMPTY_CATALOGUE;
  }
}

export function normalizeLocalJournalCatalogue(raw: unknown): LocalJournalCatalogue {
  if (!raw || typeof raw !== "object") return EMPTY_CATALOGUE;
  const record = Array.isArray(raw) ? { journals: raw } : (raw as Record<string, unknown>);
  const journals = Array.isArray(record.journals)
    ? record.journals.filter(isVerifiedJournal)
    : [];
  const siteAliases: Record<string, string> = {};
  if (record.siteAliases && typeof record.siteAliases === "object" && !Array.isArray(record.siteAliases)) {
    for (const [key, value] of Object.entries(record.siteAliases as Record<string, unknown>)) {
      const normalizedKey = key.trim().toLowerCase();
      const normalizedValue = typeof value === "string" ? value.trim() : "";
      if (normalizedKey && normalizedValue) siteAliases[normalizedKey] = normalizedValue;
    }
  }
  return { journals, siteAliases };
}

/**
 * Refresh journal metadata from a user-supplied local catalogue without
 * replacing newer or manually curated provider records.
 */
export function repairVerifiedJournalMetadata(
  database: LocalD1Database,
  ownerId: string,
  catalogueOrDirectory?: LocalJournalCatalogue | string,
): number {
  const catalogue = typeof catalogueOrDirectory === "string"
    ? loadLocalJournalCatalogue(catalogueOrDirectory)
    : (catalogueOrDirectory ?? EMPTY_CATALOGUE);
  if (catalogue.siteAliases && Object.keys(catalogue.siteAliases).length > 0) {
    repairJournalSiteNames(database, ownerId, catalogue.siteAliases);
  }
  let changed = 0;
  for (const verified of catalogue.journals) {
    if (!verified.names.length) continue;
    const placeholders = verified.names.map(() => "lower(?)").join(", ");
    const rows = database.raw.prepare(`SELECT id, ranking_json, indexing_json FROM journals
      WHERE owner_user_id = ? AND (lower(name) IN (${placeholders})
        OR issn IN (?, ?) OR eissn IN (?, ?))`)
      .all(ownerId, ...verified.names, verified.issn, verified.eissn, verified.issn, verified.eissn) as Array<{ id: string; ranking_json: string; indexing_json: string }>;
    for (const row of rows) {
      const existing = parseRanking(row.ranking_json);
      const dataYear = Number(existing.dataYear ?? 0);
      const provider = String(existing.provider ?? "").trim().toLowerCase();
      const automaticJcr = !provider || provider === "journal citation reports" || provider === "jcr";
      if (!automaticJcr || dataYear > verified.ranking.dataYear) continue;
      if (dataYear === verified.ranking.dataYear && String(existing.retrievedAt ?? "") > verified.ranking.retrievedAt) continue;
      if (JSON.stringify(existing) === JSON.stringify(verified.ranking) && row.indexing_json === JSON.stringify(verified.indexes)) continue;
      changed += Number(database.raw.prepare(`UPDATE journals SET issn = COALESCE(issn, ?),
        eissn = COALESCE(eissn, ?), indexing_json = ?, ranking_json = ?,
        last_verified_at = unixepoch(), updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?`)
        .run(verified.issn, verified.eissn, JSON.stringify(verified.indexes), JSON.stringify(verified.ranking), row.id, ownerId).changes);
    }
  }
  return changed;
}

// Generic platform/page titles can have been shared by several journals.
// Resolve each submission separately using user-configured site aliases; its
// events retain the same submission ID.
function repairJournalSiteNames(database: LocalD1Database, ownerId: string, sites: Record<string, string>): void {
  const genericNames = ["ScholarOne Manuscripts", "Submissions Being Processed for Author"];
  const siteCodes = Object.keys(sites)
    .map((key) => key.split("/").filter(Boolean).pop()?.toUpperCase())
    .filter((code): code is string => Boolean(code));
  const candidateNames = [...new Set([...genericNames, ...siteCodes])];
  const placeholders = candidateNames.map(() => "?").join(", ");
  const resolve = (value: string | null) => {
    try {
      const url = new URL(value ?? "");
      const domain = url.hostname.toLowerCase().endsWith(".manuscriptcentral.com") ? "manuscriptcentral.com"
        : url.hostname.toLowerCase().endsWith(".editorialmanager.com") ? "editorialmanager.com" : url.hostname.toLowerCase();
      return sites[`${domain}/${url.pathname.split("/").filter(Boolean)[0]?.toLowerCase()}`];
    } catch { return undefined; }
  };
  const rows = database.raw.prepare(`SELECT s.id, j.id AS journal_id, j.name,
    COALESCE(s.tracking_url, s.submission_url, j.submission_url) AS url
    FROM submissions s JOIN journals j ON j.id = s.journal_id WHERE s.owner_user_id = ?
    AND j.name IN (${placeholders})`)
    .all(ownerId, ...candidateNames) as Array<{ id: string; journal_id: string; name: string; url: string | null }>;
  database.raw.transaction(() => {
    for (const row of rows) {
      const name = resolve(row.url);
      if (!name) continue;
      let journal = database.raw.prepare("SELECT id FROM journals WHERE owner_user_id = ? AND name = ?")
        .get(ownerId, name) as { id: string } | undefined;
      if (!journal) {
        journal = { id: `journal_${crypto.randomUUID()}` };
        database.raw.prepare(`INSERT INTO journals (id, owner_user_id, name, submission_url, submission_platform_id)
          SELECT ?, owner_user_id, ?, ?, submission_platform_id FROM journals WHERE id = ? AND owner_user_id = ?`)
          .run(journal.id, name, row.url, row.journal_id, ownerId);
      }
      database.raw.prepare("UPDATE submissions SET journal_id = ?, updated_at = unixepoch() WHERE id = ? AND owner_user_id = ?")
        .run(journal.id, row.id, ownerId);
    }
    // Keep the generic journal row for reference, but hide it once no submission uses it.
    database.raw.prepare(`UPDATE journals SET archived = 1 WHERE owner_user_id = ?
      AND name IN (${placeholders})
      AND NOT EXISTS (SELECT 1 FROM submissions WHERE journal_id = journals.id)`).run(ownerId, ...candidateNames);
  })();
}

function isVerifiedJournal(value: unknown): value is VerifiedJournal {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  if (!Array.isArray(item.names) || !item.names.every((n) => typeof n === "string" && n.trim().length > 0)) return false;
  if (!Array.isArray(item.indexes) || !item.indexes.every((idx) => typeof idx === "string")) return false;
  if (!item.ranking || typeof item.ranking !== "object") return false;
  const ranking = item.ranking as Record<string, unknown>;
  return typeof ranking.provider === "string"
    && typeof ranking.dataYear === "number"
    && typeof ranking.retrievedAt === "string";
}

function parseRanking(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}
