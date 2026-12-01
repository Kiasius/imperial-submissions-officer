import type { JournalQuartile, JournalRanking, XinruiTier } from "./journal-ranking";
import { journalReviewTimes, type JournalReviewTime } from "./journal-review-times";
import type { DashboardData, DashboardSubmission } from "./server/store";
import { buildSubmissionAttention, LONG_WAIT_DAYS } from "./submission-attention";
import { scholarOneRevisionNumber } from "./submission-identity";

const DAY = 86400;
const PEER_REVIEW_STATUSES = new Set([
  "REVIEWER_INVITATION",
  "UNDER_REVIEW",
  "REVIEWS_COMPLETED",
  "MINOR_REVISION",
  "MAJOR_REVISION",
  "ACCEPTED",
  "PRODUCTION",
  "PUBLISHED",
]);
const EXPLICIT_REVISION_DECISIONS = new Set([
  "MINOR_REVISION",
  "MAJOR_REVISION",
]);
const ACCEPTED_STATUSES = new Set(["ACCEPTED", "PRODUCTION", "PUBLISHED"]);
const TERMINAL_STATUSES = new Set(["ACCEPTED", "PRODUCTION", "PUBLISHED", "REJECTED", "WITHDRAWN"]);
const PRE_REVIEW_STATUSES = new Set([
  "SUBMITTED",
  "TECHNICAL_CHECK",
  "WITH_EDITORIAL_OFFICE",
  "EDITOR_ASSIGNED",
  "WITH_EDITOR",
]);

export type DurationSummary = {
  count: number;
  medianDays: number | null;
  meanDays: number | null;
  minDays: number | null;
  maxDays: number | null;
};

export type QuartileAnalyticsRow = {
  label: JournalQuartile | "Unclassified";
  attempts: number;
  activePapers: number;
  acceptedPapers: number;
  decidedAttempts: number;
  acceptedAttempts: number;
};

export type XinruiTierLabel = "1区" | "2区" | "3区" | "4区" | "未收录";

export type XinruiTierAnalyticsRow = {
  tier: XinruiTier | null;
  label: XinruiTierLabel;
  attempts: number;
  activePapers: number;
  acceptedPapers: number;
  decidedAttempts: number;
  acceptedAttempts: number;
  topAttempts: number;
  topActivePapers: number;
  topAcceptedPapers: number;
};

export type IndexSubmissionItem = {
  submissionId: string;
  manuscriptId: string;
  externalSubmissionId: string | null;
  title: string;
  journalName: string;
  quartile: JournalQuartile | "Unclassified";
  jif: number | null;
  categoryRank: string | null;
  xinruiTier: XinruiTier | null;
  xinruiTop: boolean;
  rawStatus: string;
  normalizedStatus: string;
  isDraft?: boolean;
};

export type IndexAnalyticsRow = {
  index: string;
  attempts: number;
  activePapers: number;
  acceptedPapers: number;
  journals: number;
  journalNames: string[];
  submissions: IndexSubmissionItem[];
  draftSubmissions: IndexSubmissionItem[];
};

export type UnclassifiedAnalyticsItem = {
  submissionId: string;
  manuscriptId: string;
  externalSubmissionId: string | null;
  title: string;
  journalName: string;
  rawStatus: string;
  normalizedStatus: string;
  missingJcr: boolean;
  missingXinrui: boolean;
  externalRating: string | null;
  reason: string;
};

export type PlatformAnalyticsRow = {
  key: string;
  label: string;
  attempts: number;
  active: number;
  accepted: number;
  rejected: number;
  reachedReview: number;
  decisionTurnaround: DurationSummary;
};

export type CadenceMonth = {
  month: string; // YYYY-MM
  label: string; // e.g. "Nov 26"
  submitted: number;
  revisions: number;
  decisions: number;
};

export type WaitingPaperRow = {
  manuscriptId: string;
  submissionId: string;
  title: string;
  journalName: string;
  rawStatus: string;
  normalizedStatus: string;
  elapsedDays: number;
  expectedDays: number;
  daysOver: number;
  estimatedStart: boolean;
  graceActive: boolean;
  graceUntil: number | null;
  benchmark: JournalReviewTime | null;
};

export type MultiAttemptPaperRow = {
  manuscriptId: string;
  currentSubmissionId: string | null;
  title: string;
  attempts: number;
  rejectedAttempts: number;
  currentJournal: string;
  currentStatus: string;
  active: boolean;
};

export type JifPortfolioSummary = {
  knownCount: number;
  totalCount: number;
  mean: number | null;
  median: number | null;
  max: number | null;
  maxJournalName: string | null;
};

export type SubmissionAnalytics = {
  generatedAt: number;
  totals: {
    papers: number;
    activePapers: number;
    acceptedPapers: number;
    attempts: number;
    excludedDrafts: number;
    uniqueJournals: number;
    decidedAttempts: number;
    acceptedAttempts: number;
    rejectedAttempts: number;
    withdrawnAttempts: number;
    activeAttempts: number;
  };
  funnel: {
    submitted: number;
    reachedReview: number;
    revisionInvited: number;
    acceptedOrPublished: number;
    deskRejected: number;
    postReviewRejected: number;
    unverifiedRejected: number;
    withdrawn: number;
    inSubmissionStage: number;
    inReviewStage: number;
  };
  turnaround: {
    overallDecision: DurationSummary;
    deskReject: DurationSummary;
    firstReviewedDecision: DurationSummary;
    acceptance: DurationSummary;
    undatedDecisions: number;
  };
  waiting: {
    activeWaitingTotal: number;
    longWaitCount: number;
    actionRequiredCount: number;
    graceCount: number;
    undatedCount: number;
    buckets: Array<{ key: string; label: string; count: number; tone: "ok" | "info" | "warn" | "danger" }>;
    longestWaiting: WaitingPaperRow[];
  };
  quartiles: QuartileAnalyticsRow[];
  xinruiTiers: XinruiTierAnalyticsRow[];
  xinruiTop: {
    attempts: number;
    activePapers: number;
    acceptedPapers: number;
    journals: number;
  };
  indexes: IndexAnalyticsRow[];
  jif: {
    activePapers: JifPortfolioSummary;
    acceptedPapers: JifPortfolioSummary;
    allAttempts: JifPortfolioSummary;
  };
  platforms: PlatformAnalyticsRow[];
  cadence: {
    last12Months: CadenceMonth[];
    allMonths: CadenceMonth[];
  };
  resubmissions: {
    averageAttemptsPerPaper: number | null;
    averageAttemptsToAcceptance: number | null;
    multiAttemptPapers: number;
    papersWithAttempts: number;
    topMultiAttempt: MultiAttemptPaperRow[];
  };
  followUps: {
    inquiriesSent: number;
    repliesLogged: number;
    papersInGrace: number;
    gracePapers: Array<{
      manuscriptId: string;
      submissionId: string;
      title: string;
      journalName: string;
      lastFollowUpAt: number;
      graceUntil: number;
    }>;
  };
  unclassifiedDetails: UnclassifiedAnalyticsItem[];
};

export function countableAnalyticsAttempts(submissions: DashboardSubmission[]): DashboardSubmission[] {
  const dateOnlyId = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-_/]\d{4}$/i;
  return submissions.filter((row) => {
    if (row.archived || row.normalizedStatus === "DRAFT") return false;
    if (!row.externalSubmissionId || !dateOnlyId.test(row.externalSubmissionId) || row.submittedAt == null) return true;
    const peers = submissions.filter((peer) => !peer.archived && peer.id !== row.id && peer.manuscriptId === row.manuscriptId
      && peer.journalId === row.journalId && peer.submittedAt === row.submittedAt
      && peer.externalSubmissionId && !dateOnlyId.test(peer.externalSubmissionId));
    return peers.length !== 1;
  });
}

export function canonicalJournalKey(
  journal: Pick<DashboardData["journals"][number], "id" | "issn" | "eissn"> | null | undefined,
  fallbackId: string,
): string {
  const issn = journal?.issn?.trim().toUpperCase();
  if (issn) return `issn:${issn}`;
  const eissn = journal?.eissn?.trim().toUpperCase();
  if (eissn) return `eissn:${eissn}`;
  return `id:${journal?.id ?? fallbackId}`;
}

export function buildSubmissionAnalytics(data: DashboardData, now = Date.now() / 1000): SubmissionAnalytics {
  const attempts = countableAnalyticsAttempts(data.submissions);
  const excludedDrafts = data.submissions.filter((row) => !row.archived && row.normalizedStatus === "DRAFT").length;
  const journalById = new Map(data.journals.map((journal) => [journal.id, journal]));
  const paperById = new Map(data.manuscripts.map((paper) => [paper.id, paper]));
  const submissionById = new Map(data.submissions.map((submission) => [submission.id, submission]));

  const historyBySubmission = new Map<string, DashboardData["history"]>();
  for (const event of data.history ?? []) {
    const list = historyBySubmission.get(event.submissionId) ?? [];
    list.push(event);
    historyBySubmission.set(event.submissionId, list);
  }
  for (const list of historyBySubmission.values()) {
    list.sort((a, b) => (a.statusAt ?? a.occurredAt) - (b.statusAt ?? b.occurredAt));
  }

  const validDateValue = (value: number | null | undefined): value is number =>
    value != null && Number.isFinite(value) && value > 0 && value <= now + DAY;

  // Editorial decision dates must come from the journal or a confirmed manual
  // record — NEVER from polling detection ("INFERRED") or a copied submission
  // date ("SUBMISSION", e.g. MDPI table dates or ScholarOne initial rows).
  const isVerifiedDecisionDate = (value: number | null | undefined, source?: string): value is number =>
    validDateValue(value) && (source === "JOURNAL" || source === "MANUAL");

  // 1. Funnel, outcomes & real-date turnarounds
  let reachedReview = 0;
  let revisionInvited = 0;
  let acceptedOrPublished = 0;
  let deskRejected = 0;
  let postReviewRejected = 0;
  let unverifiedRejected = 0;
  let withdrawn = 0;
  let inSubmissionStage = 0;
  let inReviewStage = 0;
  let undatedDecisions = 0;

  const overallDecisionDays: number[] = [];
  const deskRejectDays: number[] = [];
  const firstReviewedDecisionDays: number[] = [];
  const acceptanceDays: number[] = [];

  const platformBuckets = new Map<string, {
    key: string; label: string; attempts: number; active: number; accepted: number; rejected: number; reachedReview: number; decisionDays: number[];
  }>();

  const cadenceCounts = new Map<string, { submitted: number; revisions: number; decisions: number }>();
  const bumpCadence = (timestamp: number | null | undefined, field: "submitted" | "revisions" | "decisions") => {
    if (!validDateValue(timestamp)) return;
    const key = utcMonthKey(timestamp);
    const bucket = cadenceCounts.get(key) ?? { submitted: 0, revisions: 0, decisions: 0 };
    bucket[field] += 1;
    cadenceCounts.set(key, bucket);
  };

  for (const submission of attempts) {
    const events = historyBySubmission.get(submission.id) ?? [];
    const isAccepted = ACCEPTED_STATUSES.has(submission.normalizedStatus);
    const isRejected = submission.normalizedStatus === "REJECTED";
    const isWithdrawn = submission.normalizedStatus === "WITHDRAWN";
    const hasRevisionIdSuffix = Boolean(submission.externalSubmissionId && scholarOneRevisionNumber(submission.externalSubmissionId) > 0);

    // When a user manually creates a submission with only a submission date and
    // no separate decision date, createSubmission stores one initial MANUAL
    // event with statusAt === submittedAt and websiteStatusAt === null. That is
    // a submission-date placeholder, not a verified 0-day decision date.
    const isManualInitialPlaceholder = (event: DashboardData["history"][number]) =>
      submission.websiteStatusAt == null
      && !submission.manualFields.includes("statusDate")
      && events.length === 1
      && event.source === "MANUAL"
      && !event.manualFields.includes("statusDate")
      && submission.submittedAt != null
      && event.statusAt === submission.submittedAt;

    // Determine the earliest timestamp of genuine external peer review.
    // Platforms like Springer Nature SNAPP log pre-review formatting or
    // ethics checks as "Revision requested" / "Revision received" *before* any
    // reviewer is ever invited. Chronology separates those pre-review technical
    // revisions from genuine post-review revision decisions.
    const isExplicitReviewSignal = (status: string, raw: string | null | undefined) => {
      if (isTechnicalRevisionWording(raw)) return false;
      if (PEER_REVIEW_STATUSES.has(status)) return true;
      return hasPeerReviewWording(raw);
    };
    const reviewEventTimestamps = events
      .filter((event) => isExplicitReviewSignal(event.normalizedStatus, event.rawStatus))
      .map((event) => event.statusAt ?? event.occurredAt)
      .filter((value): value is number => Number.isFinite(value) && value > 0);
    const firstReviewAt = reviewEventTimestamps.length ? Math.min(...reviewEventTimestamps) : null;
    const preReviewEvents = events.filter((event) => PRE_REVIEW_STATUSES.has(event.normalizedStatus));
    const hasPreReviewOnlyHistory = firstReviewAt == null && preReviewEvents.length > 0;
    const hasStandaloneRevisionStatus = !hasPreReviewOnlyHistory
      && !isTechnicalRevisionWording(submission.rawStatus)
      && (submission.normalizedStatus === "REVISION_REQUESTED" || submission.normalizedStatus === "REVISION_SUBMITTED");

    const occurredAfterPeerReview = (at: number | null) =>
      firstReviewAt != null && (at == null || at >= firstReviewAt);

    const isEditorialRevisionDecision = (status: string, raw: string | null | undefined, at: number | null) => {
      if (isTechnicalRevisionWording(raw)) return false;
      if (EXPLICIT_REVISION_DECISIONS.has(status)) return true;
      if (/\b(?:major|minor)\s+revisions?\b|\brevise\s+and\s+resubmit\b/i.test(raw ?? "")) return true;
      if (status === "REVISION_REQUESTED") {
        // Generic "Revision requested" counts as an editorial peer-review
        // revision only after external review has begun (or when the submission
        // was recorded directly in Revision Requested with no pre-review-only history).
        return occurredAfterPeerReview(at) || (firstReviewAt == null && !hasPreReviewOnlyHistory);
      }
      return false;
    };
    const isEditorialRevisionSubmission = (status: string, raw: string | null | undefined, at: number | null) => {
      if (isTechnicalRevisionWording(raw)) return false;
      if (/\b(?:re[- ]?review\s+after\s+(?:a\s+)?(?:major|minor)\s+revision)\b/i.test(raw ?? "")) return true;
      if (status !== "REVISION_SUBMITTED") return false;
      if (/\bmanuscript\s+resubmitted\b/i.test(raw ?? "")) {
        if (hasRevisionIdSuffix) return true;
        return events.some((event) => isEditorialRevisionDecision(event.normalizedStatus, event.rawStatus, event.statusAt ?? event.occurredAt)
          && (at == null || (event.statusAt ?? event.occurredAt) <= at));
      }
      // Generic "Revision received" / "Revision submitted" only counts after
      // external review has started (or after a prior Major/Minor revision decision).
      return occurredAfterPeerReview(at)
        || hasRevisionIdSuffix
        || events.some((event) => EXPLICIT_REVISION_DECISIONS.has(event.normalizedStatus)
          && (at == null || (event.statusAt ?? event.occurredAt) <= at))
        || (firstReviewAt == null && !hasPreReviewOnlyHistory);
    };
    const isEditorialDecision = (status: string, raw: string | null | undefined, at: number | null) => {
      if (status === "ACCEPTED" || status === "REJECTED") return true;
      return isEditorialRevisionDecision(status, raw, at);
    };

    // Cumulative (non-mutually-exclusive) funnel milestones:
    // - Any non-technical post-review revision (including accepted/rejected
    //   papers that underwent revision or carry an .R1+ revision suffix) counts
    //   in Invited for revision.
    // - Both Invited for revision and Accepted/Published always count in
    //   Reached external review.
    const hasRevisionEvidence = hasRevisionIdSuffix
      || hasStandaloneRevisionStatus
      || isEditorialRevisionDecision(submission.normalizedStatus, submission.rawStatus, submission.statusDate)
      || isEditorialRevisionSubmission(submission.normalizedStatus, submission.rawStatus, submission.statusDate)
      || events.some((event) => isEditorialRevisionDecision(event.normalizedStatus, event.rawStatus, event.statusAt ?? event.occurredAt)
        || isEditorialRevisionSubmission(event.normalizedStatus, event.rawStatus, event.statusAt ?? event.occurredAt));

    const hasPeerReviewEvidence = isAccepted
      || hasRevisionEvidence
      || firstReviewAt != null
      || isExplicitReviewSignal(submission.normalizedStatus, submission.rawStatus);

    // For rejections without peer-review evidence, distinguish between:
    // 1) Confirmed desk / pre-review reject: explicit desk-reject wording
    //    ("Reject without review", "Immediate Reject", "Rejected by editor",
    //    "Reject - Inappropriate"), OR a complete-timeline platform (SNAPP,
    //    Taylor & Francis, Research Square) with pre-decision history and no
    //    review stage, OR live tracking where pre-review stages were actively
    //    observed before the rejection occurred.
    // 2) Reject (stage unrecorded): historical decision-only imports (e.g.
    //    ScholarOne "Manuscripts with Decisions" or EM "Submissions with a
    //    Decision" bare "Reject" rows) or manual bare "Rejected" entries that
    //    do not record whether peer review occurred.
    const hasCompleteHistorySource = submission.platformKey === "snapp"
      || submission.platformKey === "taylor-francis"
      || events.some((event) => event.source === "RESEARCH_SQUARE");
    const rejectionEvent = events.find((event) => event.normalizedStatus === "REJECTED");
    const rejectionAnchorAt = rejectionEvent?.statusAt ?? rejectionEvent?.detectedAt ?? submission.statusDate;
    const wasLiveTrackedBeforeRejection = preReviewEvents.some((event) =>
      validDateValue(event.detectedAt) && rejectionAnchorAt != null && event.detectedAt < rejectionAnchorAt);
    const isConfirmedDeskReject = isRejected && !hasPeerReviewEvidence && (
      hasExplicitDeskRejectWording(submission.rawStatus)
      || events.some((event) => hasExplicitDeskRejectWording(event.rawStatus))
      || (hasCompleteHistorySource && preReviewEvents.length > 0)
      || wasLiveTrackedBeforeRejection
    );

    if (hasPeerReviewEvidence) reachedReview += 1;
    if (hasRevisionEvidence) revisionInvited += 1;

    if (isAccepted) acceptedOrPublished += 1;
    else if (isRejected) {
      if (hasPeerReviewEvidence) postReviewRejected += 1;
      else if (isConfirmedDeskReject) deskRejected += 1;
      else unverifiedRejected += 1;
    } else if (isWithdrawn) {
      withdrawn += 1;
    } else if (hasPeerReviewEvidence) {
      inReviewStage += 1;
    } else {
      inSubmissionStage += 1;
    }

    // Verified editorial decision dates (strictly JOURNAL or confirmed MANUAL)
    const verifiedDecisionEvents = events.filter((event) =>
      isEditorialDecision(event.normalizedStatus, event.rawStatus, event.statusAt ?? event.occurredAt)
      && isVerifiedDecisionDate(event.statusAt, event.statusDateSource)
      && !isManualInitialPlaceholder(event));
    const hasExplicitSubmissionDecisionDate = validDateValue(submission.statusDate)
      && submission.statusDateSource === "JOURNAL"
      && (submission.websiteStatusAt != null || submission.manualFields.includes("statusDate"));

    const firstDecisionEvent = verifiedDecisionEvents[0];
    const firstDecisionAt = firstDecisionEvent?.statusAt
      ?? (isEditorialDecision(submission.normalizedStatus, submission.rawStatus, submission.statusDate) && hasExplicitSubmissionDecisionDate
        ? submission.statusDate
        : null);

    const firstRevisionDecisionEvent = verifiedDecisionEvents.find((event) =>
      isEditorialRevisionDecision(event.normalizedStatus, event.rawStatus, event.statusAt ?? event.occurredAt));
    const firstRevisionDecisionAt = firstRevisionDecisionEvent?.statusAt ?? null;

    // Determine initial submission date (`originAt`).
    // In ScholarOne, submitting an .R1 revision can overwrite `submittedAt` with
    // the R1 submission date while the earlier original row leaves a
    // `statusDateSource === "SUBMISSION"` event at the true initial submission
    // date (before the first editorial decision). Recover that earlier date so
    // initial-submission turnarounds and cadence stay accurate.
    const submittedEvent = events.find((event) =>
      event.normalizedStatus === "SUBMITTED"
      && validDateValue(event.statusAt)
      && event.statusDateSource !== "INFERRED");
    const earlierSubmissionRowEvent = events.find((event) =>
      event.statusDateSource === "SUBMISSION"
      && validDateValue(event.statusAt)
      && firstDecisionAt != null
      && event.statusAt < firstDecisionAt);
    let originAt: number | null = validDateValue(submission.submittedAt)
      ? submission.submittedAt
      : submittedEvent?.statusAt ?? null;
    if (earlierSubmissionRowEvent?.statusAt != null
      && (originAt == null || (firstDecisionAt != null && originAt > firstDecisionAt && earlierSubmissionRowEvent.statusAt < originAt))) {
      originAt = earlierSubmissionRowEvent.statusAt;
    }
    if (originAt != null) bumpCadence(originAt, "submitted");

    // Track post-review revision submissions and verified editorial decisions in cadence
    const seenRevisionDays = new Set<string>();
    let recordedAcceptedCadence = false;
    let recordedRejectedCadence = false;
    const revisionDecisionTimestamps: number[] = [];
    for (const event of events) {
      if (!validDateValue(event.statusAt)) continue;
      // Revision resubmissions: exclude INFERRED polling dates, technical
      // revisions, and ScholarOne's retroactive "a revision has been submitted"
      // badge stamped with the original submission date before any revision
      // decision was issued.
      if (event.statusDateSource !== "INFERRED"
        && isEditorialRevisionSubmission(event.normalizedStatus, event.rawStatus, event.statusAt)) {
        const afterRevisionDecision = firstRevisionDecisionAt == null || event.statusAt >= firstRevisionDecisionAt;
        const validSubmissionSourceRevision = event.statusDateSource !== "SUBMISSION"
          || (firstRevisionDecisionAt != null
            && event.statusAt >= firstRevisionDecisionAt
            && (originAt == null || event.statusAt > originAt));
        if (afterRevisionDecision && validSubmissionSourceRevision) {
          const key = `${utcMonthKey(event.statusAt)}:${Math.floor(event.statusAt / DAY)}`;
          if (!seenRevisionDays.has(key)) {
            seenRevisionDays.add(key);
            bumpCadence(event.statusAt, "revisions");
          }
        }
      }
      // Decisions: only verified JOURNAL / confirmed MANUAL dates, deduplicating
      // cross-source duplicates (e.g., Research Square + Editorial Manager
      // reporting the same rejection 1 day apart).
      if (isEditorialDecision(event.normalizedStatus, event.rawStatus, event.statusAt)
        && isVerifiedDecisionDate(event.statusAt, event.statusDateSource)
        && !isManualInitialPlaceholder(event)) {
        if (event.normalizedStatus === "ACCEPTED") {
          if (!recordedAcceptedCadence) {
            recordedAcceptedCadence = true;
            bumpCadence(event.statusAt, "decisions");
          }
        } else if (event.normalizedStatus === "REJECTED") {
          if (!recordedRejectedCadence) {
            recordedRejectedCadence = true;
            bumpCadence(event.statusAt, "decisions");
          }
        } else if (!revisionDecisionTimestamps.some((prev) => Math.abs(event.statusAt! - prev) <= 7 * DAY)) {
          revisionDecisionTimestamps.push(event.statusAt);
          bumpCadence(event.statusAt, "decisions");
        }
      }
    }
    if (!recordedAcceptedCadence && !recordedRejectedCadence && revisionDecisionTimestamps.length === 0
      && isEditorialDecision(submission.normalizedStatus, submission.rawStatus, submission.statusDate)
      && hasExplicitSubmissionDecisionDate) {
      bumpCadence(submission.statusDate, "decisions");
    }

    const acceptedEvent = events.find((event) =>
      ACCEPTED_STATUSES.has(event.normalizedStatus)
      && isVerifiedDecisionDate(event.statusAt, event.statusDateSource)
      && !isManualInitialPlaceholder(event));
    const acceptedAt = acceptedEvent?.statusAt
      ?? (isAccepted && hasExplicitSubmissionDecisionDate ? submission.statusDate : null);

    const isDecided = isAccepted || isRejected || hasRevisionEvidence;
    let recordedDecisionSpan: number | null = null;
    if (originAt != null && firstDecisionAt != null && firstDecisionAt >= originAt) {
      const spanDays = Math.round((firstDecisionAt - originAt) / DAY);
      if (spanDays >= 0 && spanDays <= 2500) {
        recordedDecisionSpan = spanDays;
        overallDecisionDays.push(spanDays);
        if (isConfirmedDeskReject) deskRejectDays.push(spanDays);
        else if (hasPeerReviewEvidence || hasRevisionEvidence || isAccepted) firstReviewedDecisionDays.push(spanDays);
      }
    } else if (isDecided) {
      undatedDecisions += 1;
    }

    if (isAccepted && originAt != null && acceptedAt != null && acceptedAt >= originAt) {
      const acceptSpan = Math.round((acceptedAt - originAt) / DAY);
      if (acceptSpan >= 0 && acceptSpan <= 2500) acceptanceDays.push(acceptSpan);
    }

    // Platform grouping
    const platformKey = submission.platformKey ?? "manual";
    const platformLabel = platformDisplayName(submission.platformKey, submission.platformName);
    const plat = platformBuckets.get(platformKey) ?? {
      key: platformKey, label: platformLabel, attempts: 0, active: 0, accepted: 0, rejected: 0, reachedReview: 0, decisionDays: [],
    };
    plat.attempts += 1;
    if (isAccepted) plat.accepted += 1;
    else if (isRejected) plat.rejected += 1;
    else if (!isWithdrawn) plat.active += 1;
    if (hasPeerReviewEvidence) plat.reachedReview += 1;
    if (recordedDecisionSpan != null) plat.decisionDays.push(recordedDecisionSpan);
    platformBuckets.set(platformKey, plat);
  }

  // 2. Waiting distribution & longest-waiting active papers (100% aligned with workbench attention)
  const attention = buildSubmissionAttention(data, now);
  const waitBuckets = [
    { key: "under-30", label: "< 30 days", count: 0, tone: "ok" as const },
    { key: "30-59", label: "30–59 days", count: 0, tone: "info" as const },
    { key: "60-83", label: "60–83 days", count: 0, tone: "warn" as const },
    { key: "84-plus", label: "84+ days (12w+)", count: 0, tone: "danger" as const },
  ];
  const longestWaiting: WaitingPaperRow[] = [];
  const gracePapers: SubmissionAnalytics["followUps"]["gracePapers"] = [];

  for (const [manuscriptId, wait] of Object.entries(attention.waits)) {
    if (wait.elapsedDays < 30) waitBuckets[0].count += 1;
    else if (wait.elapsedDays < 60) waitBuckets[1].count += 1;
    else if (wait.elapsedDays < LONG_WAIT_DAYS) waitBuckets[2].count += 1;
    else waitBuckets[3].count += 1;

    const state = data.paperStates.find((item) => item.manuscriptId === manuscriptId);
    const current = state?.currentSubmissionId ? submissionById.get(state.currentSubmissionId) : null;
    if (!current) continue;
    const journal = journalById.get(current.journalId);
    const times = journal?.reviewTimes?.length ? journal.reviewTimes : journal ? journalReviewTimes(journal) : [];
    const benchmark = times.find((item) => item.metric === "FIRST_REVIEW_DECISION")
      ?? times.find((item) => item.metric === "FIRST_DECISION")
      ?? times[0]
      ?? null;

    longestWaiting.push({
      manuscriptId,
      submissionId: current.id,
      title: paperById.get(manuscriptId)?.title ?? current.manuscriptTitle,
      journalName: current.journalName,
      rawStatus: current.rawStatus,
      normalizedStatus: state?.normalizedStatus ?? current.normalizedStatus,
      elapsedDays: wait.elapsedDays,
      expectedDays: wait.expectedDays,
      daysOver: wait.daysOver,
      estimatedStart: wait.estimatedStart,
      graceActive: wait.graceActive,
      graceUntil: wait.graceUntil,
      benchmark,
    });
    if (wait.graceActive && wait.lastFollowUpAt != null && wait.graceUntil != null) {
      gracePapers.push({
        manuscriptId,
        submissionId: current.id,
        title: paperById.get(manuscriptId)?.title ?? current.manuscriptTitle,
        journalName: current.journalName,
        lastFollowUpAt: wait.lastFollowUpAt,
        graceUntil: wait.graceUntil,
      });
    }
  }
  longestWaiting.sort((a, b) => b.elapsedDays - a.elapsedDays || a.title.localeCompare(b.title));
  gracePapers.sort((a, b) => a.graceUntil - b.graceUntil);

  // 3. Quartile, Xinrui 2026 partition, Index & JIF portfolio
  const quartileOrder: Array<JournalQuartile | "Unclassified"> = ["Q1", "Q2", "Q3", "Q4", "Unclassified"];
  const quartileMap = new Map<JournalQuartile | "Unclassified", QuartileAnalyticsRow>(
    quartileOrder.map((label) => [label, { label, attempts: 0, activePapers: 0, acceptedPapers: 0, decidedAttempts: 0, acceptedAttempts: 0 }]),
  );
  const xinruiOrder: Array<{ tier: XinruiTier | null; label: XinruiTierLabel }> = [
    { tier: 1, label: "1区" },
    { tier: 2, label: "2区" },
    { tier: 3, label: "3区" },
    { tier: 4, label: "4区" },
    { tier: null, label: "未收录" },
  ];
  const xinruiMap = new Map<XinruiTier | null, XinruiTierAnalyticsRow>(
    xinruiOrder.map(({ tier, label }) => [tier, {
      tier, label, attempts: 0, activePapers: 0, acceptedPapers: 0, decidedAttempts: 0, acceptedAttempts: 0,
      topAttempts: 0, topActivePapers: 0, topAcceptedPapers: 0,
    }]),
  );
  let xinruiTopAttempts = 0;
  let xinruiTopActivePapers = 0;
  let xinruiTopAcceptedPapers = 0;
  const xinruiTopJournalKeys = new Set<string>();
  const unclassifiedItems: UnclassifiedAnalyticsItem[] = [];
  const indexMap = new Map<string, {
    attempts: number;
    activePapers: number;
    acceptedPapers: number;
    journalIds: Set<string>;
    journalNamesByKey: Map<string, string>;
    submissions: IndexSubmissionItem[];
    draftSubmissions: IndexSubmissionItem[];
  }>();

  const jifAllSamples: Array<{ jif: number; journalName: string }> = [];
  for (const submission of attempts) {
    const journal = journalById.get(submission.journalId);
    const ranking: JournalRanking | null = journal?.ranking ?? null;
    const bestQuartile: JournalQuartile | "Unclassified" = ranking?.quartiles[0] ?? "Unclassified";
    const qRow = quartileMap.get(bestQuartile)!;
    qRow.attempts += 1;
    const isAccepted = ACCEPTED_STATUSES.has(submission.normalizedStatus);
    const isRejected = submission.normalizedStatus === "REJECTED";
    if (isAccepted || isRejected) qRow.decidedAttempts += 1;
    if (isAccepted) qRow.acceptedAttempts += 1;

    const xrTier: XinruiTier | null = ranking?.xinrui?.tier ?? null;
    const xRow = xinruiMap.get(xrTier)!;
    xRow.attempts += 1;
    if (isAccepted || isRejected) xRow.decidedAttempts += 1;
    if (isAccepted) xRow.acceptedAttempts += 1;
    if (ranking?.xinrui?.top) {
      xRow.topAttempts += 1;
      xinruiTopAttempts += 1;
      xinruiTopJournalKeys.add(canonicalJournalKey(journal, submission.journalId));
    }

    const itemDetail: IndexSubmissionItem = {
      submissionId: submission.id,
      manuscriptId: submission.manuscriptId,
      externalSubmissionId: submission.externalSubmissionId,
      title: paperById.get(submission.manuscriptId)?.title ?? submission.manuscriptTitle ?? submission.manuscriptId,
      journalName: journal?.name ?? submission.journalName ?? "—",
      quartile: bestQuartile,
      jif: ranking?.jif ?? null,
      categoryRank: ranking?.categoryRank ?? null,
      xinruiTier: xrTier,
      xinruiTop: Boolean(ranking?.xinrui?.top),
      rawStatus: submission.rawStatus,
      normalizedStatus: submission.normalizedStatus,
      isDraft: false,
    };

    const missingJcr = bestQuartile === "Unclassified";
    const missingXinrui = xrTier === null;
    if (missingJcr || missingXinrui) {
      const noteText = journal?.rankingNote ?? ranking?.verificationNote ?? "";
      const hasScopusQ1 = /scopus\s*q1/i.test(noteText);
      const hasScopus = /scopus|scimago/i.test(noteText);
      const externalRating = hasScopusQ1
        ? "Scopus / SJR Q1"
        : hasScopus
          ? "Scopus 收录"
          : null;
      const reason = missingJcr && missingXinrui
        ? (hasScopus
          ? "未收录于 Web of Science 核心合集（SCIE/SSCI/AHCI/ESCI），无官方 JCR 影响因子与 2026 新锐分区（出版商标注 Scopus/SCImago 指标）。"
          : noteText || "未收录于 Web of Science 核心合集，暂无 JCR 与 2026 新锐分区数据。")
        : missingJcr
          ? "暂无 2026 JCR 分区数据。"
          : "未收录于 2026 新锐期刊分区表。";
      unclassifiedItems.push({
        submissionId: submission.id,
        manuscriptId: submission.manuscriptId,
        externalSubmissionId: submission.externalSubmissionId,
        title: itemDetail.title,
        journalName: itemDetail.journalName,
        rawStatus: submission.rawStatus,
        normalizedStatus: submission.normalizedStatus,
        missingJcr,
        missingXinrui,
        externalRating,
        reason,
      });
    }

    const journalKey = canonicalJournalKey(journal, submission.journalId);
    for (const index of ranking?.indexes ?? []) {
      const entry = indexMap.get(index) ?? {
        attempts: 0,
        activePapers: 0,
        acceptedPapers: 0,
        journalIds: new Set<string>(),
        journalNamesByKey: new Map<string, string>(),
        submissions: [],
        draftSubmissions: [],
      };
      entry.attempts += 1;
      entry.journalIds.add(journalKey);
      const prevName = entry.journalNamesByKey.get(journalKey);
      if (!prevName || itemDetail.journalName.length > prevName.length) {
        entry.journalNamesByKey.set(journalKey, itemDetail.journalName);
      }
      entry.submissions.push(itemDetail);
      indexMap.set(index, entry);
    }
    if (ranking?.jif != null && Number.isFinite(ranking.jif) && journal) {
      jifAllSamples.push({ jif: ranking.jif, journalName: journal.name });
    }
  }

  let activePapersCount = 0;
  let acceptedPapersCount = 0;
  const jifActiveSamples: Array<{ jif: number; journalName: string }> = [];
  const jifAcceptedSamples: Array<{ jif: number; journalName: string }> = [];

  for (const state of data.paperStates) {
    if (state.archived) continue;
    const isAccepted = ACCEPTED_STATUSES.has(state.normalizedStatus);
    if (state.active) activePapersCount += 1;
    if (isAccepted) acceptedPapersCount += 1;
    if (!state.currentSubmissionId || (!state.active && !isAccepted)) continue;

    const current = submissionById.get(state.currentSubmissionId);
    const journal = current ? journalById.get(current.journalId) : null;
    const ranking = journal?.ranking ?? null;
    const bestQuartile: JournalQuartile | "Unclassified" = ranking?.quartiles[0] ?? "Unclassified";
    const qRow = quartileMap.get(bestQuartile)!;
    if (state.active) qRow.activePapers += 1;
    else if (isAccepted) qRow.acceptedPapers += 1;

    const xrTier: XinruiTier | null = ranking?.xinrui?.tier ?? null;
    const xRow = xinruiMap.get(xrTier)!;
    if (state.active) {
      xRow.activePapers += 1;
      if (ranking?.xinrui?.top) {
        xRow.topActivePapers += 1;
        xinruiTopActivePapers += 1;
        if (current) xinruiTopJournalKeys.add(canonicalJournalKey(journal, current.journalId));
      }
    } else if (isAccepted) {
      xRow.acceptedPapers += 1;
      if (ranking?.xinrui?.top) {
        xRow.topAcceptedPapers += 1;
        xinruiTopAcceptedPapers += 1;
        if (current) xinruiTopJournalKeys.add(canonicalJournalKey(journal, current.journalId));
      }
    }

    for (const index of ranking?.indexes ?? []) {
      const entry = indexMap.get(index) ?? {
        attempts: 0,
        activePapers: 0,
        acceptedPapers: 0,
        journalIds: new Set<string>(),
        journalNamesByKey: new Map<string, string>(),
        submissions: [],
        draftSubmissions: [],
      };
      if (state.active) entry.activePapers += 1;
      else if (isAccepted) entry.acceptedPapers += 1;
      if (current) {
        const key = canonicalJournalKey(journal, current.journalId);
        entry.journalIds.add(key);
        const name = journal?.name ?? current.journalName ?? "—";
        const prev = entry.journalNamesByKey.get(key);
        if (!prev || name.length > prev.length) entry.journalNamesByKey.set(key, name);
      }
      indexMap.set(index, entry);
    }
    if (ranking?.jif != null && Number.isFinite(ranking.jif) && journal) {
      if (state.active) jifActiveSamples.push({ jif: ranking.jif, journalName: journal.name });
      else if (isAccepted) jifAcceptedSamples.push({ jif: ranking.jif, journalName: journal.name });
    }
  }

  for (const submission of data.submissions) {
    if (submission.archived || submission.normalizedStatus !== "DRAFT") continue;
    const journal = journalById.get(submission.journalId);
    const ranking: JournalRanking | null = journal?.ranking ?? null;
    if (!ranking?.indexes?.length) continue;
    const bestQuartile: JournalQuartile | "Unclassified" = ranking.quartiles[0] ?? "Unclassified";
    const xrTier: XinruiTier | null = ranking.xinrui?.tier ?? null;
    const draftDetail: IndexSubmissionItem = {
      submissionId: submission.id,
      manuscriptId: submission.manuscriptId,
      externalSubmissionId: submission.externalSubmissionId,
      title: paperById.get(submission.manuscriptId)?.title ?? submission.manuscriptTitle ?? submission.manuscriptId,
      journalName: journal?.name ?? submission.journalName ?? "—",
      quartile: bestQuartile,
      jif: ranking.jif ?? null,
      categoryRank: ranking.categoryRank ?? null,
      xinruiTier: xrTier,
      xinruiTop: Boolean(ranking.xinrui?.top),
      rawStatus: submission.rawStatus,
      normalizedStatus: submission.normalizedStatus,
      isDraft: true,
    };
    for (const index of ranking.indexes) {
      const entry = indexMap.get(index);
      if (entry) {
        entry.draftSubmissions.push(draftDetail);
      }
    }
  }

  // 4. Cadence series (last 12 months + all months)
  const last12Months = buildLast12Months(now, cadenceCounts);
  const allMonths = buildAllMonths(now, cadenceCounts);

  // 5. Resubmissions per paper
  const attemptsByPaper = new Map<string, DashboardSubmission[]>();
  for (const submission of attempts) {
    const list = attemptsByPaper.get(submission.manuscriptId) ?? [];
    list.push(submission);
    attemptsByPaper.set(submission.manuscriptId, list);
  }
  const paperAttemptCounts: number[] = [];
  const acceptedPaperAttemptCounts: number[] = [];
  let multiAttemptPapers = 0;
  const topMultiAttempt: MultiAttemptPaperRow[] = [];

  for (const [manuscriptId, paperAttempts] of attemptsByPaper) {
    const paper = paperById.get(manuscriptId);
    const state = data.paperStates.find((item) => item.manuscriptId === manuscriptId);
    if (paper?.archived || state?.archived) continue;
    paperAttemptCounts.push(paperAttempts.length);
    if (state && ACCEPTED_STATUSES.has(state.normalizedStatus)) {
      acceptedPaperAttemptCounts.push(paperAttempts.length);
    }
    if (paperAttempts.length >= 2) {
      multiAttemptPapers += 1;
      const current = state?.currentSubmissionId ? submissionById.get(state.currentSubmissionId) : paperAttempts[0];
      topMultiAttempt.push({
        manuscriptId,
        currentSubmissionId: current?.id ?? null,
        title: paper?.title ?? current?.manuscriptTitle ?? manuscriptId,
        attempts: paperAttempts.length,
        rejectedAttempts: paperAttempts.filter((item) => item.normalizedStatus === "REJECTED").length,
        currentJournal: current?.journalName ?? "—",
        currentStatus: state?.rawStatus ?? current?.rawStatus ?? "Unknown",
        active: Boolean(state?.active),
      });
    }
  }
  topMultiAttempt.sort((a, b) => b.attempts - a.attempts || b.rejectedAttempts - a.rejectedAttempts || a.title.localeCompare(b.title));

  // 6. Follow-up statistics
  const inquiriesSent = (data.paperEvents ?? []).filter((event) => event.type === "FOLLOW_UP_SENT").length;
  const repliesLogged = (data.paperEvents ?? []).filter((event) => event.type === "FOLLOW_UP_REPLY").length;

  const nonArchivedPapers = data.paperStates.filter((state) => !state.archived).length;
  const uniqueJournalKeys = new Set(attempts.map((submission) => canonicalJournalKey(journalById.get(submission.journalId), submission.journalId)));
  const activeAttempts = attempts.filter((submission) => !TERMINAL_STATUSES.has(submission.normalizedStatus)).length;
  const totalRejectedAttempts = deskRejected + postReviewRejected + unverifiedRejected;

  return {
    generatedAt: now,
    totals: {
      papers: nonArchivedPapers,
      activePapers: activePapersCount,
      acceptedPapers: acceptedPapersCount,
      attempts: attempts.length,
      excludedDrafts,
      uniqueJournals: uniqueJournalKeys.size,
      decidedAttempts: acceptedOrPublished + totalRejectedAttempts,
      acceptedAttempts: acceptedOrPublished,
      rejectedAttempts: totalRejectedAttempts,
      withdrawnAttempts: withdrawn,
      activeAttempts,
    },
    funnel: {
      submitted: attempts.length,
      reachedReview,
      revisionInvited,
      acceptedOrPublished,
      deskRejected,
      postReviewRejected,
      unverifiedRejected,
      withdrawn,
      inSubmissionStage,
      inReviewStage,
    },
    turnaround: {
      overallDecision: summarizeDurations(overallDecisionDays),
      deskReject: summarizeDurations(deskRejectDays),
      firstReviewedDecision: summarizeDurations(firstReviewedDecisionDays),
      acceptance: summarizeDurations(acceptanceDays),
      undatedDecisions,
    },
    waiting: {
      activeWaitingTotal: Object.keys(attention.waits).length,
      longWaitCount: attention.waitingPaperIds.length,
      actionRequiredCount: attention.actionPaperIds.length,
      graceCount: attention.gracePapers,
      undatedCount: attention.undated,
      buckets: waitBuckets,
      longestWaiting: longestWaiting.slice(0, 6),
    },
    quartiles: quartileOrder.map((label) => quartileMap.get(label)!),
    xinruiTiers: xinruiOrder.map(({ tier }) => xinruiMap.get(tier)!),
    xinruiTop: {
      attempts: xinruiTopAttempts,
      activePapers: xinruiTopActivePapers,
      acceptedPapers: xinruiTopAcceptedPapers,
      journals: xinruiTopJournalKeys.size,
    },
    indexes: [...indexMap.entries()]
      .map(([index, value]) => ({
        index,
        attempts: value.attempts,
        activePapers: value.activePapers,
        acceptedPapers: value.acceptedPapers,
        journals: value.journalIds.size,
        journalNames: [...value.journalNamesByKey.values()].sort((a, b) => a.localeCompare(b)),
        submissions: [...value.submissions].sort((a, b) => {
          const rankStatus = (s: string) => (ACCEPTED_STATUSES.has(s) ? 1 : TERMINAL_STATUSES.has(s) ? 2 : 0);
          return rankStatus(a.normalizedStatus) - rankStatus(b.normalizedStatus)
            || a.journalName.localeCompare(b.journalName)
            || a.title.localeCompare(b.title);
        }),
        draftSubmissions: [...value.draftSubmissions].sort((a, b) => a.journalName.localeCompare(b.journalName)),
      }))
      .sort((a, b) => b.attempts - a.attempts || a.index.localeCompare(b.index)),
    unclassifiedDetails: unclassifiedItems,
    jif: {
      activePapers: summarizeJif(jifActiveSamples, activePapersCount),
      acceptedPapers: summarizeJif(jifAcceptedSamples, acceptedPapersCount),
      allAttempts: summarizeJif(jifAllSamples, attempts.length),
    },
    platforms: [...platformBuckets.values()]
      .map((entry) => ({
        key: entry.key,
        label: entry.label,
        attempts: entry.attempts,
        active: entry.active,
        accepted: entry.accepted,
        rejected: entry.rejected,
        reachedReview: entry.reachedReview,
        decisionTurnaround: summarizeDurations(entry.decisionDays),
      }))
      .sort((a, b) => b.attempts - a.attempts || a.label.localeCompare(b.label)),
    cadence: {
      last12Months,
      allMonths,
    },
    resubmissions: {
      averageAttemptsPerPaper: paperAttemptCounts.length
        ? roundOneDecimal(paperAttemptCounts.reduce((sum, count) => sum + count, 0) / paperAttemptCounts.length)
        : null,
      averageAttemptsToAcceptance: acceptedPaperAttemptCounts.length
        ? roundOneDecimal(acceptedPaperAttemptCounts.reduce((sum, count) => sum + count, 0) / acceptedPaperAttemptCounts.length)
        : null,
      multiAttemptPapers,
      papersWithAttempts: paperAttemptCounts.length,
      topMultiAttempt: topMultiAttempt.slice(0, 6),
    },
    followUps: {
      inquiriesSent,
      repliesLogged,
      papersInGrace: gracePapers.length,
      gracePapers: gracePapers.slice(0, 6),
    },
  };
}

function isTechnicalRevisionWording(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /\b(?:technical|quality|submission|format(?:ting)?|admin(?:istrative)?|initial)\s+(?:checks?|checklists?|revisions?|amendments?)\b|\bamendments?\s+(?:requested|required|received|submitted)\b|\b(?:submission\s+)?(?:returned|sent\s+back)\s+to\s+(?:the\s+)?author\b|\bsubmission\s+returned\s+to\s+publication\s+via\s+ingest\b/i.test(raw);
}

function hasExplicitDeskRejectWording(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /\b(?:reject(?:ed)?\s+without\s+(?:external\s+|peer\s+)?review|immediate\s+reject(?:ion)?|desk\s+reject(?:ed|ion)?|rejected\s+by\s+(?:the\s+)?editor|reject\s*[-–—:]\s*inappropriate|out\s+of\s+scope)\b/i.test(raw);
}

function hasPeerReviewWording(raw: string | null | undefined): boolean {
  if (!raw || isTechnicalRevisionWording(raw)) return false;
  return /\b(?:under review|in review|peer review|reviewers?\s+(?:invited|agreed|assigned|scored|completed)|awaiting reviewer|major revision|minor revision|re[- ]?review)\b/i.test(raw);
}

function summarizeDurations(values: number[]): DurationSummary {
  if (!values.length) return { count: 0, medianDays: null, meanDays: null, minDays: null, maxDays: null };
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const medianDays = sorted.length % 2 === 1
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  const meanDays = Math.round(sorted.reduce((sum, value) => sum + value, 0) / sorted.length);
  return { count: sorted.length, medianDays, meanDays, minDays: sorted[0], maxDays: sorted[sorted.length - 1] };
}

function summarizeJif(samples: Array<{ jif: number; journalName: string }>, totalCount: number): JifPortfolioSummary {
  if (!samples.length) return { knownCount: 0, totalCount, mean: null, median: null, max: null, maxJournalName: null };
  const sorted = [...samples].sort((a, b) => a.jif - b.jif);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? roundOneDecimal(sorted[middle].jif)
    : roundOneDecimal((sorted[middle - 1].jif + sorted[middle].jif) / 2);
  const mean = roundOneDecimal(sorted.reduce((sum, item) => sum + item.jif, 0) / sorted.length);
  const top = sorted[sorted.length - 1];
  return { knownCount: sorted.length, totalCount, mean, median, max: roundOneDecimal(top.jif), maxJournalName: top.journalName };
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

function utcMonthKey(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatMonthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return `${MONTH_SHORT[(month ?? 1) - 1] ?? "Jan"} ${String(year).slice(-2)}`;
}

function buildLast12Months(now: number, counts: Map<string, { submitted: number; revisions: number; decisions: number }>): CadenceMonth[] {
  const current = new Date(now * 1000);
  const result: CadenceMonth[] = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const date = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() - offset, 1));
    const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
    const value = counts.get(key) ?? { submitted: 0, revisions: 0, decisions: 0 };
    result.push({ month: key, label: formatMonthLabel(key), ...value });
  }
  return result;
}

function buildAllMonths(now: number, counts: Map<string, { submitted: number; revisions: number; decisions: number }>): CadenceMonth[] {
  if (!counts.size) return buildLast12Months(now, counts);
  const keys = [...counts.keys()].sort();
  const [startYear, startMonth] = keys[0].split("-").map(Number);
  const end = new Date(now * 1000);
  const endYear = end.getUTCFullYear();
  const endMonth = end.getUTCMonth() + 1;
  const result: CadenceMonth[] = [];
  let y = startYear;
  let m = startMonth;
  let guard = 0;
  while ((y < endYear || (y === endYear && m <= endMonth)) && guard < 120) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const value = counts.get(key) ?? { submitted: 0, revisions: 0, decisions: 0 };
    result.push({ month: key, label: formatMonthLabel(key), ...value });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    guard += 1;
  }
  return result;
}

function platformDisplayName(key: string | null, name: string | null): string {
  if (key === "scholarone") return "ScholarOne";
  if (key === "editorial-manager") return "Editorial Manager";
  if (key === "snapp") return "Springer Nature SNAPP";
  if (key === "taylor-francis") return "Taylor & Francis";
  if (key === "mdpi") return "MDPI SuSy";
  if (key === "ojs") return "OJS";
  if (name && name.trim()) return name.trim();
  return "Manual / Other";
}
