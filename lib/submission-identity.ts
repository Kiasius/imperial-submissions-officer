export function canonicalPlatformManuscriptId(platformKey: string, externalId: string): string {
  const cleaned = externalId.replace(/\s+/g, "").replace(/[),;]+$/, "");
  if (platformKey.toLowerCase() !== "scholarone") return cleaned;
  return cleaned.replace(/(?:[._/-]R(?:EV(?:ISION)?)?\d+)$/i, "");
}

export function samePlatformSubmissionId(platformKey: string, left: string, right: string): boolean {
  return canonicalPlatformManuscriptId(platformKey, left).toLowerCase()
    === canonicalPlatformManuscriptId(platformKey, right).toLowerCase();
}

export function scholarOneRevisionNumber(externalId: string): number {
  const match = externalId.replace(/\s+/g, "").match(/(?:[._/-]R(?:EV(?:ISION)?)?(\d+))$/i);
  return match ? Number(match[1]) : 0;
}

export function platformSubmissionIdentity(
  platformKey: string,
  accountOrSiteKey: string,
  externalId: string,
): string {
  return [
    platformKey.trim().toLowerCase(),
    accountOrSiteKey.trim().toLowerCase(),
    canonicalPlatformManuscriptId(platformKey, externalId).toLowerCase(),
  ].join(":");
}

export function normalizePaperTitle(value: string): string {
  return value
    .normalize("NFKD")
    .toLowerCase()
    // Research Square occasionally inserts zero-width layout characters in
    // article titles. They are not word separators and must not turn
    // "anInstitutional" into a different identity when a hidden U+200B is present.
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function paperTitleSimilarity(left: string, right: string): number {
  const normalizedLeft = normalizePaperTitle(left);
  const normalizedRight = normalizePaperTitle(right);
  if (!normalizedLeft || !normalizedRight) return 0;
  if (normalizedLeft === normalizedRight) return 1;
  const leftTokens = new Set(normalizedLeft.split(" ").filter((token) => token.length > 2));
  const rightTokens = new Set(normalizedRight.split(" ").filter((token) => token.length > 2));
  if (!leftTokens.size || !rightTokens.size) return 0;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection++;
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return union ? intersection / union : 0;
}

export function orderedManuscriptPair(leftId: string, rightId: string): [string, string] {
  return leftId.localeCompare(rightId) <= 0 ? [leftId, rightId] : [rightId, leftId];
}
