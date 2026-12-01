import assert from "node:assert/strict";
import test from "node:test";
import { decryptSecret, encryptSecret } from "../lib/server/secret-crypto";
import {
  connectEditorialManagerAccount,
  extractEditorialManagerSubmissions,
  extractEditorialManagerStatus,
  identifyEditorialManagerAuthorFolders,
  inspectEditorialManagerSubmission,
  parseEditorialManagerDate,
  parseEditorialManagerSite,
  shouldAutoApplyEditorialManagerStatus,
  type EditorialManagerSession,
} from "../lib/tracking/editorial-manager-adapter";

test("Editorial Manager URLs are restricted to publication paths on editorialmanager.com", () => {
  assert.deepEqual(parseEditorialManagerSite(new URL("https://www.editorialmanager.com/demoem/default2.aspx")), {
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem",
  });
  assert.throws(() => parseEditorialManagerSite(new URL("https://example.com/demoem/default2.aspx")));
  assert.throws(() => parseEditorialManagerSite(new URL("https://www.editorialmanager.com/")));
  assert.throws(() => parseEditorialManagerSite(new URL("https://user:secret@www.editorialmanager.com/demoem/")));
});

test("Editorial Manager status extraction stays near the selected manuscript", () => {
  const html = `
    <table><tr><td>EM-OTHER</td><td>Status</td><td>Accepted</td></tr></table>
    <table><tr><td>DEMO-2026-0042</td><td>Current Status</td><td>Required Reviews Completed</td></tr></table>`;
  assert.equal(extractEditorialManagerStatus(html, "DEMO-2026-0042"), "Required Reviews Completed");
  assert.equal(extractEditorialManagerStatus("<p>No manuscript status here</p>", "DEMO-2026-0042"), null);
});

test("credential encryption round-trips without exposing JSON", async () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const ciphertext = await encryptSecret({ cookie: "private-session" }, key);
  assert.doesNotMatch(ciphertext, /private-session/);
  assert.deepEqual(await decryptSecret(ciphertext, key), { cookie: "private-session" });
});

test("live connection stores only a masked username and session cookies", async () => {
  const requests: Array<{ url: string; method: string; body: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push({ url, method, body: typeof init?.body === "string" ? init.body : "" });
    if (url.endsWith("/login.ashx")) {
      return new Response(`<form name="loginForm"><input name="username"><input name="password" type="password"><input id="hdnSsoLoginEnabled" value="False"></form>`, {
        status: 200,
        headers: { "set-cookie": "__cf_bm=challenge; Path=/; Secure; HttpOnly" },
      });
    }
    if (url.endsWith("/LoginAction.ashx")) {
      return new Response(null, {
        status: 302,
        headers: { location: "/demoem/default2.aspx", "set-cookie": "EMSESSION=session-value; Path=/demoem; Secure; HttpOnly" },
      });
    }
    if (url.includes("authorSubmissions.aspx")) {
      return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><table>
        <tr><th>Manuscript Number</th><th>Title</th><th>Current Status</th></tr>
        <tr><td>DEMO-2026-0042</td><td>Imported Sample Paper</td><td>Under Review</td></tr>
      </table>`, { status: 200 });
    }
    return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><h1 id="journalName">Journal of Demonstration Studies</h1>
      <a href="/demoem/authorSubmissions.aspx?folder=processed">Submissions Being Processed</a>`, { status: 200 });
  };

  const result = await connectEditorialManagerAccount(
    "https://www.editorialmanager.com/demoem/default2.aspx",
    "researcher@example.org",
    "not-persisted-password",
    mockFetch,
  );
  assert.equal(result.publicationName, "Journal of Demonstration Studies");
  assert.match(result.session.usernameHint, /^re•••@example\.org$/);
  assert.equal(result.session.cookies.EMSESSION, "session-value");
  assert.equal(result.submissions.length, 1);
  assert.equal(result.submissions[0]?.externalSubmissionId, "DEMO-2026-0042");
  assert.equal(result.submissions[0]?.rawStatus, "Under Review");
  assert.doesNotMatch(JSON.stringify(result.session), /not-persisted-password|researcher@example\.org/);
  assert.match(requests.find((request) => request.method === "POST")?.body ?? "", /password=not-persisted-password/);
});

test("Editorial Manager folder tables expose importable submission rows", () => {
  const rows = extractEditorialManagerSubmissions(`<table>
    <tr><th>Manuscript Number</th><th>Title</th><th>Current Status</th></tr>
    <tr><td>DEMO-2026-0107</td><td>Example Workflow Analysis</td><td>Required Reviews Completed</td></tr>
  </table>`, "https://www.editorialmanager.com/demoem/authorSubmissions.aspx", "Submissions Being Processed");
  assert.deepEqual(rows.map(({ externalSubmissionId, title, normalizedStatus }) => ({ externalSubmissionId, title, normalizedStatus })), [{
    externalSubmissionId: "DEMO-2026-0107",
    title: "Example Workflow Analysis",
    normalizedStatus: "DECISION_PENDING",
  }]);
});

test("Editorial Manager titles decode numeric whitespace and zero-width HTML entities", () => {
  const rows = extractEditorialManagerSubmissions(`<table>
    <tr><th>Manuscript Number</th><th>Title</th><th>Current Status</th></tr>
    <tr><td>EXMP-D-26-00101</td><td>Institutional Review&#10;&#10;&#8203;and Governance</td><td>Reviewers Assigned</td></tr>
  </table>`, "https://www.editorialmanager.com/demoem2/auth_pendSubmissions.asp", "Submissions Being Processed");
  assert.equal(rows[0]?.title, "Institutional Review and Governance");
});

test("publisher-specific raw statuses are preserved even when normalization is unknown", () => {
  const rows = extractEditorialManagerSubmissions(`<table>
    <tr><th>Manuscript Number</th><th>Article Title</th><th>Current Status</th></tr>
    <tr><td>DEMO-D-26-00077</td><td>Fictional Case Study</td><td>Waiting for Assigned Editor Recommendation</td></tr>
  </table>`, "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1", "Submissions Being Processed");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.rawStatus, "Waiting for Assigned Editor Recommendation");
  assert.equal(rows[0]?.normalizedStatus, "UNKNOWN");
  assert.equal(rows[0]?.confidence, "LOW");
});

test("nested Editorial Manager layout tables do not shift submission column indexes", () => {
  const rows = extractEditorialManagerSubmissions(`<table class="layout"><tr><td><table class="submission-grid">
    <tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th></tr>
    <tr><td>View Submission</td><td>DEMO-D-26-00103</td><td>Nested Layout Sample</td><td>1 Aug 2026</td><td>9 Aug 2026</td><td>With Editor</td></tr>
  </table></td></tr></table>`, "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1", "Submissions Being Processed");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.externalSubmissionId, "DEMO-D-26-00103");
  assert.equal(rows[0]?.title, "Nested Layout Sample");
  assert.equal(rows[0]?.rawStatus, "With Editor");
  assert.equal(rows[0]?.initialSubmittedAt, "2026-08-01");
  assert.equal(rows[0]?.statusChangedAt, "2026-08-09");
});

test("Editorial Manager dates are normalized without locale-dependent Date parsing", () => {
  assert.equal(parseEditorialManagerDate("31 Jul 2026"), "2026-07-31");
  assert.equal(parseEditorialManagerDate("July 31, 2026"), "2026-07-31");
  assert.equal(parseEditorialManagerDate("7/31/2026"), "2026-07-31");
  assert.equal(parseEditorialManagerDate("31/7/2026"), "2026-07-31");
  assert.equal(parseEditorialManagerDate("2026-07-31"), "2026-07-31");
  assert.equal(parseEditorialManagerDate("31 Feb 2026"), null);
});

test("hidden Editorial Manager manuscript numbers are recovered from cell attributes", () => {
  const rows = extractEditorialManagerSubmissions(`<table>
    <tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th></tr>
    <tr><td><a href="auth_viewSubmission.asp?manuscriptNumber=DEMO-D-26-00119">View Submission</a></td>
      <td><input type="hidden" value="DEMO-D-26-00119"></td><td>Hidden ID Sample</td><td>1 Aug 2026</td><td>10 Aug 2026</td><td>Under Review</td></tr>
  </table>`, "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1", "Submissions Being Processed");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.externalSubmissionId, "DEMO-D-26-00119");
  assert.equal(rows[0]?.externalSubmissionIdSource, "PLATFORM");
  assert.equal(rows[0]?.rawStatus, "Under Review");
});

test("Editorial Manager rows without an exposed manuscript number receive a stable local tracking ID", () => {
  const html = `<table>
    <tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th></tr>
    <tr><td headers="manuscriptNumber">View Submission</td><td></td><td>Unnumbered Sample</td><td>1 Aug 2026</td><td>10 Aug 2026</td><td>With Editor</td></tr>
  </table>`;
  const first = extractEditorialManagerSubmissions(html, "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1", "Submissions Being Processed");
  const second = extractEditorialManagerSubmissions(html, "https://www.editorialmanager.com/demoem/Default.aspx", "Submissions Being Processed");
  assert.equal(first.length, 1);
  assert.match(first[0]?.externalSubmissionId ?? "", /^EM-DEMOEM-AUTO-[0-9A-F]{8}$/);
  assert.equal(first[0]?.externalSubmissionId, second[0]?.externalSubmissionId);
  assert.equal(first[0]?.externalSubmissionIdSource, "DERIVED");
  assert.equal(first[0]?.title, "Unnumbered Sample");
  assert.equal(first[0]?.rawStatus, "With Editor");
});

test("Author Main Menu folder counts select the non-empty processed route", () => {
  const folders = identifyEditorialManagerAuthorFolders(`
    <section><a href="javascript:void(0)">Submissions Being Processed</a> <span class="count">(1)</span></section>
    <section><a href="/demoem/auth_decSubmissions.asp?currentPage=1">Submissions with a Decision</a> <span>(0)</span></section>
  `, "https://www.editorialmanager.com/demoem/default2.aspx", {
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem",
  });
  assert.deepEqual(folders.map((folder) => ({ label: folder.label, url: folder.url.toString(), count: folder.count, source: folder.source })), [{
    label: "Submissions Being Processed",
    url: "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1",
    count: 1,
    source: "KNOWN_ROUTE",
  }]);
});

test("Author Main Menu opens a non-empty JavaScript-only Submissions with a Decision folder", () => {
  const folders = identifyEditorialManagerAuthorFolders(`
    <section><a href="javascript:void(0)">Submissions Being Processed</a> <span>(0)</span></section>
    <section><a href="javascript:void(0)">Submissions with a Decision</a> <span>(2)</span></section>
  `, "https://www.editorialmanager.com/demoem/default2.aspx", {
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem",
  });
  assert.deepEqual(folders.map((folder) => ({ label: folder.label, url: folder.url.toString(), count: folder.count, source: folder.source })), [{
    label: "Submissions with a Decision",
    url: "https://www.editorialmanager.com/demoem/auth_decSubmissions.asp?currentPage=1",
    count: 2,
    source: "KNOWN_ROUTE",
  }]);
});

test("Submissions with a Decision parses the decision and publisher decision date", () => {
  const rows = extractEditorialManagerSubmissions(`<table>
    <tr><th>Action</th><th>Manuscript Number</th><th>Article Title</th><th>Date Submitted</th><th>Decision</th><th>Date Decisioned</th></tr>
    <tr><td>View Decision Letter</td><td>DEMO-D-26-00031</td><td>Sample Study A</td><td>31 Jul 2026</td><td>Reject</td><td>12 Aug 2026</td></tr>
    <tr><td>View Decision Letter</td><td>DEMO-D-26-00018</td><td>Sample Study B</td><td>20 Jun 2026</td><td>Accept</td><td>10 Aug 2026</td></tr>
  </table>`, "https://www.editorialmanager.com/demoem/auth_decSubmissions.asp?currentPage=1", "Submissions with a Decision");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(({ externalSubmissionId, rawStatus, normalizedStatus, initialSubmittedAt, statusChangedAt }) => ({
    externalSubmissionId, rawStatus, normalizedStatus, initialSubmittedAt, statusChangedAt,
  })), [
    { externalSubmissionId: "DEMO-D-26-00031", rawStatus: "Reject", normalizedStatus: "REJECTED", initialSubmittedAt: "2026-07-31", statusChangedAt: "2026-08-12" },
    { externalSubmissionId: "DEMO-D-26-00018", rawStatus: "Accept", normalizedStatus: "ACCEPTED", initialSubmittedAt: "2026-06-20", statusChangedAt: "2026-08-10" },
  ]);
});

test("every Editorial Manager publication probes active and decision routes when folder counts are unavailable", () => {
  const folders = identifyEditorialManagerAuthorFolders(`
    <div id="loggedOutUserDiv" style="display:none"></div>
    <h1 id="journalName">Review of Example Research</h1>
  `, "https://www.editorialmanager.com/demoem/default2.aspx", {
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem3",
  });
  assert.equal(folders.length, 2);
  assert.equal(folders[0]?.label, "Submissions Being Processed");
  assert.equal(folders[0]?.count, null);
  assert.equal(folders[0]?.url.toString(), "https://www.editorialmanager.com/demoem3/auth_pendSubmissions.asp?currentPage=1");
  assert.equal(folders[1]?.label, "Submissions with a Decision");
  assert.equal(folders[1]?.count, null);
  assert.equal(folders[1]?.url.toString(), "https://www.editorialmanager.com/demoem3/auth_decSubmissions.asp?currentPage=1");
});

test("Editorial Manager connection follows the processed folder before importing its row", async () => {
  const requests: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/login.ashx")) {
      return new Response(`<form name="loginForm"><input name="username"><input name="password" type="password"><input id="hdnSsoLoginEnabled" value="False"></form>`);
    }
    if (url.endsWith("/LoginAction.ashx")) {
      return new Response(null, { status: 302, headers: { location: "/demoem/default2.aspx", "set-cookie": "EMSESSION=folder-session; Path=/demoem; Secure; HttpOnly" } });
    }
    if (url.includes("auth_pendSubmissions.asp")) {
      return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><table><tr>
        <td class="listHeader">Manuscript No.</td><td class="listHeader">Article Title</td><td class="listHeader">Current Status</td>
        </tr><tr><td>DEMO-D-26-00042</td><td>Methods and Evaluation</td><td>Required Reviews Completed</td></tr></table>`);
    }
    return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><h1 id="journalName">Journal of Demonstration Studies</h1>
      <a href="javascript:void(0)">Submissions Being Processed</a><span>(1)</span>`);
  };
  const result = await connectEditorialManagerAccount(
    "https://www.editorialmanager.com/demoem/default2.aspx",
    "researcher@example.org",
    "temporary-password",
    mockFetch,
  );
  assert.ok(requests.some((url) => url === "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1"));
  assert.equal(result.submissions.length, 1);
  assert.equal(result.submissions[0]?.externalSubmissionId, "DEMO-D-26-00042");
  assert.equal(result.submissions[0]?.trackingUrl, "https://www.editorialmanager.com/demoem/auth_pendSubmissions.asp?currentPage=1");
  assert.equal(result.submissions[0]?.normalizedStatus, "DECISION_PENDING");
});

test("Editorial Manager account discovery imports every row from Submissions with a Decision", async () => {
  const requests: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.endsWith("/login.ashx")) {
      return new Response(`<form><input name="username"><input name="password" type="password"><input id="hdnSsoLoginEnabled" value="False"></form>`);
    }
    if (url.endsWith("/LoginAction.ashx")) {
      return new Response(null, { status: 302, headers: { location: "/demoem/default2.aspx", "set-cookie": "EMSESSION=decision-session; Path=/demoem; Secure; HttpOnly" } });
    }
    if (url.includes("auth_decSubmissions.asp")) {
      return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><table>
        <tr><th>Manuscript Number</th><th>Article Title</th><th>Date Submitted</th><th>Decision</th><th>Date Decisioned</th></tr>
        <tr><td>DEMO-D-26-00031</td><td>Sample Study A</td><td>31 Jul 2026</td><td>Reject</td><td>12 Aug 2026</td></tr>
        <tr><td>DEMO-D-26-00018</td><td>Sample Study B</td><td>20 Jun 2026</td><td>Accept</td><td>10 Aug 2026</td></tr>
      </table>`);
    }
    return new Response(`<div id="loggedOutUserDiv" style="display:none"></div><h1 id="journalName">Journal of Demonstration Studies</h1>
      <a href="javascript:void(0)">Submissions Being Processed</a><span>(0)</span>
      <a href="javascript:void(0)">Submissions with a Decision</a><span>(2)</span>`);
  };
  const result = await connectEditorialManagerAccount(
    "https://www.editorialmanager.com/demoem/default2.aspx",
    "researcher@example.org",
    "temporary-password",
    mockFetch,
  );
  assert.ok(requests.some((url) => url === "https://www.editorialmanager.com/demoem/auth_decSubmissions.asp?currentPage=1"));
  assert.ok(!requests.some((url) => url.includes("auth_pendSubmissions.asp")));
  assert.deepEqual(result.submissions.map(({ externalSubmissionId, normalizedStatus, statusChangedAt }) => ({
    externalSubmissionId, normalizedStatus, statusChangedAt,
  })), [
    { externalSubmissionId: "DEMO-D-26-00031", normalizedStatus: "REJECTED", statusChangedAt: "2026-08-12" },
    { externalSubmissionId: "DEMO-D-26-00018", normalizedStatus: "ACCEPTED", statusChangedAt: "2026-08-10" },
  ]);
});

test("authenticated inspection rejects cross-publication use and extracts a scoped status", async () => {
  const session: EditorialManagerSession = {
    platform: "editorial-manager",
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem",
    cookies: { EMSESSION: "session-value" },
    usernameHint: "re•••@example.org",
    verifiedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const mockFetch: typeof fetch = async () => new Response(
    `<div id="loggedOutUserDiv" style="display:none"></div><table><tr><td>DEMO-2026-0042</td><td>Status</td><td>Under Review</td></tr></table>`,
    { status: 200 },
  );
  const inspection = await inspectEditorialManagerSubmission(
    session,
    "https://www.editorialmanager.com/demoem/authorMainMenu.asp",
    "DEMO-2026-0042",
    mockFetch,
  );
  assert.equal(inspection.rawStatus, "Under Review");
  assert.equal(inspection.normalizedStatus, "UNDER_REVIEW");
  assert.equal(inspection.matchedSubmissionId, true);
  assert.equal(shouldAutoApplyEditorialManagerStatus(inspection, "Submitted", "SUBMITTED"), true);
  assert.equal(shouldAutoApplyEditorialManagerStatus(inspection, "Under Review", "UNDER_REVIEW"), false);
  const unmatched = await inspectEditorialManagerSubmission(
    session,
    "https://www.editorialmanager.com/demoem/authorMainMenu.asp",
    "DEMO-2026-9999",
    mockFetch,
  );
  assert.equal(unmatched.rawStatus, null);
  assert.equal(unmatched.matchedSubmissionId, false);
  assert.equal(shouldAutoApplyEditorialManagerStatus(unmatched, "Submitted", "SUBMITTED"), false);
  await assert.rejects(() => inspectEditorialManagerSubmission(
    session,
    "https://www.editorialmanager.com/other/authorMainMenu.asp",
    "DEMO-2026-0042",
    mockFetch,
  ));
});

test("authenticated inspection reuses Author-folder table parsing for a saved platform ID", async () => {
  const session: EditorialManagerSession = {
    platform: "editorial-manager",
    origin: "https://www.editorialmanager.com",
    journalCode: "demoem2",
    cookies: { EMSESSION: "session-value" },
    usernameHint: "re•••@example.org",
    verifiedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
  const mockFetch: typeof fetch = async () => new Response(`<div id="loggedOutUserDiv" style="display:none"></div><table>
    <tr><th>Action</th><th>Manuscript Number</th><th>Title</th><th>Initial Date Submitted</th><th>Status Date</th><th>Current Status</th></tr>
    <tr><td>View Submission</td><td>EXMP-D-26-00101</td><td>Academic Governance</td><td>Jul 20, 2026</td><td>Aug 6, 2026</td><td>Reviewers Assigned</td></tr>
  </table>`);
  const inspection = await inspectEditorialManagerSubmission(
    session,
    "https://www.editorialmanager.com/demoem2/auth_pendSubmissions.asp?currentPage=1",
    "EXMP-D-26-00101",
    mockFetch,
  );
  assert.equal(inspection.rawStatus, "Reviewers Assigned");
  assert.equal(inspection.normalizedStatus, "REVIEWER_INVITATION");
  assert.equal(inspection.confidence, "HIGH");
  assert.equal(inspection.matchedSubmissionId, true);
});
