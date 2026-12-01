import type { NormalizedStatus } from "../db/schema";

export const STATUS_LABELS: Record<NormalizedStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  TECHNICAL_CHECK: "Technical Check",
  WITH_EDITORIAL_OFFICE: "With Editorial Office",
  EDITOR_ASSIGNED: "Editor Assigned",
  WITH_EDITOR: "With Editor",
  REVIEWER_INVITATION: "Reviewer Invitation",
  UNDER_REVIEW: "Under Review",
  REVIEWS_COMPLETED: "Reviews Completed",
  DECISION_PENDING: "Decision Pending",
  REVISION_REQUESTED: "Revision Requested",
  MINOR_REVISION: "Minor Revision",
  MAJOR_REVISION: "Major Revision",
  REVISION_SUBMITTED: "Revision Submitted",
  ACCEPTED: "Accepted",
  PRODUCTION: "Production",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  UNKNOWN: "Unknown",
};

export const ACTIVE_STATUSES = new Set<NormalizedStatus>([
  "SUBMITTED",
  "TECHNICAL_CHECK",
  "WITH_EDITORIAL_OFFICE",
  "EDITOR_ASSIGNED",
  "WITH_EDITOR",
  "REVIEWER_INVITATION",
  "UNDER_REVIEW",
  "REVIEWS_COMPLETED",
  "DECISION_PENDING",
  "REVISION_REQUESTED",
  "MINOR_REVISION",
  "MAJOR_REVISION",
  "REVISION_SUBMITTED",
]);

export const TERMINAL_STATUSES = new Set<NormalizedStatus>([
  "PUBLISHED",
  "REJECTED",
  "WITHDRAWN",
]);

export const WORKFLOW_CATEGORY_LABELS = {
  DRAFT: "Draft",
  SUBMITTED: "Submission stage",
  WITH_EDITORIAL: "With Editorial",
  UNDER_REVIEW: "Review stage",
  DECISION: "Decision",
  REVISION: "Revision",
  ACCEPTED: "Accepted & published",
  REJECTED: "Rejected",
  WITHDRAWN: "Withdrawn",
  UNKNOWN: "Unknown",
} as const;

export type WorkflowCategory = keyof typeof WORKFLOW_CATEGORY_LABELS;

/**
 * Stable, publisher-independent workflow buckets used by filters and summary
 * counts. The more precise normalized status and the publisher's raw wording
 * remain available on each submission and timeline event.
 */
export function workflowCategory(status: NormalizedStatus | string, hasReviewHistory = false): WorkflowCategory {
  if (status === "DRAFT") return "DRAFT";
  if (status === "SUBMITTED") return "SUBMITTED";
  if (["TECHNICAL_CHECK", "WITH_EDITORIAL_OFFICE", "EDITOR_ASSIGNED", "WITH_EDITOR", "DECISION_PENDING", "REVISION_REQUESTED", "REVISION_SUBMITTED"].includes(status)) return hasReviewHistory ? "UNDER_REVIEW" : "SUBMITTED";
  if (["REVIEWER_INVITATION", "UNDER_REVIEW", "REVIEWS_COMPLETED"].includes(status)) return "UNDER_REVIEW";
  if (["MINOR_REVISION", "MAJOR_REVISION"].includes(status)) return "UNDER_REVIEW";
  if (["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(status)) return "ACCEPTED";
  if (status === "REJECTED") return "REJECTED";
  if (status === "WITHDRAWN") return "WITHDRAWN";
  return "UNKNOWN";
}

export function isNormalizedStatus(value: string): value is NormalizedStatus {
  return value in STATUS_LABELS;
}
