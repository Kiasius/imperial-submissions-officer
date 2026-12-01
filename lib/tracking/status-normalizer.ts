import type { NormalizationResult } from "./types";

const rules: Array<{ id: string; pattern: RegExp; status: NormalizationResult["normalizedStatus"]; confidence: "HIGH" | "MEDIUM" }> = [
  { id: "required-reviews-complete", pattern: /\brequired\s+reviews?\s+(?:are\s+)?completed?\b/i, status: "DECISION_PENDING", confidence: "HIGH" },
  { id: "decision-pending", pattern: /\b(decision\s+(?:in\s+process|pending|being\s+made)|awaiting\s+(?:editor(?:ial)?\s+)?decision|awaiting\s+(?:ae|eic|editor)\s+(?:recommendation|decision)|pending\s+(?:editorial\s+)?decision)\b/i, status: "DECISION_PENDING", confidence: "HIGH" },
  // A revised manuscript can be back with reviewers. Match that transition
  // before the generic Major/Minor Revision decision wording below.
  { id: "revision-under-review", pattern: /\b(?:re[- ]?review\s+after\s+(?:a\s+)?(?:major|minor)\s+revision|(?:revised\s+manuscript|revision)\s+(?:is\s+)?(?:under|in)\s+(?:peer\s+)?review)\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  // Technical, quality, formatting, and administrative revisions happen before
  // peer review and must not be classified as editorial revision decisions.
  { id: "technical-check", pattern: /\b(technical|quality|submission|format(?:ting)?|admin(?:istrative)?)\s+(?:checks?|revisions?)\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "amendment-requested", pattern: /\bamendment\s+requested\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "amendment-received", pattern: /\bamendment\s+(?:has\s+been\s+)?(?:received|submitted)\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "returned-to-author", pattern: /\bsubmission\s+returned\s+to\s+(?:the\s+)?author\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "sent-back-author", pattern: /\bsent\s+back\s+to\s+(?:the\s+)?author\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "ingestion-error", pattern: /\bingestion\s+error\b/i, status: "TECHNICAL_CHECK", confidence: "MEDIUM" },
  { id: "minor-revision", pattern: /\bminor\s+revisions?\b/i, status: "MINOR_REVISION", confidence: "HIGH" },
  { id: "major-revision", pattern: /\bmajor\s+revisions?\b/i, status: "MAJOR_REVISION", confidence: "HIGH" },
  { id: "revision-requested", pattern: /\b(?:revision\s+requested|revisions?\s+required)\b/i, status: "REVISION_REQUESTED", confidence: "HIGH" },
  { id: "revision-received", pattern: /\brevision\s+(?:has\s+been\s+)?received\b/i, status: "REVISION_SUBMITTED", confidence: "HIGH" },
  { id: "revision-submitted", pattern: /\b(revision|revised\s+manuscript)\s+(?:has\s+been\s+)?submitted\b/i, status: "REVISION_SUBMITTED", confidence: "HIGH" },
  { id: "manuscript-resubmitted", pattern: /\bmanuscript\s+resubmitted\b/i, status: "REVISION_SUBMITTED", confidence: "HIGH" },
  { id: "reviews-complete", pattern: /\breviews?\s+(?:are\s+)?completed?\b/i, status: "REVIEWS_COMPLETED", confidence: "HIGH" },
  { id: "review-in-progress", pattern: /\breview\s+(?:is\s+)?in\s+progress\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "out-for-review", pattern: /\bout\s+for\s+(?:peer\s+)?review\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "under-review", pattern: /\b(under|in)\s+(?:peer\s+)?review\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "reviewer-invitation", pattern: /\b(reviewer(?:\(s\))?\s+invitation|(?:first\s+)?reviewers?(?:\(s\))?\s+(?:invited|assigned)|inviting\s+reviewers?|awaiting\s+reviewer\s+(?:assignment|response))\b/i, status: "REVIEWER_INVITATION", confidence: "HIGH" },
  // Reviewer selection is still an editor-side task; invitations have not
  // necessarily been sent yet.
  { id: "awaiting-reviewer-selection", pattern: /\bawaiting\s+(?:reviewer|reviewers)\s+selection\b/i, status: "WITH_EDITOR", confidence: "HIGH" },
  { id: "awaiting-reviewer-scores", pattern: /\bawaiting\s+(?:reviewer\s+)?(?:scores?|reviews?|reports?)\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "reviewer-accepted", pattern: /\breviewers?(?:\(s\))?\s+(?:has\s+|have\s+)?accepted(?:\s+to\s+review)?\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "reviewer-agreed", pattern: /\breviewers?(?:\(s\))?\s+(?:has\s+|have\s+)?agreed(?:\s+to\s+review)?\b/i, status: "UNDER_REVIEW", confidence: "HIGH" },
  { id: "editor-assigned", pattern: /\b(editor|associate\s+editor|handling\s+editor)\s+assigned\b/i, status: "EDITOR_ASSIGNED", confidence: "HIGH" },
  { id: "with-editor", pattern: /\b(with|assigned\s+to)\s+(?:the\s+)?editor\b/i, status: "WITH_EDITOR", confidence: "HIGH" },
  { id: "editor-assessment", pattern: /\b(?:editorial|editor)\s+(?:assessment|screening|evaluation)\b/i, status: "WITH_EDITOR", confidence: "HIGH" },
  { id: "under-consideration", pattern: /\bunder\s+(?:editorial\s+)?consideration\b/i, status: "WITH_EDITOR", confidence: "MEDIUM" },
  { id: "editorial-office", pattern: /\b(with|at)\s+(?:the\s+)?editorial\s+office\b/i, status: "WITH_EDITORIAL_OFFICE", confidence: "HIGH" },
  { id: "journal-administrator", pattern: /\bwith\s+(?:the\s+)?journal\s+administrator\b/i, status: "WITH_EDITORIAL_OFFICE", confidence: "HIGH" },
  { id: "returned-to-publication", pattern: /\bsubmission\s+returned\s+to\s+publication\s+via\s+ingest\b/i, status: "REVISION_SUBMITTED", confidence: "MEDIUM" },
  { id: "admin-processing", pattern: /\bawaiting\s+(?:admin(?:istrative)?|editorial\s+assistant)\s+processing\b/i, status: "WITH_EDITORIAL_OFFICE", confidence: "HIGH" },
  { id: "ready-editorial-assignment", pattern: /\b(?:ready|awaiting)\s+for\s+editorial\s+assignment\b|\bawaiting\s+(?:associate\s+|handling\s+)?editor\s+assignment\b/i, status: "WITH_EDITORIAL_OFFICE", confidence: "HIGH" },
  { id: "under-processing", pattern: /^\s*under\s+processing\s*$/i, status: "WITH_EDITORIAL_OFFICE", confidence: "MEDIUM" },
  { id: "accepted", pattern: /\b(accept|accepted|acceptance)\b/i, status: "ACCEPTED", confidence: "HIGH" },
  { id: "production", pattern: /\b(in\s+production|proofs?\s+available|typesetting)\b/i, status: "PRODUCTION", confidence: "HIGH" },
  { id: "preprint-posted", pattern: /^\s*posted\s*$/i, status: "PUBLISHED", confidence: "HIGH" },
  { id: "published", pattern: /\b(published|online\s+first|version\s+of\s+record)\b/i, status: "PUBLISHED", confidence: "HIGH" },
  { id: "website-online", pattern: /\bwebsite\s+online\b/i, status: "PUBLISHED", confidence: "HIGH" },
  { id: "rejected", pattern: /\b(reject|rejected|rejection|declined|(?:desk|immediate)\s+reject)\b/i, status: "REJECTED", confidence: "HIGH" },
  { id: "withdrawn", pattern: /\bwithdrawn?\b/i, status: "WITHDRAWN", confidence: "HIGH" },
  { id: "submitted", pattern: /\b(submitted|submission\s+received|received\s+by\s+(?:the\s+)?journal|new\s+submission\s+sent\s+to\s+publication)\b/i, status: "SUBMITTED", confidence: "MEDIUM" },
  { id: "submission-created", pattern: /^\s*submission\s+created\s*$/i, status: "DRAFT", confidence: "HIGH" },
  { id: "submission-incomplete", pattern: /^\s*submission\s+incomplete\s*$/i, status: "DRAFT", confidence: "HIGH" },
  { id: "draft", pattern: /^\s*draft\s*$/i, status: "DRAFT", confidence: "HIGH" },
];

export function normalizePublicStatus(rawStatus: string): NormalizationResult {
  const normalized = rawStatus.replace(/\s+/g, " ").trim();
  const match = rules.find((rule) => rule.pattern.test(normalized));
  return {
    rawStatus: normalized,
    normalizedStatus: match?.status ?? "UNKNOWN",
    confidence: match?.confidence ?? "LOW",
    ruleId: match?.id,
  };
}
