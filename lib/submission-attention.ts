import type { DashboardData, DashboardSubmission } from "./server/store";

const DAY = 86400;
export const LONG_WAIT_DAYS = 84;
export const FOLLOW_UP_GRACE_MONTHS = 2;

/** Read-only projection of current papers. Polling timestamps never age a status. */
export function buildSubmissionAttention(data: DashboardData, now = Date.now() / 1000) {
  const actionPaperIds: string[] = [];
  const waitingPaperIds: string[] = [];
  let dueSoon = 0;
  let overdue = 0;
  let estimatedWaiting = 0;
  let undated = 0;
  let gracePapers = 0;
  const waits: Record<string, SubmissionWait> = {};
  const currentById = new Map(data.submissions.map((submission) => [submission.id, submission]));
  for (const paper of data.paperStates) {
    if (paper.archived || !paper.active || !paper.currentSubmissionId) continue;
    const current = currentById.get(paper.currentSubmissionId);
    if (!current || current.archived) continue;
    if (requiresAuthorAction({ ...current, normalizedStatus: paper.normalizedStatus })) {
      actionPaperIds.push(paper.manuscriptId);
      if (current.deadlineAt != null) {
        // Deadlines are calendar dates; the deadline day itself is still on time.
        const days = calendarDay(current.deadlineAt) - calendarDay(now);
        if (days < 0) overdue++;
        else if (days <= 14) dueSoon++;
      }
      continue;
    }
    if (["DRAFT", "UNKNOWN", "ACCEPTED", "PRODUCTION", "PUBLISHED", "REJECTED", "WITHDRAWN"].includes(paper.normalizedStatus)) continue;
    const wait = assessSubmissionWait(data, { ...current, normalizedStatus: paper.normalizedStatus }, now);
    if (!wait) { undated++; continue; }
    waits[paper.manuscriptId] = wait;
    if (wait.graceActive) gracePapers++;
    if (wait.daysOver < 0) continue;
    waitingPaperIds.push(paper.manuscriptId);
    if (wait.estimatedStart) estimatedWaiting++;
  }
  return { actionPaperIds, waitingPaperIds, dueSoon, overdue, estimatedWaiting, undated, gracePapers, waits };
}

export type SubmissionWait = {
  expectedDays: number;
  elapsedDays: number;
  daysOver: number;
  startedAt: number;
  startLabel: string;
  estimatedStart: boolean;
  lastFollowUpAt: number | null;
  graceUntil: number | null;
  graceActive: boolean;
  nextReminderAt: number;
  metricLabel: string;
};

/** Waiting since the latest workflow progress; repeated checks never reset it. */
export function assessSubmissionWait(data: DashboardData, current: DashboardSubmission, now = Date.now() / 1000): SubmissionWait | null {
  if (requiresAuthorAction(current) || ["DRAFT", "UNKNOWN", "ACCEPTED", "PRODUCTION", "PUBLISHED", "REJECTED", "WITHDRAWN"].includes(current.normalizedStatus)) return null;
  const validDate = (value: number | null | undefined): value is number => value != null && Number.isFinite(value) && value > 0 && calendarDay(value) <= calendarDay(now);
  const history = (data.history ?? []).filter((event) => event.submissionId === current.id && validDate(event.statusAt))
    .sort((a, b) => a.statusAt! - b.statusAt!);
  const technicalRevisionWording = (raw: string) => /\b(?:technical|quality|submission|format(?:ting)?|admin(?:istrative)?|initial)\s+(?:checks?|checklists?|revisions?|amendments?)\b|\bamendments?\s+(?:requested|required|received|submitted)\b|\bsubmission\s+returned\s+to\s+publication\s+via\s+ingest\b/i.test(raw);
  const peerReviewStatuses = new Set(["REVIEWER_INVITATION", "UNDER_REVIEW", "REVIEWS_COMPLETED", "MINOR_REVISION", "MAJOR_REVISION"]);
  const firstPeerReviewAt = history
    .filter((event) => !technicalRevisionWording(event.rawStatus) && peerReviewStatuses.has(event.normalizedStatus))
    .map((event) => event.statusAt!)
    .sort((a, b) => a - b)[0] ?? null;
  const hasPreReviewOnlyHistory = firstPeerReviewAt == null
    && history.some((event) => ["SUBMITTED", "TECHNICAL_CHECK", "WITH_EDITORIAL_OFFICE", "EDITOR_ASSIGNED", "WITH_EDITOR"].includes(event.normalizedStatus));
  const isEditorialRevisionDecision = (event: (typeof history)[number]) => {
    if (technicalRevisionWording(event.rawStatus)) return false;
    if (event.normalizedStatus === "MINOR_REVISION" || event.normalizedStatus === "MAJOR_REVISION") return true;
    if (event.normalizedStatus !== "REVISION_REQUESTED") return false;
    return firstPeerReviewAt != null ? event.statusAt! >= firstPeerReviewAt : !hasPreReviewOnlyHistory;
  };
  const technicalResubmission = (raw: string, date: number) => technicalRevisionWording(raw)
    || (/\bmanuscript resubmitted\b/i.test(raw)
      && !history.some((event) => isEditorialRevisionDecision(event) && event.statusAt! <= date))
    || ((firstPeerReviewAt != null && date < firstPeerReviewAt) || hasPreReviewOnlyHistory)
      && !history.some((event) => (event.normalizedStatus === "MINOR_REVISION" || event.normalizedStatus === "MAJOR_REVISION") && event.statusAt! <= date);
  const latestRevision = history.filter((event) => (event.normalizedStatus === "REVISION_SUBMITTED"
    || /\b(?:revision received|revised manuscript (?:received|submitted)|manuscript resubmitted)\b/i.test(event.rawStatus))
    && !technicalResubmission(event.rawStatus, event.statusAt!)).at(-1);
  const lastDecision = history.filter((event) => isEditorialRevisionDecision(event)).at(-1);
  const revisionRound = (current.normalizedStatus === "REVISION_SUBMITTED" && !technicalResubmission(current.rawStatus, current.statusDate ?? now)) || Boolean(latestRevision || lastDecision)
    || /\b(?:re-review|after (?:major|minor) revision)\b/i.test(current.rawStatus);
  let startedAt: number | null = null;
  let startLabel = "Submission";
  let estimatedStart = false;
  if (revisionRound) {
    // An older revision cannot start a newer round that followed another decision.
    if (latestRevision && (!lastDecision || latestRevision.statusAt! >= lastDecision.statusAt!)) {
      startedAt = latestRevision.statusAt;
      startLabel = "Revision submitted";
      estimatedStart = !latestRevision.manualFields?.includes("statusDate") && ["SUBMISSION", "INFERRED"].includes(latestRevision.statusDateSource);
      // The current revision's manually corrected date is authoritative.
      if (current.normalizedStatus === "REVISION_SUBMITTED" && current.manualFields?.includes("statusDate") && validDate(current.statusDate)) { startedAt = current.statusDate; estimatedStart = false; }
    } else if (validDate(current.statusDate)) {
      startedAt = current.statusDate;
      startLabel = current.normalizedStatus === "REVISION_SUBMITTED" ? "Revision submitted" : "Current round (estimated start)";
      estimatedStart = current.normalizedStatus !== "REVISION_SUBMITTED";
    }
  } else if (validDate(current.submittedAt)) {
    startedAt = current.submittedAt;
  } else {
    const submissionEvent = history.find((event) => event.normalizedStatus === "SUBMITTED");
    if (submissionEvent) {
      startedAt = submissionEvent.statusAt;
      estimatedStart = !submissionEvent.manualFields?.includes("statusDate") && ["SUBMISSION", "INFERRED"].includes(submissionEvent.statusDateSource);
    } else if (validDate(current.statusDate)) {
      // An observed stage date is an estimated round start when submission is undated.
      startedAt = current.statusDate;
      startLabel = "Current status (estimated round start)";
      estimatedStart = true;
    }
  }
  // New editorial progress ends the previous wait. Only stored workflow dates
  // participate; lastCheckedAt and observation timestamps never move the clock.
  const manualDate = current.manualFields?.includes("statusDate") && validDate(current.statusDate);
  const latestProgress = history.filter((event) => !["DRAFT", "UNKNOWN"].includes(event.normalizedStatus)).at(-1);
  const progressAt = manualDate ? current.statusDate
    : Math.max(validDate(current.statusDate) ? current.statusDate : 0, latestProgress?.statusAt ?? 0) || null;
  if (validDate(progressAt) && (manualDate || !validDate(startedAt) || progressAt >= startedAt)) {
    startedAt = progressAt;
    startLabel = "Latest workflow progress";
    const fromCurrent = progressAt === current.statusDate;
    estimatedStart = !manualDate && (fromCurrent
      ? ["SUBMISSION", "INFERRED"].includes(current.statusDateSource)
      : ["SUBMISSION", "INFERRED"].includes(latestProgress?.statusDateSource ?? "INFERRED"));
  }
  if (!validDate(startedAt)) return null;
  if (startLabel === "Revision submitted" && current.normalizedStatus === "REVISION_SUBMITTED"
    && !current.manualFields?.includes("statusDate") && ["SUBMISSION", "INFERRED"].includes(current.statusDateSource)) estimatedStart = true;
  const elapsedDays = calendarDay(now) - calendarDay(startedAt);
  const expectedDays = LONG_WAIT_DAYS;
  const latestFollowUp = (data.paperEvents ?? []).filter((event) => ["FOLLOW_UP_SENT", "FOLLOW_UP_REPLY"].includes(event.type)
    && event.submissionId === current.id && event.manuscriptId === current.manuscriptId
    && validDate(event.occurredAt) && calendarDay(event.occurredAt) >= calendarDay(startedAt))
    .sort((a, b) => b.occurredAt - a.occurredAt || Number(b.type === "FOLLOW_UP_REPLY") - Number(a.type === "FOLLOW_UP_REPLY"))[0];
  const lastFollowUpAt = latestFollowUp?.occurredAt ?? null;
  const graceUntil = lastFollowUpAt == null ? null : addCalendarMonths(lastFollowUpAt, FOLLOW_UP_GRACE_MONTHS);
  const thresholdAt = addCalendarDays(startedAt, expectedDays);
  // A confirmed editorial reply starts its own two-month correspondence window.
  const nextReminderAt = graceUntil != null && (latestFollowUp?.type === "FOLLOW_UP_REPLY"
    || calendarDay(graceUntil) > calendarDay(thresholdAt)) ? graceUntil : thresholdAt;
  return { expectedDays, elapsedDays, daysOver: calendarDay(now) - calendarDay(nextReminderAt), startedAt, startLabel, estimatedStart,
    lastFollowUpAt, graceUntil, graceActive: graceUntil != null && calendarDay(now) < calendarDay(graceUntil), nextReminderAt,
    metricLabel: "Time without workflow progress" };
}

function addCalendarDays(timestamp: number, days: number) {
  const date = new Date(timestamp * 1000);
  date.setUTCDate(date.getUTCDate() + days);
  return date.getTime() / 1000;
}

export function addCalendarMonths(timestamp: number, months: number) {
  const date = new Date(timestamp * 1000);
  const originalDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(originalDay, lastDay));
  return date.getTime() / 1000;
}

function requiresAuthorAction(submission: Pick<DashboardSubmission, "normalizedStatus" | "rawStatus">) {
  if (["MINOR_REVISION", "MAJOR_REVISION", "REVISION_REQUESTED"].includes(submission.normalizedStatus)) return true;
  if (["REVISION_SUBMITTED", "DRAFT", "ACCEPTED", "PRODUCTION", "PUBLISHED", "REJECTED", "WITHDRAWN"].includes(submission.normalizedStatus)) return false;
  return /\b(?:sent back to author|returned to author|awaiting author(?:'s)? (?:revision|response|correction)|amendments? (?:requested|required)|author action required)\b/i.test(submission.rawStatus ?? "");
}

function calendarDay(timestamp: number) {
  const date = new Date(timestamp * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / (DAY * 1000));
}
