export type StatusEventIdentityInput = {
  rawStatus: string;
  normalizedStatus: string;
  statusAt: number | null;
  manualDate: boolean;
  source?: string;
  manualCorrection?: boolean;
};

export function sameJournalWorkflowEvent(left: StatusEventIdentityInput, right: StatusEventIdentityInput): boolean {
  if (left.normalizedStatus !== right.normalizedStatus) return false;
  const leftDay = utcDay(left.statusAt);
  const rightDay = utcDay(right.statusAt);
  if ((left.manualCorrection || right.manualCorrection) && leftDay && leftDay === rightDay) return true;
  const exactText = statusTextKey(left.rawStatus) === statusTextKey(right.rawStatus);
  const researchSquareAlias = [left.source, right.source].some((source) => source === "RESEARCH_SQUARE")
    && semanticStatusKey(left.rawStatus) === semanticStatusKey(right.rawStatus);
  if (!exactText && !researchSquareAlias) return false;
  if (leftDay && rightDay) return leftDay === rightDay;
  if (!leftDay && !rightDay) return true;
  return !left.manualDate && !right.manualDate;
}

function semanticStatusKey(value: string): string {
  const key = statusTextKey(value);
  if (/reviewer.*invit|first reviewer/.test(key)) return "reviewers-invited";
  if (/reviews?.*(received|completed)|required reviews completed/.test(key)) return "reviews-completed";
  if (/editor.*assigned|assigned.*editor/.test(key)) return "editor-assigned";
  if (/submission.*(received|submitted)|submitted.*journal/.test(key)) return "submitted";
  if (/technical.*(pass|complete)|passed.*technical/.test(key)) return "technical-complete";
  return key;
}

function statusTextKey(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en").replace(/\s+/g, " ").trim();
}

function utcDay(value: number | null): string | null {
  return value === null ? null : new Date(value * 1000).toISOString().slice(0, 10);
}
