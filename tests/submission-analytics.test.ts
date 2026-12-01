import assert from "node:assert/strict";
import test from "node:test";
import type { DashboardData, DashboardSubmission } from "../lib/server/store";
import { buildSubmissionAnalytics } from "../lib/submission-analytics";
import { normalizePublicStatus } from "../lib/tracking/status-normalizer";

const DAY = 86400;
const NOW = Date.UTC(2026, 10, 30, 12, 0, 0) / 1000; // 2026-11-30

function makeSubmission(overrides: Partial<DashboardSubmission> & { id: string; manuscriptId: string; journalId: string }): DashboardSubmission {
  return {
    manuscriptTitle: `Title ${overrides.manuscriptId}`,
    manuscriptReference: overrides.manuscriptId.toUpperCase(),
    journalName: `Journal ${overrides.journalId}`,
    journalShortName: null,
    platformKey: "scholarone",
    platformName: "ScholarOne Manuscripts",
    siteKey: null,
    externalSubmissionId: `ID-${overrides.id}`,
    trackingUrl: null,
    submittedAt: NOW - 100 * DAY,
    rawStatus: "Under Review",
    normalizedStatus: "UNDER_REVIEW",
    confidence: "EXACT",
    statusSince: NOW - 40 * DAY,
    websiteStatusAt: NOW - 40 * DAY,
    statusDate: NOW - 40 * DAY,
    statusDateSource: "JOURNAL",
    manualFields: [],
    lastCheckedAt: NOW,
    adapterStatus: "OK",
    deadlineId: null,
    deadlineAt: null,
    revisionType: null,
    archived: false,
    trackingMode: "ACCOUNT_SESSION",
    trackingIntervalMinutes: 720,
    trackingEnabled: true,
    automaticTrackingAvailable: true,
    automaticTrackingConfigured: true,
    assistedTrackingAvailable: true,
    trackingCapabilityReason: "",
    trackingCredentialId: null,
    trackingCredentialLabel: null,
    tracking: null,
    ...overrides,
  };
}

function makeFixture(): DashboardData {
  const submissions: DashboardSubmission[] = [
    // Paper 1: Confirmed desk rejected at J1 after 10 days, then accepted at J2 after 90 days
    makeSubmission({
      id: "s1", manuscriptId: "p1", journalId: "j1", journalName: "Journal of Demonstration Studies",
      platformKey: "editorial-manager", platformName: "Editorial Manager",
      submittedAt: NOW - 200 * DAY, rawStatus: "Editorial decision: Reject without review", normalizedStatus: "REJECTED",
      statusDate: NOW - 190 * DAY,
    }),
    makeSubmission({
      id: "s2", manuscriptId: "p1", journalId: "j2", journalName: "Review of Example Research",
      platformKey: "taylor-francis", platformName: "Taylor & Francis",
      submittedAt: NOW - 180 * DAY, rawStatus: "Accepted", normalizedStatus: "ACCEPTED",
      statusDate: NOW - 90 * DAY,
    }),
    // Paper 2: Post-review rejected at J1 after 75 days, now active long-wait at J3 (95 days without progress)
    makeSubmission({
      id: "s3", manuscriptId: "p2", journalId: "j1", journalName: "Journal of Demonstration Studies",
      platformKey: "editorial-manager", platformName: "Editorial Manager",
      submittedAt: NOW - 210 * DAY, rawStatus: "Reject after review", normalizedStatus: "REJECTED",
      statusDate: NOW - 135 * DAY,
    }),
    makeSubmission({
      id: "s4", manuscriptId: "p2", journalId: "j3", journalName: "Demo Open Quarterly",
      platformKey: "scholarone", platformName: "ScholarOne Manuscripts",
      submittedAt: NOW - 110 * DAY, rawStatus: "Under Review", normalizedStatus: "UNDER_REVIEW",
      statusDate: NOW - 95 * DAY,
    }),
    // Paper 3: Active in 2-month follow-up grace at J2 (70 days without progress)
    makeSubmission({
      id: "s5", manuscriptId: "p3", journalId: "j2", journalName: "Review of Example Research",
      platformKey: "taylor-francis", platformName: "Taylor & Francis",
      submittedAt: NOW - 80 * DAY, rawStatus: "Under Review", normalizedStatus: "UNDER_REVIEW",
      statusDate: NOW - 70 * DAY,
    }),
  ];

  return {
    owner: { id: "u1", hostUserId: "h1", email: "a@b.edu", displayName: "Researcher" },
    orcid: { configured: false, connected: false, id: null, displayName: null },
    submissions,
    manuscripts: [
      { id: "p1", title: "Accepted Multi-Attempt Paper", reference: "P1", status: "ACCEPTED", currentSubmissionId: "s2", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 2, manualFields: [] },
      { id: "p2", title: "Long Waiting Paper", reference: "P2", status: "UNDER_REVIEW", currentSubmissionId: "s4", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 2, manualFields: [] },
      { id: "p3", title: "Grace Period Paper", reference: "P3", status: "UNDER_REVIEW", currentSubmissionId: "s5", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [] },
    ],
    paperStates: [
      { manuscriptId: "p1", currentSubmissionId: "s2", normalizedStatus: "ACCEPTED", rawStatus: "Accepted", statusDate: NOW - 90 * DAY, active: false, archived: false, reason: "" },
      { manuscriptId: "p2", currentSubmissionId: "s4", normalizedStatus: "UNDER_REVIEW", rawStatus: "Under Review", statusDate: NOW - 95 * DAY, active: true, archived: false, reason: "" },
      { manuscriptId: "p3", currentSubmissionId: "s5", normalizedStatus: "UNDER_REVIEW", rawStatus: "Under Review", statusDate: NOW - 70 * DAY, active: true, archived: false, reason: "" },
    ],
    journals: [
      { id: "j1", name: "Journal of Demonstration Studies", shortName: "JDS", platform: "Editorial Manager", platformKey: "editorial-manager", submissionUrl: null, siteKey: null, ranking: { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1"], indexes: ["SSCI"], year: 2025, jif: 4.5 }, archived: false, submissionCount: 2 },
      { id: "j2", name: "Review of Example Research", shortName: "RER", platform: "Taylor & Francis", platformKey: "taylor-francis", submissionUrl: null, siteKey: null, ranking: { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1"], indexes: ["SSCI"], year: 2025, jif: 6.6 }, archived: false, submissionCount: 2 },
      {
        id: "j3", name: "Demo Open Quarterly", shortName: "DOQ", platform: "ScholarOne", platformKey: "scholarone", submissionUrl: null, siteKey: null,
        ranking: { label: "Q2", source: "JCR", score: 3_800_000, quartiles: ["Q2"], indexes: ["SSCI"], year: 2025, jif: 2.0 },
        reviewTimes: [{ days: 120, metric: "FIRST_REVIEW_DECISION", sourceKind: "AUTHOR_REPORTS", statistic: "MEAN", sourceUrl: "https://example.org/reports", sourceLabel: "Author reports", retrievedAt: "2026-01-01", originalValue: "4.0 months" }],
        archived: false, submissionCount: 1,
      },
    ],
    credentials: [],
    sourceConnections: [],
    externalSourceRecords: [],
    paperEvents: [
      { id: "pe1", manuscriptId: "p3", submissionId: "s5", occurredAt: NOW - 10 * DAY, type: "FOLLOW_UP_SENT", title: "Follow-up sent", notes: null, source: "MANUAL" },
      { id: "pe2", manuscriptId: "p1", submissionId: "s2", occurredAt: NOW - 110 * DAY, type: "FOLLOW_UP_REPLY", title: "Editorial reply", notes: null, source: "MANUAL" },
    ],
    history: [
      { id: "h1", submissionId: "s1", occurredAt: NOW - 190 * DAY, statusAt: NOW - 190 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Editorial decision: Reject without review", normalizedStatus: "REJECTED", notes: null, source: "RESEARCH_SQUARE", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Journal of Demonstration Studies" },
      { id: "h2", submissionId: "s2", occurredAt: NOW - 140 * DAY, statusAt: NOW - 140 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Major Revision", normalizedStatus: "MAJOR_REVISION", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Review of Example Research" },
      { id: "h3", submissionId: "s2", occurredAt: NOW - 120 * DAY, statusAt: NOW - 120 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Revision Submitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Review of Example Research" },
      { id: "h4", submissionId: "s2", occurredAt: NOW - 90 * DAY, statusAt: NOW - 90 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Accepted", normalizedStatus: "ACCEPTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Review of Example Research" },
      { id: "h5", submissionId: "s3", occurredAt: NOW - 180 * DAY, statusAt: NOW - 180 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Under Review", normalizedStatus: "UNDER_REVIEW", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Journal of Demonstration Studies" },
      { id: "h6", submissionId: "s3", occurredAt: NOW - 135 * DAY, statusAt: NOW - 135 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Reject", normalizedStatus: "REJECTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Journal of Demonstration Studies" },
    ],
    notifications: [],
    duplicateSuggestions: [],
    summary: { papers: 3, active: 2, revision: 0, attention: 0 },
  } as unknown as DashboardData;
}

test("buildSubmissionAnalytics separates desk vs post-review rejections and computes real-date turnarounds", () => {
  const analytics = buildSubmissionAnalytics(makeFixture(), NOW);
  assert.equal(analytics.totals.attempts, 5);
  assert.equal(analytics.totals.decidedAttempts, 3);
  assert.equal(analytics.totals.acceptedAttempts, 1);
  assert.equal(analytics.totals.rejectedAttempts, 2);

  assert.equal(analytics.funnel.submitted, 5);
  assert.equal(analytics.funnel.reachedReview, 4); // s2, s3, s4, s5
  assert.equal(analytics.funnel.revisionInvited, 1); // s2
  assert.equal(analytics.funnel.deskRejected, 1); // s1 (no peer-review event)
  assert.equal(analytics.funnel.postReviewRejected, 1); // s3 (had UNDER_REVIEW event)

  // Real-date turnarounds: s1 desk reject = 10d, s2 first decision (major rev) = 40d, s3 post-review reject = 75d
  assert.equal(analytics.turnaround.deskReject.count, 1);
  assert.equal(analytics.turnaround.deskReject.medianDays, 10);
  assert.equal(analytics.turnaround.firstReviewedDecision.count, 2);
  assert.equal(analytics.turnaround.firstReviewedDecision.medianDays, 58); // avg(40, 75) = 57.5 -> 58
  assert.equal(analytics.turnaround.acceptance.count, 1);
  assert.equal(analytics.turnaround.acceptance.medianDays, 90);
});

test("buildSubmissionAnalytics aligns waiting queues, quartiles, JIF, cadence, resubmissions, and follow-ups", () => {
  const analytics = buildSubmissionAnalytics(makeFixture(), NOW);
  assert.equal(analytics.waiting.activeWaitingTotal, 2);
  assert.equal(analytics.waiting.longWaitCount, 1); // p2 at 95d
  assert.equal(analytics.waiting.graceCount, 1); // p3 in 2-month grace
  assert.equal(analytics.waiting.longestWaiting[0]?.manuscriptId, "p2");
  assert.equal(analytics.waiting.longestWaiting[0]?.elapsedDays, 95);
  assert.ok(analytics.waiting.longestWaiting[0]?.benchmark); // Local user-supplied benchmark

  const q1 = analytics.quartiles.find((row) => row.label === "Q1");
  const q2 = analytics.quartiles.find((row) => row.label === "Q2");
  assert.equal(q1?.attempts, 4);
  assert.equal(q1?.activePapers, 1);
  assert.equal(q1?.acceptedPapers, 1);
  assert.equal(q2?.attempts, 1);
  assert.equal(q2?.activePapers, 1);

  assert.equal(analytics.jif.activePapers.max, 6.6);
  assert.equal(analytics.jif.activePapers.maxJournalName, "Review of Example Research");
  assert.equal(analytics.jif.activePapers.mean, 4.3); // (6.6 + 2.0) / 2

  assert.equal(analytics.cadence.last12Months.length, 12);
  assert.equal(analytics.cadence.last12Months.reduce((sum, m) => sum + m.submitted, 0), 5);
  assert.equal(analytics.cadence.last12Months.reduce((sum, m) => sum + m.revisions, 0), 1);

  assert.equal(analytics.resubmissions.multiAttemptPapers, 2);
  assert.equal(analytics.resubmissions.averageAttemptsPerPaper, 1.7); // 5 / 3
  assert.equal(analytics.resubmissions.averageAttemptsToAcceptance, 2); // p1 took 2 attempts

  assert.equal(analytics.followUps.inquiriesSent, 1);
  assert.equal(analytics.followUps.repliesLogged, 1);
  assert.equal(analytics.followUps.papersInGrace, 1);
  assert.equal(analytics.followUps.gracePapers[0]?.manuscriptId, "p3");
});

test("technical revisions and pre-review amendments never count as editorial revisions", () => {
  for (const raw of [
    "Technical revision",
    "Technical revision requested",
    "Technical revision required",
    "Technical revision submitted",
    "Technical revision received",
    "Amendment requested",
    "Amendment received",
  ]) {
    assert.equal(normalizePublicStatus(raw).normalizedStatus, "TECHNICAL_CHECK", `expected TECHNICAL_CHECK for "${raw}"`);
  }

  const fixture = makeFixture();
  // Add a submission that had technical revisions + pre-review Manuscript Resubmitted, then got desk rejected
  fixture.manuscripts.push({
    id: "p4", title: "Technical Check Only Paper", reference: "P4", status: "REJECTED",
    currentSubmissionId: "s6", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s6", manuscriptId: "p4", journalId: "j1", journalName: "Journal of Demonstration Studies",
    platformKey: "snapp", platformName: "Springer Nature SNAPP",
    submittedAt: NOW - 40 * DAY, rawStatus: "Rejected", normalizedStatus: "REJECTED", statusDate: NOW - 25 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p4", currentSubmissionId: "s6", normalizedStatus: "REJECTED", rawStatus: "Rejected", statusDate: NOW - 25 * DAY, active: false, archived: false, reason: "",
  });
  // Even if legacy stored rows already normalized a technical revision as REVISION_REQUESTED / REVISION_SUBMITTED:
  fixture.history.push(
    { id: "ht0", submissionId: "s6", occurredAt: NOW - 40 * DAY, statusAt: NOW - 40 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Submission received", normalizedStatus: "SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Technical Check Only Paper", journalName: "Journal of Demonstration Studies" },
    { id: "ht1", submissionId: "s6", occurredAt: NOW - 38 * DAY, statusAt: NOW - 38 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Technical revision requested", normalizedStatus: "REVISION_REQUESTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Technical Check Only Paper", journalName: "Journal of Demonstration Studies" },
    { id: "ht2", submissionId: "s6", occurredAt: NOW - 36 * DAY, statusAt: NOW - 36 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Amendment received", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Technical Check Only Paper", journalName: "Journal of Demonstration Studies" },
    { id: "ht3", submissionId: "s6", occurredAt: NOW - 35 * DAY, statusAt: NOW - 35 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Manuscript Resubmitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Technical Check Only Paper", journalName: "Journal of Demonstration Studies" },
    { id: "ht4", submissionId: "s6", occurredAt: NOW - 25 * DAY, statusAt: NOW - 25 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Rejected", normalizedStatus: "REJECTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Technical Check Only Paper", journalName: "Journal of Demonstration Studies" },
  );
  // Also add a pre-review technical revision to an active Under Review submission (s4):
  fixture.history.push(
    { id: "ht5", submissionId: "s4", occurredAt: NOW - 108 * DAY, statusAt: NOW - 108 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Technical revision submitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Demo Open Quarterly" },
    { id: "ht6", submissionId: "s4", occurredAt: NOW - 107 * DAY, statusAt: NOW - 107 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Manuscript Resubmitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "JOURNAL_PLATFORM", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Demo Open Quarterly" },
  );

  const analytics = buildSubmissionAnalytics(fixture, NOW);
  // Only s2 (which had Major Revision) counts as invited for revision; neither s6 nor s4 counts!
  assert.equal(analytics.funnel.revisionInvited, 1);
  // s6 never entered peer review, so it must count as deskRejected (now 2 total: s1 + s6), NOT postReviewRejected (still 1: s3)
  assert.equal(analytics.funnel.deskRejected, 2);
  assert.equal(analytics.funnel.postReviewRejected, 1);
  // Monthly cadence revisions must still only be 1 (from s2's real Revision Submitted)
  assert.equal(analytics.cadence.last12Months.reduce((sum, m) => sum + m.revisions, 0), 1);
});

test("funnel milestones are cumulative: revisions and acceptances always count in review, and accepted papers with revisions count in Invited for revision", () => {
  const fixture = makeFixture();
  // 1) Revision Requested with no earlier Under Review event still counts in BOTH review and Invited for revision
  fixture.manuscripts.push({
    id: "p5", title: "Direct Revision Requested Paper", reference: "P5", status: "REVISION_REQUESTED",
    currentSubmissionId: "s7", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s7", manuscriptId: "p5", journalId: "j3", journalName: "Demo Open Quarterly",
    submittedAt: NOW - 60 * DAY, rawStatus: "Revision Required", normalizedStatus: "REVISION_REQUESTED", statusDate: NOW - 5 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p5", currentSubmissionId: "s7", normalizedStatus: "REVISION_REQUESTED", rawStatus: "Revision Required", statusDate: NOW - 5 * DAY, active: true, archived: false, reason: "",
  });

  // 2) Accepted paper carrying a ScholarOne .R1 revision suffix counts in review, Invited for revision, AND accepted
  fixture.manuscripts.push({
    id: "p6", title: "Published R1 Paper", reference: "P6", status: "PUBLISHED",
    currentSubmissionId: "s8", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s8", manuscriptId: "p6", journalId: "j3", journalName: "Demo Open Quarterly",
    externalSubmissionId: "DEMO-26-1001.R1",
    submittedAt: NOW - 150 * DAY, rawStatus: "Published", normalizedStatus: "PUBLISHED", statusDate: NOW - 20 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p6", currentSubmissionId: "s8", normalizedStatus: "PUBLISHED", rawStatus: "Published", statusDate: NOW - 20 * DAY, active: false, archived: false, reason: "",
  });

  // 3) Directly accepted paper with no revision history and no .R1 suffix counts in review & accepted, not falsely in revision
  fixture.manuscripts.push({
    id: "p7", title: "Direct Accept Paper", reference: "P7", status: "ACCEPTED",
    currentSubmissionId: "s9", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s9", manuscriptId: "p7", journalId: "j2", journalName: "Review of Example Research",
    externalSubmissionId: "RER-2026-0099",
    submittedAt: NOW - 100 * DAY, rawStatus: "Accepted", normalizedStatus: "ACCEPTED", statusDate: NOW - 10 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p7", currentSubmissionId: "s9", normalizedStatus: "ACCEPTED", rawStatus: "Accepted", statusDate: NOW - 10 * DAY, active: false, archived: false, reason: "",
  });

  const analytics = buildSubmissionAnalytics(fixture, NOW);
  assert.equal(analytics.funnel.submitted, 8);
  assert.equal(analytics.funnel.reachedReview, 7);
  assert.equal(analytics.funnel.revisionInvited, 3); // s2, s7, s8
  assert.equal(analytics.funnel.acceptedOrPublished, 3); // s2, s8, s9
});

test("SNAPP pre-review Revision requested before First reviewer(s) invited is excluded, while post-review Revision requested counts", () => {
  const fixture = makeFixture();
  fixture.manuscripts.push({
    id: "p-snapp-pre", title: "SNAPP Pre-Review Format Revision", reference: "H1", status: "UNDER_REVIEW",
    currentSubmissionId: "s-snapp-pre", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s-snapp-pre", manuscriptId: "p-snapp-pre", journalId: "j1", journalName: "Example Comms",
    submittedAt: NOW - 50 * DAY, rawStatus: "Reviewers agreed", normalizedStatus: "UNDER_REVIEW", statusDate: NOW - 30 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p-snapp-pre", currentSubmissionId: "s-snapp-pre", normalizedStatus: "UNDER_REVIEW", rawStatus: "Reviewers agreed", statusDate: NOW - 30 * DAY, active: true, archived: false, reason: "",
  });
  fixture.history.push(
    { id: "h-pre-1", submissionId: "s-snapp-pre", occurredAt: NOW - 50 * DAY, statusAt: NOW - 50 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Submission received", normalizedStatus: "SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Pre-Review Format Revision", journalName: "Example Comms" },
    { id: "h-pre-2", submissionId: "s-snapp-pre", occurredAt: NOW - 45 * DAY, statusAt: NOW - 45 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Editor assigned", normalizedStatus: "EDITOR_ASSIGNED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Pre-Review Format Revision", journalName: "Example Comms" },
    { id: "h-pre-3", submissionId: "s-snapp-pre", occurredAt: NOW - 45 * DAY, statusAt: NOW - 45 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Editorial decision: Revision requested", normalizedStatus: "REVISION_REQUESTED", notes: null, source: "RESEARCH_SQUARE", manualFields: [], manuscriptTitle: "SNAPP Pre-Review Format Revision", journalName: "Example Comms" },
    { id: "h-pre-4", submissionId: "s-snapp-pre", occurredAt: NOW - 45 * DAY, statusAt: NOW - 45 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Revision received", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Pre-Review Format Revision", journalName: "Example Comms" },
    { id: "h-pre-5", submissionId: "s-snapp-pre", occurredAt: NOW - 35 * DAY, statusAt: NOW - 35 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "First reviewer(s) invited", normalizedStatus: "REVIEWER_INVITATION", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Pre-Review Format Revision", journalName: "Example Comms" },
  );

  fixture.manuscripts.push({
    id: "p-snapp-ed", title: "SNAPP Still Editor Assigned", reference: "H2", status: "EDITOR_ASSIGNED",
    currentSubmissionId: "s-snapp-ed", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s-snapp-ed", manuscriptId: "p-snapp-ed", journalId: "j1", journalName: "Example Comms",
    submittedAt: NOW - 40 * DAY, rawStatus: "Editor assigned", normalizedStatus: "EDITOR_ASSIGNED", statusDate: NOW - 30 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p-snapp-ed", currentSubmissionId: "s-snapp-ed", normalizedStatus: "EDITOR_ASSIGNED", rawStatus: "Editor assigned", statusDate: NOW - 30 * DAY, active: true, archived: false, reason: "",
  });
  fixture.history.push(
    { id: "h-ed-1", submissionId: "s-snapp-ed", occurredAt: NOW - 40 * DAY, statusAt: NOW - 40 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Submission received", normalizedStatus: "SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Still Editor Assigned", journalName: "Example Comms" },
    { id: "h-ed-2", submissionId: "s-snapp-ed", occurredAt: NOW - 35 * DAY, statusAt: NOW - 35 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Revision requested", normalizedStatus: "REVISION_REQUESTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Still Editor Assigned", journalName: "Example Comms" },
  );

  fixture.manuscripts.push({
    id: "p-snapp-post", title: "SNAPP Genuine Post-Review Revision", reference: "H3", status: "REVISION_REQUESTED",
    currentSubmissionId: "s-snapp-post", currentSubmissionManuallySelected: false, doi: null, preprintDoi: null, archived: false, submissionCount: 1, manualFields: [],
  });
  fixture.submissions.push(makeSubmission({
    id: "s-snapp-post", manuscriptId: "p-snapp-post", journalId: "j1", journalName: "Example Comms",
    submittedAt: NOW - 90 * DAY, rawStatus: "Revision requested", normalizedStatus: "REVISION_REQUESTED", statusDate: NOW - 10 * DAY,
  }));
  fixture.paperStates.push({
    manuscriptId: "p-snapp-post", currentSubmissionId: "s-snapp-post", normalizedStatus: "REVISION_REQUESTED", rawStatus: "Revision requested", statusDate: NOW - 10 * DAY, active: true, archived: false, reason: "",
  });
  fixture.history.push(
    { id: "h-post-1", submissionId: "s-snapp-post", occurredAt: NOW - 70 * DAY, statusAt: NOW - 70 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "First reviewer(s) invited", normalizedStatus: "REVIEWER_INVITATION", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "SNAPP Genuine Post-Review Revision", journalName: "Example Comms" },
    { id: "h-post-2", submissionId: "s-snapp-post", occurredAt: NOW - 10 * DAY, statusAt: NOW - 10 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW, lastDetectedAt: NOW, observationCount: 1, rawStatus: "Editorial decision: Revision requested", normalizedStatus: "REVISION_REQUESTED", notes: null, source: "RESEARCH_SQUARE", manualFields: [], manuscriptTitle: "SNAPP Genuine Post-Review Revision", journalName: "Example Comms" },
  );

  const analytics = buildSubmissionAnalytics(fixture, NOW);
  assert.equal(analytics.funnel.reachedReview, 6);
  assert.equal(analytics.funnel.revisionInvited, 2); // s2 + s-snapp-post ONLY!
});

test("data-source semantics: excludes SUBMISSION/manual-placeholder fake 0d turnarounds, separates unverified historical rejects, recovers ScholarOne .R1 origin dates, deduplicates cross-source decisions and ISSN aliases", () => {
  const fixture = makeFixture();
  const baseDecisions = buildSubmissionAnalytics(fixture, NOW).cadence.allMonths.reduce((sum, m) => sum + m.decisions, 0);

  // 1) MDPI "Rejected by editor" with SUBMISSION date only -> confirmed desk reject, UNDATED (never 0d)
  fixture.submissions.push(makeSubmission({
    id: "s-mdpi", manuscriptId: "p1", journalId: "j1", journalName: "Example Open MDPI",
    platformKey: "mdpi", platformName: "MDPI SuSy",
    submittedAt: NOW - 150 * DAY, rawStatus: "Rejected by editor", normalizedStatus: "REJECTED",
    websiteStatusAt: NOW - 150 * DAY, statusDate: NOW - 150 * DAY, statusDateSource: "SUBMISSION",
  }));
  fixture.history.push({
    id: "h-mdpi", submissionId: "s-mdpi", occurredAt: NOW - 150 * DAY, statusAt: NOW - 150 * DAY,
    statusDateSource: "SUBMISSION", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1,
    rawStatus: "Rejected by editor", normalizedStatus: "REJECTED", notes: null, source: "BROWSER_SCAN", manualFields: [],
    manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Example Open MDPI",
  });

  // 2) Manual submission created with only submittedAt (websiteStatusAt === null) -> unverifiedRejected, UNDATED (never 0d)
  fixture.submissions.push(makeSubmission({
    id: "s-manual", manuscriptId: "p1", journalId: "j1", journalName: "Manual Journal",
    platformKey: null, platformName: null,
    submittedAt: NOW - 170 * DAY, rawStatus: "Rejected", normalizedStatus: "REJECTED",
    websiteStatusAt: null, statusDate: NOW - 170 * DAY, statusDateSource: "SUBMISSION",
  }));
  fixture.history.push({
    id: "h-manual", submissionId: "s-manual", occurredAt: NOW - 170 * DAY, statusAt: NOW - 170 * DAY,
    statusDateSource: "MANUAL", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1,
    rawStatus: "Rejected", normalizedStatus: "REJECTED", notes: null, source: "MANUAL", manualFields: [],
    manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "Manual Journal",
  });

  // 3) Historical ScholarOne decision-only "Reject" (41 days, no pre-decision events) -> unverifiedRejected (NOT deskReject!)
  fixture.submissions.push(makeSubmission({
    id: "s-s1-hist", manuscriptId: "p2", journalId: "j3", journalName: "Demo Open Quarterly",
    platformKey: "scholarone", platformName: "ScholarOne Manuscripts",
    submittedAt: NOW - 300 * DAY, rawStatus: "Reject", normalizedStatus: "REJECTED",
    websiteStatusAt: NOW - 259 * DAY, statusDate: NOW - 259 * DAY, statusDateSource: "JOURNAL",
  }));
  fixture.history.push({
    id: "h-s1-hist", submissionId: "s-s1-hist", occurredAt: NOW - 259 * DAY, statusAt: NOW - 259 * DAY,
    statusDateSource: "JOURNAL", detectedAt: NOW - 10 * DAY, lastDetectedAt: NOW - 10 * DAY, observationCount: 1,
    rawStatus: "Reject", normalizedStatus: "REJECTED", notes: null, source: "BROWSER_SCAN", manualFields: [],
    manuscriptTitle: "Long Waiting Paper", journalName: "Demo Open Quarterly",
  });

  // 4) ScholarOne .R1 where submittedAt was overwritten to R1 date (NOW-130d), original SUBMISSION event was NOW-160d
  const subInit = NOW - 160 * DAY;
  const majRev = NOW - 140 * DAY;
  const r1Sub = NOW - 130 * DAY;
  const accAt = NOW - 69 * DAY;
  fixture.submissions.push(makeSubmission({
    id: "s-r1", manuscriptId: "p3", journalId: "j3", journalName: "Demo Open Quarterly",
    platformKey: "scholarone", platformName: "ScholarOne Manuscripts",
    externalSubmissionId: "DEMO-26-1001",
    submittedAt: r1Sub, rawStatus: "Published online", normalizedStatus: "PUBLISHED",
    websiteStatusAt: NOW - 55 * DAY, statusDate: NOW - 55 * DAY, statusDateSource: "JOURNAL",
  }));
  fixture.history.push(
    { id: "h-r1-0", submissionId: "s-r1", occurredAt: subInit, statusAt: subInit, statusDateSource: "SUBMISSION", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1, rawStatus: "a revision has been submitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Grace Period Paper", journalName: "Demo Open Quarterly" },
    { id: "h-r1-1", submissionId: "s-r1", occurredAt: majRev, statusAt: majRev, statusDateSource: "JOURNAL", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1, rawStatus: "Major Revision", normalizedStatus: "MAJOR_REVISION", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Grace Period Paper", journalName: "Demo Open Quarterly" },
    { id: "h-r1-2", submissionId: "s-r1", occurredAt: r1Sub, statusAt: r1Sub, statusDateSource: "SUBMISSION", detectedAt: NOW - 70 * DAY, lastDetectedAt: NOW - 70 * DAY, observationCount: 1, rawStatus: "a revision has been submitted", normalizedStatus: "REVISION_SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Grace Period Paper", journalName: "Demo Open Quarterly" },
    { id: "h-r1-3", submissionId: "s-r1", occurredAt: accAt, statusAt: accAt, statusDateSource: "JOURNAL", detectedAt: NOW - 68 * DAY, lastDetectedAt: NOW - 68 * DAY, observationCount: 1, rawStatus: "Accept", normalizedStatus: "ACCEPTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Grace Period Paper", journalName: "Demo Open Quarterly" },
  );

  // 5) Cross-source duplicate rejection (RS 1 day before EM) + ISSN-aliased journal records
  fixture.journals.push(
    { id: "j-alias-em", name: "EXR", shortName: "EXR", issn: "0000-1001", eissn: "0000-1002", platform: "Editorial Manager", platformKey: "editorial-manager", submissionUrl: null, siteKey: null, ranking: { label: "Q2", source: "JCR", score: 3_800_000, quartiles: ["Q2"], indexes: ["SSCI"], year: 2025, jif: 2.2 }, archived: false, submissionCount: 1 },
    { id: "j-alias-snapp", name: "Example Regional Review", shortName: "EXR", issn: "0000-1001", eissn: "0000-1002", platform: "SNAPP", platformKey: "snapp", submissionUrl: null, siteKey: null, ranking: { label: "Q2", source: "JCR", score: 3_800_000, quartiles: ["Q2"], indexes: ["SSCI"], year: 2025, jif: 2.2 }, archived: false, submissionCount: 1 },
  );
  fixture.submissions.push(
    makeSubmission({
      id: "s-alias-1", manuscriptId: "p1", journalId: "j-alias-em", journalName: "EXR",
      platformKey: "editorial-manager", platformName: "Editorial Manager",
      submittedAt: NOW - 135 * DAY, rawStatus: "Reject (transfer options available)", normalizedStatus: "REJECTED",
      websiteStatusAt: NOW - 121 * DAY, statusDate: NOW - 121 * DAY, statusDateSource: "JOURNAL",
    }),
    makeSubmission({
      id: "s-alias-2", manuscriptId: "p2", journalId: "j-alias-snapp", journalName: "Example Regional Review",
      platformKey: "snapp", platformName: "Springer Nature SNAPP",
      submittedAt: NOW - 85 * DAY, rawStatus: "Submission rejected", normalizedStatus: "REJECTED",
      websiteStatusAt: NOW - 70 * DAY, statusDate: NOW - 70 * DAY, statusDateSource: "JOURNAL",
    }),
  );
  fixture.history.push(
    { id: "h-al1-rs", submissionId: "s-alias-1", occurredAt: NOW - 122 * DAY, statusAt: NOW - 122 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1, rawStatus: "Editorial decision: Reject without review", normalizedStatus: "REJECTED", notes: null, source: "RESEARCH_SQUARE", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "EXR" },
    { id: "h-al1-em", submissionId: "s-alias-1", occurredAt: NOW - 121 * DAY, statusAt: NOW - 121 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW - 100 * DAY, lastDetectedAt: NOW - 100 * DAY, observationCount: 1, rawStatus: "Reject (transfer options available)", normalizedStatus: "REJECTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Accepted Multi-Attempt Paper", journalName: "EXR" },
    { id: "h-al2-sub", submissionId: "s-alias-2", occurredAt: NOW - 85 * DAY, statusAt: NOW - 85 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW - 85 * DAY, lastDetectedAt: NOW - 85 * DAY, observationCount: 1, rawStatus: "Submission received", normalizedStatus: "SUBMITTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Example Regional Review" },
    { id: "h-al2-rej", submissionId: "s-alias-2", occurredAt: NOW - 70 * DAY, statusAt: NOW - 70 * DAY, statusDateSource: "JOURNAL", detectedAt: NOW - 70 * DAY, lastDetectedAt: NOW - 70 * DAY, observationCount: 1, rawStatus: "Submission rejected", normalizedStatus: "REJECTED", notes: null, source: "BROWSER_SCAN", manualFields: [], manuscriptTitle: "Long Waiting Paper", journalName: "Example Regional Review" },
  );

  // 6) Incomplete draft excluded and reported in excludedDrafts
  fixture.submissions.push(makeSubmission({
    id: "s-draft", manuscriptId: "p3", journalId: "j2", journalName: "Review of Example Research",
    normalizedStatus: "DRAFT", rawStatus: "Submission Incomplete",
  }));

  const analytics = buildSubmissionAnalytics(fixture, NOW);

  assert.equal(analytics.totals.excludedDrafts, 1);
  assert.equal(analytics.totals.uniqueJournals, 4);
  assert.equal(analytics.funnel.deskRejected, 4);
  assert.equal(analytics.funnel.postReviewRejected, 1);
  assert.equal(analytics.funnel.unverifiedRejected, 2);
  assert.equal(analytics.turnaround.undatedDecisions, 2);
  assert.equal(analytics.turnaround.deskReject.count, 3);
  assert.equal(analytics.turnaround.deskReject.minDays, 10);
  assert.equal(analytics.turnaround.deskReject.medianDays, 13);
  assert.equal(analytics.turnaround.deskReject.maxDays, 15);
  assert.equal(analytics.platforms.find((p) => p.key === "mdpi")?.decisionTurnaround.count, 0);
  assert.equal(analytics.platforms.find((p) => p.key === "manual")?.decisionTurnaround.count, 0);
  assert.equal(analytics.turnaround.firstReviewedDecision.count, 3);
  assert.equal(analytics.turnaround.firstReviewedDecision.minDays, 20);
  assert.equal(analytics.turnaround.acceptance.count, 2);
  assert.equal(analytics.turnaround.acceptance.maxDays, 91);
  assert.equal(analytics.cadence.allMonths.reduce((sum, m) => sum + m.revisions, 0), 2);
  assert.equal(analytics.cadence.allMonths.reduce((sum, m) => sum + m.decisions, 0), baseDecisions + 5);
});

test("buildSubmissionAnalytics aggregates 2026 Xinrui partition tiers and Top journals cleanly", () => {
  const fixture = makeFixture();
  fixture.journals[0].ranking = {
    ...fixture.journals[0].ranking!,
    xinrui: { year: 2026, tier: 1, category: "示例大类一", top: true },
  };
  fixture.journals[1].ranking = {
    ...fixture.journals[1].ranking!,
    xinrui: { year: 2026, tier: 2, category: "示例大类二", top: true },
  };
  fixture.journals[2].ranking = {
    ...fixture.journals[2].ranking!,
    xinrui: { year: 2026, tier: 3, category: "示例大类三", top: false },
  };

  const analytics = buildSubmissionAnalytics(fixture, NOW);
  const t1 = analytics.xinruiTiers.find((row) => row.tier === 1);
  const t2 = analytics.xinruiTiers.find((row) => row.tier === 2);
  const t3 = analytics.xinruiTiers.find((row) => row.tier === 3);
  assert.equal(t1?.attempts, 2); // s1, s3
  assert.equal(t1?.topAttempts, 2);
  assert.equal(t1?.decidedAttempts, 2);
  assert.equal(t2?.attempts, 2); // s2, s5
  assert.equal(t2?.activePapers, 1); // p3
  assert.equal(t2?.acceptedPapers, 1); // p1
  assert.equal(t2?.topAttempts, 2);
  assert.equal(t3?.attempts, 1); // s4
  assert.equal(t3?.activePapers, 1); // p2
  assert.equal(t3?.topAttempts, 0);
  assert.deepEqual(analytics.xinruiTop, {
    attempts: 4,
    activePapers: 1,
    acceptedPapers: 1,
    journals: 2,
  });
});

test("buildSubmissionAnalytics exposes ESCI index drilldown (separating drafts) and Unclassified journal details with external rating", () => {
  const fixture = makeFixture();
  fixture.journals[0].ranking = { ...fixture.journals[0].ranking!, xinrui: { year: 2026, tier: 1, category: "示例大类一", top: true } };
  fixture.journals[1].ranking = { ...fixture.journals[1].ranking!, xinrui: { year: 2026, tier: 2, category: "示例大类二", top: true } };
  fixture.journals[2].ranking = { ...fixture.journals[2].ranking!, xinrui: { year: 2026, tier: 3, category: "示例大类三", top: false } };

  fixture.journals.push(
    {
      id: "j-esci-1", name: "Example Policy Letters", shortName: "EPL",
      issn: "0000-2001", eissn: "0000-2002", platform: "Taylor & Francis", platformKey: "taylor-francis",
      submissionUrl: null, siteKey: null,
      ranking: { label: "Q2", source: "JCR", score: 3_800_000, quartiles: ["Q2"], indexes: ["ESCI"], year: 2026, jif: 1.9, xinrui: { year: 2026, tier: 2, category: "示例大类一", top: false } },
      archived: false, submissionCount: 1,
    },
    {
      id: "j-esci-2", name: "Example Applied Journal", shortName: "EAJ",
      issn: null, eissn: "0000-2003", platform: "MDPI", platformKey: "mdpi",
      submissionUrl: null, siteKey: null,
      ranking: { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1"], indexes: ["ESCI"], year: 2026, jif: 3.2, xinrui: { year: 2026, tier: 3, category: "示例大类四", top: false } },
      archived: false, submissionCount: 1,
    },
    {
      id: "j-esci-draft", name: "Example Draft Open", shortName: null,
      issn: null, eissn: "0000-2004", platform: "Taylor & Francis", platformKey: "taylor-francis",
      submissionUrl: null, siteKey: null,
      ranking: { label: "Q1", source: "JCR", score: 3_900_000, quartiles: ["Q1"], indexes: ["ESCI"], year: 2026, jif: 2.7, xinrui: { year: 2026, tier: 3, category: "示例大类一", top: false } },
      archived: false, submissionCount: 1,
    },
    {
      id: "j-unclassified", name: "Unindexed Example Journal", shortName: "UEJ",
      issn: "0000-2005", eissn: "0000-2006", platform: "Editorial Manager", platformKey: "editorial-manager",
      submissionUrl: null, siteKey: null,
      ranking: null,
      rankingNote: "No JCR or 2026 Xinrui Journal Partition Table entry found by ISSN; publisher lists Scopus/SCImago but no JIF or WoS Core Collection coverage. Keep JCR and Xinrui unassigned; Scopus Q1 is a separate metric.",
      archived: false, submissionCount: 1,
    },
  );

  fixture.submissions.push(
    makeSubmission({ id: "s-esci-1", manuscriptId: "p1", journalId: "j-esci-1", journalName: "Example Policy Letters", externalSubmissionId: "240000101", rawStatus: "Rejected", normalizedStatus: "REJECTED" }),
    makeSubmission({ id: "s-esci-2", manuscriptId: "p2", journalId: "j-esci-2", journalName: "Example Applied Journal", externalSubmissionId: "eaj-1000001", rawStatus: "Rejected by editor", normalizedStatus: "REJECTED" }),
    makeSubmission({ id: "s-esci-draft", manuscriptId: "p1", journalId: "j-esci-draft", journalName: "Example Draft Open", externalSubmissionId: "240000102", rawStatus: "Submission Incomplete", normalizedStatus: "DRAFT" }),
    makeSubmission({ id: "s-unclass", manuscriptId: "p3", journalId: "j-unclassified", journalName: "Unindexed Example Journal", externalSubmissionId: "UEJ-D-26-00104", rawStatus: "Reject", normalizedStatus: "REJECTED" }),
  );

  const analytics = buildSubmissionAnalytics(fixture, NOW);

  const esci = analytics.indexes.find((row) => row.index === "ESCI");
  assert.ok(esci);
  assert.equal(esci.attempts, 2);
  assert.equal(esci.journals, 2);
  assert.deepEqual(esci.journalNames, ["Example Applied Journal", "Example Policy Letters"]);
  assert.equal(esci.submissions.length, 2);
  assert.equal(esci.draftSubmissions.length, 1);
  assert.equal(esci.draftSubmissions[0].journalName, "Example Draft Open");
  assert.equal(esci.draftSubmissions[0].isDraft, true);

  assert.equal(analytics.unclassifiedDetails.length, 1);
  const unclass = analytics.unclassifiedDetails[0];
  assert.equal(unclass.journalName, "Unindexed Example Journal");
  assert.equal(unclass.externalSubmissionId, "UEJ-D-26-00104");
  assert.equal(unclass.missingJcr, true);
  assert.equal(unclass.missingXinrui, true);
  assert.equal(unclass.externalRating, "Scopus / SJR Q1");
});
