import assert from "node:assert/strict";
import test from "node:test";
import { parseBrowserScan, parseBrowserScanPayload } from "../lib/tracking/browser-scan";

test("SSRN publicly available papers preserve created and last-updated dates", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "ssrn",
    expectedUrl: "https://hq.ssrn.com/submissions/MyPapers.cfm?partid=10000001",
    pageUrl: "https://hq.ssrn.com/submissions/MyPapers.cfm?partid=10000001",
    pageTitle: "SSRN My Papers",
    pageText: "PUBLICLY AVAILABLE PAPERS Abstract ID Title Date Created Last Updated Status Public View",
    tables: [[
      [{ text: "PUBLICLY AVAILABLE PAPERS" }],
      [{ text: "This section contains your Approved Scholarly Papers that will display on your SSRN Author Page." }],
      ["Revise", "Abstract ID", "Title", "eDocument Public View", "Date Created Last Updated", "Submitted By", "Status", "Availability", "Views Downloads", "Comments"].map((text) => ({ text })),
      ["Revise", "9000001 WPS", "Synthetic Governance Models in Distributed Institutional Systems", "Yes Yes", "08/19/2026 08/21/2026", "Alex Mercer", "APPROVED", "Modify", "9 4", "View"].map((text) => ({ text })),
    ]],
  }));
  assert.equal(parsed.platform, "ssrn");
  if (parsed.platform !== "ssrn") throw new Error("unexpected platform");
  assert.equal(parsed.records.length, 1);
  assert.equal(parsed.records[0]?.externalKey, "9000001");
  assert.equal(parsed.records[0]?.currentRawStatus, "APPROVED");
  assert.match(parsed.records[0]?.detailUrl ?? "", /abstract_id=9000001/);
  assert.deepEqual(parsed.records[0]?.events.map((event) => [event.kind, event.eventDate]), [
    ["PROGRESS", "2026-08-19"],
    ["PREPRINT", "2026-08-21"],
  ]);
});

test("browser scan payload preserves a bounded non-sensitive account namespace", () => {
  const payload = parseBrowserScanPayload({
    platform: "taylor-francis",
    accountKey: "primary-author-account",
    pageUrl: "https://rp.tandfonline.com/",
    pageText: "My Articles",
    tables: [], links: [], blocks: [],
  });
  assert.equal(payload.accountKey, "primary-author-account");
  assert.throws(() => parseBrowserScanPayload({
    platform: "taylor-francis",
    accountKey: "x".repeat(121),
    pageUrl: "https://rp.tandfonline.com/",
    pageText: "My Articles",
    tables: [], links: [], blocks: [],
  }), /Account label is too long/);
});

test("browser-verified ScholarOne rows preserve submission and status dates", () => {
  const input = parseBrowserScanPayload({
    platform: "scholarone",
    expectedUrl: "https://mc.manuscriptcentral.com/demo_s1",
    pageUrl: "https://mc.manuscriptcentral.com/demo_s1/author-dashboard",
    pageTitle: "Journal of Demonstration Studies - ScholarOne Manuscripts",
    pageText: "Submitted Manuscripts",
    tables: [[
      [{ text: "Manuscript ID" }, { text: "Title" }, { text: "Date Submitted" }, { text: "Status Date" }, { text: "Current Status" }],
      [{ text: "JDS-26-0042" }, { text: "Signal Filtering in Scholarly Communication" }, { text: "31 Jul 2026" }, { text: "10 Aug 2026" }, { text: "Required Reviews Completed" }],
    ]],
  });
  const result = parseBrowserScan(input);
  assert.equal(result.platform, "scholarone");
  if (result.platform !== "scholarone") throw new Error("unexpected platform");
  assert.equal(result.publicationName, "Journal of Demonstration Studies");
  assert.equal(result.submissions.length, 1);
  assert.equal(result.submissions[0]?.initialSubmittedAt, "2026-07-31");
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-10");
  assert.equal(result.submissions[0]?.normalizedStatus, "DECISION_PENDING");
});

test("browser scanner accepts any valid ScholarOne journal site without source-code configuration", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "scholarone", pageUrl: "https://mc.manuscriptcentral.com/new_journal", expectedUrl: "https://mc.manuscriptcentral.com/new_journal",
    pageTitle: "New Journal - ScholarOne Manuscripts", pageText: "Author Center Submitted Manuscripts", links: [], blocks: [],
    tables: [[["STATUS", "ID", "TITLE", "CREATED", "SUBMITTED"].map((text) => ({ text })),
      ["Under Review 18-Aug-2026", "NJ-2026-001", "A newly configured paper", "17-Aug-2026", "17-Aug-2026"].map((text) => ({ text }))]],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.siteCode, "new_journal");
  assert.equal(parsed.submissions[0].externalSubmissionId, "NJ-2026-001");
});

test("Editorial Manager uses the framed journal heading instead of its generic browser title", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "editorial-manager",
    expectedUrl: "https://www.editorialmanager.com/demoem/default2.aspx",
    pageUrl: "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1",
    pageTitle: "Editorial Manager®",
    pageText: "Welcome to Editorial Manager for Review of Example Research\nAuthor Main Menu\nSubmissions Being Processed (1)",
    tables: [[
      [{ text: "Manuscript No." }, { text: "Article Title" }, { text: "Initial Date Submitted" }, { text: "Status Date" }, { text: "Current Status" }],
      [{ text: "RER-D-26-00042" }, { text: "Methods and Judgment" }, { text: "31 Jul 2026" }, { text: "31 Jul 2026" }, { text: "Submitted to Journal" }],
    ]],
  }));
  assert.equal(result.platform, "editorial-manager");
  if (result.platform !== "editorial-manager") throw new Error("unexpected platform");
  assert.equal(result.publicationName, "Review of Example Research");
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-07-31");
});

test("browser-verified SNAPP details use the URL ID and visible labelled fields", () => {
  const input = parseBrowserScanPayload({
    platform: "snapp",
    expectedUrl: "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
    pageUrl: "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
    pageTitle: "Submission details - Springer Nature",
    pageText: "Manuscript title\nSignal Filtering in Scholarly Communication\nJournal\nExample Interdisciplinary Communications\nSubmitted\n31 July 2026\nStatus\nRevision requested\nLast updated\n10 August 2026",
    submissionId: "submission_existing",
    tables: [],
  });
  const result = parseBrowserScan(input);
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  assert.equal(result.submissionId, "submission_existing");
  assert.equal(result.publicationName, "Example Interdisciplinary Communications");
  assert.equal(result.submissions[0]?.externalSubmissionId, "22222222-2222-4222-8222-222222222202");
  assert.equal(result.submissions[0]?.title, "Signal Filtering in Scholarly Communication");
  assert.equal(result.submissions[0]?.initialSubmittedAt, "2026-07-31");
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-10");
});

test("browser-verified SNAPP status history preserves every journal date", () => {
  const input = parseBrowserScanPayload({
    platform: "snapp",
    expectedUrl: "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
    pageUrl: "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
    pageTitle: "Example Interdisciplinary Communications - Springer Nature",
    pageText: `Manuscript title
Signal Filtering in Scholarly Communication
Journal
Example Interdisciplinary Communications
Submission status history
Submission received on
23 July 2026
Submission is under technical check on
23 July 2026
Amendment requested
30 July 2026
Amendment received
30 July 2026
Submission passed technical check
01 August 2026
Ready for editorial assignment
01 August 2026
Editor assigned
04 August 2026
Revision requested
04 August 2026
Revision received
04 August 2026
Submission passed technical check
04 August 2026
First reviewer(s) invited on
10 August 2026
Reviewer(s) accepted on
11 August 2026`,
    tables: [],
  });
  const result = parseBrowserScan(input);
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  const submission = result.submissions[0];
  assert.equal(submission?.initialSubmittedAt, "2026-07-23");
  assert.equal(submission?.statusChangedAt, "2026-08-11");
  assert.equal(submission?.normalizedStatus, "UNDER_REVIEW");
  assert.equal(submission?.statusHistory.length, 12);
  assert.deepEqual(submission?.statusHistory.at(-1), {
    rawStatus: "Reviewer(s) accepted",
    normalizedStatus: "UNDER_REVIEW",
    confidence: "HIGH",
    statusChangedAt: "2026-08-11",
    statusDateSource: "JOURNAL",
  });
});

test("SNAPP history accepts the live two-column DOM flattened onto one line", () => {
  const input = parseBrowserScanPayload({
    platform: "snapp",
    pageUrl: "https://submission.springernature.com/submission-details/22222222-2222-4222-8222-222222222202",
    pageTitle: "Submission Details : Example Interdisciplinary Communications",
    pageText: `Current status
Your revised submission has passed our technical checks
Title
Signal Filtering in Scholarly Communication
Journal
Example Interdisciplinary Communications
Submission status history
Submission received on 28 July 2026
Submission is under technical check on 28 July 2026
Amendment requested on 03 August 2026
Revision received on 07 August 2026
Submission passed technical check on 07 August 2026`,
    tables: [],
  });
  const result = parseBrowserScan(input);
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  assert.equal(result.submissions[0]?.statusHistory.length, 5);
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-07");
  assert.equal(result.submissions[0]?.rawStatus, "Your revised submission has passed our technical checks");
});

test("SNAPP history accepts the live status, on, date three-line layout", () => {
  const input = parseBrowserScanPayload({
    platform: "snapp",
    pageUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageTitle: "Submission Details : Example Interdisciplinary Communications",
    pageText: `Current status
Your submission is in peer review
Title
Comparative Dynamics of Peer-Review Workflows
Journal
Example Interdisciplinary Communications
Submission status history
Submission received
on
23 July 2026
Submission passed technical check
on
01 August 2026
First reviewer(s) invited
on
10 August 2026
Reviewer(s) accepted
on
11 August 2026`,
    tables: [],
  });
  const result = parseBrowserScan(input);
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  assert.equal(result.submissions[0]?.statusHistory.length, 4);
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-11");
  assert.equal(result.submissions[0]?.normalizedStatus, "UNDER_REVIEW");
});

test("SNAPP history is journal-chronological and explicit current status wins over page order", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "snapp",
    expectedUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageTitle: "Submission details - Springer Nature",
    pageText: `Current status
First reviewer(s) invited
Submission status history
First reviewer(s) invited
10 August 2026
Editor assigned
04 August 2026
Submission received
23 July 2026`,
    tables: [],
  }));
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  assert.deepEqual(result.submissions[0]?.statusHistory.map((event) => event.statusChangedAt), ["2026-07-23", "2026-08-04", "2026-08-10"]);
  assert.equal(result.submissions[0]?.rawStatus, "First reviewer(s) invited");
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-10");
});

test("SNAPP uses the latest journal history date for a broader current peer-review label", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "snapp",
    expectedUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageTitle: "Example Interdisciplinary Communications - Springer Nature",
    pageText: `Current status
Your submission is in peer review
Submission status history
Submission received
23 July 2026
Editor assigned
04 August 2026
First reviewer(s) invited
10 August 2026`,
    tables: [],
  }));
  assert.equal(result.platform, "snapp");
  if (result.platform !== "snapp") throw new Error("unexpected platform");
  assert.equal(result.submissions[0]?.rawStatus, "Your submission is in peer review");
  assert.equal(result.submissions[0]?.statusChangedAt, "2026-08-10");
  assert.equal(result.submissions[0]?.statusDateSource, "JOURNAL");
});

test("Research Square My Articles discovers article links without creating journal rows", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/my-articles",
    pageTitle: "My Articles | Research Square",
    pageText: "My Articles\nSignal Filtering in Scholarly Communication\nUnder consideration",
    tables: [],
    links: [{ text: "Signal Filtering in Scholarly Communication", href: "https://www.researchsquare.com/article/rs-10001/v1" }],
    blocks: [{ text: "Signal Filtering in Scholarly Communication\nStatus\nUnder consideration", links: [{ text: "Signal Filtering in Scholarly Communication", href: "https://www.researchsquare.com/article/rs-10001/v1" }] }],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  assert.equal(result.scanType, "ACCOUNT_LIST");
  assert.equal(result.records[0]?.externalKey, "rs-10001");
  assert.equal(result.records[0]?.title, "Signal Filtering in Scholarly Communication");
});

test("Research Square public home page is never imported as the user's article list", () => {
  assert.throws(() => parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/home",
    pageTitle: "Research Square",
    pageText: "Browse preprints\nLatest research\nSign In",
    tables: [],
    links: [{ text: "An unrelated public article", href: "https://www.researchsquare.com/article/rs-999999/v1" }],
    blocks: [],
  })), /My Articles dashboard/i);
});

test("Research Square detail preserves dated journal, version, and preprint events", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/article/rs-10001/v2",
    pageTitle: "Signal Filtering in Scholarly Communication | Research Square",
    pageText: `Title
Signal Filtering in Scholarly Communication
Journal
Demo Open Access
Peer Review Timeline
Submitted to Demo Open Access — 20 June 2026
Reviewers invited — 1 July 2026
Major Revision — 10 July 2026
Version 2 posted — 20 July 2026`,
    tables: [], links: [], blocks: [],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  assert.equal(result.scanType, "DETAIL");
  assert.equal(result.records[0]?.journalName, "Demo Open Access");
  assert.equal(result.records[0]?.events.length, 4);
  assert.equal(result.records[0]?.events[1]?.normalizedStatus, "REVIEWER_INVITATION");
  assert.equal(result.records[0]?.events[3]?.kind, "VERSION");
});

test("Research Square citation metadata creates a real preprint event", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/article/rs-1000001/v1",
    pageTitle: "Bibliometric Evaluation Frameworks | Research Square",
    pageText: `Preprint title
Bibliometric Evaluation Frameworks: A Synthetic Validation Study
Preprint posted
2026-07-16
Preprint DOI
10.21203/rs.3.rs-1000001/v1`,
    tables: [], links: [], blocks: [],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  assert.equal(result.records[0]?.title, "Bibliometric Evaluation Frameworks: A Synthetic Validation Study");
  assert.equal(result.records[0]?.events.some((event) => event.kind === "PREPRINT" && event.eventDate === "2026-07-16"), true);
  assert.equal(result.records[0]?.preprintDoi, "10.21203/rs.3.rs-1000001/v1");
});

test("Research Square private timeline uses the real title and newest version event dates", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/article/rs-1000002/private/timeline",
    pageTitle: "Peer Review Timeline | Research Square",
    pageText: `You are the author of this submission
Signal Filtering in Scholarly Communication: A Synthetic Case Study
PEER REVIEW TIMELINE
Follow the progress of your submission.
This submission is UNDER CONSIDERATION at Example Interdisciplinary Communications
Version 3 created 07 Aug, 2026
Editor assigned On 13 Aug, 2026
Editor invited On 12 Aug, 2026
Submission checks complete On 07 Aug, 2026
Submitted to Example Interdisciplinary Communications On 07 Aug, 2026
Version 2 (no preprint) posted 07 Aug, 2026
Editorial decision: Revision requested On 07 Aug, 2026
Submission checks complete On 06 Aug, 2026
Submitted to Example Interdisciplinary Communications On 06 Aug, 2026
This version was not preprinted
Version 1 (no preprint) posted 06 Aug, 2026
Editorial decision: Revision requested On 06 Aug, 2026
Editor assigned On 06 Aug, 2026
Submission checks complete On 04 Aug, 2026
First submitted to Example Interdisciplinary Communications On 28 Jul, 2026
This version was not preprinted`,
    tables: [], links: [], blocks: [],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  const record = result.records[0];
  assert.equal(record?.title, "Signal Filtering in Scholarly Communication: A Synthetic Case Study");
  assert.equal(record?.journalName, "Example Interdisciplinary Communications");
  assert.equal(record?.currentRawStatus, "UNDER CONSIDERATION");
  assert.equal(record?.events.at(-1)?.title, "Editor assigned");
  assert.equal(record?.events.at(-1)?.eventDate, "2026-08-13");
  assert.equal(record?.events.filter((event) => event.kind === "VERSION" && /^version\s+\d+.*\s(?:created|posted)$/i.test(event.title)).length, 3);
  assert.equal(record?.events.some((event) => /not preprinted/i.test(event.title)), true);
  assert.equal(record?.events.some((event) => event.kind === "PREPRINT"), false);
});

test("Research Square private timeline accepts split On-date rows without inventing preprints", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/article/rs-1000002/private/timeline",
    pageTitle: "Peer Review Timeline | Research Square",
    pageText: `You are the author of this submission
Signal Filtering in Scholarly Communication: A Synthetic Case Study
Version 3
created 07 Aug, 2026
Editor assigned
On 13 Aug, 2026
Editor invited
On 12 Aug, 2026
Version 2 (no preprint)
posted 07 Aug, 2026
This version was not preprinted`,
    tables: [], links: [], blocks: [],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  const events = result.records[0]?.events ?? [];
  assert.equal(events.at(-1)?.title, "Editor assigned");
  assert.equal(events.at(-1)?.eventDate, "2026-08-13");
  assert.equal(events.some((event) => event.title === "Version 3 created" && event.kind === "VERSION"), true);
  assert.equal(events.some((event) => event.kind === "PREPRINT"), false);
});

test("Research Square timeline reads responsive block rows and reviewers agreed", () => {
  const result = parseBrowserScan(parseBrowserScanPayload({
    platform: "research-square",
    pageUrl: "https://www.researchsquare.com/article/rs-1000003/private/timeline",
    pageTitle: "Peer Review Timeline | Research Square",
    pageText: `You are the author of this submission
Institutional Review Cycles as an\u200BOrganizational Framework in Academic Research
This submission is UNDER REVIEW at Example Policy Quarterly`,
    tables: [], links: [],
    blocks: [
      { text: "Reviewers agreedOn 05 Aug, 2026", links: [] },
      { text: "Reviewers invited\nInvitations sent on 24 Jul, 2026", links: [] },
      { text: "Editor assigned On 24 Jul, 2026", links: [] },
      { text: "First submitted to Example Policy Quarterly On 20 Jul, 2026", links: [] },
    ],
  }));
  assert.equal(result.platform, "research-square");
  if (result.platform !== "research-square") throw new Error("unexpected platform");
  const events = result.records[0]?.events ?? [];
  assert.equal(events.at(-1)?.title, "Reviewers agreed");
  assert.equal(events.at(-1)?.eventDate, "2026-08-05");
  assert.equal(events.at(-1)?.normalizedStatus, "UNDER_REVIEW");
  assert.equal(events.some((event) => event.title === "Reviewers invited" && event.eventDate === "2026-07-24"), true);
});

test("Taylor & Francis My Articles imports active and rejected rows with their own journals", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://submission.tandfonline.com/my-articles", pageTitle: "My Articles",
    pageText: "My Articles", links: [], blocks: [],
    tables: [[
      ["Submission ID", "Title", "Journal", "Status", "Charges", "Last Updated"].map((text) => ({ text })),
      ["TF-100", "Paper A", "Journal A", "Submission Returned to Author", "None", "18 Aug 2026"].map((text) => ({ text })),
      ["TF-200", "Paper B", "Journal B", "Rejected", "—", "19 Aug 2026"].map((text) => ({ text })),
      ["TF-DELETED", "Abandoned upload", "Journal C", "Deleted", "—", "19 Aug 2026"].map((text) => ({ text })),
    ]],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.submissions.length, 2);
  assert.equal(parsed.submissions[1].journalName, "Journal B");
  assert.equal(parsed.submissions[1].normalizedStatus, "REJECTED");
  assert.equal(parsed.submissions[1].statusChangedAt, "2026-08-19");
});

test("Taylor & Francis does not report a connected empty dashboard as a successful scan", () => {
  assert.throws(() => parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://rp.tandfonline.com/dashboard/", pageTitle: "Author Dashboard",
    pageText: "My Articles", links: [], blocks: [], tables: [],
  })), /no submission rows were recognized/i);
});

test("Taylor & Francis live My Articles cards use the plain Submission label and timeline date", () => {
  const liveText = `My Articles
SUBMISSION
260000101
TITLE
From Curriculum Policy to Student Outcomes
JOURNAL
Journal of Demonstration Studies
STATUS
Out for Review
CHARGES
PEER REVIEW
19 July 2026
With Editor
19 July 2026
Out for Review`;
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://rp.tandfonline.com/dashboard/", pageTitle: "Author Dashboard",
    pageText: liveText, links: [], tables: [], blocks: [],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.submissions.length, 1);
  assert.equal(parsed.submissions[0].externalSubmissionId, "260000101");
  assert.equal(parsed.submissions[0].journalName, "Journal of Demonstration Studies");
  assert.equal(parsed.submissions[0].rawStatus, "Out for Review");
  assert.equal(parsed.submissions[0].normalizedStatus, "UNDER_REVIEW");
  assert.equal(parsed.submissions[0].statusChangedAt, "2026-07-19");
  assert.equal(parsed.submissions[0].statusDateSource, "JOURNAL");
  assert.equal(parsed.submissions[0].statusHistory.some((event) => event.rawStatus === "With Editor"), true);
  assert.equal(parsed.submissions[0].statusHistory.some((event) => event.rawStatus === "PEER REVIEW"), false);
});

test("Taylor & Francis infers a missing current status date from the newest journal history event", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://rp.tandfonline.com/dashboard/", pageTitle: "Author Dashboard",
    pageText: "My Articles", links: [], tables: [],
    blocks: [{
      text: `SUBMISSION
240000101
TITLE
Longitudinal Patterns in Cross-Regional Scholarship
JOURNAL
Review of Example Research
STATUS
Rejected
CHARGES
06 November 2024 With Journal Administrator
13 November 2024 With Editor`,
      links: [],
    }],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.submissions[0].rawStatus, "Rejected");
  assert.equal(parsed.submissions[0].statusChangedAt, "2024-11-13");
  assert.equal(parsed.submissions[0].statusDateSource, "INFERRED");
});

test("Taylor & Francis progress badges do not become Unknown timeline events", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://rp.tandfonline.com/dashboard/", pageTitle: "Author Dashboard",
    pageText: "My Articles", links: [], tables: [],
    blocks: [{
      text: `SUBMISSION
240000102
TITLE
A revised article
JOURNAL
Example Open Studies
STATUS
With Journal Administrator
20 November 2024 Submission Created
20 November 2024 Completed
22 November 2024 Sent Back To Author
11 December 2024 In Progress
11 December 2024 Manuscript Resubmitted`,
      links: [],
    }],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.deepEqual(parsed.submissions[0].statusHistory.map((event) => [event.rawStatus, event.normalizedStatus]), [
    ["Submission Created", "DRAFT"],
    ["Sent Back To Author", "TECHNICAL_CHECK"],
    ["Manuscript Resubmitted", "REVISION_SUBMITTED"],
    ["With Journal Administrator", "WITH_EDITORIAL_OFFICE"],
  ]);
});

test("MDPI imports every manuscript status table and treats empty category tables normally", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "mdpi", pageUrl: "https://susy.mdpi.com/user/manuscripts/status", pageTitle: "Manuscript Status",
    pageText: "Submitted Manuscripts Under processing Website Online Rejected / Withdrawn / Archived", links: [], blocks: [],
    tables: [
      [["Manuscript ID", "Journal", "Section / Special Issue", "Title", "Status", "Submission Date"].map((text) => ({ text }))],
      [
        ["Manuscript ID", "Journal", "Section / Special Issue", "Title", "Status", "Submission Date"].map((text) => ({ text })),
        ["example-123", "Example Open Journal", "General Section", "Paper C", "Under processing", "17 Aug 2026"].map((text) => ({ text })),
      ],
    ],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.submissions.length, 1);
  assert.equal(parsed.submissions[0].externalSubmissionId, "example-123");
  assert.equal(parsed.submissions[0].sectionName, "General Section");
  assert.equal(parsed.submissions[0].initialSubmittedAt, "2026-08-17");
});

test("Taylor & Francis placeholder cannot replace a visible real title with older status dates", () => {
  const title = "Comparative Analysis of Public Archives in Digital Collections";
  const card = (titleValue: string, date: string) => ({ text: `SUBMISSION\n260000103\nTITLE\n${titleValue}\nJOURNAL\nExample Cultural Quarterly\nSTATUS\nManuscript Submitted\n${date}\nManuscript Submitted`, links: [] });
  for (const blocks of [[card(title, "21 October 2026"), card("Taylor & Francis submission 260000103", "23 October 2026")],
    [card("Taylor & Francis submission 260000103", "23 October 2026"), card(title, "21 October 2026")]]) {
    const parsed = parseBrowserScan(parseBrowserScanPayload({ platform: "taylor-francis", pageUrl: "https://rp.tandfonline.com/dashboard/", pageText: "My Articles", tables: [], links: [], blocks }));
    if (parsed.platform === "research-square" || parsed.platform === "ssrn") throw new Error("Unexpected platform");
    assert.equal(parsed.submissions.length, 1);
    assert.equal(parsed.submissions[0].title, title);
    assert.equal(parsed.submissions[0].statusChangedAt, "2026-10-23");
    assert.equal(parsed.submissions[0].initialSubmittedAt, "2026-10-21");
    assert.ok(parsed.submissions[0].statusHistory.some((event) => event.statusChangedAt === "2026-10-21"));
  }
});

test("responsive Taylor & Francis cards accept inline labels and consolidate repeated category observations", () => {
  const parsed = parseBrowserScan(parseBrowserScanPayload({
    platform: "taylor-francis", pageUrl: "https://submission.tandfonline.com/my-articles", pageTitle: "My Articles",
    pageText: "My Articles", links: [], tables: [],
    blocks: [{
      text: "Submission ID TF-300\nTitle A card-based paper\nJournal Journal of Examples\nProgress\nUnder Review\n17 Aug 2026\nStatus Submission Returned to Author\nCharges None\nStatus Date 18 Aug 2026",
      links: [{ text: "View details", href: "https://submission.tandfonline.com/articles/TF-300" }],
    }, {
      text: "Submission ID: TF-300\nTitle: A card-based paper\nJournal: Journal of Examples\nStatus: Rejected\nDecision Date: 19 Aug 2026",
      links: [{ text: "View details", href: "https://submission.tandfonline.com/articles/TF-300" }],
    }],
  }));
  if (parsed.platform === "research-square") throw new Error("unexpected platform");
  assert.equal(parsed.submissions.length, 1);
  assert.equal(parsed.submissions[0].journalName, "Journal of Examples");
  assert.equal(parsed.submissions[0].rawStatus, "Rejected");
  assert.equal(parsed.submissions[0].statusChangedAt, "2026-08-19");
  assert.deepEqual(parsed.submissions[0].statusHistory.map((event) => [event.rawStatus, event.statusChangedAt]), [
    ["Under Review", "2026-08-17"],
    ["Submission Returned to Author", "2026-08-18"],
    ["Rejected", "2026-08-19"],
  ]);
});

test("oversized visible page sections are bounded instead of aborting SNAPP imports", () => {
  const payload = parseBrowserScanPayload({
    platform: "snapp",
    pageUrl: "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    pageTitle: "Submission Details",
    pageText: "Current status\nUnder review\nJournal\nExample Review\nTitle\nTest Paper",
    tables: [],
    links: [],
    blocks: [{ text: "x".repeat(5_000), links: [] }],
  });
  assert.equal(payload.blocks[0]?.text.length, 4_000);
});
