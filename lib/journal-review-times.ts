export type JournalReviewTime = {
  days: number;
  metric: "FIRST_DECISION" | "FIRST_REVIEW_DECISION" | "REVISION_DECISION";
  sourceKind: "PUBLISHER" | "AUTHOR_REPORTS";
  statistic: "MEDIAN" | "MEAN";
  sourceUrl: string;
  sourceLabel: string;
  retrievedAt: string;
  originalValue: string;
};

export type JournalReviewTimeEntry = {
  names: string[];
  issns: string[];
  times: JournalReviewTime[];
};

// No proprietary or personal third-party review-time catalogue is bundled in
// the public repository. Users may configure a local offline reference file
// (`journal-review-times.json`) in their application data directory.
let localEntries: JournalReviewTimeEntry[] = [];

export function configureJournalReviewTimes(entries: JournalReviewTimeEntry[]): void {
  localEntries = entries
    .filter((entry) => Array.isArray(entry?.names) && Array.isArray(entry?.issns) && Array.isArray(entry?.times))
    .map((entry) => ({
      names: entry.names.filter((name): name is string => typeof name === "string" && name.trim().length > 0),
      issns: entry.issns.filter((issn): issn is string => typeof issn === "string" && issn.trim().length > 0),
      times: entry.times
        .filter((time) => time && typeof time.days === "number" && Number.isFinite(time.days) && time.days > 0)
        .map((time) => ({ ...time })),
    }))
    .filter((entry) => (entry.names.length > 0 || entry.issns.length > 0) && entry.times.length > 0);
}

export function resetJournalReviewTimes(): void {
  localEntries = [];
}

/** Local evidence catalogue lookup; matching uses exact identities, never fuzzy titles. */
export function journalReviewTimes(journal: { name: string; issn?: string | null; eissn?: string | null }): JournalReviewTime[] {
  const name = normalize(journal.name);
  return localEntries.find((entry) => entry.names.some((alias) => normalize(alias) === name)
    || entry.issns.some((issn) => issn === journal.issn || issn === journal.eissn))?.times.map((time) => ({ ...time })) ?? [];
}

function normalize(value: string) {
  return value.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
}
