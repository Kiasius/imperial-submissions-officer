import assert from "node:assert/strict";
import test from "node:test";
import {
  connectScholarOneAccount,
  extractScholarOneSubmissions,
  parseScholarOneDate,
  parseScholarOneSite,
} from "../lib/tracking/scholarone-adapter";

test("ScholarOne preserves dot-prefixed manuscript IDs and never uses a date as manuscript identity", () => {
  const table = `<table><tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>CREATED</th><th>SUBMITTED</th></tr>
    <tr><td>Awaiting Admin Processing</td><td>exj.2026-0108</td><td>Comparative Review of Public Infrastructure</td><td>01-Oct-2026</td><td>01-Oct-2026</td></tr></table>`;
  const rows = extractScholarOneSubmissions(table, "https://mc.manuscriptcentral.com/demo_s1", "test");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].externalSubmissionId, "exj.2026-0108");
  assert.equal(rows[0].initialSubmittedAt, "2026-10-01");
  assert.equal(extractScholarOneSubmissions(table.replace("exj.2026-0108", ""), "https://mc.manuscriptcentral.com/demo_s1", "test").length, 0);
});

test("ScholarOne URLs are restricted to a journal path", () => {
  assert.deepEqual(parseScholarOneSite(new URL("https://mc.manuscriptcentral.com/demo_journal")), {
    origin: "https://mc.manuscriptcentral.com",
    siteCode: "demo_journal",
    baseUrl: "https://mc.manuscriptcentral.com/demo_journal",
  });
  assert.throws(() => parseScholarOneSite(new URL("https://example.com/demo_journal")));
  assert.throws(() => parseScholarOneSite(new URL("https://mc.manuscriptcentral.com/")));
  assert.throws(() => parseScholarOneSite(new URL("https://user:password@mc.manuscriptcentral.com/demo_journal")));
});

test("ScholarOne account login opens Author Center and Submitted Manuscripts", async () => {
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? init.body : "";
    requests.push({ url, method, body });
    if (url === "https://mc.manuscriptcentral.com/demo_journal" && method === "GET") {
      return new Response(`<title>Journal of Demonstration Studies - ScholarOne Manuscripts</title>
        <form action="/demo_journal/login" method="post"><input type="hidden" name="csrf" value="token-1">
        <input type="text" name="USERID"><input type="password" name="PASSWORD"><input type="submit" name="login" value="Log In"></form>`,
        { headers: { "set-cookie": "S1SEED=seed; Path=/demo_journal; Secure; HttpOnly" } });
    }
    if (url === "https://mc.manuscriptcentral.com/demo_journal/login" && method === "POST") {
      return new Response(`<a href="/demo_journal/logout">Log Out</a><a href="/demo_journal/author-center">Author Center</a>`,
        { headers: { "set-cookie": "S1SESSION=private-session; Path=/demo_journal; Secure; HttpOnly" } });
    }
    if (url === "https://mc.manuscriptcentral.com/demo_journal/author-center") {
      return new Response(`<a href="/demo_journal/logout">Log Out</a><h1>Journal of Demonstration Studies</h1>
        <a href="/demo_journal/submitted">Submitted Manuscripts</a>`);
    }
    if (url === "https://mc.manuscriptcentral.com/demo_journal/submitted") {
      return new Response(`<a href="/demo_journal/logout">Log Out</a><table>
        <tr><th>Manuscript ID</th><th>Manuscript Title</th><th>Date Submitted</th><th>Status Date</th><th>Current Status</th></tr>
        <tr><td>JDS-2026-0042</td><td>Research across Borders</td><td>31 Jul 2026</td><td>9 Aug 2026</td><td>Under Review</td></tr>
      </table>`);
    }
    return new Response("Not found", { status: 404 });
  };

  const result = await connectScholarOneAccount(
    "https://mc.manuscriptcentral.com/demo_journal",
    "researcher@example.org",
    "temporary-password",
    mockFetch,
  );
  assert.equal(result.publicationName, "Journal of Demonstration Studies");
  assert.equal(result.submissions.length, 1);
  assert.deepEqual(result.submissions[0], {
    externalSubmissionId: "JDS-2026-0042",
    externalSubmissionAliases: ["JDS-2026-0042"],
    title: "Research across Borders",
    initialSubmittedAt: "2026-07-31",
    statusChangedAt: "2026-08-09",
    statusDateSource: "JOURNAL",
    rawStatus: "Under Review",
    normalizedStatus: "UNDER_REVIEW",
    confidence: "HIGH",
    trackingUrl: "https://mc.manuscriptcentral.com/demo_journal/submitted",
    folder: "Submitted Manuscripts",
    statusHistory: [{
      rawStatus: "Under Review",
      normalizedStatus: "UNDER_REVIEW",
      confidence: "HIGH",
      statusChangedAt: "2026-08-09",
      statusDateSource: "JOURNAL",
    }],
  });
  assert.equal(result.session.cookies.S1SESSION, "private-session");
  assert.match(result.session.usernameHint, /^re•••@example\.org$/);
  assert.doesNotMatch(JSON.stringify(result.session), /temporary-password|researcher@example\.org/);
  const post = requests.find((request) => request.method === "POST");
  assert.match(post?.body ?? "", /USERID=researcher%40example\.org/);
  assert.match(post?.body ?? "", /PASSWORD=temporary-password/);
  assert.ok(requests.some((request) => request.url.endsWith("/author-center")));
  assert.ok(requests.some((request) => request.url.endsWith("/submitted")));
});

test("ScholarOne table parser preserves raw status and website dates", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>Submission Number</th><th>Article Title</th><th>Submitted</th><th>Last Updated</th><th>Status</th></tr>
    <tr><td><a href="/journal/view?manuscriptId=JOURNAL-26-109">JOURNAL-26-109</a></td><td>Editorial Time</td>
    <td>July 31, 2026</td><td>August 10, 2026</td><td>Required Reviews Completed</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/journal/submitted");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.externalSubmissionId, "JOURNAL-26-109");
  assert.equal(result[0]?.rawStatus, "Required Reviews Completed");
  assert.equal(result[0]?.normalizedStatus, "DECISION_PENDING");
  assert.equal(result[0]?.initialSubmittedAt, "2026-07-31");
  assert.equal(result[0]?.statusChangedAt, "2026-08-10");
  assert.equal(result[0]?.trackingUrl, "https://mc.manuscriptcentral.com/journal/view?manuscriptId=JOURNAL-26-109");
});

test("ScholarOne dates reject impossible calendar values", () => {
  assert.equal(parseScholarOneDate("31 Jul 2026"), "2026-07-31");
  assert.equal(parseScholarOneDate("10-Jul-2026"), "2026-07-10");
  assert.equal(parseScholarOneDate("July 31, 2026"), "2026-07-31");
  assert.equal(parseScholarOneDate("07/31/2026"), "2026-07-31");
  assert.equal(parseScholarOneDate("31 Feb 2026"), null);
});

test("ScholarOne uses the journal-displayed revision submission date when the current status has no separate date", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>CREATED</th><th>SUBMITTED</th></tr>
    <tr><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>In Review</td><td>DEMO-26-1001.R1</td>
    <td>Editorial Turnaround and Institutional Incentives</td><td>11-Jul-2026</td><td>20-Jul-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.externalSubmissionId, "DEMO-26-1001");
  assert.equal(result[0]?.rawStatus, "In Review");
  assert.equal(result[0]?.statusChangedAt, "2026-07-20");
  assert.equal(result[0]?.statusDateSource, "SUBMISSION");
  assert.equal(result[0]?.statusHistory[0]?.statusDateSource, "SUBMISSION");
});

test("ScholarOne decision and revision rows consolidate under the base manuscript ID", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>ACTION</th><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>DECISIONED</th></tr>
    <tr><td>a revision has been submitted (DEMO-26-1001.R1)</td><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>Major Revision (10-Jul-2026)<br>a revision has been submitted</td><td>DEMO-26-1001</td><td>Editorial Turnaround and Institutional Incentives</td><td>20-Jun-2026</td><td>10-Jul-2026</td></tr>
  </table>
  <table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>CREATED</th><th>SUBMITTED</th></tr>
    <tr><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>In Review</td><td>DEMO-26-1001.R1</td><td>Editorial Turnaround and Institutional Incentives</td><td>11-Jul-2026</td><td>20-Jul-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.externalSubmissionId, "DEMO-26-1001");
  assert.deepEqual(new Set(result[0]?.externalSubmissionAliases), new Set(["DEMO-26-1001", "DEMO-26-1001.R1"]));
  assert.equal(result[0]?.initialSubmittedAt, "2026-06-20");
  assert.equal(result[0]?.rawStatus, "In Review");
  assert.equal(result[0]?.normalizedStatus, "UNDER_REVIEW");
  assert.ok(result[0]?.statusHistory.some((event) => event.rawStatus === "Major Revision" && event.statusChangedAt === "2026-07-10"));
  assert.ok(result[0]?.statusHistory.some((event) => event.normalizedStatus === "REVISION_SUBMITTED"
    && event.statusChangedAt === "2026-07-20" && event.statusDateSource === "SUBMISSION"));
  assert.ok(result[0]?.statusHistory.some((event) => event.rawStatus === "In Review"));
});

test("ScholarOne current status follows the newest journal update rather than the revision suffix", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>LAST UPDATED</th></tr>
    <tr><td>Major Revision</td><td>DEMO-26-1001.R1</td><td>Editorial Turnaround and Institutional Incentives</td><td>20-Jul-2026</td><td>08-Aug-2026</td></tr>
    <tr><td>Under Review</td><td>DEMO-26-1001</td><td>Editorial Turnaround and Institutional Incentives</td><td>20-Jun-2026</td><td>12-Aug-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.externalSubmissionId, "DEMO-26-1001");
  assert.equal(result[0]?.rawStatus, "Under Review");
  assert.equal(result[0]?.normalizedStatus, "UNDER_REVIEW");
  assert.equal(result[0]?.statusChangedAt, "2026-08-12");
  assert.equal(result[0]?.statusDateSource, "JOURNAL");
  assert.ok(result[0]?.statusHistory.some((event) => event.rawStatus === "Major Revision" && event.statusChangedAt === "2026-08-08"));
});

test("ScholarOne revision deadlines do not replace the Major Revision decision", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>ACTION</th><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>LAST UPDATED</th></tr>
    <tr><td>Due on: 21-Sep-2026</td><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>Major Revision</td>
      <td>DEMO-26-1002</td><td>An academic paper</td><td>11-Jun-2026</td><td>31-Aug-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author", "Manuscripts with Decisions");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.rawStatus, "Major Revision");
  assert.equal(result[0]?.normalizedStatus, "MAJOR_REVISION");
  assert.equal(result[0]?.statusChangedAt, "2026-08-31");
  assert.equal(result[0]?.statusHistory.some((event) => /^due on:/i.test(event.rawStatus)), false);
});

test("ScholarOne revision draft actions do not replace the Major Revision decision", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>ACTION</th><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>LAST UPDATED</th></tr>
    <tr><td>a revision has been started</td><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>Major Revision<br>a revision has been started</td>
      <td>DEMO-26-1002</td><td>An academic paper</td><td>11-Jun-2026</td><td>31-Aug-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author", "Manuscripts with Decisions");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.rawStatus, "Major Revision");
  assert.equal(result[0]?.normalizedStatus, "MAJOR_REVISION");
  assert.equal(result[0]?.statusChangedAt, "2026-08-31");
  assert.equal(result[0]?.statusHistory.some((event) => /revision has been started/i.test(event.rawStatus)), false);
});

test("ScholarOne treats an R1 Initial Checklist as a submitted revision", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>ACTION</th><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>LAST UPDATED</th></tr>
    <tr><td>a revision has been submitted (DEMO-26-1002.R1)</td>
      <td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>Initial Checklist</td>
      <td>DEMO-26-1002</td><td>How do evaluation criteria influence research mobility?</td>
      <td>11-Jun-2026</td><td>18-Sep-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/author");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.externalSubmissionId, "DEMO-26-1002");
  assert.ok(result[0]?.externalSubmissionAliases.includes("DEMO-26-1002.R1"));
  assert.equal(result[0]?.rawStatus, "a revision has been submitted");
  assert.equal(result[0]?.normalizedStatus, "REVISION_SUBMITTED");
  assert.equal(result[0]?.statusChangedAt, "2026-09-18");
  assert.equal(result[0]?.statusDateSource, "JOURNAL");
  assert.equal(result[0]?.statusHistory.some((event) => event.rawStatus === "Initial Checklist"), false);
  assert.equal(result[0]?.statusHistory.some((event) => /^adm:/i.test(event.rawStatus)), false);
});

test("ScholarOne Manuscripts with Decisions imports rejections and their decision dates", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>ACTION</th><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>DECISIONED</th></tr>
    <tr><td></td><td>Contact Journal<br>ADM: Editorial Office, Demo Open<br>Immediate Reject (06-Aug-2026)<br>view decision letter</td><td>DEMO-26-1003</td><td>Bibliometric Authorship and Evaluation Signals</td><td>31-Jul-2026</td><td>06-Aug-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_open/decisions", "Manuscripts with Decisions");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.normalizedStatus, "REJECTED");
  assert.equal(result[0]?.statusChangedAt, "2026-08-06");
  assert.equal(result[0]?.initialSubmittedAt, "2026-07-31");
});

test("ScholarOne file archiving operations do not replace the editorial decision", () => {
  const result = extractScholarOneSubmissions(`<table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>SUBMITTED</th><th>DECISIONED</th></tr>
    <tr><td>Contact Journal<br>ADM: Example Editor<br>Reject (18-Nov-2024)<br>Archiving completed on 21-Mar-2026</td>
      <td>EXMP-2024-101</td><td>A rejected paper View Submission Files Archived</td>
      <td>01-Oct-2024</td><td>18-Nov-2024</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/demo_s2/author", "Manuscripts with Decisions");
  assert.equal(result.length, 1);
  assert.equal(result[0]?.title, "A rejected paper");
  assert.equal(result[0]?.rawStatus, "Reject");
  assert.equal(result[0]?.normalizedStatus, "REJECTED");
  assert.equal(result[0]?.statusChangedAt, "2024-11-18");
  assert.equal(result[0]?.statusHistory.some((event) => /archiv/i.test(event.rawStatus)), false);
});

test("ScholarOne recognizes Review in Progress and preserves unfamiliar publisher wording", () => {
  const known = extractScholarOneSubmissions(`<table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>LAST UPDATED</th></tr>
    <tr><td>Review in Progress</td><td>DEMO-26-100</td><td>A review paper</td><td>20-Aug-2026</td></tr>
  </table>`, "https://mc04.manuscriptcentral.com/demo_s3/author");
  assert.equal(known[0]?.rawStatus, "Review in Progress");
  assert.equal(known[0]?.normalizedStatus, "UNDER_REVIEW");
  assert.equal(known[0]?.statusChangedAt, "2026-08-20");

  const unfamiliar = extractScholarOneSubmissions(`<table>
    <tr><th>STATUS</th><th>ID</th><th>TITLE</th><th>LAST UPDATED</th></tr>
    <tr><td>Awaiting Specialist Assessment</td><td>NEW-26-101</td><td>An unfamiliar workflow</td><td>19-Aug-2026</td></tr>
  </table>`, "https://mc.manuscriptcentral.com/new_journal/author");
  assert.equal(unfamiliar[0]?.rawStatus, "Awaiting Specialist Assessment");
  assert.equal(unfamiliar[0]?.normalizedStatus, "UNKNOWN");
  assert.equal(unfamiliar[0]?.confidence, "LOW");
});
