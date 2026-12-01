import assert from "node:assert/strict";
import test from "node:test";
import type { DashboardData, DashboardSubmission } from "../lib/server/store";
import { assessSubmissionWait, buildSubmissionAttention, addCalendarMonths } from "../lib/submission-attention";
import { configureJournalReviewTimes, journalReviewTimes, resetJournalReviewTimes, type JournalReviewTime } from "../lib/journal-review-times";

const day = 86400;
const now = Date.parse("2026-10-16T12:00:00Z") / 1000;

const demoPublisherTimes = (first: number, reviewed?: number): JournalReviewTime[] => [
  { days: first, metric: "FIRST_DECISION", sourceKind: "PUBLISHER", statistic: "MEDIAN", sourceUrl: "https://example.org/metrics", sourceLabel: "Publisher median", retrievedAt: "2026-01-01", originalValue: `${first} days` },
  ...(reviewed != null ? [{ days: reviewed, metric: "FIRST_REVIEW_DECISION" as const, sourceKind: "PUBLISHER" as const, statistic: "MEDIAN" as const, sourceUrl: "https://example.org/metrics", sourceLabel: "Publisher median", retrievedAt: "2026-01-01", originalValue: `${reviewed} days` }] : []),
];

const demoAuthorReportTimes = (months: number, reports: number): JournalReviewTime[] => [{
  days: Math.ceil(months * 365.25 / 12),
  metric: "FIRST_REVIEW_DECISION",
  sourceKind: "AUTHOR_REPORTS",
  statistic: "MEAN",
  sourceUrl: "https://example.org/reports",
  sourceLabel: "Author reports",
  retrievedAt: "2026-01-01",
  originalValue: `${months.toFixed(1)} months; ${reports} reports on journal page`,
}];

test("default shipped review-time catalogue contains no hardcoded third-party entries", () => {
  resetJournalReviewTimes();
  assert.deepEqual(journalReviewTimes({ name: "Journal of Demonstration Studies" }), []);
});

test("two-month grace clamps month ends and handles leap years", () => {
  for (const [sent, until] of [["2026-10-18", "2026-12-18"], ["2026-10-28", "2026-12-28"],
    ["2026-12-31", "2027-02-28"], ["2027-12-31", "2028-02-29"]]) {
    assert.equal(addCalendarMonths(Date.parse(sent + "T12:00:00Z") / 1000, 2),
      Date.parse(until + "T12:00:00Z") / 1000);
  }
});

function dataFor(rows: Array<Partial<DashboardSubmission> & { id: string }>): DashboardData {
  const submissions = rows.map((row) => ({ manuscriptId: row.id, journalId: "journal", submittedAt: null, normalizedStatus: "UNDER_REVIEW", rawStatus: "In Review", statusDate: now - 90 * day, statusDateSource: "JOURNAL", manualFields: [], archived: false, ...row }));
  return { submissions, journals: [], history: [], paperStates: submissions.map((row) => ({ manuscriptId: row.manuscriptId, currentSubmissionId: row.id, active: true, archived: row.archived, normalizedStatus: row.normalizedStatus })) } as unknown as DashboardData;
}

test("author tasks use current requests, not review processing or already submitted revisions", () => {
  const data = dataFor([
    { id: "major", normalizedStatus: "MAJOR_REVISION", deadlineAt: now + day },
    { id: "minor", normalizedStatus: "MINOR_REVISION", deadlineAt: now - day },
    { id: "technical", normalizedStatus: "TECHNICAL_CHECK", rawStatus: "Submission returned to author", deadlineAt: now },
    { id: "checking", normalizedStatus: "TECHNICAL_CHECK", rawStatus: "Under technical check" },
    { id: "sent", normalizedStatus: "REVISION_SUBMITTED", rawStatus: "Revision submitted" },
    { id: "archived", normalizedStatus: "MAJOR_REVISION", archived: true },
    { id: "accepted", normalizedStatus: "ACCEPTED" },
  ]);
  const result = buildSubmissionAttention(data, now);
  assert.deepEqual(result.actionPaperIds, ["major", "minor", "technical"]);
  assert.equal(result.dueSoon, 2);
  assert.equal(result.overdue, 1);
  assert.deepEqual(result.waitingPaperIds, ["checking", "sent"]);
});

test("long waits start at 12 weeks (84 calendar days); check timestamps never age a round", () => {
  const data = dataFor([
    { id: "exact-boundary", submittedAt: now - 100 * day, statusDate: now - 84 * day, lastCheckedAt: now },
    { id: "recent", statusDate: now - 29 * day, statusSince: now - 100 * day },
    { id: "estimated", statusDate: now - 84 * day, statusDateSource: "SUBMISSION" },
    { id: "manual", statusDate: now - 84 * day, statusDateSource: "SUBMISSION", manualFields: ["statusDate"] },
    { id: "undated", statusDate: null, statusSince: now - 200 * day, lastCheckedAt: now },
    { id: "future", statusDate: now + day },
    { id: "unknown", normalizedStatus: "UNKNOWN" },
  ]);
  const result = buildSubmissionAttention(data, now);
  assert.deepEqual(result.waitingPaperIds, ["exact-boundary", "estimated", "manual"]);
  assert.equal(result.estimatedWaiting, 1);
  assert.equal(result.undated, 2);
  assert.equal(result.waits["exact-boundary"].elapsedDays, 84);
  assert.equal(result.waits["exact-boundary"].expectedDays, 84);
  assert.deepEqual(buildSubmissionAttention(data, now + 55 * day).waitingPaperIds, ["exact-boundary", "recent", "estimated", "manual"]);
});

function withTimes(data: DashboardData, times: JournalReviewTime[]) {
  data.journals = [{ id: "journal", reviewTimes: times }] as DashboardData["journals"];
  return data;
}
function event(data: DashboardData, status: string, daysAgo: number, rawStatus = status) {
  data.history.push({ id: `event-${data.history.length}`, submissionId: data.submissions[0].id,
    statusAt: now - daysAgo * day, occurredAt: now, detectedAt: now, lastDetectedAt: now, observationCount: 1,
    normalizedStatus: status, rawStatus, statusDateSource: "JOURNAL", manualFields: [], notes: null,
    source: "JOURNAL", manuscriptTitle: "Paper", journalName: "Journal" });
}

test("the user-selected 12-week policy applies before and after review despite journal metrics", () => {
  const times = demoPublisherTimes(28, 114);
  const beforeReview = withTimes(dataFor([{ id: "paper", submittedAt: now - 28 * day, statusDate: now - day, normalizedStatus: "WITH_EDITOR" }]), times);
  assert.equal(buildSubmissionAttention(beforeReview, now).waits.paper.expectedDays, 84);
  assert.deepEqual(buildSubmissionAttention(beforeReview, now).waitingPaperIds, []);
  const reviewed = withTimes(dataFor([{ id: "paper", submittedAt: now - 113 * day, statusDate: now - day }]), times);
  assert.equal(buildSubmissionAttention(reviewed, now).waits.paper.expectedDays, 84);
  assert.deepEqual(buildSubmissionAttention(reviewed, now).waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(reviewed, now + day).waitingPaperIds, []);
  assert.equal(buildSubmissionAttention(reviewed, now).waits.paper.elapsedDays, 1);
  reviewed.submissions[0].normalizedStatus = "WITH_EDITOR";
  reviewed.paperStates[0].normalizedStatus = "WITH_EDITOR";
  event(reviewed, "UNDER_REVIEW", 30);
  assert.equal(buildSubmissionAttention(reviewed, now).waits.paper.expectedDays, 84);
});

test("publisher and author benchmarks no longer change the fixed reminder threshold", () => {
  const official = demoPublisherTimes(6, 47);
  const reports = demoAuthorReportTimes(8.3, 17);
  const data = withTimes(dataFor([{ id: "paper", submittedAt: now - 47 * day }]), [...reports, ...official]);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.expectedDays, 84);
});

test("author experience metadata remains intact while waiting reminders use 84 days", () => {
  const data = withTimes(dataFor([{ id: "paper", submittedAt: now - 83 * day }]), demoAuthorReportTimes(8.3, 17));
  const wait = buildSubmissionAttention(data, now).waits.paper;
  assert.equal(wait.expectedDays, 84);
  assert.match(data.journals[0].reviewTimes![0].originalValue, /8.3 months/);
  assert.deepEqual(buildSubmissionAttention(data, now).waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now + day).waitingPaperIds, ["paper"]);
  // A desk/first-decision median does not describe an ongoing review round.
  withTimes(data, demoPublisherTimes(7));
  assert.equal(buildSubmissionAttention(data, now).waits.paper.expectedDays, 84);
});

test("revision resets the decision clock and never reuses an initial-review statistic", () => {
  const data = withTimes(dataFor([{ id: "paper", submittedAt: now - 300 * day, statusDate: now - 10 * day }]), demoAuthorReportTimes(8.3, 17));
  event(data, "MAJOR_REVISION", 100);
  event(data, "REVISION_SUBMITTED", 83);
  const result = buildSubmissionAttention(data, now);
  assert.equal(result.waits.paper.expectedDays, 84);
  assert.equal(result.waits.paper.elapsedDays, 10);
  assert.equal(result.waits.paper.startLabel, "Latest workflow progress");
  assert.deepEqual(result.waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now + 74 * day).waitingPaperIds, ["paper"]);
  // Another revision request means the earlier resubmission belongs to a prior round.
  event(data, "MINOR_REVISION", 30);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.elapsedDays, 10);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.estimatedStart, false);
});

test("manually corrected revision date and stored historical submission dates remain usable", () => {
  const data = dataFor([{ id: "paper", normalizedStatus: "REVISION_SUBMITTED", statusDate: now - 2 * day, manualFields: ["statusDate"] }]);
  event(data, "MAJOR_REVISION", 100);
  event(data, "REVISION_SUBMITTED", 85);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.elapsedDays, 2);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.estimatedStart, false);
  const original = withTimes(dataFor([{ id: "paper", normalizedStatus: "WITH_EDITOR" }]), demoPublisherTimes(7));
  event(original, "SUBMITTED", 7);
  assert.equal(buildSubmissionAttention(original, now).waits.paper.expectedDays, 84);
  assert.equal(buildSubmissionAttention(original, now).waits.paper.elapsedDays, 7);
});

test("an explicit latest status date remains authoritative when submission origin is missing", () => {
  const data = withTimes(dataFor([{ id: "paper", normalizedStatus: "WITH_EDITOR", statusDate: now - 30 * day }]), demoPublisherTimes(7));
  assert.equal(buildSubmissionAttention(data, now).waits.paper.expectedDays, 84);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.estimatedStart, false);
  const original = JSON.stringify(data);
  assessSubmissionWait(data, data.submissions[0], now);
  assert.equal(JSON.stringify(data), original);
});

test("user-configured journal identity lookup handles aliases/ISSNs without matching a different journal", () => {
  configureJournalReviewTimes([
    { names: ["Journal of Demonstration Studies", "JDS"], issns: ["0000-0001", "0000-0002"], times: demoPublisherTimes(28, 114) },
    { names: ["Review of Example & Methods", "Review of Example and Methods"], issns: ["0000-0003"], times: demoPublisherTimes(6, 57) },
  ]);
  try {
    assert.equal(journalReviewTimes({ name: "JDS" })[1].days, 114);
    assert.equal(journalReviewTimes({ name: "Imported journal", eissn: "0000-0002" })[1].days, 114);
    assert.equal(journalReviewTimes({ name: "Review of Example And Methods" })[1].days, 57);
    assert.deepEqual(journalReviewTimes({ name: "Unlisted Example Journal" }), []);
  } finally {
    resetJournalReviewTimes();
  }
});

test("technical resubmission before peer review does not borrow a later revision clock", () => {
  const data = withTimes(dataFor([{ id: "paper", normalizedStatus: "WITH_EDITOR", submittedAt: now - 30 * day }]), demoPublisherTimes(28, 114));
  event(data, "REVISION_SUBMITTED", 20, "Manuscript Resubmitted");
  assert.equal(buildSubmissionAttention(data, now).waits.paper.expectedDays, 84);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.elapsedDays, 20);
  // The identical platform label following a review decision starts a new round.
  event(data, "MAJOR_REVISION", 25);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.expectedDays, 84);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.elapsedDays, 20);
});

function followUp(data: DashboardData, daysAgo: number, submissionId = data.submissions[0].id) {
  data.paperEvents ??= [];
  data.paperEvents.push({ id: `followup-${data.paperEvents.length}`, manuscriptId: data.submissions[0].manuscriptId,
    submissionId, occurredAt: now - daysAgo * day, type: "FOLLOW_UP_SENT", title: "Status inquiry sent", notes: null, source: "MANUAL" });
}

test("editorial progress removes long wait and repeated scans cannot postpone its next threshold", () => {
  const data = dataFor([{ id: "paper", submittedAt: now - 150 * day, statusDate: now - 100 * day }]);
  assert.deepEqual(buildSubmissionAttention(data, now).waitingPaperIds, ["paper"]);
  followUp(data, 10);
  data.submissions[0].statusDate = now - 2 * day;
  event(data, "UNDER_REVIEW", 2, "Reviewer report received");
  const result = buildSubmissionAttention(data, now);
  assert.deepEqual(result.waitingPaperIds, []);
  assert.equal(result.waits.paper.elapsedDays, 2);
  assert.equal(result.waits.paper.lastFollowUpAt, null);
  data.submissions[0].lastCheckedAt = now + 80 * day;
  assert.deepEqual(buildSubmissionAttention(data, now + 81 * day).waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now + 82 * day).waitingPaperIds, ["paper"]);
});

test("a late inquiry grants two calendar months, even after a 100-day wait", () => {
  const data = dataFor([{ id: "paper", submittedAt: now - 100 * day }]);
  followUp(data, 0);
  const result = buildSubmissionAttention(data, now);
  assert.deepEqual(result.waitingPaperIds, []);
  assert.equal(result.gracePapers, 1);
  assert.equal(result.waits.paper.graceActive, true);
  assert.equal(result.waits.paper.daysOver, -61);
  assert.equal(result.waits.paper.nextReminderAt, Date.parse("2026-12-16T12:00:00Z") / 1000);
  assert.deepEqual(buildSubmissionAttention(data, now + 60 * day).waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now + 61 * day).waitingPaperIds, ["paper"]);
});

test("an editorial reply uses two months even when it also confirms workflow progress", () => {
  const data = dataFor([{ id: "paper", statusDate: now }]);
  followUp(data, 0);
  data.paperEvents[0].type = "FOLLOW_UP_REPLY";
  const wait = buildSubmissionAttention(data, now).waits.paper;
  assert.equal(wait.nextReminderAt, Date.parse("2026-12-16T12:00:00Z") / 1000);
  assert.deepEqual(buildSubmissionAttention(data, now + 61 * day).waitingPaperIds, ["paper"]);
});

test("an early inquiry cannot shorten the 12-week waiting threshold", () => {
  const data = dataFor([{ id: "paper", submittedAt: now - 20 * day }]);
  followUp(data, 0);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.nextReminderAt, now + 64 * day);
  assert.deepEqual(buildSubmissionAttention(data, now + 63 * day).waitingPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now + 64 * day).waitingPaperIds, ["paper"]);
});

test("latest sent date wins; repeated scans and unrelated journals cannot extend grace", () => {
  const data = dataFor([{ id: "paper", submittedAt: now - 100 * day }]);
  followUp(data, 20);
  followUp(data, 5);
  followUp(data, 0, "other-journal-submission");
  followUp(data, -2); // future date must not suppress a reminder
  const before = JSON.stringify(data);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.lastFollowUpAt, now - 5 * day);
  assert.equal(buildSubmissionAttention(data, now).waits.paper.nextReminderAt, Date.parse("2026-12-11T12:00:00Z") / 1000);
  buildSubmissionAttention(data, now + day);
  assert.equal(JSON.stringify(data), before);
});

test("a new revision round ignores inquiries sent during a previous round", () => {
  const data = dataFor([{ id: "paper", submittedAt: now - 200 * day, normalizedStatus: "REVISION_SUBMITTED", statusDate: now - 5 * day }]);
  event(data, "MAJOR_REVISION", 20);
  event(data, "REVISION_SUBMITTED", 5);
  followUp(data, 10);
  const result = buildSubmissionAttention(data, now);
  assert.equal(result.waits.paper.lastFollowUpAt, null);
  assert.equal(result.waits.paper.nextReminderAt, now + 79 * day);
});

test("historical revisions at another journal cannot create current action or waiting counts", () => {
  const data = dataFor([{ id: "current", manuscriptId: "paper", statusDate: now - day }]);
  data.submissions.push({ ...data.submissions[0], id: "old", normalizedStatus: "MAJOR_REVISION", statusDate: now - 100 * day });
  assert.deepEqual(buildSubmissionAttention(data, now).actionPaperIds, []);
  assert.deepEqual(buildSubmissionAttention(data, now).waitingPaperIds, []);
  data.paperStates[0].active = false;
  data.submissions[0].normalizedStatus = "MAJOR_REVISION";
  assert.deepEqual(buildSubmissionAttention(data, now).actionPaperIds, []);
});
