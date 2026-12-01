export type JournalQuartile = "Q1" | "Q2" | "Q3" | "Q4";
export type XinruiTier = 1 | 2 | 3 | 4;

export type JcrCategoryRanking = {
  name: string;
  edition?: string;
  jifQuartile: JournalQuartile | null;
  rank: string | null;
};

export type XinruiSubcategory = {
  name: string;
  nameEn?: string;
  tier: XinruiTier;
};

export type XinruiPartition = {
  year: number;
  tier: XinruiTier;
  category: string;
  categoryEn?: string;
  top: boolean;
  warning?: string | null;
  subcategories?: XinruiSubcategory[];
};

export type JournalRanking = {
  label: string;
  source: string | null;
  score: number | null;
  quartiles: JournalQuartile[];
  indexes: string[];
  year: number | null;
  jif?: number | null;
  category?: string | null;
  categoryRank?: string | null;
  categories?: JcrCategoryRanking[];
  xinrui?: XinruiPartition | null;
  verificationNote?: string | null;
};

const indexPriority = ["SSCI", "SCIE", "SCI", "AHCI", "ESCI"];

export function parseJournalRanking(value: string | null, indexingValue: string | null = null): JournalRanking | null {
  if ((!value?.trim() || value.trim() === "{}") && (!indexingValue?.trim() || indexingValue.trim() === "[]")) return null;
  try {
    const ranking = parseJson(value, {});
    const indexing = parseJson(indexingValue, []);
    const parsedXinrui = parseXinruiPartition(ranking);
    const xinrui = parsedXinrui?.partition ?? null;
    const xinruiField = xinrui ? { xinrui } : {};
    const jcrRanking = stripXinruiField(ranking);
    const entries = flattenEntries(jcrRanking);
    const indexingEntries = flattenEntries(indexing, "indexing");
    const source = firstText(entries, ["source", "rankingsource", "provider"]);
    const quartiles = uniqueQuartiles([...entries, ...indexingEntries]);
    const indexes = uniqueIndexes([...entries, ...indexingEntries]);
    const year = newestYear(entries);
    const jif = firstNumber(entries, ["jif", "impactfactor"]);
    const jifField = jif !== null ? { jif } : {};
    const jcrDetails = parseJcrDetails(jcrRanking);
    const verificationNote = firstText(entries, ["verificationnote", "note"]);
    const noteField = verificationNote ? { verificationNote } : {};
    const bestQuartile = quartiles[0] ?? null;
    if (bestQuartile) {
      const quartile = Number(bestQuartile.slice(1));
      return { label: bestQuartile, source, score: 4_000_000 - quartile * 100_000, quartiles, indexes, year, ...jifField, ...jcrDetails, ...noteField, ...xinruiField };
    }
    const ordinalRank = firstNumber(entries, ["rank", "ranking", "position"]);
    if (ordinalRank !== null && ordinalRank > 0) {
      return { label: `#${ordinalRank}`, source, score: 2_000_000 - ordinalRank, quartiles, indexes, year, ...jifField, ...jcrDetails, ...noteField, ...xinruiField };
    }
    const impact = firstNumber(entries, ["impactfactor", "jif", "sjr", "citescore", "score"]);
    if (impact !== null) {
      const keys = new Set(entries.map(([key]) => key));
      const metric = keys.has("sjr") ? "SJR" : keys.has("citescore") ? "CiteScore" : keys.has("jif") || keys.has("impactfactor") ? "Impact factor" : "Score";
      return { label: `${metric} ${impact}`, source, score: 1_000_000 + impact, quartiles, indexes, year, ...jifField, ...jcrDetails, ...noteField, ...xinruiField };
    }
    const label = firstText(entries, ["label", "tier", "rankinglabel", "value"]);
    if (label) return { label, source, score: null, quartiles, indexes, year, ...jifField, ...jcrDetails, ...noteField, ...xinruiField };
    if (indexes.length) return { label: indexes.join(" / "), source, score: null, quartiles, indexes, year, ...jifField, ...jcrDetails, ...noteField, ...xinruiField };
    if (xinrui) {
      return {
        label: formatXinruiLabel(xinrui),
        source: parsedXinrui?.source ?? source,
        score: null,
        quartiles,
        indexes,
        year: year ?? xinrui.year,
        ...jifField,
        ...jcrDetails,
        ...noteField,
        xinrui,
      };
    }
    return null;
  } catch { return null; }
}

export function parseJournalVerificationNote(value: string | null): string | null {
  if (!value?.trim() || value.trim() === "{}") return null;
  try {
    const parsed = parseJson(value, {});
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const note = (parsed as Record<string, unknown>).verificationNote;
    return typeof note === "string" && note.trim() ? note.trim() : null;
  } catch {
    return null;
  }
}

export function formatJcrTooltip(ranking: JournalRanking): string {
  const parts: string[] = [];
  const head = [
    ranking.year ? `${ranking.year} JCR` : "JCR",
    ranking.quartiles[0] ?? null,
    ranking.jif != null ? `JIF ${ranking.jif.toFixed(1)}` : null,
    ranking.indexes.length ? ranking.indexes.join(" / ") : null,
  ].filter(Boolean).join(" · ");
  if (head) parts.push(head);
  if (ranking.categories?.length) {
    parts.push(
      ranking.categories
        .map((cat) => `${cat.name}${cat.jifQuartile ? ` ${cat.jifQuartile}` : ""}${cat.rank ? ` (${cat.rank})` : ""}`)
        .join("；"),
    );
  } else if (ranking.category) {
    parts.push(`${ranking.category}${ranking.categoryRank ? ` (${ranking.categoryRank})` : ""}`);
  }
  return parts.join(" · ");
}

export type UiLocale = "zh" | "en";

export function detectUiLocale(): UiLocale {
  if (typeof navigator === "undefined") return "en";
  return /^zh\b/i.test(navigator.language || "") ? "zh" : "en";
}

export function formatXinruiTier(tier: XinruiTier, locale: UiLocale = "zh"): string {
  return locale === "en" ? `Tier ${tier}` : `${tier}区`;
}

export function formatXinruiLabel(xinrui: Pick<XinruiPartition, "tier" | "top">, locale: UiLocale = "zh"): string {
  if (locale === "en") return `XR-Scholar Tier ${xinrui.tier}${xinrui.top ? " Top" : ""}`;
  return `新锐${xinrui.tier}区${xinrui.top ? " Top" : ""}`;
}

export function formatXinruiTooltip(xinrui: XinruiPartition, locale: UiLocale = "zh"): string {
  if (locale === "en") {
    const field = xinrui.categoryEn ?? xinrui.category;
    const head = `${xinrui.year} XR-Scholar Partition · Field: ${field} Tier ${xinrui.tier}${xinrui.top ? " (Top)" : ""}`;
    const subs = xinrui.subcategories?.length
      ? ` · Subfields: ${xinrui.subcategories.map((sub) => `${sub.nameEn ?? sub.name} Tier ${sub.tier}`).join(", ")}`
      : "";
    const warn = xinrui.warning ? ` · Warning: ${xinrui.warning}` : "";
    return `${head}${subs}${warn}`;
  }
  const head = `${xinrui.year} 新锐期刊分区表 · 大类：${xinrui.category} ${xinrui.tier}区${xinrui.top ? " (Top)" : ""}`;
  const subs = xinrui.subcategories?.length
    ? ` · 小类：${xinrui.subcategories.map((sub) => `${sub.name} ${sub.tier}区`).join("、")}`
    : "";
  const warn = xinrui.warning ? ` · 预警标记：${xinrui.warning}` : "";
  return `${head}${subs}${warn}`;
}

export function primaryJournalClassification(ranking: JournalRanking | null): string | null {
  if (!ranking?.quartiles.length) return null;
  const index = ranking.indexes.slice().sort((left, right) => indexRank(left) - indexRank(right))[0] ?? null;
  return `${index ? `${index} · ` : ""}JCR ${ranking.quartiles[0]}`;
}

function parseJson(value: string | null, fallback: unknown): unknown {
  if (!value?.trim()) return fallback;
  return JSON.parse(value);
}

function stripXinruiField(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (!("xinrui" in record)) return value;
  const copy = { ...record };
  delete copy.xinrui;
  return copy;
}

function parseJcrDetails(ranking: unknown): Pick<JournalRanking, "category" | "categoryRank" | "categories"> {
  if (!ranking || typeof ranking !== "object" || Array.isArray(ranking)) return {};
  const record = ranking as Record<string, unknown>;
  const category = typeof record.category === "string" && record.category.trim() ? record.category.trim() : undefined;
  const categoryRank = typeof record.categoryRank === "string" && record.categoryRank.trim() ? record.categoryRank.trim() : undefined;
  const categories: JcrCategoryRanking[] = [];
  if (Array.isArray(record.categories)) {
    for (const item of record.categories) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const name = typeof entry.name === "string" ? entry.name.trim() : "";
      if (!name) continue;
      const edition = typeof entry.edition === "string" && entry.edition.trim() ? entry.edition.trim() : undefined;
      const rawQuartile = typeof entry.jifQuartile === "string" ? entry.jifQuartile.trim().toUpperCase() : "";
      const jifQuartile = /^Q[1-4]$/.test(rawQuartile) ? (rawQuartile as JournalQuartile) : null;
      const rank = typeof entry.rank === "string" && entry.rank.trim() && entry.rank.trim().toUpperCase() !== "N/A"
        ? entry.rank.trim()
        : null;
      categories.push({ name, ...(edition ? { edition } : {}), jifQuartile, rank });
    }
  }
  return {
    ...(category ? { category } : {}),
    ...(categoryRank ? { categoryRank } : {}),
    ...(categories.length ? { categories } : {}),
  };
}

function parseXinruiTierValue(value: unknown): XinruiTier | null {
  if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 4) {
    return value as XinruiTier;
  }
  if (typeof value === "string") {
    const match = value.match(/([1-4])/);
    if (match) return Number(match[1]) as XinruiTier;
  }
  return null;
}

function parseXinruiPartition(ranking: unknown): { partition: XinruiPartition; source: string | null } | null {
  if (!ranking || typeof ranking !== "object" || Array.isArray(ranking)) return null;
  const raw = (ranking as Record<string, unknown>).xinrui;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const tier = parseXinruiTierValue(record.tier);
  const category = typeof record.category === "string" ? record.category.trim() : "";
  if (!tier || !category) return null;
  const year = Number.isFinite(Number(record.year)) && Number(record.year) >= 2020 ? Number(record.year) : 2026;
  const categoryEn = typeof record.categoryEn === "string" && record.categoryEn.trim() ? record.categoryEn.trim() : undefined;
  const top = record.top === true || (typeof record.top === "string" && record.top.trim().toLowerCase() === "top");
  const warning = typeof record.warning === "string" && record.warning.trim() ? record.warning.trim() : undefined;
  const subcategories: XinruiSubcategory[] = [];
  if (Array.isArray(record.subcategories)) {
    for (const item of record.subcategories) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const sub = item as Record<string, unknown>;
      const name = typeof sub.name === "string" ? sub.name.trim() : "";
      const subTier = parseXinruiTierValue(sub.tier);
      if (!name || !subTier) continue;
      const nameEn = typeof sub.nameEn === "string" && sub.nameEn.trim() ? sub.nameEn.trim() : undefined;
      subcategories.push({ name, ...(nameEn ? { nameEn } : {}), tier: subTier });
    }
  }
  const source = typeof record.source === "string" && record.source.trim()
    ? record.source.trim()
    : typeof record.provider === "string" && record.provider.trim()
      ? record.provider.trim()
      : null;
  return {
    source,
    partition: {
      year,
      tier,
      category,
      ...(categoryEn ? { categoryEn } : {}),
      top,
      ...(warning ? { warning } : {}),
      ...(subcategories.length ? { subcategories } : {}),
    },
  };
}

function flattenEntries(value: unknown, parentKey = ""): Array<[string, unknown]> {
  if (Array.isArray(value)) return value.flatMap((item) => flattenEntries(item, parentKey));
  if (!value || typeof value !== "object") return parentKey ? [[normalizeKey(parentKey), value]] : [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
    const entry: [string, unknown] = [normalizeKey(key), item];
    return item && typeof item === "object" ? [entry, ...flattenEntries(item, key)] : [entry];
  });
}

function uniqueQuartiles(entries: Array<[string, unknown]>): JournalQuartile[] {
  const values = new Set<JournalQuartile>();
  for (const [key, item] of entries) {
    if (!/(?:quartile|\bq\b|jcrq)/i.test(key)) continue;
    for (const match of String(item).matchAll(/\bQ?([1-4])\b/gi)) values.add(`Q${match[1]}` as JournalQuartile);
  }
  return [...values].sort((left, right) => Number(left.slice(1)) - Number(right.slice(1)));
}

function uniqueIndexes(entries: Array<[string, unknown]>): string[] {
  const values = new Set<string>();
  for (const [key, item] of entries) {
    const include = /(?:index|indexing|collection|edition|wos)/i.test(key) || typeof item === "string";
    if (!include) continue;
    const text = String(item).toUpperCase();
    if (/\bSSCI\b|SOCIAL SCIENCES CITATION INDEX/.test(text)) values.add("SSCI");
    if (/\bSCIE\b|SCIENCE CITATION INDEX EXPANDED/.test(text)) values.add("SCIE");
    else if (/\bSCI\b|SCIENCE CITATION INDEX/.test(text)) values.add("SCI");
    if (/\bAHCI\b|ARTS\s*(?:&|AND)\s*HUMANITIES CITATION INDEX/.test(text)) values.add("AHCI");
    if (/\bESCI\b|EMERGING SOURCES CITATION INDEX/.test(text)) values.add("ESCI");
  }
  return [...values].sort((left, right) => indexRank(left) - indexRank(right));
}

function newestYear(entries: Array<[string, unknown]>): number | null {
  const years = entries.filter(([key]) => /(?:year|edition|jcryear)/i.test(key)).flatMap(([, item]) => String(item).match(/\b20\d{2}\b/g) ?? []).map(Number);
  return years.length ? Math.max(...years) : null;
}

function firstText(entries: Array<[string, unknown]>, keys: string[]): string | null {
  const match = entries.find(([key, item]) => keys.includes(key) && typeof item === "string" && item.trim());
  return typeof match?.[1] === "string" ? match[1].trim() : null;
}

function firstNumber(entries: Array<[string, unknown]>, keys: string[]): number | null {
  const match = entries.find(([key, item]) => keys.includes(key) && item !== null && item !== undefined && Number.isFinite(Number(item)));
  return match ? Number(match[1]) : null;
}

function normalizeKey(value: string): string { return value.toLowerCase().replace(/[^a-z0-9]/g, ""); }
function indexRank(value: string): number { const index = indexPriority.indexOf(value); return index === -1 ? indexPriority.length : index; }
