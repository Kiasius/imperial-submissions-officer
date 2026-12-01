import assert from "node:assert/strict";
import test from "node:test";
import { detectPlatform } from "../lib/tracking/platform-detection";
import {
  inspectPublicTrackingUrl,
  TrackingInspectionError,
  validatePublicTrackingUrl,
} from "../lib/tracking/public-inspection";
import { normalizePublicStatus } from "../lib/tracking/status-normalizer";
import { workflowCategory } from "../lib/statuses";
import { detectAdapter, getAdapter } from "../lib/tracking/registry";

test("public tracking policy rejects local, private, credentialed, and unusual-port URLs", () => {
  const blocked = [
    "http://localhost/status",
    "http://127.0.0.1/status",
    "http://169.254.169.254/latest/meta-data",
    "https://10.0.0.4/status",
    "https://[::1]/status",
    "https://user:password@example.com/status",
    "https://example.com:8443/status",
    "file:///etc/passwd",
  ];
  for (const value of blocked) {
    assert.throws(() => validatePublicTrackingUrl(value), TrackingInspectionError, value);
  }
  assert.equal(validatePublicTrackingUrl("https://mc.manuscriptcentral.com/journal").hostname, "mc.manuscriptcentral.com");
});

test("platform detection combines domains and public page fingerprints", () => {
  const scholarOne = detectPlatform(new URL("https://mc.manuscriptcentral.com/example"), "<title>ScholarOne Manuscripts</title>");
  assert.deepEqual([scholarOne.key, scholarOne.confidence], ["scholarone", "HIGH"]);

  const snapp = detectPlatform(new URL("https://submission.nature.com/submission/12345678-abcd"));
  assert.deepEqual([snapp.key, snapp.name], ["snapp", "Springer Nature Snapp"]);

  const ojs = detectPlatform(new URL("https://journal.example.org/submissions"), '<meta name="generator" content="Open Journal Systems 3.4">');
  assert.equal(ojs.key, "ojs");
  assert.equal(ojs.confidence, "MEDIUM");
});

test("Elsevier journals hosted by Editorial Manager reuse the Editorial Manager adapter", () => {
  const detected = detectPlatform(new URL("https://www.editorialmanager.com/example/default2.aspx"), "Elsevier Editorial Manager");
  assert.equal(detected.key, "editorial-manager");
});

test("adapter registry routes ScholarOne and Snapp URLs without falling back to Editorial Manager", async () => {
  assert.equal((await detectAdapter(new URL("https://mc.manuscriptcentral.com/example"))).adapter.key, "scholarone-url");
  assert.equal((await detectAdapter(new URL("https://submission.springernature.com/submission/12345678-abcd"))).adapter.key, "snapp-account");
  assert.equal(getAdapter("missing-adapter").key, "manual");
});

test("normalization preserves the required-reviews-completed decision rule", () => {
  const decision = normalizePublicStatus("Required Reviews Completed");
  assert.equal(decision.normalizedStatus, "DECISION_PENDING");
  assert.equal(decision.confidence, "HIGH");
  assert.equal(normalizePublicStatus("Minor Revision").normalizedStatus, "MINOR_REVISION");
  assert.equal(normalizePublicStatus("Revision requested").normalizedStatus, "REVISION_REQUESTED");
  assert.equal(normalizePublicStatus("Awaiting Reviewer Selection").normalizedStatus, "WITH_EDITOR");
  assert.equal(normalizePublicStatus("Re-review after Major Revision").normalizedStatus, "UNDER_REVIEW");
  assert.equal(normalizePublicStatus("Awaiting Reviewer Scores").normalizedStatus, "UNDER_REVIEW");
  assert.equal(normalizePublicStatus("With Journal Administrator").normalizedStatus, "WITH_EDITORIAL_OFFICE");
  assert.equal(normalizePublicStatus("Awaiting Editorial Assistant Processing").normalizedStatus, "WITH_EDITORIAL_OFFICE");
  assert.equal(normalizePublicStatus("Sent Back To Author").normalizedStatus, "TECHNICAL_CHECK");
  assert.equal(normalizePublicStatus("Manuscript Resubmitted").normalizedStatus, "REVISION_SUBMITTED");
  assert.equal(normalizePublicStatus("Submission Returned To Publication Via Ingest").normalizedStatus, "REVISION_SUBMITTED");
  assert.equal(normalizePublicStatus("Posted").normalizedStatus, "PUBLISHED");
  assert.equal(normalizePublicStatus("Unfamiliar internal wording").normalizedStatus, "UNKNOWN");
});

test("normalized statuses roll up into stable workflow categories", () => {
  assert.equal(workflowCategory("SUBMITTED"), "SUBMITTED");
  assert.equal(workflowCategory("TECHNICAL_CHECK"), "SUBMITTED");
  assert.equal(workflowCategory("EDITOR_ASSIGNED"), "SUBMITTED");
  assert.equal(workflowCategory("REVIEWER_INVITATION"), "UNDER_REVIEW");
  assert.equal(workflowCategory("REVIEWS_COMPLETED"), "UNDER_REVIEW");
  assert.equal(workflowCategory("DECISION_PENDING"), "SUBMITTED");
  assert.equal(workflowCategory("DECISION_PENDING", true), "UNDER_REVIEW");
  assert.equal(workflowCategory("MAJOR_REVISION"), "UNDER_REVIEW");
  assert.equal(workflowCategory("MINOR_REVISION"), "UNDER_REVIEW");
  assert.equal(workflowCategory("REVISION_SUBMITTED", true), "UNDER_REVIEW");
  assert.equal(workflowCategory("REVISION_REQUESTED"), "SUBMITTED");
  assert.equal(workflowCategory("WITH_EDITOR", true), "UNDER_REVIEW");
  assert.equal(workflowCategory("PUBLISHED"), "ACCEPTED");
});

test("public inspection extracts only explicit status metadata and never HTML bodies", async () => {
  const html = `<!doctype html><html><head>
    <title>ScholarOne Manuscripts — Author Center</title>
    <meta name="description" content="Manuscript tracking page">
    <meta name="citation_status" content="Required Reviews Completed">
    <meta name="citation_status_date" content="7 August 2026">
    <link rel="canonical" href="https://mc.manuscriptcentral.com/example/status">
    </head><body>ScholarOne</body></html>`;
  const fetcher = (async () => new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })) as typeof fetch;
  const result = await inspectPublicTrackingUrl("https://mc.manuscriptcentral.com/example/status", fetcher);
  assert.equal(result.platform.key, "scholarone");
  assert.equal(result.rawStatus, "Required Reviews Completed");
  assert.equal(result.normalizedStatus, "DECISION_PENDING");
  assert.equal(result.statusDate, "2026-08-07");
  assert.equal(result.statusDateSource, "META");
  assert.equal(result.loginRequired, false);
  assert.ok(result.bytesRead > 0);
  assert.equal("html" in result, false);
});

test("Snapp inspection recognizes direct URLs and explicit structured status dates without credentials", async () => {
  const html = `<!doctype html><html><head><title>Submission progress</title></head><body>
    <main data-submission-status="Reviewer(s) invited" data-submission-status-updated="6 Aug 2026"></main>
  </body></html>`;
  const fetcher = (async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
  const result = await inspectPublicTrackingUrl("https://submission.springernature.com/submission/12345678-abcd", fetcher);
  assert.equal(result.platform.key, "snapp");
  assert.equal(result.rawStatus, "Reviewer(s) invited");
  assert.equal(result.statusDate, "2026-08-06");
  assert.equal(result.statusDateSource, "DATA_ATTRIBUTE");
  assert.equal(result.loginRequired, false);
});

test("every redirect target is revalidated before it is fetched", async () => {
  let requests = 0;
  const fetcher = (async () => {
    requests += 1;
    return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } });
  }) as typeof fetch;
  await assert.rejects(
    inspectPublicTrackingUrl("https://journals.example.com/status", fetcher),
    (error: unknown) => error instanceof TrackingInspectionError && error.code === "UNSAFE_URL",
  );
  assert.equal(requests, 1);
});

test("SNAPP authentication journeys may use six redirects without being treated as a loop", async () => {
  let requestNumber = 0;
  const fetcher = (async () => {
    requestNumber += 1;
    if (requestNumber <= 6) {
      return new Response(null, {
        status: 302,
        headers: { location: `https://idp.springernature.com/auth/step-${requestNumber}` },
      });
    }
    return new Response("<title>Springer Nature account - log in or register</title><form><input type=\"password\"></form>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  }) as typeof fetch;
  const result = await inspectPublicTrackingUrl(
    "https://submission.springernature.com/submission-details/11111111-1111-4111-8111-111111111101",
    fetcher,
  );
  assert.equal(result.redirectCount, 6);
  assert.equal(result.loginRequired, true);
  assert.equal(result.platform.key, "snapp");
});
